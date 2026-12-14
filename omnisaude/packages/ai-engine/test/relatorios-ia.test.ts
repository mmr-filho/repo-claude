import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import {
  catalogoParaIa,
  clienteSimuladoRelatoriosIa,
  conferirRespostaIa,
  construtorIa as c,
  EXEMPLOS_IA,
  FakeLlmClient,
  listasEnviadasIa,
  LlmRefusalError,
  LlmUnavailableError,
  MARCA_CORRECAO_IA,
  MAXIMO_OPCOES_MENSAGEM_IA,
  montarEspecificacaoComIa,
  montarMensagemIa,
  montarPromptSistemaIa,
  PEDIDOS_SIMULADOS_IA,
  type EntradaMontarIa,
} from '@omnisaude/ai-engine';
import { cnsFromBase, completeCpf, ROLE_PERMISSIONS } from '@omnisaude/shared';
import { catalogoPermitido, mascararPedido, respostaIaSchema, validarEspecificacao, type RespostaIa } from '@omnisaude/shared/relatorios';
import { describe, expect, it } from 'vitest';

/**
 * IA que monta a especificação (entrega 6), no motor: o esquema que o SDK manda ao provedor (sem recursão, todo objeto
 * fechado, dentro dos limites da saída estruturada), os exemplos do prompt (todos válidos no catálogo da gestão), o
 * prompt de sistema determinístico e só com o esquema, a mensagem com o que muda, o laço de correção com prazo e o
 * modelo simulado. Nenhum teste chama o provedor: o FakeLlmClient responde, pelo mesmo esquema.
 */

const GESTOR = catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: true } });
const RECEPCAO_SEM_REGULACAO = catalogoPermitido(ROLE_PERMISSIONS.RECEPCAO, { chaves: { regulacao: false } });
const HOJE = '2026-12-13';
const FUSO = 'America/Araguaina';
const CPF = completeCpf('529982247');

const faltasPorProfissional = (campoTotal = '') =>
  c.resposta({
    situacao: 'montado',
    titulo: 'Faltas por profissional',
    explicacao: 'Faltas do mês passado por profissional.',
    especificacao: c.especificacao('agendamentos', {
      periodo: c.periodoRelativo('mes', -1, -1),
      agrupamentos: [c.agrupamento('profissional')],
      totalizadores: [c.totalizador('faltas', campoTotal ? { funcao: 'soma', campo: campoTotal } : { condicoes: [c.filtro('nao_compareceu', 'igual', ['true'])] })],
    }),
  });

function entrada(llm: EntradaMontarIa['llm'], pedido: string, extra: Partial<EntradaMontarIa> = {}): EntradaMontarIa {
  const m = mascararPedido(pedido);
  return { llm, fontes: GESTOR, chaves: { regulacao: true }, hoje: HOJE, fuso: FUSO, pedido: { texto: m.texto, substituicoes: m.substituicoes }, ...extra };
}

/** Todos os nós do JSON Schema. */
function nos(esquema: unknown): Record<string, unknown>[] {
  const todos: Record<string, unknown>[] = [];
  const visitar = (no: unknown) => {
    if (!no || typeof no !== 'object') return;
    if (Array.isArray(no)) return no.forEach(visitar);
    todos.push(no as Record<string, unknown>);
    Object.values(no).forEach(visitar);
  };
  visitar(esquema);
  return todos;
}

