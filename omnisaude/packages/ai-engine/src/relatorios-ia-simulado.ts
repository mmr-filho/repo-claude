import type { RespostaIa } from '@omnisaude/shared/relatorios';
import { LlmRefusalError, LlmUnavailableError } from './errors';
import { FakeLlmClient } from './llm/fake';
import { construtorIa as c, MARCA_CORRECAO_IA } from './relatorios-ia';

/**
 * Modelo simulado da IA de relatórios (OMNI_AI_SIMULADO=1 fora da produção; docs/RELATORIOS.md, "Modelo simulado"):
 * um FakeLlmClient com respostas roteirizadas para pedidos conhecidos, que passam pelo mesmo esquema, pela mesma
 * conferência e pelo mesmo registro do modelo de verdade. Serve para a tela e os testes sem chave do provedor. O
 * pedido é reconhecido pelo texto mascarado (sem acento e em minúsculas), pela ordem da lista abaixo.
 */

/** Cada pedido conhecido: um exemplo, como é reconhecido e o que devolve. */
export interface PedidoSimuladoIa {
  exemplo: string;
  reconhece: string;
  devolve: string;
}

export const PEDIDOS_SIMULADOS_IA: readonly PedidoSimuladoIa[] = [
  { exemplo: 'simular erro do provedor', reconhece: '"erro do provedor" ou "provedor fora"', devolve: 'falha do provedor (LlmUnavailableError): 503 IA_INDISPONIVEL' },
  { exemplo: 'simular recusa', reconhece: '"simular recusa"', devolve: 'recusa do modelo (LlmRefusalError): 422 IA_RECUSOU' },
  { exemplo: 'simular demora', reconhece: '"simular demora"', devolve: 'só responde depois de 100 s: 503 IA_DEMOROU no prazo de 90 s' },
  {
    exemplo: 'agendamentos do paciente de CPF 529.982.247-25',
    reconhece: 'um marcador de CPF ([CPF_1]) no pedido mascarado',
    devolve: 'montado: agendamentos analítico dos últimos 12 meses com o filtro CPF do paciente = [CPF_1] (a API recoloca o número)',
  },
  {
    exemplo: 'agendamentos da Dra. Ana Lima este mês',
    reconhece: '"dr." , "dra.", "doutor" ou "doutora" seguido de nome',
    devolve: 'montado: agendamentos analítico deste mês, com a pendência de escolher a profissional no filtro Profissional',
  },
  {
    exemplo: 'agendamentos do mês passado por profissional, com as faltas',
    reconhece: '"agendamentos", "mes passado" e "profissional"',
    devolve: 'montado: agendamentos sintético do mês passado por profissional, com agendamentos, faltas e % de faltas',
  },
  {
    exemplo: 'faltas por profissional este mês',
    reconhece: '"falta" e "profissional"',
    devolve: 'montado: agendamentos sintético deste mês por profissional, só as faltas lançadas, das mais para as menos',
  },
  {
    exemplo: 'encaminhamentos por destino e situação',
    reconhece: '"encaminhamentos", "destino" e "situacao"',
    devolve: 'montado: encaminhamentos sintético deste mês por destino e situação',
  },
  {
    exemplo: 'atendimentos por situação da revisão do preceptor',
    reconhece: '"revisao" ou "preceptor", no começo da palavra',
    devolve: 'montado: atendimentos com acadêmico deste mês, pela situação da revisão do preceptor',
  },
  {
    exemplo: 'cotas por unidade',
    reconhece: '"cotas" ou "vagas", e "unidade"',
    devolve: 'primeira tentativa inválida (totalizador sobre campo que não existe); a correção, na segunda, monta vagas sintético deste mês por unidade',
  },
  { exemplo: 'quero um relatório', reconhece: 'o pedido só com "relatorio" (ou "dados"), sem dizer de quê', devolve: 'esclarecer: pergunta quais dados e de qual período' },
  { exemplo: 'qualquer outro pedido', reconhece: 'o resto', devolve: 'fora_do_escopo: diz que o modelo simulado só monta os pedidos de exemplo' },
];

