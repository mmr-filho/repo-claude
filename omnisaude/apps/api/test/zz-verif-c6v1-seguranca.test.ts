import { randomUUID } from 'node:crypto';
import { construtorIa as c, FakeLlmClient, type LlmClient } from '@omnisaude/ai-engine';
import { cnsFromBase } from '@omnisaude/shared';
import { LIMITES_RELATORIO, type RespostaIa } from '@omnisaude/shared/relatorios';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TenantsService } from '../src/core/database';
import { IaRelatoriosService } from '../src/modules/relatorios/ia/ia.service';
import { ProvedorIaRelatorios } from '../src/modules/relatorios/ia/provedor';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { contextoDoPapel, criarDados, UNIDADE_A, type DadosRelatorios } from './helpers/relatorios';

/**
 * Verificação adversarial da entrega 6 (c6v1, segurança, LGPD e auditoria): POST /relatorios/ia/montar com o
 * FakeLlmClient no lugar do provedor. Cada teste prova um achado: (1) CPF, CNS e telefones escritos de jeitos comuns
 * vão sem máscara ao provedor e ao registro; (2) a resposta do modelo com caractere nulo numa chave deixa o pedido sem
 * trilha (e o registro EM_ANDAMENTO), com 400 VALIDACAO; (3) o id que não veio de lista nenhuma (e a unidade fora do
 * escopo da recepção, no serviço) sai montado, sem pendência. Dados sintéticos (helpers/relatorios).
 */
const enabled = await pgAvailable();

const MARCO = c.periodoAbsoluto('2031-03-10', '2031-03-14');
const FORA: RespostaIa = c.resposta({ situacao: 'fora_do_escopo', motivo: 'Teste da verificação.' });