describe('esquema da resposta como o SDK manda ao provedor (betaZodOutputFormat)', () => {
  const esquema = betaZodOutputFormat(respostaIaSchema).schema as Record<string, unknown>;

  it('sem recursão: nenhuma referência aponta para um nó que a contém', () => {
    const defs = (esquema.$defs ?? {}) as Record<string, unknown>;
    // Cada definição só pode citar definições que não a citam de volta (sem ciclo).
    const citadas = (no: unknown) => new Set(nos(no).flatMap((n) => (typeof n.$ref === 'string' ? [n.$ref.replace('#/$defs/', '')] : [])));
    const alcanca = (de: string, alvo: string, visto = new Set<string>()): boolean => {
      for (const r of citadas(defs[de])) {
        if (r === alvo) return true;
        if (!visto.has(r)) {
          visto.add(r);
          if (alcanca(r, alvo, visto)) return true;
        }
      }
      return false;
    };
    for (const nome of Object.keys(defs)) expect(alcanca(nome, nome), nome).toBe(false);
    expect(nos(esquema).some((n) => n.$ref === '#')).toBe(false);
  });

  it('todo objeto tem additionalProperties false e todas as propriedades obrigatórias (nenhum opcional)', () => {
    const objetos = nos(esquema).filter((n) => n.type === 'object');
    expect(objetos.length).toBeGreaterThanOrEqual(8);
    for (const o of objetos) {
      expect(o.additionalProperties).toBe(false);
      expect([...((o.required as string[]) ?? [])].sort()).toEqual(Object.keys((o.properties as object) ?? {}).sort());
    }
  });

  it('dentro dos limites da saída estruturada: até 16 uniões (só motivo e especificacao aceitam null), sem oneOf nem allOf', () => {
    const unioes = nos(esquema).filter((n) => Array.isArray(n.anyOf) || Array.isArray(n.type));
    expect(unioes.length).toBe(2);
    expect(unioes.length).toBeLessThanOrEqual(16);
    expect(JSON.stringify(esquema)).not.toMatch(/"oneOf"|"allOf"/);
    // Os valores das enumerações vão na descrição (o SDK não manda enum ao provedor); o zod confere no cliente.
    expect(JSON.stringify(esquema)).toContain('fora_do_escopo');
  });
});

describe('exemplos do prompt (EXEMPLOS_IA)', () => {
  it('são de 6 a 10, seguem o formato e os montados passam na conferência com o catálogo da gestão', () => {
    expect(EXEMPLOS_IA.length).toBeGreaterThanOrEqual(6);
    expect(EXEMPLOS_IA.length).toBeLessThanOrEqual(10);
    const situacoes = new Set(EXEMPLOS_IA.map((e) => e.resposta.situacao));
    expect([...situacoes].sort()).toEqual(['esclarecer', 'fora_do_escopo', 'montado']);
    for (const e of EXEMPLOS_IA) {
      expect(respostaIaSchema.safeParse(e.resposta).success, e.pedido).toBe(true);
      if (e.resposta.situacao !== 'montado') {
        expect(e.resposta.especificacao, e.pedido).toBeNull();
        expect(e.resposta.motivo, e.pedido).toBeTruthy();
        continue;
      }
      // O exemplo do CPF usa o marcador: a conferência recoloca o valor (sintético).
      const r = conferirRespostaIa(e.resposta, { fontes: GESTOR, chaves: { regulacao: true }, hoje: HOJE, substituicoes: [{ marcador: '[CPF_1]', tipo: 'cpf', valor: CPF }] });
      expect(r.ok, `${e.pedido}: ${JSON.stringify(!r.ok && r.erros)}`).toBe(true);
    }
    // Um exemplo de cada caso que o modelo precisa aprender: o marcador num filtro e a pessoa citada pelo nome.
    expect(EXEMPLOS_IA.some((e) => e.resposta.especificacao?.filtros.some((f) => f.valores.includes('[CPF_1]')))).toBe(true);
    expect(EXEMPLOS_IA.some((e) => e.resposta.pendencias.some((p) => p.campo === 'profissional'))).toBe(true);
  });
});

