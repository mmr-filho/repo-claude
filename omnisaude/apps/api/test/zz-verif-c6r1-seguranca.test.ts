import { construtorIa as c, FakeLlmClient, type LlmClient } from '@omnisaude/ai-engine';
import { cnsFromBase, completeCpf } from '@omnisaude/shared';
import { LIMITES_RELATORIO } from '@omnisaude/shared/relatorios';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { IaRelatoriosService } from '../src/modules/relatorios/ia/ia.service';
import { ProvedorIaRelatorios } from '../src/modules/relatorios/ia/provedor';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { contextoDoPapel, criarDados, UNIDADE_A, type DadosRelatorios } from './helpers/relatorios';

/**
 * Reverificação 1 da entrega 6 (c6r1), pela rota POST /api/relatorios/ia/montar com o FakeLlmClient (nenhuma chamada
 * ao provedor): a máscara com o hífen tipográfico e o " - " depois do rótulo CPF (ponta a ponta: o que vai ao provedor e
 * o request_text de report_ai_requests), o caractere nulo em outro lugar da resposta (operando e exibir), o campo fora
 * do catálogo do papel e a rajada de pedidos contra o limite. Dados sintéticos: CPF e CNS gerados com dígitos válidos.
 */
const enabled = await pgAvailable();

const CPF = completeCpf('529982247');
const CNS = cnsFromBase('16485987320');
const MARCO = c.periodoAbsoluto('2031-03-10', '2031-03-14');
const ESCLARECER = () => c.resposta({ situacao: 'esclarecer', motivo: 'De qual período?' });

const VARIANTES: [string, string, string][] = [
  ['CPF com travessão (U+2013)', `agendamentos da paciente ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}–${CPF.slice(9)} em março de 2031`, CPF],
  ['CPF com hífen tipográfico (U+2010)', `agendamentos da paciente ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}‐${CPF.slice(9)} em março de 2031`, CPF],
  ['rótulo CPF e " - " antes do dígito', `agendamentos do CPF ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)} - ${CPF.slice(9)} em março de 2031`, CPF],
  ['CNS com travessão (U+2013)', `agendamentos do cartão SUS ${CNS.slice(0, 3)}–${CNS.slice(3, 7)}–${CNS.slice(7, 11)}–${CNS.slice(11)} em março de 2031`, CNS],
  ['celular com travessão (U+2013)', 'agendamentos de quem tem o celular (63) 98765–4321 em março de 2031', '987654321'],
];

describe.runIf(enabled)('c6r1: IA de relatórios, reverificação de segurança', () => {
  let t: TestApp;
  let d: DadosRelatorios;
  let gestora: string;
  let plataforma: string;
  let tenantId: string;
  let provedor: ProvedorIaRelatorios;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const montar = (token: string, pedido: unknown) => t.http().post('/api/relatorios/ia/montar').set(auth(token)).send({ pedido });
  const preferencias = (settings: Record<string, unknown>) => t.http().patch(`/api/platform/tenants/${tenantId}`).set(auth(plataforma)).send({ settings }).expect(200);
  const envelhecer = () => d.db.$executeRaw`UPDATE report_ai_requests SET created_at = created_at - interval '2 days'`;
  const usar = (llm: LlmClient | null) => {
    provedor.cliente = llm;
    return llm;
  };
  const digitos = (s: string) => s.replace(/\D/g, '');

  beforeAll(async () => {
    t = await startTestApp('zzc6r1seg');
    d = await criarDados(t);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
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

  it.each(VARIANTES)('%s: o número não pode ir ao provedor nem ao registro (request_text)', async (_nome, pedido, numero) => {
    const llm = usar(new FakeLlmClient(ESCLARECER)) as FakeLlmClient;
    const r = await montar(gestora, pedido).expect(200);
    const [chamada] = llm.calls as [{ content: string }];
    const enviado = chamada.content.slice(chamada.content.indexOf('<pedido>'));
    const linha = await d.db.reportAiRequest.findUniqueOrThrow({ where: { id: r.body.pedidoId } });
    const trilha = JSON.stringify(await d.db.auditEntry.findMany({ where: { entityId: r.body.pedidoId } }), (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    expect(digitos(trilha), 'na trilha').not.toContain(numero);
    expect.soft(digitos(enviado), `ao provedor: ${JSON.stringify(enviado)}; máscaras ${JSON.stringify(r.body.mascaras)}`).not.toContain(numero);
    expect.soft(digitos(linha.requestText), `no registro: ${JSON.stringify(linha.requestText)}`).not.toContain(numero);
  });

  it('G2 em outro lugar: o caractere nulo no operando do totalizador e no exibir dá 422 IA_NAO_MONTOU, com o registro fechado e a trilha', async () => {
    const nulo = c.resposta({
      situacao: 'montado',
      titulo: 'Faltas',
      especificacao: c.especificacao('agendamentos', {
        periodo: MARCO,
        agrupamentos: [c.agrupamento('profissional', { exibir: ['profissional_\u0000codigo'] })],
        totalizadores: [c.totalizador('n'), c.totalizador('p', { funcao: 'derivado', operacao: 'percentual', operandos: ['n\u0000x', 'n'] })],
      }),
    });
    usar(new FakeLlmClient(() => nulo));
    const r = await montar(gestora, 'faltas por profissional em março de 2031').expect(422);
    expect(r.body.code).toBe('IA_NAO_MONTOU');
    const linha = await d.db.reportAiRequest.findUniqueOrThrow({ where: { id: r.body.details.pedidoId } });
    expect(linha.status).toBe('NAO_MONTOU');
    expect(linha.errorDetail).not.toMatch(/\u0000/);
    expect(await d.db.auditEntry.count({ where: { entityId: linha.id, action: 'relatorio.ia_montar' } })).toBe(1);
  });

  it('o campo fora do catálogo do papel (o CPF de quem marcou, para a recepção) nunca sai montado', async () => {
    const ia = t.app.get(IaRelatoriosService);
    const fora = c.resposta({ situacao: 'montado', titulo: 'x', especificacao: c.especificacao('agendamentos', { modo: 'analitico', colunas: [c.coluna('marcado_por_cpf')], periodo: MARCO }) });
    const llm = usar(new FakeLlmClient(() => fora)) as FakeLlmClient;
    const ctx = await contextoDoPapel(t, d, 'RECEPCAO', d.unidades.a, d.usuarios.recepcao);
    await expect(ia.montar(ctx, { pedido: 'quem marcou os agendamentos de março de 2031, com o CPF' })).rejects.toMatchObject({ code: 'IA_NAO_MONTOU' });
    expect(llm.calls).toHaveLength(LIMITES_RELATORIO.ia.tentativas);
    expect((llm.calls[0] as { system: string }).system).not.toContain('"chave":"marcado_por_cpf"');
  });

  it('rajada de 24 pedidos ao mesmo tempo: no máximo 20 passam, os outros 429, nenhum 500', async () => {
    usar(new FakeLlmClient(ESCLARECER));
    const respostas = await Promise.all(Array.from({ length: 24 }, (_x, i) => montar(gestora, `faltas por profissional ${i}`)));
    const status = respostas.map((x) => x.status).sort();
    expect(status.filter((s) => s === 200).length, JSON.stringify(status)).toBe(20);
    expect(status.filter((s) => s === 429).length, JSON.stringify(status)).toBe(4);
  });
});
