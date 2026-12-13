import { construtorIa as c, FakeLlmClient, montarEspecificacaoComIa, montarPromptSistemaIa } from '@omnisaude/ai-engine';
import { ROLE_PERMISSIONS } from '@omnisaude/shared';
import { catalogoPermitido, mascararPedido, type RespostaIa } from '@omnisaude/shared/relatorios';
import { describe, expect, it } from 'vitest';

/**
 * Verificação c6v3 (achados F2 e F3): duas regras de período do prompt de sistema levam o modelo que as segue ao pé da
 * letra a um relatório errado, e nada depois (conversão, validação, laço de correção) percebe: sai MONTADO na primeira
 * tentativa, sem aviso. O FakeLlmClient faz o papel do modelo: lê "Hoje: AAAA-MM-DD" da mensagem e aplica a regra.
 *
 * F2: "absoluto: ... para datas ou meses citados, com o ano da data de hoje quando o pedido não diz".
 * F3: "Na fonte com periodoObrigatorio, sempre informe; se o pedido não diz, use o mês atual e diga na explicação."
 */
const FONTES = catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: false } });
const REGRA_ANO = 'com o ano da data de hoje quando o pedido não diz';
const REGRA_MES = 'se o pedido não diz, use o mês atual e diga na explicação';

const anoDaMensagem = (conteudo: unknown) => /Hoje: (\d{4})-/.exec(String(conteudo))?.[1] ?? 'SEM_DATA';

async function montar(pedido: string, hoje: string, resposta: (ano: string) => RespostaIa) {
  const llm = new FakeLlmClient((req) => resposta(anoDaMensagem(req.content)));
  const m = mascararPedido(pedido);
  const r = await montarEspecificacaoComIa({ llm, fontes: FONTES, chaves: { regulacao: false }, hoje, fuso: 'America/Araguaina', pedido: { texto: m.texto, substituicoes: m.substituicoes } });
  return { situacao: r.situacao, tentativas: r.tentativas, periodo: r.especificacao?.periodo ?? null, avisos: r.avisos, explicacao: r.resposta?.explicacao };
}

const faltasNoMes = (ano: string, mes: string, ultimo: string): RespostaIa =>
  c.resposta({
    situacao: 'montado',
    titulo: 'Faltas por profissional',
    explicacao: `Faltas lançadas no mês ${mes}/${ano}, por profissional.`,
    especificacao: c.especificacao('agendamentos', {
      periodo: c.periodoAbsoluto(`${ano}-${mes}-01`, `${ano}-${mes}-${ultimo}`),
      agrupamentos: [c.agrupamento('profissional')],
      totalizadores: [c.totalizador('faltas', { condicoes: [c.filtro('nao_compareceu', 'igual', ['true'])], rotulo: 'Faltas' })],
      ordenacao: [c.ordenacao('faltas', 'desc')],
    }),
  });

describe('c6v3: regras de período do prompt', () => {
  it('o prompt de sistema traz as duas regras (contexto dos achados)', () => {
    const sistema = montarPromptSistemaIa(FONTES);
    expect(sistema).toContain(REGRA_ANO);
    expect(sistema).toContain(REGRA_MES);
  });

  it('F2: em 05/01/2027, "faltas por profissional em dezembro" deveria ser dezembro de 2026 (o que passou), não dezembro de 2027', async () => {
    const r = await montar('Faltas por profissional em dezembro', '2027-01-05', (ano) => faltasNoMes(ano, '12', '31'));
    expect({ situacao: r.situacao, tentativas: r.tentativas, periodo: r.periodo, avisos: r.avisos }).toEqual({
      situacao: 'MONTADO',
      tentativas: 1,
      periodo: { tipo: 'absoluto', campo: 'data_agendada', de: '2026-12-01', ate: '2026-12-31' },
      avisos: [],
    });
  });

  it('F2: em 13/12/2026, "vagas restantes de janeiro por agenda" deveria ser janeiro de 2027 (o que vem), não janeiro de 2026', async () => {
    const r = await montar('Vagas restantes de janeiro por agenda', '2026-12-13', (ano) =>
      c.resposta({
        situacao: 'montado',
        titulo: 'Vagas restantes de janeiro por agenda',
        explicacao: `Cotas, utilizadas e restante de cada agenda em janeiro de ${ano}.`,
        especificacao: c.especificacao('vagas', {
          periodo: c.periodoAbsoluto(`${ano}-01-01`, `${ano}-01-31`),
          agrupamentos: [c.agrupamento('agenda')],
          totalizadores: [
            c.totalizador('total_cotas', { funcao: 'soma', campo: 'cotas', rotulo: 'Cotas' }),
            c.totalizador('total_utilizadas', { funcao: 'soma', campo: 'utilizadas', rotulo: 'Utilizadas' }),
            c.totalizador('total_restante', { funcao: 'soma', campo: 'restante', rotulo: 'Restante' }),
          ],
        }),
      }),
    );
    expect({ situacao: r.situacao, tentativas: r.tentativas, periodo: r.periodo, avisos: r.avisos }).toEqual({
      situacao: 'MONTADO',
      tentativas: 1,
      periodo: { tipo: 'absoluto', campo: 'data', de: '2027-01-01', ate: '2027-01-31' },
      avisos: [],
    });
  });

  it('F3: "encaminhamentos para cardiologia aguardando vaga, dos mais antigos primeiro" (sem período) deveria pegar a fila antes do mês atual', async () => {
    const r = await montar('Encaminhamentos para cardiologia que estão aguardando vaga, com protocolo, paciente, prioridade e data do encaminhamento, dos mais antigos primeiro', '2026-12-13', () =>
      c.resposta({
        situacao: 'montado',
        titulo: 'Encaminhamentos para cardiologia aguardando vaga',
        explicacao: 'Encaminhamentos para cardiologia que aguardam vaga, do mais antigo para o mais novo. Usei o mês atual, porque o pedido não diz o período.',
        especificacao: c.especificacao('referencias', {
          modo: 'analitico',
          colunas: [c.coluna('protocolo'), c.coluna('encaminhado_em'), c.coluna('paciente'), c.coluna('prioridade'), c.coluna('destino')],
          filtros: [c.filtro('situacao', 'igual', ['AGUARDANDO_VAGA']), c.filtro('especialidade', 'igual', ['225120'])],
          periodo: c.periodoRelativo('mes', 0, 0),
          ordenacao: [c.ordenacao('encaminhado_em')],
        }),
      }),
    );
    expect({ situacao: r.situacao, tentativas: r.tentativas, avisos: r.avisos }).toEqual({ situacao: 'MONTADO', tentativas: 1, avisos: [] });
    // A fila (o que aguarda vaga) começa nos encaminhamentos mais antigos: o mês atual deixa de fora todos os de antes.
    expect(r.periodo).toMatchObject({ tipo: 'relativo', campo: 'encaminhado_em', unidade: 'mes' });
    expect((r.periodo as { de: number }).de, 'deslocamento inicial do período (0 = só o mês atual)').toBeLessThan(0);
  });
});