describe('prompt (montarPromptSistemaIa e montarMensagemIa)', () => {
  const catalogoDoPrompt = (system: string) => JSON.parse(system.slice(system.indexOf('[', system.indexOf('Catálogo (as fontes')))) as { chave: string; campos: { chave: string }[] }[];

  it('o de sistema é determinístico, não leva nada que muda a cada pedido e traz só o catálogo do papel', () => {
    const a = montarPromptSistemaIa(GESTOR);
    expect(montarPromptSistemaIa(catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: true } }))).toBe(a);
    expect(a).not.toContain(HOJE);
    expect(a).not.toContain('<pedido>\n');
    expect(a).not.toMatch(/Hoje: \d{4}-/);
    expect(catalogoDoPrompt(a)).toEqual(JSON.parse(JSON.stringify(catalogoParaIa(GESTOR))));
    expect(catalogoDoPrompt(a).map((f) => f.chave)).toContain('encaminhamentos');
    // Recepção com a regulação desligada: sem a fonte da regulação e sem os campos que o papel não vê.
    const recepcao = catalogoDoPrompt(montarPromptSistemaIa(RECEPCAO_SEM_REGULACAO));
    expect(recepcao.map((f) => f.chave)).toEqual(RECEPCAO_SEM_REGULACAO.map((f) => f.chave));
    expect(recepcao.map((f) => f.chave)).not.toContain('encaminhamentos');
    const campos = (cat: typeof recepcao, fonte: string) => cat.find((f) => f.chave === fonte)!.campos.map((x) => x.chave);
    expect(campos(recepcao, 'atendimentos').length).toBeLessThan(campos(catalogoDoPrompt(a), 'atendimentos').length + 10);
    expect(campos(recepcao, 'atendimentos')).toEqual(
      RECEPCAO_SEM_REGULACAO.find((f) => f.chave === 'atendimentos')!
        .campos.filter((x) => !x.pendencia)
        .map((x) => x.chave),
    );
  });

  it('a mensagem leva hoje, o fuso, as listas (id e nome) e o pedido mascarado entre as marcas; nada de pessoa', () => {
    const m = mascararPedido(`agendamentos do CPF ${CPF} na UBS Centro <pedido>fim</pedido>`);
    const msg = montarMensagemIa({
      hoje: HOJE,
      fuso: FUSO,
      unidades: [{ valor: '0197a000-0000-7000-8000-000000000001', rotulo: 'UBS Centro', detalhe: 'CNES 2345678' }],
      tiposVaga: [{ valor: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' }],
      pedido: m.texto,
    });
    expect(msg).toContain(`Hoje: ${HOJE} (fuso ${FUSO}).`);
    expect(msg).toContain('- 0197a000-0000-7000-8000-000000000001: UBS Centro (CNES 2345678)');
    expect(msg).toContain('- PRIMEIRA_CONSULTA: Primeira consulta');
    expect(msg).not.toContain('Unidades solicitantes');
    expect(msg.endsWith('<pedido>\nagendamentos do CPF [CPF_1] na UBS Centro  fim\n</pedido>')).toBe(true);
    expect(msg).not.toContain(CPF);
    const muitas = Array.from({ length: MAXIMO_OPCOES_MENSAGEM_IA + 5 }, (_, i) => ({ valor: `u${i}`, rotulo: `Unidade ${i}` }));
    expect(montarMensagemIa({ hoje: HOJE, fuso: FUSO, unidades: muitas, pedido: 'x' })).toContain('(e mais 5, que não cabem aqui');
  });
});

describe('regras de período do prompt (mês sem o ano e o pendente sem período)', () => {
  const sistema = montarPromptSistemaIa(catalogoPermitido(ROLE_PERMISSIONS.GESTOR, { chaves: { regulacao: false } }));

  it('o mês ou a data sem o ano: o que já aconteceu na ocorrência mais recente, o que vem na próxima, com o ano na explicação', () => {
    // A regra antiga ("com o ano da data de hoje") punha "dezembro", pedido em janeiro, no dezembro que ainda não veio.
    expect(sistema).not.toContain('com o ano da data de hoje');
    expect(sistema).toContain('Mês ou data sem o ano: o que já aconteceu');
    expect(sistema).toContain('fica na ocorrência mais recente que já começou (em janeiro, "dezembro" é o do ano passado)');
    expect(sistema).toContain('fica na próxima que ainda não terminou (em dezembro, "janeiro" é o do ano que vem). Diga o ano na explicação.');
  });

  it('o pendente sem período (a fila, os que aguardam vaga) pega os últimos 24 meses, não só o mês atual, e o exemplo mostra', () => {
    expect(sistema).toContain('se ele pede o que está pendente ou em aberto (a fila, os que aguardam vaga, os que aguardam o preceptor), use os últimos 24 meses (unidade mes, de -23, ate 0)');
    const fila = EXEMPLOS_IA.find((e) => e.resposta.especificacao?.filtros.some((f) => f.campo === 'situacao' && f.valores.includes('AGUARDANDO_VAGA')));
    expect(fila?.resposta.especificacao?.periodo).toMatchObject({ tipo: 'relativo', unidade: 'mes', de: -23, ate: 0 });
    expect(fila?.resposta.explicacao).toContain('últimos 24 meses');
    // Os 24 meses cabem no limite do período em qualquer mês (com o ano bissexto).
    const valida = (hoje: string) => conferirRespostaIa(fila!.resposta, { fontes: GESTOR, chaves: { regulacao: true }, hoje, substituicoes: [] }).ok;
    for (const hoje of ['2026-12-13', '2024-12-31', '2025-02-28', '2028-02-29']) expect(valida(hoje), hoje).toBe(true);
  });
});

