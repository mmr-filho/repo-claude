import {
  ESPECIALIDADE_POR_CODIGO,
  LIMITE_CHEGADAS_POR_LOTE,
  PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS,
  SITUACOES_EXIBIDAS_ENCAMINHAMENTO,
  somarDias,
  type AcoesDoAtendimento,
  type DestinoDto,
  type DetalheEncaminhamento,
  type EventoDoEncaminhamento,
  type ItemEncaminhamento,
  type LinhaDoDia,
  type ResultadoChegadaEmLote,
  type SituacaoNoDia,
  type VagaLivre,
} from '@omnisaude/shared';
import { describe, expect, it } from 'vitest';
import {
  CONFIRMAR_A_PARTIR_DE,
  acoesDoAberto,
  agendasDoFiltro,
  alvoDoFoco,
  alternarSelecao,
  anuncioDoDia,
  atalhoDoDia,
  avisosDoFechamento,
  consequenciasDeDesfazer,
  consultaDaPrevia,
  consultaDoDia,
  consultaDosAbertos,
  contagemDoChip,
  diaVirou,
  erroDoDia,
  estadoDaCaixaGeral,
  filtroInicial,
  idsQuePodemChegar,
  idsRecusados,
  itensDoResultado,
  linhasDoResumo,
  linhasVisiveis,
  marcarTodosVisiveis,
  mensagemDaChegada,
  mensagemDoFechamento,
  numerosDaPrevia,
  pedidoDoLote,
  perguntaDoLote,
  precisaConfirmar,
  primeiroDia,
  profissionaisDoDia,
  quandoFechou,
  resumoDoLote,
  rotuloDoFechamento,
  rotuloDoLote,
  selecaoQueVale,
  selecionarAChegar,
  textoDoFechado,
} from '../src/components/gerar-atendimentos/regras';
import {
  ORDEM_DAS_PRIORIDADES,
  ORDEM_DAS_SITUACOES,
  TOM_DA_SITUACAO,
  acompanhamentoVazio,
  acoesDoDetalhe,
  agendasAtivasDoDestino,
  alteracaoDoDestino,
  anuncioDaLista,
  arquivoDaGuia,
  atalhoDaLista,
  autoriaDoEvento,
  avisoDoDetalhe,
  cidParaEncaminhar,
  caminhoDaGuia,
  camposDoAcompanhamento,
  consequenciasDeDesativar,
  consequenciasDoCancelamento,
  consultaDaLista,
  consultaDasVagas,
  consultaDoAtendimento,
  contagemDaSituacao,
  contagemDoCatalogo,
  corpoDoAcompanhamento,
  corpoDoAgendar,
  corpoDoEncaminhamento,
  destinoVazio,
  emissaoDoDetalhe,
  encaminhamentoVazio,
  entradaDoDestino,
  errosDoAcompanhamento,
  errosDoCancelamento,
  errosDoDestino,
  errosDoEncaminhar,
  errosDoPeriodo,
  escolherProtocolo,
  filtrarDestinos,
  filtroInicialDaLista,
  filtroInicialDoCatalogo,
  filtrosLigados,
  formularioDoDestino,
  gruposDeDestinos,
  historicoEmOrdem,
  juntarDestinos,
  linhaDaMarcacao,
  linhaDoEvento,
  mensagemDaRecusaDaVaga,
  mensagemDoEncaminhado,
  mesmaVagaDoPedido,
  modoDoPedido,
  modosDaVaga,
  motivoSemEncaminhar,
  mudarNomeDoDestino,
  ocupacaoDoCbo,
  opcaoDoDestino,
  prioridadeDosCriterios,
  protocoloDoDestino,
  recusaDaVaga,
  resumoParaEncaminhar,
  textoDoEncaminhar,
  textoDoVazio,
  tituloDoDetalhe,
  trocarDestino,
  trocarVia,
  vagaDoPedido,
  type EncaminharForm,
  type FiltroDaLista,
} from '../src/components/encaminhamentos/regras';

/*
 * Fase 1, entrega 3, etapa TELAS-FLUXOS: as regras puras das telas Gerar atendimentos (/atendimentos/gerar) e
 * Encaminhamentos (/encaminhamentos e a aba do atendimento): as consultas e os corpos dos pedidos, a validação enquanto
 * digita (a mesma conta da API, de @omnisaude/shared), os filtros, a seleção, os textos e os atalhos. Dados inventados
 * (o CNS tem os dígitos válidos).
 */

const FUSO = 'America/Sao_Paulo';
const HOJE = '2026-12-10';
const CNS = '712345678900000';

// ─── Gerar atendimentos ───────────────────────────────────────────────────────

const PROF_A = { id: 'p-a', nome: 'Dra. Clara Inventada', ativo: true };
const PROF_B = { id: 'p-b', nome: 'Dr. Bruno Fictício', ativo: true };