describe.runIf(enabled)('zz-verif c6v1: IA dos relatórios (segurança, LGPD e auditoria)', () => {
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
  const usar = <T extends LlmClient | null>(llm: T): T => {
    provedor.cliente = llm;
    return llm;
  };

  beforeAll(async () => {
    t = await startTestApp('zzc6v1seg');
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

  it('o CPF com espaços, o CNS com hífens, o celular "63 9 8765-4321" e o fixo "63 3212-3456" não vão ao provedor nem ao registro', async () => {
    const llm = usar(new FakeLlmClient(() => FORA));
    const p = d.pacientes[0]!;
    const cpf = `${p.cpf.slice(0, 3)} ${p.cpf.slice(3, 6)} ${p.cpf.slice(6, 9)} ${p.cpf.slice(9)}`;
    const cnsDigitos = cnsFromBase('16485987320');
    const cns = `${cnsDigitos.slice(0, 3)}-${cnsDigitos.slice(3, 7)}-${cnsDigitos.slice(7, 11)}-${cnsDigitos.slice(11)}`;
    const celular = '63 9 8765-4321';
    const fixo = '63 3212-3456';
    const pedido = `agendamentos de março de 2031 da paciente ${cpf}, carteirinha ${cns}, que atende no ${celular} ou no ${fixo}`;
    const r = await montar(gestora, pedido).expect(200);
    const [chamada] = llm.calls as unknown as [{ system: string; content: string }];
    const linha = await d.db.reportAiRequest.findUniqueOrThrow({ where: { id: r.body.pedidoId } });
    const trilha = JSON.stringify(await d.db.auditEntry.findMany({ where: { entityId: r.body.pedidoId } }), (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    for (const valor of [cpf, cns, celular, fixo]) {
      expect.soft(chamada.content, `ao provedor: ${valor}`).not.toContain(valor);
      expect.soft(linha.requestText, `no registro (report_ai_requests.request_text): ${valor}`).not.toContain(valor);
      expect.soft(trilha, `na trilha: ${valor}`).not.toContain(valor);
    }
    expect.soft(r.body.mascaras, 'o que a resposta diz que mascarou').toEqual({ cpf: 1, cns: 1, telefone: 2, email: 0 });
  });

  it('a resposta do modelo com caractere nulo na chave da fonte ou do campo: 422 com o registro fechado e a trilha (não 400 sem trilha)', async () => {
    for (const [caso, resposta] of [
      ['fonte', c.resposta({ situacao: 'montado', titulo: 'Agendamentos', especificacao: c.especificacao('agendamentos\u0000', { periodo: MARCO, totalizadores: [c.totalizador('n')] }) })],
      [
        'campo',
        c.resposta({
          situacao: 'montado',
          titulo: 'Agendamentos',
          especificacao: c.especificacao('agendamentos', { periodo: MARCO, agrupamentos: [c.agrupamento('profissional\u0000')], totalizadores: [c.totalizador('n')] }),
        }),
      ],
    ] as const) {
      const llm = usar(new FakeLlmClient(() => resposta));
      const antes = await d.db.auditEntry.count({ where: { action: 'relatorio.ia_montar' } });
      const r = await montar(gestora, `agendamentos por profissional em março de 2031 (${caso})`);
      const ultimo = await d.db.reportAiRequest.findFirstOrThrow({ where: { userId: d.usuarios.gestora }, orderBy: { createdAt: 'desc' } });
      const depois = await d.db.auditEntry.count({ where: { action: 'relatorio.ia_montar' } });
      expect
        .soft({ caso, chamadasAoProvedor: llm.calls.length, status: r.status, code: r.body.code, registro: ultimo.status, trilha: depois - antes })
        .toEqual({ caso, chamadasAoProvedor: 3, status: 422, code: 'IA_NAO_MONTOU', registro: 'NAO_MONTOU', trilha: 1 });
    }
  });

  it('o filtro por id que não veio de lista nenhuma sai montado sem pendência (a execução devolve vazio); no serviço, a unidade fora do escopo da recepção também', async () => {
    const inventado = randomUUID();
    const resposta = c.resposta({
      situacao: 'montado',
      titulo: 'Agendamentos do profissional',
      especificacao: c.especificacao('agendamentos', {
        periodo: MARCO,
        filtros: [c.filtro('profissional', 'igual', [inventado])],
        agrupamentos: [c.agrupamento('data_agendada')],
        totalizadores: [c.totalizador('n')],
      }),
    });
    usar(new FakeLlmClient(() => resposta));
    const r = await montar(gestora, 'agendamentos do doutor Fulano de Tal em março de 2031');
    expect(r.status).toBe(200);
    const montadoComIdInventado = r.body.situacao === 'montado' && JSON.stringify(r.body.especificacao.filtros).includes(inventado) && r.body.pendencias.length === 0;
    const exec = montadoComIdInventado ? await t.http().post('/api/relatorios/executar').set(auth(gestora)).send({ especificacao: r.body.especificacao, origem: 'IA', pedidoIa: r.body.pedidoId }).expect(200) : null;
    expect
      .soft({ montadoComIdInventado, linhasDaExecucao: exec?.body.linhas?.length ?? null }, 'o id que não veio de lista nenhuma deveria virar pendência (ou não passar), não um relatório vazio que parece certo')
      .toEqual({ montadoComIdInventado: false, linhasDaExecucao: null });

    // A recepção não chega à rota (só a gestão tem relatorios.personalizar): no serviço, o filtro pela unidade B, que não
    // foi na lista da mensagem dela (só a unidade da sessão), sai montado; a execução ficaria presa à unidade da sessão.
    const ia = t.app.get(IaRelatoriosService);
    const ctx = await contextoDoPapel(t, d, 'RECEPCAO', d.unidades.a, d.usuarios.recepcao);
    const outraUnidade = c.resposta({
      situacao: 'montado',
      titulo: 'Agendamentos da unidade B',
      especificacao: c.especificacao('agendamentos', {
        periodo: MARCO,
        filtros: [c.filtro('unidade_realizadora', 'igual', [d.unidades.b])],
        agrupamentos: [c.agrupamento('profissional')],
        totalizadores: [c.totalizador('n')],
      }),
    });
    usar(new FakeLlmClient(() => outraUnidade));
    const daRecepcao = await ia.montar(ctx, { pedido: 'agendamentos da UBS B em março de 2031' });
    expect.soft(daRecepcao.situacao, 'recepção: filtro pela unidade fora da lista enviada').not.toBe('montado');
  });
});