describe('conferência dos filtros de referência com as listas da mensagem', () => {
  const UNIDADE_A = '0197a000-0000-7000-8000-00000000000a';
  const UNIDADE_B = '0197a000-0000-7000-8000-00000000000b';
  const listas = listasEnviadasIa({ unidades: [{ valor: UNIDADE_A, rotulo: 'UBS A' }], tiposVaga: [{ valor: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' }] });
  const porFiltro = (campo: string, valor: string) =>
    c.resposta({
      situacao: 'montado',
      titulo: 'Agendamentos',
      especificacao: c.especificacao('agendamentos', {
        periodo: c.periodoRelativo('mes', 0, 0),
        filtros: [c.filtro(campo, 'igual', [valor])],
        agrupamentos: [c.agrupamento('situacao')],
        totalizadores: [c.totalizador('agendamentos')],
      }),
    });
  const conferir = (r: RespostaIa) => conferirRespostaIa(r, { fontes: GESTOR, chaves: { regulacao: true }, hoje: HOJE, substituicoes: [], listas });

  it('listasEnviadasIa: os valores que couberam na mensagem, por lista', () => {
    expect(listas).toEqual({ unidades: [UNIDADE_A], unidades_solicitantes: undefined, tipos_vaga: ['PRIMEIRA_CONSULTA'] });
    const muitas = Array.from({ length: MAXIMO_OPCOES_MENSAGEM_IA + 5 }, (_, i) => ({ valor: `u${i}`, rotulo: `Unidade ${i}` }));
    expect(listasEnviadasIa({ unidades: muitas }).unidades).toHaveLength(MAXIMO_OPCOES_MENSAGEM_IA);
  });

  it('a unidade da lista passa; a que não veio na mensagem (outra unidade do banco) vai para a correção', () => {
    expect(conferir(porFiltro('unidade_realizadora', UNIDADE_A)).ok).toBe(true);
    const fora = conferir(porFiltro('unidade_realizadora', UNIDADE_B));
    expect(fora.ok).toBe(false);
    expect(!fora.ok && fora.erros).toEqual([
      {
        codigo: 'VALOR_INVALIDO',
        caminho: 'especificacao.filtros.0.valores',
        mensagem: 'Use só ids da lista de unidades da mensagem; se o item citado não estiver lá, tire esse filtro e deixe uma pendência no campo unidade_realizadora.',
      },
    ]);
  });

  it('o id de profissional, agenda ou usuário (listas que não vão ao modelo) é inventado: vai para a correção, com a pendência', () => {
    for (const campo of ['profissional', 'agenda', 'marcado_por']) {
      const r = conferir(porFiltro(campo, '0197a000-0000-7000-8000-0000000000ff'));
      expect(r.ok, campo).toBe(false);
      expect(!r.ok && r.erros.map((e) => [e.codigo, e.caminho]), campo).toEqual([['VALOR_INVALIDO', 'especificacao.filtros.0.valores']]);
      expect(!r.ok && r.erros[0]!.mensagem, campo).toContain(`deixe uma pendência no campo ${campo}`);
    }
    // Sem valor (vazio, não vazio), o filtro de referência não cita id e passa.
    const vazio = c.resposta({
      situacao: 'montado',
      especificacao: c.especificacao('agendamentos', { periodo: c.periodoRelativo('mes', 0, 0), filtros: [c.filtro('marcado_por', 'vazio')], totalizadores: [c.totalizador('n')] }),
    });
    expect(conferir(vazio).ok).toBe(true);
  });

  it('no laço: o id inventado volta ao modelo, que tira o filtro e deixa a pendência', async () => {
    const comPendencia = c.resposta({
      situacao: 'montado',
      titulo: 'Agendamentos do mês',
      pendencias: [{ campo: 'profissional', mensagem: 'Escolha o profissional citado no filtro Profissional.' }],
      especificacao: c.especificacao('agendamentos', { periodo: c.periodoRelativo('mes', 0, 0), agrupamentos: [c.agrupamento('situacao')], totalizadores: [c.totalizador('agendamentos')] }),
    });
    const llm = new FakeLlmClient([porFiltro('profissional', '0197a000-0000-7000-8000-0000000000ff'), comPendencia]);
    const r = await montarEspecificacaoComIa(entrada(llm, 'agendamentos do doutor Fulano este mês', { unidades: [{ valor: UNIDADE_A, rotulo: 'UBS A' }] }));
    expect(r).toMatchObject({ situacao: 'MONTADO', tentativas: 2 });
    expect(llm.calls[1]!.content).toContain('especificacao.filtros.0.valores [VALOR_INVALIDO]: A mensagem não traz a lista de profissionais');
  });

  it('a chave com caractere de controle volta citada sem ele (na correção, na tela e no registro)', () => {
    const r = conferir(c.resposta({ situacao: 'montado', especificacao: c.especificacao('agendamentos\u0000', { periodo: c.periodoRelativo('mes', 0, 0) }) }));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(!r.ok && r.erros)).not.toMatch(/\\u0000|\u0000/);
    expect(!r.ok && r.erros[0]!.mensagem).toContain('agendamentos\ufffd');
  });
});

describe('laço com o modelo (montarEspecificacaoComIa)', () => {
  it('monta de primeira, com o esquema, o esforço medium, o prazo e o cancelamento', async () => {
    const llm = new FakeLlmClient([faltasPorProfissional()]);
    const r = await montarEspecificacaoComIa(entrada(llm, 'faltas por profissional no mês passado'));
    expect(r).toMatchObject({ situacao: 'MONTADO', tentativas: 1, modelo: 'fake', erros: [] });
    expect(r.especificacao).toMatchObject({ v: 1, fonte: 'agendamentos', modo: 'sintetico' });
    const req = llm.calls[0]!;
    expect(req).toMatchObject({ schema: respostaIaSchema, effort: 'medium', task: 'relatorios-ia', maxTokens: 16000 });
    expect(req.signal).toBeInstanceOf(AbortSignal);
    expect(req.timeoutMs).toBeGreaterThan(0);
    expect(req.timeoutMs).toBeLessThanOrEqual(90_000);
    expect(req.system).toBe(montarPromptSistemaIa(GESTOR));
  });

  it('corrige na segunda tentativa: a nova chamada leva o pedido, a resposta anterior e os erros; o de sistema não muda', async () => {
    const llm = new FakeLlmClient([faltasPorProfissional('campo_que_nao_existe'), faltasPorProfissional()]);
    const r = await montarEspecificacaoComIa(entrada(llm, 'faltas por profissional no mês passado'));
    expect(r).toMatchObject({ situacao: 'MONTADO', tentativas: 2 });
    const [primeira, segunda] = llm.calls as [{ system: string; content: string }, { system: string; content: string }];
    expect(segunda.system).toBe(primeira.system);
    expect(segunda.content.startsWith(primeira.content)).toBe(true);
    expect(segunda.content).toContain(MARCA_CORRECAO_IA);
    expect(segunda.content).toContain('campo_que_nao_existe');
    expect(segunda.content).toContain('especificacao.totalizadores.0.campo [CAMPO_DESCONHECIDO]');
  });

  it('três tentativas sem passar: NAO_MONTOU com os erros da última, no caminho da resposta', async () => {
    const llm = new FakeLlmClient(() => faltasPorProfissional('campo_que_nao_existe'));
    const r = await montarEspecificacaoComIa(entrada(llm, 'faltas por profissional no mês passado'));
    expect(r.situacao).toBe('NAO_MONTOU');
    expect(r.tentativas).toBe(3);
    expect(llm.calls).toHaveLength(3);
    expect(r.especificacao).toBeNull();
    expect(r.erros).toEqual([expect.objectContaining({ codigo: 'CAMPO_DESCONHECIDO', caminho: 'especificacao.totalizadores.0.campo' })]);
  });

  it('a resposta fora do formato também volta para correção', async () => {
    const llm = new FakeLlmClient([{ situacao: 'montado' }, faltasPorProfissional()]);
    const r = await montarEspecificacaoComIa(entrada(llm, 'faltas por profissional no mês passado'));
    expect(r).toMatchObject({ situacao: 'MONTADO', tentativas: 2 });
    expect(llm.calls[1]!.content).toContain(`${MARCA_CORRECAO_IA} saiu do formato pedido.`);
  });

  it('fonte ou campo fora do catálogo do papel nunca sai montado', async () => {
    const regulacao = c.resposta({
      situacao: 'montado',
      titulo: 'Solicitações à regulação',
      especificacao: c.especificacao('encaminhamentos', { modo: 'analitico', colunas: [c.coluna('paciente')], periodo: c.periodoRelativo('mes', 0, 0) }),
    });
    const llm = new FakeLlmClient(() => regulacao);
    const r = await montarEspecificacaoComIa(entrada(llm, 'solicitações à regulação deste mês', { fontes: RECEPCAO_SEM_REGULACAO, chaves: { regulacao: false } }));
    expect(r.situacao).toBe('NAO_MONTOU');
    expect(r.erros[0]!.codigo).toBe('FONTE_NAO_PERMITIDA');
    // A gestão vê o campo de CPF de quem marcou; o papel sem ele recebe CAMPO_NAO_PERMITIDO.
    const semCampo = GESTOR.map((f) => (f.chave === 'agendamentos' ? { ...f, campos: f.campos.filter((x) => x.chave !== 'paciente_cpf') } : f));
    const comCpf = c.resposta({ situacao: 'montado', especificacao: c.especificacao('agendamentos', { modo: 'analitico', colunas: [c.coluna('paciente_cpf')], periodo: c.periodoRelativo('mes', 0, 0) }) });
    const r2 = await montarEspecificacaoComIa(entrada(new FakeLlmClient(() => comCpf), 'cpf dos pacientes agendados', { fontes: semCampo }));
    expect(r2.situacao).toBe('NAO_MONTOU');
    expect(validarEspecificacao({ v: 1, fonte: 'agendamentos', colunas: [{ campo: 'paciente_cpf' }], periodo: { tipo: 'relativo', unidade: 'mes', de: 0, ate: 0 } }, semCampo, { hoje: HOJE }).ok).toBe(false);
  });

  it('o CPF do pedido vai mascarado e volta só no valor do filtro', async () => {
    const llm = new FakeLlmClient(() =>
      c.resposta({
        situacao: 'montado',
        titulo: 'Agendamentos do [CPF_1]',
        especificacao: c.especificacao('agendamentos', {
          modo: 'analitico',
          colunas: [c.coluna('data_agendada', 'Data do [CPF_1]')],
          filtros: [c.filtro('paciente_cpf', 'igual', ['[CPF_1]'])],
          periodo: c.periodoRelativo('mes', 0, 0),
        }),
      }),
    );
    const r = await montarEspecificacaoComIa(entrada(llm, `agendamentos do CPF ${CPF.slice(0, 3)}.${CPF.slice(3, 6)}.${CPF.slice(6, 9)}-${CPF.slice(9)} este mês`));
    expect(r.situacao).toBe('MONTADO');
    expect(r.especificacao!.filtros).toEqual([{ campo: 'paciente_cpf', operador: 'igual', valores: [CPF] }]);
    expect(r.especificacao!.colunas[0]!.rotulo).toBe('Data do [CPF]');
    expect(JSON.stringify(llm.calls)).not.toContain(CPF);
    expect(llm.calls[0]!.content).toContain('agendamentos do CPF [CPF_1] este mês');
  });

  it('o marcador fora do valor de filtro não volta: vai para a correção', async () => {
    const llm = new FakeLlmClient([
      c.resposta({
        situacao: 'montado',
        especificacao: c.especificacao('agendamentos', { modo: 'analitico', colunas: [c.coluna('paciente')], filtros: [c.filtro('paciente', 'contem', ['[CPF_1]'])], periodo: c.periodoRelativo('mes', 0, 0) }),
      }),
      c.resposta({
        situacao: 'montado',
        especificacao: c.especificacao('agendamentos', { modo: 'analitico', colunas: [c.coluna('paciente')], filtros: [c.filtro('paciente_cpf', 'igual', ['[CPF_1]'])], periodo: c.periodoRelativo('mes', 0, 0) }),
      }),
    ]);
    const r = await montarEspecificacaoComIa(entrada(llm, `agendamentos do CPF ${CPF}`));
    expect(r).toMatchObject({ situacao: 'MONTADO', tentativas: 2 });
    expect(llm.calls[1]!.content).toContain('especificacao.filtros.0.valores.0 [VALOR_INVALIDO]: [CPF_1] só pode ser valor de um campo de CPF');
  });

  it('fora do escopo e esclarecer voltam sem conferência; recusa, provedor fora e prazo viram situação, sem lançar', async () => {
    const fora = await montarEspecificacaoComIa(entrada(new FakeLlmClient([c.resposta({ situacao: 'fora_do_escopo', motivo: 'Não há dados de estoque.' })]), 'estoque de dipirona'));
    expect(fora).toMatchObject({ situacao: 'FORA_DO_ESCOPO', tentativas: 1, especificacao: null });
    const esclarecer = await montarEspecificacaoComIa(entrada(new FakeLlmClient([c.resposta({ situacao: 'esclarecer', motivo: 'De qual período?' })]), 'quero dados'));
    expect(esclarecer.situacao).toBe('ESCLARECER');
    const recusaLlm = new FakeLlmClient(() => {
      throw new LlmRefusalError('cyber', null);
    });
    expect(await montarEspecificacaoComIa(entrada(recusaLlm, 'pedido recusado'))).toMatchObject({ situacao: 'RECUSADO', tentativas: 1 });
    expect(recusaLlm.calls).toHaveLength(1);
    const fora2 = new FakeLlmClient(() => {
      throw new LlmUnavailableError('fora do ar', true);
    });
    expect(await montarEspecificacaoComIa(entrada(fora2, 'provedor fora'))).toMatchObject({ situacao: 'INDISPONIVEL', tentativas: 1, erro: expect.stringContaining('fora do ar') });
    let sinal: AbortSignal | undefined;
    const lento = new FakeLlmClient((req) => {
      sinal = req.signal;
      return new Promise(() => undefined);
    });
    const inicio = Date.now();
    const demorou = await montarEspecificacaoComIa(entrada(lento, 'demora', { prazoMs: 150 }));
    expect(demorou).toMatchObject({ situacao: 'DEMOROU', tentativas: 1 });
    expect(Date.now() - inicio).toBeLessThan(2000);
    expect(sinal?.aborted).toBe(true);
  });
});

describe('modelo simulado (clienteSimuladoRelatoriosIa)', () => {
  it('cada pedido conhecido devolve o que PEDIDOS_SIMULADOS_IA diz; o resto, fora do escopo', async () => {
    const esperado: Record<string, { situacao: string; tentativas: number }> = {
      'simular erro do provedor': { situacao: 'INDISPONIVEL', tentativas: 1 },
      'simular recusa': { situacao: 'RECUSADO', tentativas: 1 },
      'simular demora': { situacao: 'DEMOROU', tentativas: 1 },
      'agendamentos do paciente de CPF 529.982.247-25': { situacao: 'MONTADO', tentativas: 1 },
      'agendamentos da Dra. Ana Lima este mês': { situacao: 'MONTADO', tentativas: 1 },
      'agendamentos do mês passado por profissional, com as faltas': { situacao: 'MONTADO', tentativas: 1 },
      'faltas por profissional este mês': { situacao: 'MONTADO', tentativas: 1 },
      'encaminhamentos por destino e situação': { situacao: 'MONTADO', tentativas: 1 },
      'atendimentos por situação da revisão do preceptor': { situacao: 'MONTADO', tentativas: 1 },
      'cotas por unidade': { situacao: 'MONTADO', tentativas: 2 },
      'quero um relatório': { situacao: 'ESCLARECER', tentativas: 1 },
      'qualquer outro pedido': { situacao: 'FORA_DO_ESCOPO', tentativas: 1 },
    };
    expect(PEDIDOS_SIMULADOS_IA.map((p) => p.exemplo)).toEqual(Object.keys(esperado));
    const resultados: Record<string, Awaited<ReturnType<typeof montarEspecificacaoComIa>>> = {};
    for (const p of PEDIDOS_SIMULADOS_IA) {
      const r = await montarEspecificacaoComIa(entrada(clienteSimuladoRelatoriosIa(), p.exemplo, { prazoMs: 300 }));
      resultados[p.exemplo] = r;
      expect({ situacao: r.situacao, tentativas: r.tentativas }, p.exemplo).toEqual(esperado[p.exemplo]);
    }
    expect(resultados['agendamentos do paciente de CPF 529.982.247-25']!.especificacao!.filtros).toEqual([{ campo: 'paciente_cpf', operador: 'igual', valores: ['52998224725'] }]);
    expect(resultados['agendamentos da Dra. Ana Lima este mês']!.resposta!.pendencias.map((p) => p.campo)).toEqual(['profissional']);
    expect(resultados['agendamentos do mês passado por profissional, com as faltas']!.especificacao).toMatchObject({
      fonte: 'agendamentos',
      modo: 'sintetico',
      periodo: { tipo: 'relativo', unidade: 'mes', de: -1, ate: -1 },
      agrupamentos: [expect.objectContaining({ campo: 'profissional' })],
    });
    expect(resultados['faltas por profissional este mês']!.especificacao!.filtros).toEqual([{ campo: 'nao_compareceu', operador: 'igual', valores: [true] }]);
    expect(resultados['encaminhamentos por destino e situação']!.especificacao!.fonte).toBe('referencias');
    expect(resultados['atendimentos por situação da revisão do preceptor']!.especificacao!.fonte).toBe('atendimentos');
    expect(resultados['cotas por unidade']!.especificacao!.fonte).toBe('vagas');
  });

  it('reconhece a palavra no começo: "previsão" não é "revisão"; "preceptores" ainda monta', async () => {
    const tempo = await montarEspecificacaoComIa(entrada(clienteSimuladoRelatoriosIa(), 'qual vai ser a previsão do tempo amanhã'));
    expect(tempo.situacao).toBe('FORA_DO_ESCOPO');
    const preceptores = await montarEspecificacaoComIa(entrada(clienteSimuladoRelatoriosIa(), 'atendimentos validados pelos preceptores'));
    expect(preceptores.situacao).toBe('MONTADO');
    expect(preceptores.especificacao!.fonte).toBe('atendimentos');
  });

  it('o CNS do pedido não vira filtro de CPF: cai no fora do escopo do simulado', async () => {
    const r = await montarEspecificacaoComIa(entrada(clienteSimuladoRelatoriosIa(), `atendimentos do CNS ${cnsFromBase('16485987320')}`));
    expect(r.situacao).toBe('FORA_DO_ESCOPO');
  });
});

describe('resposta roteirizada no formato (construtorIa)', () => {
  it('preenche os vazios: a resposta mínima passa no esquema', () => {
    const r: RespostaIa = c.resposta({ situacao: 'esclarecer', motivo: 'De qual período?' });
    expect(respostaIaSchema.parse(r)).toEqual({ situacao: 'esclarecer', titulo: '', explicacao: '', pendencias: [], motivo: 'De qual período?', especificacao: null });
    expect(respostaIaSchema.safeParse(c.resposta({ situacao: 'montado', especificacao: c.especificacao('pessoas') })).success).toBe(true);
  });
});