const normalizar = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** O pedido mascarado, de dentro de <pedido>...</pedido> (a primeira ocorrência, que é a da mensagem original). */
function pedidoDaMensagem(conteudo: unknown): string {
  const texto = typeof conteudo === 'string' ? conteudo : '';
  return /<pedido>\n?([\s\S]*?)\n?<\/pedido>/.exec(texto)?.[1] ?? '';
}

const esteMes = () => c.periodoRelativo('mes', 0, 0);

const COLUNAS_AGENDAMENTO = () => [c.coluna('data_agendada'), c.coluna('hora_inicial'), c.coluna('situacao'), c.coluna('profissional'), c.coluna('unidade_realizadora')];

function respostaSimulada(pedidoOriginal: string, correcao: boolean): RespostaIa | Promise<RespostaIa> {
  const p = normalizar(pedidoOriginal);
  if (/erro do provedor|provedor fora/.test(p)) throw new LlmUnavailableError('Provedor de IA simulado fora do ar.', true);
  if (p.includes('simular recusa')) throw new LlmRefusalError(null, null);
  if (p.includes('simular demora')) {
    return new Promise((resolver) => {
      const t = setTimeout(() => resolver(c.resposta({ situacao: 'fora_do_escopo', motivo: 'Resposta atrasada do modelo simulado.' })), 100_000);
      t.unref?.();
    });
  }
  const cpf = /\[CPF_\d{1,3}\]/.exec(pedidoOriginal)?.[0];
  if (cpf) {
    return c.resposta({
      situacao: 'montado',
      titulo: 'Agendamentos do paciente pelo CPF',
      explicacao: 'Agendamentos dos últimos 12 meses do paciente com o CPF informado, em ordem de data.',
      especificacao: c.especificacao('agendamentos', {
        modo: 'analitico',
        colunas: COLUNAS_AGENDAMENTO(),
        filtros: [c.filtro('paciente_cpf', 'igual', [cpf])],
        periodo: c.periodoRelativo('mes', -11, 0),
        subtotais: false,
        ordenacao: [c.ordenacao('data_agendada'), c.ordenacao('hora_inicial')],
      }),
    });
  }
  if (/\b(dra?\.|doutora?)\s+\S/.test(p)) {
    return c.resposta({
      situacao: 'montado',
      titulo: 'Agendamentos do mês',
      explicacao: 'Agendamentos deste mês. Falta escolher no filtro Profissional quem foi citado no pedido.',
      pendencias: [{ campo: 'profissional', mensagem: 'Escolha a pessoa citada no pedido no filtro Profissional (a IA não recebe a lista de profissionais).' }],
      especificacao: c.especificacao('agendamentos', { modo: 'analitico', colunas: COLUNAS_AGENDAMENTO(), periodo: esteMes(), subtotais: false, ordenacao: [c.ordenacao('data_agendada'), c.ordenacao('hora_inicial')] }),
    });
  }
  if (p.includes('agendamentos') && p.includes('mes passado') && p.includes('profissional')) {
    return c.resposta({
      situacao: 'montado',
      titulo: 'Agendamentos do mês passado por profissional',
      explicacao: 'Agendamentos do mês passado por profissional, com as faltas lançadas e o percentual de faltas.',
      especificacao: c.especificacao('agendamentos', {
        periodo: c.periodoRelativo('mes', -1, -1),
        agrupamentos: [c.agrupamento('profissional')],
        totalizadores: [
          c.totalizador('agendamentos', { rotulo: 'Agendamentos' }),
          c.totalizador('faltas', { condicoes: [c.filtro('nao_compareceu', 'igual', ['true'])], rotulo: 'Faltas' }),
          c.totalizador('percentual_faltas', { funcao: 'derivado', operacao: 'percentual', operandos: ['faltas', 'agendamentos'], rotulo: '% de faltas', casasDecimais: 1 }),
        ],
        ordenacao: [c.ordenacao('profissional')],
      }),
    });
  }
  if (p.includes('falta') && p.includes('profissional')) {
    return c.resposta({
      situacao: 'montado',
      titulo: 'Faltas por profissional neste mês',
      explicacao: 'Faltas lançadas neste mês por profissional, das mais para as menos.',
      especificacao: c.especificacao('agendamentos', {
        filtros: [c.filtro('nao_compareceu', 'igual', ['true'])],
        periodo: esteMes(),
        agrupamentos: [c.agrupamento('profissional')],
        totalizadores: [c.totalizador('faltas', { rotulo: 'Faltas' })],
        ordenacao: [c.ordenacao('faltas', 'desc')],
      }),
    });
  }
  if (p.includes('encaminhamentos') && p.includes('destino') && p.includes('situacao')) {
    return c.resposta({
      situacao: 'montado',
      titulo: 'Encaminhamentos por destino e situação',
      explicacao: 'Encaminhamentos deste mês por destino e situação. Usei o mês atual, porque o pedido não diz o período.',
      especificacao: c.especificacao('referencias', {
        periodo: esteMes(),
        agrupamentos: [c.agrupamento('destino'), c.agrupamento('situacao')],
        totalizadores: [c.totalizador('encaminhamentos', { rotulo: 'Encaminhamentos' })],
      }),
    });
  }
  // No começo da palavra: "previsao" (do tempo) não é "revisao".
  if (/\b(revisao|preceptor)/.test(p)) {
    return c.resposta({
      situacao: 'montado',
      titulo: 'Atendimentos por revisão do preceptor',
      explicacao: 'Atendimentos com acadêmico neste mês, pela situação da revisão do preceptor. Usei o mês atual, porque o pedido não diz o período.',
      especificacao: c.especificacao('atendimentos', {
        filtros: [c.filtro('revisao_preceptor', 'diferente', ['SEM_ACADEMICO'])],
        periodo: esteMes(),
        agrupamentos: [c.agrupamento('revisao_preceptor')],
        totalizadores: [c.totalizador('atendimentos', { rotulo: 'Atendimentos' })],
      }),
    });
  }
  if (/cotas|vagas/.test(p) && p.includes('unidade')) {
    // A primeira resposta soma um campo que não existe; a correção (com os erros da validação) usa os certos.
    return c.resposta({
      situacao: 'montado',
      titulo: 'Cotas por unidade neste mês',
      explicacao: 'Cotas, utilizadas e restante de cada unidade neste mês.',
      especificacao: c.especificacao('vagas', {
        periodo: esteMes(),
        agrupamentos: [c.agrupamento('unidade')],
        totalizadores: correcao
          ? [
              c.totalizador('total_cotas', { funcao: 'soma', campo: 'cotas', rotulo: 'Cotas' }),
              c.totalizador('total_utilizadas', { funcao: 'soma', campo: 'utilizadas', rotulo: 'Utilizadas' }),
              c.totalizador('total_restante', { funcao: 'soma', campo: 'restante', rotulo: 'Restante' }),
            ]
          : [c.totalizador('total_cotas', { funcao: 'soma', campo: 'cotas_totais', rotulo: 'Cotas' })],
      }),
    });
  }
  if (/^\s*(quero|preciso de|gere|faca|me (de|mostre|mostra))?\s*(um|o)?\s*(relatorio|dados)\s*[.!]?\s*$/.test(p)) {
    return c.resposta({ situacao: 'esclarecer', motivo: 'Quais dados você quer ver (agendamentos, atendimentos, encaminhamentos, vagas ou pessoas) e de qual período?' });
  }
  return c.resposta({
    situacao: 'fora_do_escopo',
    motivo: 'Este é o modelo simulado (sem provedor de IA): ele só monta os pedidos de exemplo, como "agendamentos do mês passado por profissional, com as faltas".',
  });
}

/**
 * Cliente roteirizado para a IA de relatórios: responde pelo pedido mascarado da mensagem (PEDIDOS_SIMULADOS_IA). As
 * respostas passam pelo esquema da resposta, como as do modelo de verdade; o modelo informado é "fake".
 */
export function clienteSimuladoRelatoriosIa(): FakeLlmClient {
  return new FakeLlmClient((request) => {
    const conteudo = typeof request.content === 'string' ? request.content : '';
    return respostaSimulada(pedidoDaMensagem(conteudo), conteudo.includes(MARCA_CORRECAO_IA));
  });
}