function linha(id: string, extra: { nome?: string; situacao?: SituacaoNoDia; chegada?: boolean; inicio?: string; prontuario?: string | null; atendimento?: number | null; prof?: typeof PROF_A } = {}): LinhaDoDia {
  const prof = extra.prof ?? PROF_A;
  return {
    agendamento: {
      id,
      codigo: Number(id.replace(/\D/g, '')) || 1,
      inicio: extra.inicio ?? '2026-12-10T10:00:00.000Z',
      rotulo: '07:00',
      ficha: null,
      encaixe: false,
      agenda: { id: `ag-${prof.id}`, codigo: prof === PROF_A ? 12 : 3, nome: prof === PROF_A ? 'Clínica médica' : 'Pediatria' },
      profissional: prof,
      tipo: { codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' },
      paciente: { id: `pac-${id}`, nome: extra.nome ?? 'Joana Fictícia', cns: CNS, nascimento: '1990-05-04', idade: 36, sexo: 'F', falecidoEm: null, codigoLegado: null, prontuario: extra.prontuario ?? null },
      situacao: 'AGENDADO',
      confirmadoEm: null,
      chegadaEm: null,
    },
    atendimento: extra.atendimento ? { id: `enc-${extra.atendimento}`, codigo: extra.atendimento, tipo: 'AMBULATORIAL', situacao: 'ABERTO', exibida: 'ABERTO', inicio: '2026-12-10T10:05:00.000Z' } : null,
    situacao: extra.situacao ?? 'AGENDADO',
    acoes: { chegada: extra.chegada ?? true, chegadaTardia: false, desfazerChegada: false },
  } as LinhaDoDia;
}

describe('Gerar atendimentos: o dia, a consulta e os filtros', () => {
  it('o dia: hoje e até 7 dias atrás (para fechar); o futuro e o mais antigo não buscam', () => {
    expect(filtroInicial(HOJE)).toEqual({ data: HOJE, agendaId: '', profissionalId: '', rapido: 'TODOS', texto: '' });
    expect(primeiroDia(HOJE)).toBe('2026-12-03');
    expect(erroDoDia(HOJE, HOJE)).toBeNull();
    expect(erroDoDia('2026-12-03', HOJE)).toBeNull();
    expect(erroDoDia('2026-12-02', HOJE)).toBe('Só os últimos 7 dias');
    expect(erroDoDia('2026-12-11', HOJE)).toBe('O dia ainda não chegou');
    expect(erroDoDia('', HOJE)).toBe('Informe o dia');
    expect(consultaDoDia({ data: '2026-12-11', agendaId: '', profissionalId: '' }, HOJE)).toBeNull();
    expect(consultaDoDia({ data: HOJE, agendaId: '', profissionalId: '' }, HOJE)).toBe('/atendimento/dia?data=2026-12-10');
    expect(consultaDoDia({ data: HOJE, agendaId: 'ag-1', profissionalId: 'p-a' }, HOJE)).toBe('/atendimento/dia?data=2026-12-10&agendaId=ag-1&profissionalId=p-a');
  });

  it('os filtros rápidos, a busca sem acento e por número, os profissionais e as agendas do filtro', () => {
    const linhas = [
      linha('a1', { nome: 'José Inventado', situacao: 'AGENDADO' }),
      linha('a2', { nome: 'Maria Exemplo', situacao: 'CHEGOU', chegada: false, atendimento: 4321, prof: PROF_B }),
      linha('a3', { nome: 'Joana Fictícia', situacao: 'FALTOU', chegada: false, prontuario: '000777' }),
      linha('a4', { nome: 'Ana Teste', situacao: 'CONFIRMADO' }),
    ];
    const ids = (ls: LinhaDoDia[]) => ls.map((l) => l.agendamento.id);
    expect(ids(linhasVisiveis(linhas, { rapido: 'A_CHEGAR', texto: '' }))).toEqual(['a1', 'a4']);
    expect(ids(linhasVisiveis(linhas, { rapido: 'PRESENTES', texto: '' }))).toEqual(['a2']);
    expect(ids(linhasVisiveis(linhas, { rapido: 'FALTAS', texto: '' }))).toEqual(['a3']);
    expect(ids(linhasVisiveis(linhas, { rapido: 'TODOS', texto: 'jose  inventado' }))).toEqual(['a1']);
    expect(ids(linhasVisiveis(linhas, { rapido: 'TODOS', texto: 'JOANA fic' }))).toEqual(['a3']);
    // Com números: o prontuário, o código do atendimento e o CNS.
    expect(ids(linhasVisiveis(linhas, { rapido: 'TODOS', texto: '000777' }))).toEqual(['a3']);
    expect(ids(linhasVisiveis(linhas, { rapido: 'TODOS', texto: '4321' }))).toEqual(['a2']);
    expect(ids(linhasVisiveis(linhas, { rapido: 'TODOS', texto: '712 3456 7890 0000' }))).toHaveLength(4);
    expect(profissionaisDoDia([{ profissional: PROF_A }, { profissional: PROF_B }, { profissional: PROF_A }])).toEqual([
      { id: 'p-b', nome: 'Dr. Bruno Fictício' },
      { id: 'p-a', nome: 'Dra. Clara Inventada' },
    ]);
    const agendas = [
      { id: 'x', codigo: 12, profissional: PROF_A },
      { id: 'y', codigo: 3, profissional: PROF_B },
      { id: 'z', codigo: 5, profissional: PROF_A },
    ];
    expect(agendasDoFiltro(agendas, '').map((a) => a.codigo)).toEqual([3, 5, 12]);
    expect(agendasDoFiltro(agendas, 'p-a').map((a) => a.codigo)).toEqual([5, 12]);
    expect(contagemDoChip(null, 'TODOS')).toBeNull();
    expect(contagemDoChip({ TODOS: 4 }, 'FALTAS')).toBe(0);
    expect(anuncioDoDia(2, 4)).toBe('2 agendados de 4.');
    expect(anuncioDoDia(1, 1)).toBe('1 agendado.');
    expect(anuncioDoDia(0, 0)).toBe('Nenhum agendado neste dia.');
  });
});

describe('Gerar atendimentos: a seleção e o lote', () => {
  const linhas = [linha('a1'), linha('a2', { chegada: false, situacao: 'CHEGOU' }), linha('a3'), linha('a4')];

  it('só quem pode chegar entra na seleção: todos, nenhum, os a chegar e o que vale depois de recarregar', () => {
    expect(idsQuePodemChegar(linhas)).toEqual(['a1', 'a3', 'a4']);
    const um = alternarSelecao(new Set(), 'a1');
    expect([...um]).toEqual(['a1']);
    expect([...alternarSelecao(um, 'a1')]).toEqual([]);
    expect(estadoDaCaixaGeral(um, linhas)).toBe('alguns');
    const todos = marcarTodosVisiveis(um, linhas);
    expect([...todos].sort()).toEqual(['a1', 'a3', 'a4']);
    expect(estadoDaCaixaGeral(todos, linhas)).toBe('todos');
    expect([...marcarTodosVisiveis(todos, linhas)]).toEqual([]);
    expect(estadoDaCaixaGeral(new Set(), linhas)).toBe('nenhum');
    expect([...selecionarAChegar(new Set(['x']), linhas)].sort()).toEqual(['a1', 'a3', 'a4', 'x']);
    // Quem chegou por outra tela (a3) sai da escolha ao recarregar.
    const depois = [linha('a1'), linha('a3', { chegada: false, situacao: 'CHEGOU' })];
    expect([...selecaoQueVale(new Set(['a1', 'a3']), depois)]).toEqual(['a1']);
  });

  it('o pedido vai na ordem do dia, sem repetir, até o limite; a partir de 10, confirma antes', () => {
    expect(pedidoDoLote(new Set(['a4', 'a1']), linhas)).toEqual({ corpo: { agendamentoIds: ['a1', 'a4'] }, erro: null });
    expect(pedidoDoLote(new Set(), linhas)).toEqual({ corpo: null, erro: 'Escolha ao menos um agendado' });
    const muitos = new Set(Array.from({ length: LIMITE_CHEGADAS_POR_LOTE + 1 }, (_, i) => `x${i}`));
    expect(pedidoDoLote(muitos, linhas).erro).toBe(`Até ${LIMITE_CHEGADAS_POR_LOTE} chegadas por vez`);
    expect(CONFIRMAR_A_PARTIR_DE).toBe(10);
    expect(precisaConfirmar(9)).toBe(false);
    expect(precisaConfirmar(10)).toBe(true);
    expect(rotuloDoLote(3)).toBe('Registrar chegada (3)');
    expect(perguntaDoLote(23)).toBe('Registrar a chegada de 23 pessoas? Cada uma abre um atendimento.');
    expect(perguntaDoLote(1)).toBe('Registrar a chegada de 1 pessoa? Ela abre um atendimento.');
  });

  it('o resultado de cada um: as recusas primeiro, o aberto que impede, os recusados continuam marcados e o dia que virou', () => {
    const r: ResultadoChegadaEmLote = {
      itens: [
        { agendamentoId: 'a1', resultado: 'REGISTRADA', atendimento: { id: 'e1', codigo: 101, tipo: 'AMBULATORIAL', situacao: 'ABERTO', exibida: 'ABERTO', inicio: '2026-12-10T10:01:00.000Z' }, erro: null },
        {
          agendamentoId: 'a3',
          resultado: 'RECUSADA',
          atendimento: { id: 'e9', codigo: 99, tipo: 'AMBULATORIAL', situacao: 'ABERTO', exibida: 'ABERTO', inicio: '2026-12-09T10:00:00.000Z' },
          erro: { codigo: 'ATENDIMENTO_ABERTO', mensagem: 'A pessoa já tem um atendimento aberto.' },
        },
        { agendamentoId: 'a4', resultado: 'JA_REGISTRADA', atendimento: { id: 'e2', codigo: 102, tipo: 'AMBULATORIAL', situacao: 'ABERTO', exibida: 'ABERTO', inicio: '2026-12-10T10:02:00.000Z' }, erro: null },
      ],
      registradas: 1,
      jaRegistradas: 1,
      recusadas: 1,
    };
    expect(resumoDoLote(r)).toBe('1 chegada registrada, 1 já tinha chegado e 1 não registrada.');
    expect(resumoDoLote({ registradas: 3, jaRegistradas: 0, recusadas: 0 })).toBe('3 chegadas registradas.');
    expect(resumoDoLote({ registradas: 0, jaRegistradas: 0, recusadas: 0 })).toBe('Nenhuma chegada registrada.');
    const itens = itensDoResultado(r, linhas, FUSO);
    expect(itens.map((i) => [i.agendamentoId, i.resultado, i.impede])).toEqual([
      ['a3', 'RECUSADA', true],
      ['a4', 'JA_REGISTRADA', false],
      ['a1', 'REGISTRADA', false],
    ]);
    expect(itens[0]).toMatchObject({ nome: 'Joana Fictícia', horario: '07:00', motivo: 'A pessoa já tem um atendimento aberto.', atendimento: { id: 'e9', codigo: 99 } });
    expect([...idsRecusados(r)]).toEqual(['a3']);
    expect(diaVirou(r)).toBe(false);
    expect(diaVirou({ itens: [{ agendamentoId: 'a1', resultado: 'RECUSADA', atendimento: null, erro: { codigo: 'CHEGADA_FORA_DO_DIA', mensagem: 'x' } }] })).toBe(true);
    expect(mensagemDaChegada(r.itens[0]!, 'Joana Fictícia')).toEqual({ tom: 'success', texto: 'Chegada de Joana Fictícia registrada (atendimento nº 101).' });
    expect(mensagemDaChegada(r.itens[1]!, 'Joana Fictícia')).toEqual({ tom: 'error', texto: 'Chegada de Joana Fictícia não registrada: A pessoa já tem um atendimento aberto. Atendimento aberto nº 99.' });
    expect(mensagemDaChegada(r.itens[2]!, 'Ana Teste').tom).toBe('info');
  });

  it('o foco depois das ações: o título do resultado depois do lote; a linha alterada (ou a lista) depois das ações da linha', () => {
    // O botão que disparou fica desabilitado ou some com a linha nova: sem isso, o foco ia para o começo da página.
    expect(alvoDoFoco({ alvo: 'resultado' }, { focoPerdido: false, botaoNaLinha: false })).toBe('resultado');
    expect(alvoDoFoco({ alvo: 'resultado' }, { focoPerdido: true, botaoNaLinha: true })).toBe('resultado');
    const linha = { alvo: 'linha' as const, agendamentoId: 'a1' };
    // A chegada vira Comprovante e Desfazer chegada: o foco vai para o primeiro botão que a linha ainda tem.
    expect(alvoDoFoco(linha, { focoPerdido: true, botaoNaLinha: true })).toBe('linha');
    // A linha saiu do filtro (A chegar): o título da lista.
    expect(alvoDoFoco(linha, { focoPerdido: true, botaoNaLinha: false })).toBe('lista');
    // Quem já pôs o foco em outro lugar (a busca, outro botão) fica onde está.
    expect(alvoDoFoco(linha, { focoPerdido: false, botaoNaLinha: true })).toBeNull();
  });

  it('desfazer a chegada diz o que acontece, sem o painel do atendimento', () => {
    const itens = consequenciasDeDesfazer(linha('a7', { atendimento: 4321 }));
    expect(itens[0]).toContain('atendimento nº 4321 é cancelado');
    expect(itens[1]).toContain('agendamento nº 7 volta para Agendado');
    expect(consequenciasDeDesfazer(linha('a7'))[0]).toContain('agendamento nº 7');
  });
});

describe('Gerar atendimentos: fechar o dia', () => {
  const previa = { faltasALancar: 3, aindaNoHorario: 2, abertosDoDia: 1, pendentesAnteriores: 1 };

  it('a prévia: os números com o tom, o botão, a confirmação clara e as consultas', () => {
    expect(numerosDaPrevia(previa).map((n) => [n.chave, n.valor, n.tom])).toEqual([
      ['faltasALancar', 3, 'warn'],
      ['aindaNoHorario', 2, 'default'],
      ['abertosDoDia', 1, 'warn'],
      ['pendentesAnteriores', 1, 'bad'],
    ]);
    expect(rotuloDoFechamento(3)).toBe('Lançar as 3 faltas e fechar o dia');
    expect(rotuloDoFechamento(1)).toBe('Lançar a falta e fechar o dia');
    expect(rotuloDoFechamento(0)).toBe('Fechar o dia');
    expect(avisosDoFechamento(previa)).toEqual([
      '3 agendados sem chegada viram falta.',
      '2 agendados ainda no horário ficam como está; fechar de novo depois lança o que faltar.',
      '2 atendimentos abertos ficam abertos e entram no resumo.',
      'Quem chegar depois, no mesmo dia, entra pela chegada tardia (a falta se desfaz com o motivo).',
    ]);
    expect(avisosDoFechamento({ faltasALancar: 0, aindaNoHorario: 0, abertosDoDia: 0, pendentesAnteriores: 0 })[0]).toBe('Nenhuma falta a lançar agora.');
    expect(consultaDaPrevia(HOJE)).toBe('/atendimento/dia/fechamento?data=2026-12-10');
    expect(consultaDosAbertos(HOJE, '')).toBe('/atendimento/lista?data=2026-12-10&abertos=true&semInternacao=true&situacao=ABERTO%2CTRIADO%2CEM_ATENDIMENTO&porPagina=100');
    expect(consultaDosAbertos(HOJE, ' 4321 ', 2)).toContain('&texto=4321&pagina=2');
  });

  it('o dia fechado: "Fechado às 18:02 por <nome>", as vezes, a mensagem e o resumo', () => {
    expect(quandoFechou('2026-12-10T21:02:00.000Z', HOJE, FUSO)).toBe('às 18:02');
    expect(quandoFechou('2026-12-11T11:10:00.000Z', HOJE, FUSO)).toBe('em 11/12 às 08:10');
    const fechamento = {
      data: HOJE,
      primeiroEm: '2026-12-10T21:02:00.000Z',
      primeiroPor: { id: 'u1', nome: 'Rita Recepção' },
      ultimoEm: '2026-12-10T22:30:00.000Z',
      ultimoPor: { id: 'u2', nome: 'Gil Gestor' },
      vezes: 1,
    };
    expect(textoDoFechado(fechamento, FUSO)).toBe('Fechado às 18:02 por Rita Recepção.');
    expect(textoDoFechado({ ...fechamento, vezes: 3 }, FUSO)).toBe('Fechado às 18:02 por Rita Recepção; fechado 3 vezes, a última às 19:30 por Gil Gestor.');
    expect(mensagemDoFechamento({ faltasLancadas: 0 })).toBe('Dia fechado. Nenhuma falta a lançar.');
    expect(mensagemDoFechamento({ faltasLancadas: 4 })).toBe('Dia fechado: 4 faltas lançadas.');
    const resumo = linhasDoResumo({
      agendados: 20,
      chegadas: 15,
      faltas: 5,
      faltasLancadas: 3,
      realizados: 12,
      aguardandoPreceptor: 1,
      encerradosSemRegistro: 1,
      cancelados: 1,
      evasoes: 0,
      deixadosAbertos: 1,
      pendentesAnteriores: 0,
    });
    expect(resumo.find((l) => l.rotulo === 'Faltas do dia')?.valor).toBe('5 (3 lançadas agora)');
    expect(resumo.map((l) => l.rotulo)).toContain('Deixados abertos');
  });

  it('as ações de cada aberto: a sugerida, as que valem e o motivo das que não valem', () => {
    const base = { encerrar: true, evasao: false, cancelar: true, motivos: { evasao: 'Há um rascunho: assine ou descarte antes' } } as Pick<AcoesDoAtendimento, 'encerrar' | 'evasao' | 'cancelar' | 'motivos'>;
    const acoes = acoesDoAberto(base);
    expect(acoes.map((a) => [a.acao, a.permitida, a.sugerida])).toEqual([
      ['ENCERRAR', true, true],
      ['CANCELAR', true, false],
      ['EVASAO', false, false],
      ['MANTER', true, false],
    ]);
    expect(acoes.find((a) => a.acao === 'EVASAO')?.motivo).toBe('Há um rascunho: assine ou descarte antes');
    // Sem encerrar (a recepção diante do rascunho de outro), a sugerida é deixar aberto.
    expect(acoesDoAberto({ ...base, encerrar: false }).find((a) => a.sugerida)?.acao).toBe('MANTER');
  });

  it('os atalhos: / vai à busca fora dos campos, Alt+A seleciona os a chegar, Ctrl+Enter registra; nada com diálogo aberto', () => {
    const tecla = (key: string, extra: Partial<{ code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; target: unknown; repeat: boolean }> = {}) => ({
      key,
      code: extra.code ?? '',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...extra,
    });
    expect(atalhoDoDia(tecla('/'))).toBe('BUSCA');
    expect(atalhoDoDia(tecla('/', { target: { tagName: 'INPUT', type: 'search' } }))).toBeNull();
    expect(atalhoDoDia(tecla('å', { code: 'KeyA', altKey: true }))).toBe('A_CHEGAR');
    expect(atalhoDoDia(tecla('Enter', { ctrlKey: true }))).toBe('REGISTRAR');
    expect(atalhoDoDia(tecla('Enter', { metaKey: true }))).toBe('REGISTRAR');
    expect(atalhoDoDia(tecla('Enter', { ctrlKey: true }), { dialogoAberto: true })).toBeNull();
    expect(atalhoDoDia(tecla('/', { repeat: true }))).toBeNull();
  });
});

// ─── Encaminhamentos ──────────────────────────────────────────────────────────

const PACIENTE = { id: 'pac-1', nome: 'Joana Fictícia', cns: CNS, nascimento: '1990-05-04', idade: 36, sexo: 'F', falecidoEm: null, codigoLegado: null, prontuario: null };

function destino(extra: Partial<DestinoDto> = {}): DestinoDto {
  return {
    id: 'd-cardio',
    codigo: 'CARDIOLOGIA',
    nome: 'Cardiologia',
    tipo: 'ESPECIALIDADE',
    via: 'INTERNO',
    cbo: '225120',
    cboRotulo: 'Médico cardiologista',
    unidade: null,
    tipoVaga: { codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' },
    protocolo: { codigo: 'CARDIOLOGIA', nome: 'Cardiologia' },
    orientacoes: null,
    ativo: true,
    ordem: 10,
    agendasAtivas: 2,
    ...extra,
  };
}

function item(extra: Partial<ItemEncaminhamento> = {}): ItemEncaminhamento {
  return {
    id: 'r1',
    codigo: 123,
    protocolo: 'ENC-2026-000123',
    criadoEm: '2026-12-10T13:00:00.000Z',
    paciente: PACIENTE,
    atendimento: { id: 'enc-1', codigo: 4321, tipo: 'AMBULATORIAL', situacao: 'EM_ATENDIMENTO', exibida: 'EM_ATENDIMENTO', inicio: '2026-12-10T12:00:00.000Z' },
    unidade: { id: 'un-1', cnes: '1234567', nome: 'Policlínica Inventada', externa: false },
    destino: { id: 'd-cardio', nome: 'Cardiologia', tipo: 'ESPECIALIDADE' },
    via: 'INTERNO',
    cbo: '225120',
    prioridade: 'AMARELA',
    situacao: 'AGUARDANDO_VAGA',
    exibida: 'AGUARDANDO_VAGA',
    solicitante: { id: 'u-med', nome: 'Dra. Clara Inventada' },
    agendamento: null,
    marcadoFora: null,
    legado: null,
    acoes: { agendar: true, imprimirGuia: false, acompanhar: [], cancelar: true },
    ...extra,
  };
}

const VAGA: VagaLivre = {
  agenda: { id: 'ag-12', codigo: 12, nome: 'Cardiologia', profissional: { id: 'p-c', nome: 'Dr. Caio Exemplo', ativo: true }, cbo: '225120' },
  data: '2026-12-16',
  inicio: '2026-12-16T10:20:00.000Z',
  rotulo: '07:20',
  ficha: null,
  posicao: 1,
};

const filtro = (extra: Partial<FiltroDaLista> = {}): FiltroDaLista => ({ ...filtroInicialDaLista(HOJE), ...extra });

describe('Encaminhamentos: a lista, a busca e o período', () => {
  it('o período: os últimos 30 dias (sem mandar datas) ou o escolhido, em ordem e até 366 dias', () => {
    expect(filtroInicialDaLista(HOJE)).toMatchObject({ lado: 'ENVIADOS', periodo: 'PADRAO', de: '2026-11-10', ate: HOJE, pagina: 1 });
    expect(errosDoPeriodo(filtro())).toEqual({});
    expect(errosDoPeriodo(filtro({ periodo: 'ESCOLHIDO', de: '', ate: HOJE }))).toEqual({ de: 'Informe a data inicial' });
    expect(errosDoPeriodo(filtro({ periodo: 'ESCOLHIDO', de: HOJE, ate: '2026-12-01' }))).toEqual({ ate: 'A data final vem depois da inicial' });
    const de = somarDias(HOJE, -PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS);
    expect(errosDoPeriodo(filtro({ periodo: 'ESCOLHIDO', de, ate: HOJE }))).toEqual({ ate: 'Período de até 366 dias' });
    expect(errosDoPeriodo(filtro({ periodo: 'ESCOLHIDO', de: somarDias(de, 1), ate: HOJE }))).toEqual({});
  });

  it('a consulta: o lado, a busca aparada, o período só quando escolhido, a situação, a via, o destino, a prioridade e a página', () => {
    expect(consultaDaLista(filtro())).toBe('/encaminhamentos?lado=ENVIADOS');
    expect(consultaDaLista(filtro({ lado: 'RECEBIDOS', texto: '  ENC-2026-000123  ' }))).toBe('/encaminhamentos?lado=RECEBIDOS&texto=ENC-2026-000123');
    expect(consultaDaLista(filtro({ periodo: 'ESCOLHIDO', de: '2026-12-01', ate: HOJE, situacao: 'AGUARDANDO_VAGA', via: 'INTERNO', destinoId: 'd1', prioridade: 'VERMELHA', pagina: 3 }))).toBe(
      '/encaminhamentos?lado=ENVIADOS&de=2026-12-01&ate=2026-12-10&situacao=AGUARDANDO_VAGA&via=INTERNO&destinoId=d1&prioridade=VERMELHA&pagina=3',
    );
    expect(consultaDaLista(filtro({ periodo: 'ESCOLHIDO', de: HOJE, ate: '2026-12-01' }))).toBeNull();
    expect(consultaDoAtendimento('enc 1')).toBe('/encaminhamentos?atendimentoId=enc%201&porPagina=200');
    expect(filtrosLigados(filtro({ periodo: 'ESCOLHIDO', via: 'EXTERNO', texto: 'joana', situacao: 'EMITIDO' }))).toBe(2);
  });

  it('as contagens dos chips, o anúncio e o vazio de cada caso', () => {
    const porSituacao = { AGUARDANDO_VAGA: 2, EMITIDO: 3, AGENDADO: 1 };
    expect(contagemDaSituacao(null, '')).toBeNull();
    expect(contagemDaSituacao(porSituacao, '')).toBe(6);
    expect(contagemDaSituacao(porSituacao, 'EMITIDO')).toBe(3);
    expect(contagemDaSituacao(porSituacao, 'CANCELADO')).toBe(0);
    expect(anuncioDaLista(0, 1, 1)).toBe('Nenhum encaminhamento.');
    expect(anuncioDaLista(120, 2, 3)).toBe('120 encaminhamentos. Página 2 de 3.');
    expect(textoDoVazio(filtro())).toMatchObject({ titulo: 'Nenhum encaminhamento nos últimos 30 dias', limpar: false });
    expect(textoDoVazio(filtro({ lado: 'RECEBIDOS' })).titulo).toBe('Nenhum encaminhamento recebido nos últimos 30 dias');
    expect(textoDoVazio(filtro({ texto: 'joana' }))).toMatchObject({ titulo: 'Nenhum encaminhamento com esta busca', limpar: true });
  });

  it('cada situação exibida tem chip, tom e rótulo; as prioridades vêm da mais grave', () => {
    expect([...ORDEM_DAS_SITUACOES].sort()).toEqual(Object.keys(SITUACOES_EXIBIDAS_ENCAMINHAMENTO).sort());
    for (const s of ORDEM_DAS_SITUACOES) expect(TOM_DA_SITUACAO[s], s).toBeTruthy();
    expect(ORDEM_DAS_PRIORIDADES).toEqual(['VERMELHA', 'AMARELA', 'VERDE', 'AZUL']);
  });

  it('a marcação na linha: o agendamento do interno ou a marcação fora do externo; a guia', () => {
    const dataHora = (v: string) => `[${v.slice(0, 16)}]`;
    const agendamento = {
      id: 'ag-9',
      codigo: 9,
      data: '2026-12-16',
      inicio: '2026-12-16T10:20:00.000Z',
      rotulo: '07:20',
      agenda: { id: 'ag-12', codigo: 12, nome: 'Cardiologia' },
      profissional: { id: 'p-c', nome: 'Dr. Caio Exemplo', ativo: true },
      tipo: { codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' },
      situacao: 'AGENDADO',
      canal: 'ENCAMINHADO',
    } as ItemEncaminhamento['agendamento'];
    expect(linhaDaMarcacao({ agendamento, marcadoFora: null }, dataHora)).toBe('Qua, 16/12 · 07:20 · 12 · Cardiologia');
    expect(linhaDaMarcacao({ agendamento: null, marcadoFora: { em: '2026-12-20T11:00:00.000Z', local: 'Hospital Regional', codigoExterno: '998877' } }, dataHora)).toBe(
      'Marcado fora: [2026-12-20T11:00] · Hospital Regional · código 998877',
    );
    expect(linhaDaMarcacao({ agendamento: null, marcadoFora: null }, dataHora)).toBeNull();
    expect(arquivoDaGuia('ENC-2026-000123')).toBe('guia-de-referencia-ENC-2026-000123.pdf');
    expect(caminhoDaGuia('r 1')).toBe('/encaminhamentos/r%201/guia');
  });

  it('o atalho da lista: / vai à busca fora dos campos de texto e sem diálogo aberto', () => {
    const e = (extra: Partial<{ target: unknown; repeat: boolean; ctrlKey: boolean }> = {}) => ({ key: '/', altKey: false, ctrlKey: false, metaKey: false, ...extra });
    expect(atalhoDaLista(e())).toBe('BUSCA');
    expect(atalhoDaLista(e({ target: { tagName: 'TEXTAREA' } }))).toBeNull();
    expect(atalhoDaLista(e(), { dialogoAberto: true })).toBeNull();
    expect(atalhoDaLista(e({ ctrlKey: true }))).toBeNull();
  });
});

describe('Encaminhar: o destino, o protocolo, o horário e o pedido', () => {
  const externo = destino({ id: 'd-ext', codigo: 'OFTALMOLOGIA', nome: 'Oftalmologia', via: 'EXTERNO', tipoVaga: null, protocolo: { codigo: 'OFTALMOLOGIA', nome: 'Oftalmologia' }, agendasAtivas: null, ordem: 1 });
  const semAgenda = destino({ id: 'd-psi', codigo: 'PSICOLOGIA', nome: 'Psicologia', tipo: 'SERVICO', cbo: '251510', protocolo: null, agendasAtivas: 0, ordem: 5 });
  const desativado = destino({ id: 'd-old', nome: 'Antigo', ativo: false });

  it('os destinos ativos, agrupados em Interno e Externo na ordem do catálogo; o interno sem agenda avisa', () => {
    const grupos = gruposDeDestinos([destino(), externo, semAgenda, desativado]);
    expect(grupos.map((g) => [g.via, g.rotulo, g.destinos.map((d) => d.nome)])).toEqual([
      ['INTERNO', 'Interno (agenda da instituição)', ['Psicologia', 'Cardiologia']],
      ['EXTERNO', 'Externo (guia de referência)', ['Oftalmologia']],
    ]);
    expect(opcaoDoDestino(semAgenda)).toBe('Psicologia (sem agenda ativa: fica aguardando vaga)');
    expect(opcaoDoDestino(externo)).toBe('Oftalmologia');
    expect(protocoloDoDestino(destino())?.nome).toBe('Cardiologia');
    expect(protocoloDoDestino(semAgenda)).toBeNull();
  });

  it('a prioridade sugerida segue o critério mais grave marcado', () => {
    const p = ESPECIALIDADE_POR_CODIGO.CARDIOLOGIA!;
    expect(prioridadeDosCriterios(p, [])).toBeNull();
    expect(prioridadeDosCriterios(p, ['HAS_RESISTENTE'])).toBe('VERDE');
    expect(prioridadeDosCriterios(p, ['HAS_RESISTENTE', 'ANGINA_INSTAVEL'])).toBe('VERMELHA');
    expect(prioridadeDosCriterios(null, ['X'])).toBeNull();
  });

  it('o formulário novo: o motivo com a avaliação e o plano, o CID do último registro; trocar o destino limpa o do outro', () => {
    const f = encaminhamentoVazio('Avaliação: dor torácica.\nPlano: encaminhar.', 'I209');
    expect(f).toMatchObject({ destinoId: '', motivo: 'Avaliação: dor torácica.\nPlano: encaminhar.', cid: 'I209', modo: 'PROXIMA', vaga: null, criterios: [] });
    expect(encaminhamentoVazio('x'.repeat(2100), null).motivo).toHaveLength(2000);
    const outro = trocarDestino({ ...f, destinoId: 'd-cardio', criterios: ['ANGINA_INSTAVEL'], modo: 'ESCOLHIDA', vaga: vagaDoPedido(VAGA) }, 'd-ext');
    expect(outro).toMatchObject({ destinoId: 'd-ext', criterios: [], modo: 'PROXIMA', vaga: null });
  });

  it('o motivo sugerido vem do último registro clínico (SOAP ou evolução) assinado ou do rascunho de quem encaminha, nunca do atestado', () => {
    const registro = (kind: string, status: string, authorId: string, assessment: string | null, plan: string | null) => ({ kind, status, authorId, assessment, plan });
    const soap = registro('SOAP', 'ASSINADO', 'u-med', 'Pneumonia adquirida na comunidade, sem sinais de gravidade.', 'Amoxicilina por 7 dias.');
    const atestado = registro('ATESTADO', 'ASSINADO', 'u-med', null, 'Atestado de 3 dia(s) de afastamento.');
    // O atestado emitido depois do SOAP não vira o motivo.
    expect(resumoParaEncaminhar([soap, atestado], 'u-med')).toBe('Pneumonia adquirida na comunidade, sem sinais de gravidade.\nAmoxicilina por 7 dias.');
    // O rascunho de quem encaminha vale; o de outro profissional (ou o do acadêmico ainda não validado), não.
    expect(resumoParaEncaminhar([soap, registro('EVOLUCAO', 'RASCUNHO', 'u-med', 'Melhora parcial.', null), atestado], 'u-med')).toBe('Melhora parcial.');
    expect(resumoParaEncaminhar([soap, registro('SOAP', 'RASCUNHO', 'u-academico', 'Hipótese do acadêmico.', 'Plano do acadêmico.')], 'u-med')).toBe(soap.assessment + '\n' + soap.plan);
    // Sem registro clínico (só o atestado, ou nenhum), o campo começa vazio.
    expect(resumoParaEncaminhar([atestado, registro('SUMARIO_ALTA', 'ASSINADO', 'u-med', 'Alta.', 'Retorno.')], 'u-med')).toBeNull();
    expect(resumoParaEncaminhar([], 'u-med')).toBeNull();
    expect(resumoParaEncaminhar(undefined, 'u-med')).toBeNull();
    expect(resumoParaEncaminhar([registro('SOAP', 'ASSINADO', 'u-med', null, null)], 'u-med')).toBeNull();
  });

  it('o CID sugerido vem do mesmo registro que dá o motivo: nunca do SOAP substituído, do atestado, de outro autor nem do rascunho do acadêmico', () => {
    // Reverificação 1 (atr1): o CID era o primeiro CID-10 de qualquer registro do atendimento.
    const registro = (kind: string, status: string, authorId: string, codes: string[], assessment = 'Avaliação.') => ({ kind, status, authorId, assessment, plan: null, codes });
    // O SOAP das 9h (resfriado, J06.9), o das 11h (pneumonia, J18.9) e o atestado: o motivo e o CID são os da pneumonia.
    const carla = [
      registro('SOAP', 'ASSINADO', 'u-med', ['CID10:J069'], 'Resfriado comum.'),
      registro('SOAP', 'ASSINADO', 'u-med', ['CIAP2:R81', 'CID10:J189', 'CID10:J069'], 'Pneumonia adquirida na comunidade.'),
      registro('ATESTADO', 'ASSINADO', 'u-med', ['CID10:J069'], ''),
    ];
    expect(resumoParaEncaminhar(carla, 'u-med')).toBe('Pneumonia adquirida na comunidade.');
    expect(cidParaEncaminhar(carla, 'u-med')).toBe('J189');
    // O SOAP do acadêmico enviado ao preceptor e ainda não validado (E11.9) não dá o motivo nem o CID à médica.
    const diego = [registro('SOAP', 'RASCUNHO', 'u-acad', ['CID10:E119'], 'Diabetes descompensado.')];
    expect(resumoParaEncaminhar(diego, 'u-med')).toBeNull();
    expect(cidParaEncaminhar(diego, 'u-med')).toBeNull();
    expect(cidParaEncaminhar(diego, 'u-acad')).toBe('E119');
    // O rascunho de quem encaminha vale, com o CID dele; o registro do motivo sem CID-10 deixa o campo vazio (não busca o de antes).
    expect(cidParaEncaminhar([...carla, registro('EVOLUCAO', 'RASCUNHO', 'u-med', ['CID10:J18.9'])], 'u-med')).toBe('J189');
    expect(cidParaEncaminhar([...carla, registro('EVOLUCAO', 'ASSINADO', 'u-enf', ['CIAP2:R81'])], 'u-med')).toBeNull();
    // O código sem sistema (os registros antigos) é CID-10; sem registro clínico, nada.
    expect(cidParaEncaminhar([registro('SOAP', 'ASSINADO', 'u-med', ['I10'])], 'u-med')).toBe('I10');
    expect(cidParaEncaminhar([registro('ATESTADO', 'ASSINADO', 'u-med', ['CID10:J069'])], 'u-med')).toBeNull();
    expect(cidParaEncaminhar([], 'u-med')).toBeNull();
    expect(cidParaEncaminhar(undefined, 'u-med')).toBeNull();
  });

  it('o modo que vale e o texto do botão: o externo gera a guia; o interno sem agenda só aguarda a vaga', () => {
    expect(modoDoPedido({ modo: 'PROXIMA' }, externo)).toBeNull();
    expect(modoDoPedido({ modo: 'PROXIMA' }, semAgenda)).toBe('AGUARDAR');
    expect(modoDoPedido({ modo: 'ESCOLHIDA' }, destino())).toBe('ESCOLHIDA');
    expect(textoDoEncaminhar(null, 'PROXIMA')).toBe('Encaminhar');
    expect(textoDoEncaminhar(externo, 'PROXIMA')).toBe('Encaminhar e gerar a guia');
    expect(textoDoEncaminhar(destino(), 'PROXIMA')).toBe('Encaminhar e marcar');
    expect(textoDoEncaminhar(destino(), 'AGUARDAR')).toBe('Encaminhar (aguardando vaga)');
    expect(textoDoEncaminhar(semAgenda, 'PROXIMA')).toBe('Encaminhar (aguardando vaga)');
    expect(modosDaVaga(destino(), [VAGA])).toEqual(['PROXIMA', 'ESCOLHIDA', 'AGUARDAR']);
    expect(modosDaVaga(destino(), [])).toEqual(['AGUARDAR']);
    expect(modosDaVaga(destino(), [VAGA], { aguardar: false })).toEqual(['PROXIMA', 'ESCOLHIDA']);
    expect(modosDaVaga(destino(), [], { aguardar: false })).toEqual([]);
    expect(modosDaVaga(externo, [VAGA])).toEqual([]);
  });

  it('a validação enquanto digita: o destino, a prioridade, o motivo, o CID, o horário escolhido e a observação', () => {
    const vazio = encaminhamentoVazio(null, null);
    expect(errosDoEncaminhar(vazio, null)).toEqual({
      destinoId: 'Escolha o destino',
      motivo: 'Escreva o motivo do encaminhamento (a justificativa clínica)',
      prioridade: 'Escolha a prioridade',
    });
    const ok: EncaminharForm = { ...vazio, destinoId: 'd-cardio', motivo: 'Dor torácica aos esforços há 2 meses.', prioridade: 'AMARELA' };
    expect(errosDoEncaminhar(ok, destino())).toEqual({});
    expect(errosDoEncaminhar({ ...ok, motivo: 'curto' }, destino()).motivo).toBe('Escreva ao menos 10 caracteres');
    expect(errosDoEncaminhar({ ...ok, cid: 'XX' }, destino()).cid).toContain('CID inválido');
    expect(errosDoEncaminhar({ ...ok, modo: 'ESCOLHIDA' }, destino()).vaga).toBe('Escolha um horário da lista (ou o próximo livre)');
    // O interno sem agenda só aguarda: o modo escolhido antes não vale.
    expect(errosDoEncaminhar({ ...ok, modo: 'ESCOLHIDA' }, semAgenda)).toEqual({});
    expect(errosDoEncaminhar({ ...ok, observacao: 'x'.repeat(2001) }, destino()).observacao).toBe('Até 2000 caracteres');
    expect(errosDoEncaminhar(ok, desativado).destinoId).toBe('Destino desativado no catálogo');
  });

  it('o pedido: o externo sem horário; o interno no escolhido, no próximo livre ou aguardando a vaga', () => {
    const ok: EncaminharForm = { ...encaminhamentoVazio(null, 'I209'), destinoId: 'd-cardio', motivo: '  Dor torácica aos esforços.  ', prioridade: 'AMARELA', criterios: ['ANGINA_INSTAVEL'], observacao: ' ' };
    const base = { atendimentoId: 'enc-1', destinoId: 'd-cardio', motivo: 'Dor torácica aos esforços.', prioridade: 'AMARELA', cid: 'I209', criterios: ['ANGINA_INSTAVEL'], observacao: null };
    expect(corpoDoEncaminhamento(ok, 'enc-1', destino())).toEqual({ ...base, vaga: null, proximaVaga: true });
    expect(corpoDoEncaminhamento({ ...ok, modo: 'ESCOLHIDA', vaga: vagaDoPedido(VAGA) }, 'enc-1', destino())).toEqual({ ...base, vaga: { agendaId: 'ag-12', inicio: '2026-12-16T10:20:00.000Z' } });
    expect(corpoDoEncaminhamento({ ...ok, modo: 'AGUARDAR' }, 'enc-1', destino())).toEqual({ ...base, vaga: null, proximaVaga: false });
    expect(corpoDoEncaminhamento(ok, 'enc-1', semAgenda)).toEqual({ ...base, criterios: [], vaga: null, proximaVaga: false });
    const doExterno = corpoDoEncaminhamento({ ...ok, destinoId: 'd-ext' }, 'enc-1', externo);
    expect(doExterno).not.toHaveProperty('vaga');
    expect(doExterno).not.toHaveProperty('proximaVaga');
    expect(corpoDoAgendar('PROXIMA', null)).toEqual({ vaga: null, proximaVaga: true });
    expect(corpoDoAgendar('ESCOLHIDA', vagaDoPedido(VAGA))).toEqual({ vaga: { agendaId: 'ag-12', inicio: '2026-12-16T10:20:00.000Z' } });
    expect(consultaDasVagas('d cardio', 'pac-1')).toBe('/encaminhamentos/destinos/d%20cardio/vagas?limite=10&pacienteId=pac-1');
    expect(mesmaVagaDoPedido({ agendaId: 'ag-12', inicio: '2026-12-16T07:20:00-03:00' }, VAGA)).toBe(true);
    expect(mesmaVagaDoPedido(null, VAGA)).toBe(false);
  });

  it('o horário que outro pedido levou: a frase do contrato e os horários recarregam; a mensagem depois de encaminhar', () => {
    expect(recusaDaVaga({ code: 'VAGA_OCUPADA' })).toBe(true);
    expect(recusaDaVaga({ code: 'SEM_VAGA' })).toBe(true);
    expect(recusaDaVaga({ code: 'DESTINO_INATIVO' })).toBe(false);
    expect(mensagemDaRecusaDaVaga({ code: 'VAGA_OCUPADA', message: 'x' })).toBe('Esse horário acabou de ser ocupado: os horários foram atualizados, escolha outro.');
    expect(mensagemDaRecusaDaVaga({ code: 'COTA_ESGOTADA', message: 'A cota do tipo acabou.' })).toBe('A cota do tipo acabou. Os horários foram atualizados.');
    const detalhe = { ...item(), via: 'INTERNO' } as unknown as DetalheEncaminhamento;
    const agendamento = { data: '2026-12-16', inicio: '2026-12-16T10:20:00.000Z', ficha: null, agenda: { id: 'ag-12', codigo: 12, nome: 'Cardiologia' } };
    expect(mensagemDoEncaminhado({ encaminhamento: detalhe, agendamento: agendamento as never, aviso: null }, FUSO)).toBe('Encaminhado (ENC-2026-000123): agendado para Quarta-feira, 16/12/2026, 07:20 · Cardiologia.');
    expect(mensagemDoEncaminhado({ encaminhamento: detalhe, agendamento: null, aviso: 'Sem horário livre agora.' }, FUSO)).toBe('Encaminhado (ENC-2026-000123): aguardando vaga. Sem horário livre agora.');
    expect(mensagemDoEncaminhado({ encaminhamento: { ...detalhe, via: 'EXTERNO' }, agendamento: null, aviso: null }, FUSO)).toBe('Encaminhado (ENC-2026-000123): a guia de referência está pronta para imprimir.');
  });
});

describe('o acompanhamento do externo, o cancelamento e o histórico', () => {
  const agora = new Date('2026-12-10T15:00:00.000Z');

  it('os campos de cada registro: a marcação fora com a data, o local e o código; o texto da contrarreferência', () => {
    expect(camposDoAcompanhamento('MARCADO_FORA')).toMatchObject({ em: 'obrigatorio', local: true, codigoExterno: true, texto: false });
    expect(camposDoAcompanhamento('REALIZADO')).toMatchObject({ em: 'opcional', local: false, texto: false });
    expect(camposDoAcompanhamento('CONTRARREFERENCIA')).toMatchObject({ em: 'opcional', texto: true, rotuloTexto: 'O que o serviço de destino devolveu' });
    expect(camposDoAcompanhamento('DESMARCADO_FORA')).toMatchObject({ em: null, texto: true });
    expect(camposDoAcompanhamento('')).toMatchObject({ em: null, local: false, texto: false });
  });

  it('o pedido leva só os campos da ação, com a data e a hora no fuso da instituição', () => {
    const f = { ...acompanhamentoVazio('MARCADO_FORA'), data: '2026-12-15', hora: '08:30', local: ' Hospital Regional ', codigoExterno: ' 998877 ', texto: 'não vai' };
    expect(corpoDoAcompanhamento(f, FUSO)).toEqual({ acao: 'MARCADO_FORA', em: '2026-12-15T11:30:00.000Z', local: 'Hospital Regional', codigoExterno: '998877', texto: null });
    expect(corpoDoAcompanhamento({ ...acompanhamentoVazio('OBSERVACAO'), data: '2026-12-15', hora: '08:30', texto: ' Ligou para a regulação. ' }, FUSO)).toEqual({
      acao: 'OBSERVACAO',
      em: null,
      local: null,
      codigoExterno: null,
      texto: 'Ligou para a regulação.',
    });
  });

  it('a validação: a ação que vale na situação, a data marcada, a realização no futuro, o texto e a hora que falta', () => {
    const emissao = { criadoEm: '2026-12-08T13:00:00.000Z', inicioDoAtendimento: null };
    expect(errosDoAcompanhamento(acompanhamentoVazio(), 'EMITIDO', agora, FUSO, emissao)).toEqual({ acao: 'Escolha o que registrar' });
    expect(errosDoAcompanhamento(acompanhamentoVazio('MARCADO_FORA'), 'EMITIDO', agora, FUSO, emissao)).toEqual({ em: 'Informe a data e a hora marcadas' });
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('MARCADO_FORA'), data: '2026-12-15' }, 'EMITIDO', agora, FUSO, emissao).em).toBe('Informe a hora (como 08:30)');
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('MARCADO_FORA'), data: '2026-12-15', hora: '08:30' }, 'EMITIDO', agora, FUSO, emissao)).toEqual({});
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('REALIZADO'), data: '2026-12-11', hora: '08:00' }, 'AGENDADO', agora, FUSO, emissao)).toEqual({ em: 'A realização não pode ser no futuro' });
    expect(errosDoAcompanhamento(acompanhamentoVazio('DESMARCADO_FORA'), 'EMITIDO', agora, FUSO, emissao).acao).toBe('Não vale com o encaminhamento guia emitida');
    expect(errosDoAcompanhamento(acompanhamentoVazio('CONTRARREFERENCIA'), 'REALIZADO', agora, FUSO, emissao)).toEqual({ texto: 'Escreva o texto' });
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('MARCADO_FORA'), data: '2026-12-15', hora: '08:30', local: 'x'.repeat(201) }, 'EMITIDO', agora, FUSO, emissao).local).toBe('Até 200 caracteres');
  });

  it('a realização e a data marcada não podem ser antes do dia da emissão: o registro ou o início do atendimento de origem (PENDENCIAS-204)', () => {
    // Emitido em 08/12/2026 às 10:00 (São Paulo).
    const emissao = { criadoEm: '2026-12-08T13:00:00.000Z', inicioDoAtendimento: null };
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('REALIZADO'), data: '2026-12-07', hora: '17:00' }, 'AGENDADO', agora, FUSO, emissao)).toEqual({
      em: 'A realização não pode ser antes da emissão do encaminhamento (08/12/2026)',
    });
    // No mesmo dia, antes da hora da emissão: vale (a comparação é pelo dia).
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('REALIZADO'), data: '2026-12-08', hora: '08:00' }, 'AGENDADO', agora, FUSO, emissao)).toEqual({});
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('MARCADO_FORA'), data: '2026-12-07', hora: '10:00' }, 'EMITIDO', agora, FUSO, emissao)).toEqual({
      em: 'A data marcada não pode ser antes da emissão do encaminhamento (08/12/2026)',
    });
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('CONTRARREFERENCIA'), data: '2026-12-07', hora: '10:00', texto: 'Avaliado e liberado.' }, 'REALIZADO', agora, FUSO, emissao)).toEqual({
      em: 'A realização não pode ser antes da emissão do encaminhamento (08/12/2026)',
    });

    // A emissão que o diálogo passa: o registro e o início do atendimento de origem (o com data passada, 03/12).
    const passada = item({ via: 'EXTERNO', criadoEm: '2026-12-08T13:00:00.000Z', atendimento: { ...item().atendimento!, inicio: '2026-12-03T12:00:00.000Z' } });
    expect(emissaoDoDetalhe(passada)).toEqual({ criadoEm: '2026-12-08T13:00:00.000Z', inicioDoAtendimento: '2026-12-03T12:00:00.000Z' });
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('REALIZADO'), data: '2026-12-05', hora: '10:00' }, 'EMITIDO', agora, FUSO, emissaoDoDetalhe(passada))).toEqual({});
    // A mensagem diz de onde vem o dia: o detalhe mostra "Emitido em 08/12/2026" e o atendimento de 03/12/2026.
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('REALIZADO'), data: '2026-12-02', hora: '10:00' }, 'EMITIDO', agora, FUSO, emissaoDoDetalhe(passada))).toEqual({
      em: 'A realização não pode ser antes do início do atendimento de origem (03/12/2026)',
    });
    expect(errosDoAcompanhamento({ ...acompanhamentoVazio('MARCADO_FORA'), data: '2026-12-02', hora: '10:00' }, 'EMITIDO', agora, FUSO, emissaoDoDetalhe(passada))).toEqual({
      em: 'A data marcada não pode ser antes do início do atendimento de origem (03/12/2026)',
    });
    // Sem atendimento de origem (o importado do legado): só o registro.
    expect(emissaoDoDetalhe(item({ atendimento: null }))).toEqual({ criadoEm: '2026-12-10T13:00:00.000Z', inicioDoAtendimento: null });
  });

  it('cancelar: o motivo obrigatório e o que acontece com o agendamento ou a marcação fora', () => {
    expect(errosDoCancelamento('')).toEqual({ motivo: 'Informe o motivo' });
    expect(errosDoCancelamento('Encaminhado por engano')).toEqual({});
    const agendamento = { data: '2026-12-16' } as ItemEncaminhamento['agendamento'];
    expect(consequenciasDoCancelamento(item({ situacao: 'AGENDADO', exibida: 'AGENDADO', agendamento }))).toEqual([
      'O encaminhamento fica cancelado (o histórico guarda quem, quando e o motivo)',
      'O agendamento de 16/12/2026 é desmarcado junto e a vaga fica livre',
    ]);
    expect(consequenciasDoCancelamento(item({ via: 'EXTERNO', situacao: 'AGENDADO', marcadoFora: { em: '2026-12-20T11:00:00.000Z', local: null, codigoExterno: null } }))[1]).toContain('avise a regulação');
  });

  it('o histórico: a passagem de situação, a observação, quem e onde, na ordem em que aconteceu', () => {
    const ev = (id: string, em: string, extra: Partial<EventoDoEncaminhamento> = {}): EventoDoEncaminhamento => ({
      id,
      tipo: 'CRIADO',
      rotulo: 'Encaminhado',
      em,
      usuario: { id: 'u-med', nome: 'Dra. Clara Inventada' },
      papel: 'MEDICO',
      unidade: { id: 'un-1', cnes: '1234567', nome: 'Policlínica Inventada', externa: false },
      de: null,
      para: 'AGUARDANDO_VAGA',
      observacao: null,
      dados: {},
      ...extra,
    });
    expect(linhaDoEvento(ev('e1', '2026-12-10T13:00:00.000Z'))).toBe('Encaminhado');
    expect(linhaDoEvento(ev('e2', '2026-12-10T14:00:00.000Z', { tipo: 'AGENDADO', rotulo: 'Agendado', de: 'AGUARDANDO_VAGA', para: 'AGENDADO', observacao: 'Pela recepção' }))).toBe(
      'Agendado (Aguardando vaga → Agendado): Pela recepção',
    );
    const dataHora = (v: string) => v.slice(11, 16);
    expect(autoriaDoEvento(ev('e1', '2026-12-10T13:00:00.000Z'), dataHora, 'un-1')).toBe('13:00 · Dra. Clara Inventada');
    expect(autoriaDoEvento(ev('e1', '2026-12-10T13:00:00.000Z', { unidade: { id: 'un-2', cnes: '7654321', nome: 'UBS Inventada', externa: false } }), dataHora, 'un-1')).toBe(
      '13:00 · Dra. Clara Inventada (UBS Inventada)',
    );
    expect(autoriaDoEvento(ev('e1', '2026-12-10T13:00:00.000Z', { tipo: 'IMPORTADO', usuario: null }), dataHora)).toBe('13:00 · Importação do legado');
    const ordem = historicoEmOrdem([ev('b', '2026-12-10T14:00:00.000Z'), ev('a', '2026-12-10T13:00:00.000Z'), ev('c', '2026-12-10T14:00:00.000Z')]);
    expect(ordem.map((e) => e.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('o detalhe e a aba do atendimento', () => {
  it('o aviso do alto: a pessoa falecida, o interno à espera do horário e o externo emitido; nada no concluído', () => {
    expect(avisoDoDetalhe(item())).toEqual({ tom: 'warn', texto: 'Aguardando vaga: agende no próximo horário livre do destino ou escolha um.' });
    expect(avisoDoDetalhe(item({ acoes: { agendar: false, imprimirGuia: false, acompanhar: [], cancelar: false } }))?.texto).toBe('Aguardando vaga: quem encaminha ou a recepção marca o horário.');
    expect(avisoDoDetalhe(item({ situacao: 'AGENDADO', exibida: 'NAO_COMPARECEU' }))?.texto).toContain('A pessoa não compareceu');
    expect(avisoDoDetalhe(item({ paciente: { ...PACIENTE, falecidoEm: '2026-12-01' }, acoes: { agendar: false, imprimirGuia: false, acompanhar: [], cancelar: true } }))).toEqual({
      tom: 'warn',
      texto: 'A pessoa faleceu em 01/12/2026: o encaminhamento não se agenda; cancele-o, com o motivo.',
    });
    expect(avisoDoDetalhe(item({ via: 'EXTERNO', situacao: 'EMITIDO', exibida: 'EMITIDO' }))?.tom).toBe('info');
    expect(avisoDoDetalhe(item({ situacao: 'CANCELADO', exibida: 'CANCELADO' }))).toBeNull();
    expect(avisoDoDetalhe(item({ situacao: 'AGENDADO', exibida: 'REALIZADO' }))).toBeNull();
  });

  it('as ações da barra na ordem, o título e o motivo do Encaminhar desabilitado', () => {
    expect(acoesDoDetalhe({ agendar: true, imprimirGuia: false, acompanhar: [], cancelar: true })).toEqual(['AGENDAR', 'CANCELAR']);
    expect(acoesDoDetalhe({ agendar: false, imprimirGuia: true, acompanhar: ['MARCADO_FORA', 'OBSERVACAO'], cancelar: true })).toEqual(['GUIA', 'ACOMPANHAR', 'CANCELAR']);
    expect(acoesDoDetalhe({ agendar: false, imprimirGuia: false, acompanhar: [], cancelar: false })).toEqual([]);
    expect(tituloDoDetalhe(item())).toBe('Encaminhamento ENC-2026-000123');
    expect(motivoSemEncaminhar('ENCERRADO')).toBe('O atendimento está encerrado: encaminhe num atendimento aberto.');
    expect(motivoSemEncaminhar('CANCELADO')).toBe('O atendimento foi cancelado: não encaminha.');
  });
});

describe('o catálogo de destinos (a gestão)', () => {
  it('o código sugerido segue o nome até ser mexido à mão; a edição não muda o código', () => {
    const novo = mudarNomeDoDestino(destinoVazio(), 'Fisioterapia Ortopédica', true);
    expect(novo.codigo).toBe('FISIOTERAPIA_ORTOPEDICA');
    expect(mudarNomeDoDestino({ ...novo, codigo: 'FISIO', codigoManual: true }, 'Fisioterapia', true).codigo).toBe('FISIO');
    const edicao = formularioDoDestino(destino());
    expect(edicao).toMatchObject({ codigo: 'CARDIOLOGIA', codigoManual: true, nome: 'Cardiologia', via: 'INTERNO', cbo: '225120', tipoVaga: 'PRIMEIRA_CONSULTA', protocolo: 'CARDIOLOGIA', ordem: '10' });
    expect(mudarNomeDoDestino(edicao, 'Cardiologia adulto', false).codigo).toBe('CARDIOLOGIA');
  });

  it('a validação enquanto digita (validarDestino): o interno pede CBO e tipo de vaga; o externo não tem unidade nem vaga', () => {
    const f = mudarNomeDoDestino(destinoVazio(), 'Nutrição', true);
    expect(errosDoDestino(f)).toEqual({ cbo: 'O interno precisa do CBO das agendas em que marca', tipoVaga: 'Escolha o tipo de vaga em que o encaminhamento marca' });
    expect(errosDoDestino({ ...f, cbo: '22381', tipoVaga: 'PRIMEIRA_CONSULTA' })).toEqual({ cbo: 'CBO de 6 dígitos' });
    expect(errosDoDestino({ ...f, cbo: '223810', tipoVaga: 'PRIMEIRA_CONSULTA' })).toEqual({});
    expect(errosDoDestino({ ...f, codigo: '1X', codigoManual: true, cbo: '223810', tipoVaga: 'RETORNO' }).codigo).toBe('Código em maiúsculas, sem acento nem espaço (até 30)');
    expect(errosDoDestino({ ...f, cbo: '223810', tipoVaga: 'RETORNO', ordem: '10000' }).ordem).toBe('Ordem de 0 a 9999');
    expect(errosDoDestino({ ...f, cbo: '223810', tipoVaga: 'RETORNO', ordem: 'abc' }).ordem).toBe('Ordem de 0 a 9999');
    expect(errosDoDestino({ ...f, cbo: '223810', tipoVaga: 'RETORNO', orientacoes: 'x'.repeat(2001) }).orientacoes).toBe('Até 2000 caracteres');
    const externo = trocarVia({ ...f, unidadeId: 'un-1', tipoVaga: 'RETORNO' }, 'EXTERNO');
    expect(externo).toMatchObject({ via: 'EXTERNO', unidadeId: '', tipoVaga: '' });
    expect(errosDoDestino(externo)).toEqual({});
  });

  it('o pedido: o código em maiúsculas, a ordem vazia fica de fora, o externo sem unidade nem vaga; o PATCH sem o código', () => {
    const f = { ...mudarNomeDoDestino(destinoVazio(), 'Nutrição', true), cbo: '223810', unidadeId: 'un-1', tipoVaga: 'PRIMEIRA_CONSULTA', orientacoes: '  Trazer exames.  ' };
    expect(entradaDoDestino(f)).toEqual({
      codigo: 'NUTRICAO',
      nome: 'Nutrição',
      tipo: 'ESPECIALIDADE',
      via: 'INTERNO',
      cbo: '223810',
      unidadeId: 'un-1',
      tipoVaga: 'PRIMEIRA_CONSULTA',
      protocolo: null,
      orientacoes: 'Trazer exames.',
    });
    expect(entradaDoDestino({ ...f, ordem: '7' }).ordem).toBe(7);
    expect(entradaDoDestino({ ...f, via: 'EXTERNO' })).toMatchObject({ unidadeId: null, tipoVaga: null });
    expect(alteracaoDoDestino(f)).not.toHaveProperty('codigo');
  });

  it('o protocolo completa o que falta sem trocar o que a gestão escreveu; o CBO mostra a ocupação', () => {
    const novo = escolherProtocolo(destinoVazio(), 'CARDIOLOGIA', true);
    expect(novo).toMatchObject({ nome: 'Cardiologia', codigo: 'CARDIOLOGIA', cbo: '225120', tipo: 'ESPECIALIDADE', protocolo: 'CARDIOLOGIA' });
    const escrito = escolherProtocolo({ ...destinoVazio(), nome: 'Cardio adulto', codigo: 'CARDIO_ADULTO', codigoManual: true, cbo: '225125' }, 'CARDIOLOGIA', true);
    expect(escrito).toMatchObject({ nome: 'Cardio adulto', codigo: 'CARDIO_ADULTO', cbo: '225125' });
    expect(escolherProtocolo(novo, '', true).protocolo).toBe('');
    expect(ocupacaoDoCbo('225125')).toBe('Médico clínico');
    expect(ocupacaoDoCbo('2251')).toBeNull();
  });

  it('a lista: os ativos e os desativados juntos, sem repetir; a busca sem acento; os chips com a contagem', () => {
    const lista = juntarDestinos(
      [destino(), destino({ id: 'd-psi', codigo: 'PSICOLOGIA', nome: 'Psicologia', tipo: 'SERVICO', cbo: '251510', cboRotulo: 'Psicólogo clínico', ordem: 5, protocolo: null })],
      [destino({ id: 'd-old', codigo: 'NUTRI_ANTIGA', nome: 'Nutrição (antiga)', ativo: false, ordem: 1, via: 'EXTERNO' }), destino()],
    );
    expect(lista.map((d) => d.id)).toEqual(['d-psi', 'd-cardio', 'd-old']);
    const nomes = (f: Partial<ReturnType<typeof filtroInicialDoCatalogo>>) => filtrarDestinos(lista, { ...filtroInicialDoCatalogo(), ...f }).map((d) => d.nome);
    expect(nomes({})).toEqual(['Psicologia', 'Cardiologia']);
    expect(nomes({ mostrar: 'DESATIVADOS' })).toEqual(['Nutrição (antiga)']);
    expect(nomes({ mostrar: 'TODOS', texto: 'nutricao' })).toEqual(['Nutrição (antiga)']);
    expect(nomes({ texto: 'psicologo' })).toEqual(['Psicologia']);
    expect(nomes({ texto: '225120' })).toEqual(['Cardiologia']);
    expect(nomes({ mostrar: 'TODOS', via: 'EXTERNO' })).toEqual(['Nutrição (antiga)']);
    expect(contagemDoCatalogo(lista, '')).toEqual({ ATIVOS: 2, DESATIVADOS: 1, TODOS: 3 });
    expect(contagemDoCatalogo(lista, 'INTERNO')).toEqual({ ATIVOS: 2, DESATIVADOS: 0, TODOS: 2 });
  });

  it('as agendas ativas do interno (zero em âmbar) e o que desativar faz', () => {
    expect(agendasAtivasDoDestino(destino({ agendasAtivas: 0 }))).toEqual({ texto: 'Nenhuma agenda ativa: o encaminhamento fica aguardando vaga', alerta: true });
    expect(agendasAtivasDoDestino(destino({ agendasAtivas: 1 }))).toEqual({ texto: '1 agenda ativa', alerta: false });
    expect(agendasAtivasDoDestino(destino({ agendasAtivas: 3 }))?.texto).toBe('3 agendas ativas');
    expect(agendasAtivasDoDestino(destino({ via: 'EXTERNO', agendasAtivas: null }))).toBeNull();
    expect(consequenciasDeDesativar(destino())[0]).toBe('Cardiologia sai da lista do Encaminhar');
    expect(consequenciasDeDesativar(destino({ via: 'EXTERNO' }))[2]).toBe('As guias já impressas continuam valendo');
  });
});
