import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FILTROS_DO_DIA,
  localDateString,
  ROLE_PERMISSIONS,
  type AcoesDoAtendimento,
  type AcoesDoEncaminhamento,
  type DestinoDto,
  type DetalheEncaminhamento,
  type DiaDeAtendimentos,
  type EventoDoEncaminhamento,
  type FechamentoDoDia,
  type ItemAtendimento,
  type ItemEncaminhamento,
  type LinhaDoDia,
  type ListaAtendimentos,
  type ListaEncaminhamentos,
  type PreviaFechamento,
  type Role,
  type SituacaoExibidaEncaminhamento,
  type SituacaoNoDia,
  type VagaLivre,
} from '@omnisaude/shared';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EncounterDetail } from '../src/components/clinical/types';

/*
 * Fase 1, entrega 3 (Atendimento e encaminhamentos), etapa TELAS-FLUXOS: Gerar atendimentos (/atendimentos/gerar: os
 * agendados do dia, a chegada em lote com o resultado, a chegada tardia, desfazer a chegada e fechar o dia), os
 * encaminhamentos (a aba do atendimento com Encaminhar, a lista /encaminhamentos com o detalhe e o acompanhamento do
 * externo, e o catálogo de destinos da gestão) e o menu por módulo. As telas são renderizadas no servidor, com as
 * respostas da API, a sessão, o Dialog e a navegação simulados (no servidor a tela é a do celular: cartões, sem tabela).
 * O contrato (docs/ATENDIMENTO.md, 9.4) chama este arquivo de fluxos-telas.test.ts; o nome segue o padrão
 * atendimento-*.test.ts da etapa. Dados inventados (o CNS tem os dígitos válidos).
 */

const simulado = vi.hoisted(() => ({
  respostas: new Map<string, unknown>(),
  pedidos: [] as string[],
  tempoReal: [] as string[],
  sessao: { papel: 'RECEPCAO' as string, usuarioId: 'u-rec', permissoes: [] as string[], regulacao: undefined as boolean | undefined },
}));

// A resposta pelo caminho exato ou, sem ele, pelo caminho sem a query; os pedidos ficam anotados.
vi.mock('@/lib/hooks', () => ({
  useApi: (path: string | null) => {
    if (path) simulado.pedidos.push(path);
    const chave = !path ? undefined : simulado.respostas.has(path) ? path : [...simulado.respostas.keys()].find((k) => path.startsWith(`${k}?`));
    return { data: chave === undefined ? null : simulado.respostas.get(chave), error: null, loading: false, reload: async () => {}, setData: () => {} };
  },
  useInterval: () => {},
}));

vi.mock('@/lib/session', () => ({
  useSession: () => {
    const s = simulado.sessao;
    return {
      me: {
        user: { id: s.usuarioId, name: 'Pessoa da sessão', cpf: '', cns: null, mfaEnabled: true, mustChangePassword: false },
        tenant: { id: 't1', slug: 'inventada', name: 'Instituição Inventada', timeZone: 'America/Sao_Paulo' },
        context: { unitId: 'un-1', unitName: 'Policlínica Inventada', unitType: 'POLICLINICA', role: s.papel, roleLabel: s.papel, cbo: null, mfa: true },
        permissions: s.permissoes,
        features: { aiEnabled: false, whatsappEnabled: false, rndsEnabled: false, icpBrasilEnabled: false, ditadoEnabled: false, ...(s.regulacao === undefined ? {} : { regulacaoEnabled: s.regulacao }) },
        assignments: [],
      },
      can: (...p: string[]) => p.some((x) => s.permissoes.includes(x)),
    };
  },
}));

vi.mock('@/lib/realtime', () => ({
  useRealtime: (evento: string) => {
    simulado.tempoReal.push(evento);
  },
}));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, title, description, children, footer }: { open: boolean; title: string; description?: string; children: ReactNode; footer?: ReactNode }) =>
    open ? createElement('section', { 'aria-label': title }, description ? createElement('p', null, description) : null, children, footer) : null,
  focoDeVolta: (candidatos: (HTMLElement | null | undefined)[], corpo: HTMLElement) => candidatos.find(Boolean) ?? corpo,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/encaminhamentos',
}));

// O painel da regulação própria é da demonstração (outra tela); aqui só importa se aparece.
vi.mock('@/components/clinical/regulation-panel', () => ({ RegulationPanel: () => createElement('p', null, 'Painel da regulação (simulado)') }));

const { default: GerarAtendimentosPage } = await import('../src/app/(app)/atendimentos/gerar/page');
const { default: EncaminhamentosPage } = await import('../src/app/(app)/encaminhamentos/page');
const { FecharODia } = await import('../src/components/gerar-atendimentos/fechar-dia');
const { TabelaDoDia, CaixaGeral } = await import('../src/components/gerar-atendimentos/tabela');
const { ResultadoDoLote } = await import('../src/components/gerar-atendimentos/resultado');
const { ConfirmarLoteDialog, ChegadaTardiaDialog, DesfazerChegadaDialog, EncerrarAbertoDialog, CancelarAbertoDialog, EvasaoAbertoDialog, FecharDiaDialog } = await import('../src/components/gerar-atendimentos/dialogos');
const { itensDoResultado, resumoDoLote } = await import('../src/components/gerar-atendimentos/regras');
const { EncaminhamentosDoAtendimento } = await import('../src/components/encaminhamentos/do-atendimento');
const { EncaminharDialog } = await import('../src/components/encaminhamentos/encaminhar');
const { EscolhaDoHorario } = await import('../src/components/encaminhamentos/horarios');
const { TabelaDeEncaminhamentos } = await import('../src/components/encaminhamentos/lista');
const { ConteudoDoDetalhe, AcoesDoDetalhe } = await import('../src/components/encaminhamentos/detalhe');
const { AgendarEncaminhamentoDialog, AcompanhamentoDialog, CancelarEncaminhamentoDialog, DesativarDestinoDialog } = await import('../src/components/encaminhamentos/dialogos');
const { CatalogoDeDestinos, DestinoDialog, ListaDeDestinos } = await import('../src/components/encaminhamentos/destinos');
const { resumoParaEncaminhar } = await import('../src/components/encaminhamentos/regras');
const { desfechosDoEncerramento } = await import('../src/components/atendimento/regras');
const { ComprovantesDeHoje } = await import('../src/components/atendimento/comprovantes');
const { DocumentosDialog } = await import('../src/components/atendimento/documentos');
const { linkDoAtendimento } = await import('../src/components/atendimento/lista');
const { NAV } = await import('../src/lib/nav');

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/<!-- -->/g, '');
/** A tag de abertura do elemento que contém o marcador (um atributo). */
const abertura = (h: string, marcador: string) => {
  const i = h.indexOf(marcador);
  if (i < 0) return '';
  return h.slice(h.lastIndexOf('<', i), h.indexOf('>', i) + 1);
};
const opcoes = (h: string) => [...h.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]);
/** O trecho do HTML a partir do marcador até o fim do elemento de abertura dado (para as opções de um select). */
const trecho = (h: string, inicio: string, fim: string) => {
  const i = h.indexOf(inicio);
  return i < 0 ? '' : h.slice(i, h.indexOf(fim, i) + fim.length);
};
const nada = () => {};
/** O texto que se lê, sem as tags (a contagem do chip fica num span à parte). */
const texto = (h: string) => h.replace(/<[^>]+>/g, '');
/** A tag de abertura do botão cujo texto (sem o ícone) é o dado. */
const botao = (h: string, rotulo: string) => [...h.matchAll(/(<button[^>]*>)(.*?)<\/button>/gs)].find((m) => texto(m[2]!).trim() === rotulo)?.[1] ?? '';

const FUSO = 'America/Sao_Paulo';
const HOJE = localDateString(new Date(), FUSO);
const CNS = '712345678900000';
const MED = { id: 'u-med', nome: 'Dra. Clara Inventada', ativo: true };
const PED = { id: 'u-ped', nome: 'Dr. Bruno Fictício', ativo: true };
const PACIENTE = { id: 'pac-1', nome: 'Joana Fictícia', cns: CNS, nascimento: '1990-05-04', idade: 36, sexo: 'F', falecidoEm: null, codigoLegado: null, prontuario: null };

function entrar(papel: Role, extra: { permissoes?: string[]; regulacao?: boolean } = {}) {
  simulado.sessao = { papel, usuarioId: `u-${papel.toLowerCase()}`, permissoes: extra.permissoes ?? [...ROLE_PERMISSIONS[papel]], regulacao: extra.regulacao };
}

beforeEach(() => {
  simulado.respostas.clear();
  simulado.pedidos = [];
  simulado.tempoReal = [];
  entrar('RECEPCAO');
});

// ─── Gerar atendimentos ───────────────────────────────────────────────────────

function linha(n: number, extra: { nome?: string; situacao?: SituacaoNoDia; acoes?: Partial<LinhaDoDia['acoes']>; atendimento?: number; prof?: typeof MED; inicio?: string; rotulo?: string } = {}): LinhaDoDia {
  const prof = extra.prof ?? MED;
  return {
    agendamento: {
      id: `ag-${n}`,
      codigo: 700 + n,
      inicio: extra.inicio ?? `${HOJE}T10:00:00.000Z`,
      rotulo: extra.rotulo ?? '07:00',
      ficha: null,
      encaixe: false,
      agenda: prof === MED ? { id: 'agenda-12', codigo: 12, nome: 'Clínica médica' } : { id: 'agenda-3', codigo: 3, nome: 'Pediatria' },
      profissional: prof,
      tipo: { codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' },
      paciente: { ...PACIENTE, id: `pac-${n}`, nome: extra.nome ?? 'Joana Fictícia' },
      situacao: 'AGENDADO',
      confirmadoEm: null,
      chegadaEm: null,
    },
    atendimento: extra.atendimento ? { id: `enc-${extra.atendimento}`, codigo: extra.atendimento, tipo: 'AMBULATORIAL', situacao: 'ABERTO', exibida: 'ABERTO', inicio: `${HOJE}T10:05:00.000Z` } : null,
    situacao: extra.situacao ?? 'AGENDADO',
    acoes: { chegada: true, chegadaTardia: false, desfazerChegada: false, ...extra.acoes },
  } as LinhaDoDia;
}

const LINHAS = [
  linha(1, { nome: 'José Inventado' }),
  linha(2, { nome: 'Maria Exemplo', situacao: 'CHEGOU', atendimento: 4321, acoes: { chegada: false, desfazerChegada: true }, prof: PED }),
  linha(3, { nome: 'Lia Teste', situacao: 'FALTOU', acoes: { chegada: false, chegadaTardia: true } }),
  linha(4, { nome: 'Ana Exemplo', situacao: 'CONFIRMADO', inicio: `${HOJE}T10:20:00.000Z`, rotulo: '07:20' }),
];

function dia(extra: Partial<DiaDeAtendimentos> = {}): DiaDeAtendimentos {
  return {
    data: HOJE,
    linhas: LINHAS,
    porFiltro: { TODOS: 4, A_CHEGAR: 2, PRESENTES: 1, CONCLUIDOS: 0, FALTAS: 1, CANCELADOS: 0 },
    agendas: [
      { id: 'agenda-12', codigo: 12, nome: 'Clínica médica', profissional: MED },
      { id: 'agenda-3', codigo: 3, nome: 'Pediatria', profissional: PED },
    ],
    fechamento: null,
    ...extra,
  };
}

/** O dia fechado às 18:02 (21:02 UTC) pela recepção, uma vez, com o resumo. */
function fechamento(extra: Partial<FechamentoDoDia> = {}): FechamentoDoDia {
  const rita = { id: 'u-rec', nome: 'Rita Recepção' };
  return {
    data: HOJE,
    primeiroEm: `${HOJE}T21:02:00.000Z`,
    primeiroPor: rita,
    ultimoEm: `${HOJE}T21:02:00.000Z`,
    ultimoPor: rita,
    vezes: 1,
    resumo: { agendados: 4, chegadas: 2, faltas: 1, faltasLancadas: 1, realizados: 1, aguardandoPreceptor: 0, encerradosSemRegistro: 0, cancelados: 0, evasoes: 0, deixadosAbertos: 1, pendentesAnteriores: 0 },
    ...extra,
  };
}

describe('Gerar atendimentos (/atendimentos/gerar)', () => {
  it('a recepção vê os agendados do dia em cartões, com os filtros, os chips com a contagem e a seleção pelo teclado', () => {
    simulado.respostas.set('/atendimento/dia', dia());
    const h = html(createElement(GerarAtendimentosPage));
    expect(simulado.pedidos).toContain(`/atendimento/dia?data=${HOJE}`);
    expect(simulado.tempoReal).toEqual(expect.arrayContaining(['agenda.alterada', 'fila.atualizada']));
    expect(h).toContain('Gerar atendimentos');
    expect(h).toContain('Policlínica Inventada · a chegada dos agendados do dia e o fechamento do dia.');
    // O dia: hoje até 7 dias atrás; os filtros do profissional e da agenda vêm das agendas do dia.
    expect(abertura(h, 'id="gerar-dia"')).toContain(`max="${HOJE}"`);
    expect(opcoes(trecho(h, 'id="gerar-profissional"', '</select>'))).toEqual(['Todos', 'Dr. Bruno Fictício', 'Dra. Clara Inventada']);
    expect(opcoes(trecho(h, 'id="gerar-agenda"', '</select>'))).toEqual(['Todas', '3 · Pediatria', '12 · Clínica médica']);
    expect(abertura(h, 'id="gerar-busca"')).toContain('aria-keyshortcuts="/"');
    // Os filtros rápidos com a contagem da API.
    expect(h).toContain('role="group" aria-label="Situação no dia"');
    expect(texto(h)).toContain(`${FILTROS_DO_DIA.TODOS.rotulo} (4)`);
    expect(texto(h)).toContain(`${FILTROS_DO_DIA.A_CHEGAR.rotulo} (2)`);
    const chips = trecho(h, 'aria-label="Situação no dia"', '</div>');
    expect(abertura(chips, `>${FILTROS_DO_DIA.TODOS.rotulo}`)).toContain('aria-pressed="true"');
    expect(abertura(chips, `>${FILTROS_DO_DIA.FALTAS.rotulo}`)).toContain('aria-pressed="false"');
    // As abas: as chegadas e o fechamento.
    expect(h).toContain('Chegadas');
    expect(h).toContain('Fechar o dia');
    // No servidor (o celular), os cartões: sem tabela e sem rolagem lateral.
    expect(h).not.toContain('<table');
    expect(h).toMatch(/<ul[^>]*aria-label="Agendados de [^"]+"/);
    expect(h).toContain('4 agendados.');
    // A caixa só em quem pode chegar; as ações de cada linha dizem de quem são.
    expect(h.match(/data-caixa-da-linha/g)).toHaveLength(2);
    expect(h).toContain('aria-label="Selecionar José Inventado, 07:00"');
    expect(h).toContain('aria-label="Selecionar Ana Exemplo, 07:20"');
    expect(h).toContain('aria-label="Registrar a chegada de José Inventado"');
    expect(h).toContain('aria-label="Desfazer chegada de Maria Exemplo"');
    expect(h).toContain('aria-label="Chegada tardia de Lia Teste"');
    // A recepção não lê o prontuário: o número do atendimento sem o link.
    expect(h).toContain('Nº 4321');
    expect(h).not.toContain(`href="${linkDoAtendimento('enc-4321')}"`);
    // A barra do lote: os atalhos no botão e no texto.
    expect(h).toContain('Nenhum selecionado');
    expect(abertura(h, 'title="Selecionar os a chegar (Alt+A)"')).toContain('aria-keyshortcuts="Alt+A"');
    const registrar = abertura(h, 'aria-keyshortcuts="Control+Enter"');
    expect(registrar).toContain('disabled=""');
    expect(h).toContain('Registrar chegada (0)');
    expect(h).toContain('Atalhos:');
  });

  it('o dia fechado avisa quando e por quem; o dia sem agendado diz o que fazer', () => {
    simulado.respostas.set('/atendimento/dia', dia({ fechamento: fechamento() }));
    let h = html(createElement(GerarAtendimentosPage));
    expect(h).toContain('Fechado às 18:02 por Rita Recepção.');
    expect(h).toContain('Fechar o dia (fechado)');
    expect(h).toContain('entra pela chegada tardia');

    simulado.respostas.set('/atendimento/dia', dia({ linhas: [], porFiltro: { TODOS: 0, A_CHEGAR: 0, PRESENTES: 0, CONCLUIDOS: 0, FALTAS: 0, CANCELADOS: 0 }, agendas: [] }));
    h = html(createElement(GerarAtendimentosPage));
    expect(h).toContain('Nenhum agendado neste dia');
    expect(h).toContain('quem chega sem agendamento é atendido pela Recepção');
    expect(h).not.toContain('Registrar chegada (');
  });

  it('quem não gera atendimentos (o médico) vê o aviso e a tela não pede o dia', () => {
    entrar('MEDICO');
    const h = html(createElement(GerarAtendimentosPage));
    expect(h).toContain('Só a recepção e a gestão registram as chegadas e fecham o dia');
    expect(h).toContain('href="/atendimentos"');
    expect(simulado.pedidos.some((p) => p.startsWith('/atendimento/dia'))).toBe(false);
  });

  it('a tabela (tela larga): a caixa do cabeçalho, a linha marcada e o atendimento com link para quem lê o prontuário', () => {
    const acoes = { chegada: nada, tardia: nada, desfazer: nada };
    const h = html(
      createElement(TabelaDoDia, {
        linhas: LINHAS,
        selecionados: new Set(['ag-1']),
        onAlternar: nada,
        fuso: FUSO,
        abreAtendimento: true,
        acoes,
        chegando: null,
        legenda: 'Agendados de hoje',
        cabecalho: createElement(CaixaGeral, { estado: 'alguns', disabled: false, onChange: nada }),
      }),
    );
    expect(h).toContain('<caption class="sr-only">Agendados de hoje</caption>');
    expect(h).toContain('aria-label="Marcar todos os a chegar mostrados"');
    expect(abertura(h, 'aria-label="Selecionar José Inventado, 07:00"')).toContain('checked=""');
    expect(abertura(h, 'aria-label="Selecionar Ana Exemplo, 07:20"')).not.toContain('checked=""');
    expect(h).toContain(`href="${linkDoAtendimento('enc-4321')}"`);
    expect(h).toContain('(abrir o atendimento de Maria Exemplo)');
    expect(h).toContain('12 · Clínica médica · Dra. Clara Inventada');
    expect(h).toContain('<th scope="row"');
    // Depois de uma ação da linha, a tela recarrega e o foco vai para o primeiro botão que a linha ainda tem (alvoDoFoco);
    // depois do lote, para o título do resultado, depois do render (antes, um setTimeout corria antes do render).
    expect(h).toContain('data-acoes-de="ag-1"');
    const pagina = readFileSync(fileURLToPath(new URL('../src/app/(app)/atendimentos/gerar/page.tsx', import.meta.url)), 'utf8');
    expect(pagina).toContain('document.querySelector<HTMLElement>(`[data-acoes-de="${foco.agendamentoId}"] button:not(:disabled)`)');
    expect(pagina.match(/setFoco\(\{ alvo: 'resultado' \}\)/g)).toHaveLength(2);
    expect(pagina.match(/onFeito=\{\(\) => void recarregarEFocar\(dialogo\.linha\)\}/g)).toHaveLength(2);
    expect(pagina).toContain("void r.reload().then(() => setFoco({ alvo: 'linha', agendamentoId: l.agendamento.id }))");
    expect(pagina).not.toContain('setTimeout(() => tituloDoResultado');
  });

  it('a chegada indo à API (da linha e do lote): o botão fica ocupado sem desabilitar, e o foco não vai ao corpo da página', () => {
    const acoes = { chegada: nada, tardia: nada, desfazer: nada };
    const h = html(
      createElement(TabelaDoDia, { linhas: LINHAS, selecionados: new Set<string>(), onAlternar: nada, fuso: FUSO, abreAtendimento: false, acoes, chegando: 'ag-1', legenda: 'Agendados de hoje', cabecalho: null }),
    );
    // Desabilitado, o navegador tirava o foco do botão; na recusa da API, o aviso não o devolvia (ficava no corpo).
    const ocupado = abertura(h, 'aria-label="Registrar a chegada de José Inventado"');
    expect(ocupado).toContain('aria-busy="true"');
    expect(ocupado).toContain('aria-disabled="true"');
    expect(ocupado).not.toMatch(/\sdisabled=""/);
    // Só a linha que está indo à API.
    expect(abertura(h, 'aria-label="Registrar a chegada de Ana Exemplo"')).not.toMatch(/aria-busy|aria-disabled|\sdisabled=""/);
    // O lote: ocupado enquanto envia; desabilitado só sem ninguém escolhido.
    const pagina = readFileSync(fileURLToPath(new URL('../src/app/(app)/atendimentos/gerar/page.tsx', import.meta.url)), 'utf8');
    expect(pagina).toMatch(/<BotaoOcupavel\s+onClick=\{registrar\}\s+ocupado=\{enviando\}\s+disabled=\{!sel\.size\}/);
    expect(pagina).not.toContain('loading={enviando}');
  });

  it('o resultado do lote: um por pessoa, a recusa primeiro, com o aberto que impede e o "Resolver"', () => {
    const r = {
      itens: [
        {
          agendamentoId: 'ag-1',
          resultado: 'REGISTRADA' as const,
          atendimento: { id: 'enc-101', codigo: 101, tipo: 'AMBULATORIAL' as const, situacao: 'ABERTO' as const, exibida: 'ABERTO' as const, inicio: `${HOJE}T10:01:00.000Z` },
          erro: null,
        },
        {
          agendamentoId: 'ag-4',
          resultado: 'RECUSADA' as const,
          atendimento: { id: 'enc-99', codigo: 99, tipo: 'AMBULATORIAL' as const, situacao: 'ABERTO' as const, exibida: 'ABERTO' as const, inicio: '2026-12-09T10:00:00.000Z' },
          erro: { codigo: 'ATENDIMENTO_ABERTO', mensagem: 'A pessoa já tem um atendimento aberto.' },
        },
      ],
      registradas: 1,
      jaRegistradas: 0,
      recusadas: 1,
    };
    const h = html(createElement(ResultadoDoLote, { resumo: resumoDoLote(r), itens: itensDoResultado(r, LINHAS, FUSO), abreAtendimento: false, onResolver: nada, onFechar: nada }));
    expect(h).toContain('Resultado da chegada');
    expect(h).toContain('1 chegada registrada e 1 não registrada. Os não registrados continuam marcados.');
    expect(h.indexOf('Ana Exemplo')).toBeLessThan(h.indexOf('José Inventado'));
    expect(h).toContain('A pessoa já tem um atendimento aberto.');
    expect(h).toContain('Resolver o atendimento nº 99');
    expect(h).toContain('nº 101');
    expect(h).not.toContain('href=');
    expect(h).toContain('aria-label="Fechar o resultado da chegada"');
  });

  it('os diálogos da linha: a confirmação do lote (Enter confirma), a chegada tardia e desfazer a chegada, com o motivo', () => {
    let h = html(createElement(ConfirmarLoteDialog, { n: 12, onConfirmar: nada, onFechar: nada }));
    expect(h).toContain('aria-label="Registrar as chegadas"');
    expect(h).toContain('Registrar a chegada de 12 pessoas? Cada uma abre um atendimento.');
    expect(abertura(h, '>Registrar as 12 chegadas')).toContain('aria-keyshortcuts="Enter Control+Enter"');

    h = html(createElement(ChegadaTardiaDialog, { linha: LINHAS[2]!, horario: '07:00', onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Chegada tardia"');
    expect(h).toContain('Agendamento nº 703 · 07:00 · falta lançada');
    expect(abertura(h, 'id="tardia-motivo"')).toContain('aria-required="true"');
    expect(h).toContain('Registrar a chegada tardia');

    h = html(createElement(DesfazerChegadaDialog, { linha: LINHAS[1]!, horario: '07:00', onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Desfazer a chegada"');
    expect(h).toContain('Agendamento nº 702 · 07:00 · atendimento nº 4321');
    expect(h).toContain('O que vai acontecer');
    expect(h).toContain('atendimento nº 4321 é cancelado');
    expect(abertura(h, 'id="desfazer-motivo"')).toContain('aria-required="true"');
  });
});

// ─── Fechar o dia ─────────────────────────────────────────────────────────────

const acoesDoAtendimento = (extra: Partial<AcoesDoAtendimento> = {}): AcoesDoAtendimento => ({
  assumir: false,
  assumirComoAcademico: false,
  registrar: false,
  enviarAoPreceptor: false,
  encerrar: false,
  evasao: false,
  cancelar: false,
  desfazerChegada: false,
  prescrever: false,
  solicitarExame: false,
  encaminhar: false,
  atestado: false,
  comprovante: false,
  trocarPreceptor: false,
  motivos: {},
  ...extra,
});

function aberto(extra: Partial<ItemAtendimento> = {}): ItemAtendimento {
  return {
    id: 'enc-501',
    codigo: 501,
    tipo: 'AMBULATORIAL',
    situacao: 'ABERTO',
    exibida: 'ABERTO',
    inicio: `${HOJE}T10:30:00.000Z`,
    paciente: PACIENTE,
    responsavel: null,
    academico: null,
    agendamento: null,
    classificacao: null,
    registradoDepois: false,
    abertoDesde: null,
    acoes: acoesDoAtendimento(),
    ...extra,
  };
}

const PREVIA: PreviaFechamento = { data: HOJE, faltasALancar: 3, aindaNoHorario: 1, abertosDoDia: 2, pendentesAnteriores: 0, fechamento: null };

function listaDeAbertos(itens: ItemAtendimento[]): ListaAtendimentos {
  const zero = { ABERTO: 0, TRIADO: 0, EM_ATENDIMENTO: 0, REALIZADO: 0, AGUARDANDO_PRECEPTOR: 0, ENCERRADO_SEM_REGISTRO: 0, CANCELADO: 0, EVADIU: 0 };
  return { itens, total: itens.length, pagina: 1, porPagina: 100, porSituacao: { ...zero, ABERTO: itens.length } };
}

describe('o comprovante de comparecimento pela recepção (sem o prontuário)', () => {
  it('Gerar atendimentos: a recepção tem o Comprovante na linha de quem chegou (com atendimento); a gestão, sem fila.emitir, não', () => {
    simulado.respostas.set('/atendimento/dia', dia());
    const h = html(createElement(GerarAtendimentosPage));
    expect(h).toContain('aria-label="Imprimir o comprovante de comparecimento de Maria Exemplo"');
    expect(h.match(/Imprimir o comprovante de comparecimento de/g)).toHaveLength(1);
    expect(texto(trecho(h, 'aria-label="Imprimir o comprovante de comparecimento de Maria Exemplo"', '</button>'))).toContain('Comprovante');
    entrar('GESTOR');
    expect(html(createElement(GerarAtendimentosPage))).not.toContain('comprovante de comparecimento');
  });

  it('Recepção: a aba Comprovantes busca os atendimentos de hoje e dá o Comprovante a quem ele vale; o diálogo imprime com o acompanhante', () => {
    simulado.respostas.set(
      '/atendimento/lista',
      listaDeAbertos([
        aberto({ situacao: 'ENCERRADO', exibida: 'REALIZADO', acoes: acoesDoAtendimento({ comprovante: true }) }),
        aberto({ id: 'enc-502', codigo: 502, situacao: 'CANCELADO', exibida: 'CANCELADO', paciente: { ...PACIENTE, id: 'pac-2', nome: 'Lia Teste' } }),
      ]),
    );
    const h = html(createElement(ComprovantesDeHoje));
    expect(simulado.pedidos).toContain(`/atendimento/lista?data=${HOJE}`);
    expect(h).toContain('Buscar o atendimento de hoje');
    expect(h).toContain('Nome, CNS, CPF ou número do atendimento');
    expect(h).toContain('2 atendimentos.');
    expect(h).toContain('aria-label="Imprimir o comprovante de comparecimento de Joana Fictícia"');
    // O cancelado não tem comprovante (a API recusa).
    expect(h).not.toContain('comprovante de comparecimento de Lia Teste');
    expect(h).toContain('nº 502');
    // O diálogo: para a recepção, a API lista só o comprovante (e as impressões dele).
    simulado.respostas.set('/atendimento/encounters/enc-501/documentos', {
      disponiveis: [{ tipo: 'COMPROVANTE', rotulo: 'Comprovante de comparecimento', referenciaId: null, descricao: 'Da chegada ao encerramento do atendimento', disponivel: true, motivo: null }],
      impressos: [],
    });
    const d = html(createElement(DocumentosDialog, { atendimentoId: 'enc-501', codigo: 501, onFechar: nada }));
    expect(d).toContain('aria-label="Imprimir Comprovante de comparecimento"');
    expect(d).toContain('Acompanhante (opcional)');
    // A tela da Recepção tem a aba, para quem emite a senha e gera os atendimentos.
    const recepcao = readFileSync(fileURLToPath(new URL('../src/app/(app)/recepcao/page.tsx', import.meta.url)), 'utf8');
    expect(recepcao).toContain("{ value: 'comprovantes', label: 'Comprovantes' }");
    expect(recepcao).toContain('<ComprovantesDeHoje />');
  });
});

describe('Fechar o dia', () => {
  const sessao = { papel: 'RECEPCAO' as Role, permissoes: ROLE_PERMISSIONS.RECEPCAO };

  it('a prévia, os abertos com as ações que valem (a sugerida em destaque, o motivo das que não valem) e o botão que lança as faltas', () => {
    simulado.respostas.set('/atendimento/dia/fechamento', PREVIA);
    simulado.respostas.set(
      '/atendimento/lista',
      listaDeAbertos([
        aberto({ acoes: acoesDoAtendimento({ encerrar: true, cancelar: true, evasao: false, motivos: { evasao: 'Há um rascunho: assine ou descarte antes' } }) }),
        aberto({ id: 'enc-502', codigo: 502, paciente: { ...PACIENTE, id: 'pac-2', nome: 'Lia Teste' }, acoes: acoesDoAtendimento({ evasao: true }) }),
      ]),
    );
    const h = html(createElement(FecharODia, { data: HOJE, fuso: FUSO, sessao, busca: '', onBusca: nada, onMudou: nada }));
    expect(simulado.pedidos).toContain(`/atendimento/dia/fechamento?data=${HOJE}`);
    expect(simulado.pedidos).toContain(`/atendimento/lista?data=${HOJE}&abertos=true&semInternacao=true&situacao=ABERTO%2CTRIADO%2CEM_ATENDIMENTO&porPagina=100`);
    expect(h).toContain('Prévia de ');
    for (const rotulo of ['Faltas a lançar', 'Ainda no horário', 'Abertos do dia', 'Pendentes de antes']) expect(h).toContain(rotulo);
    expect(h).toContain('id="fechar-abertos"');
    expect(abertura(h, 'id="fechar-busca"')).toContain('type="search"');
    expect(h).toContain('aria-label="Ações do atendimento nº 501"');
    // A sugerida (encerrar) em destaque; a evasão desabilitada com o motivo ligado.
    expect(abertura(h, '>Evasão (saiu sem terminar)')).toContain('disabled=""');
    expect(abertura(h, '>Evasão (saiu sem terminar)')).toContain('aria-describedby="aberto-enc-501-motivos"');
    expect(h).toContain('id="aberto-enc-501-motivos"');
    expect(h).toContain('Evasão: Há um rascunho: assine ou descarte antes');
    expect(h).toContain('aria-pressed="false"');
    expect(h).toContain('Deixar aberto');
    expect(h).toContain('Lançar as 3 faltas e fechar o dia');
  });

  it('o dia já fechado e sem aberto: o aviso de quem fechou e "o dia está pronto para fechar"', () => {
    simulado.respostas.set('/atendimento/dia/fechamento', {
      ...PREVIA,
      faltasALancar: 0,
      fechamento: fechamento(),
    });
    simulado.respostas.set('/atendimento/lista', listaDeAbertos([]));
    const h = html(createElement(FecharODia, { data: HOJE, fuso: FUSO, sessao, busca: '', onBusca: nada, onMudou: nada }));
    expect(h).toContain('Fechado às 18:02 por Rita Recepção.');
    expect(h).toContain('Nenhum atendimento aberto: o dia está pronto para fechar.');
    expect(h).toContain('</svg> Fechar o dia</button>');
  });

  it('os diálogos do fechamento: a confirmação clara, encerrar com o desfecho, cancelar com o motivo e a evasão', () => {
    let h = html(createElement(FecharDiaDialog, { previa: PREVIA, dia: 'Quinta-feira, 10/12/2026', onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Fechar o dia"');
    expect(h).toContain('3 agendados sem chegada viram falta.');
    expect(h).toContain('2 atendimentos abertos ficam abertos e entram no resumo.');
    expect(abertura(h, 'title="Lançar as 3 faltas e fechar o dia (Ctrl+Enter)"')).toContain('aria-keyshortcuts="Enter Control+Enter"');
    h = html(createElement(FecharDiaDialog, { previa: { ...PREVIA, fechamento: fechamento({ primeiroPor: null, ultimoPor: null }) }, dia: 'hoje', onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Fechar o dia de novo"');

    const desfechos = desfechosDoEncerramento(sessao, false);
    h = html(createElement(EncerrarAbertoDialog, { item: aberto(), desfechos, onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Encerrar o atendimento"');
    expect(h).toContain('Atendimento nº 501 · sem agendamento');
    expect(h).not.toContain('value="EVASAO"');
    if (desfechos.includes('ALTA')) expect(abertura(h, 'value="ALTA"')).toContain('checked=""');

    h = html(createElement(CancelarAbertoDialog, { item: aberto(), onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Cancelar o atendimento"');
    expect(h).toContain('id="cancelar-aberto-efeitos"');
    expect(abertura(h, 'id="cancelar-aberto-motivo"')).toContain('aria-required="true"');

    h = html(createElement(EvasaoAbertoDialog, { item: aberto(), onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Registrar a evasão"');
    expect(h).toContain('não conta como realizado');
  });
});

// ─── Encaminhamentos ──────────────────────────────────────────────────────────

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

const OFTALMO = destino({
  id: 'd-oftalmo',
  codigo: 'OFTALMOLOGIA',
  nome: 'Oftalmologia',
  via: 'EXTERNO',
  cbo: '225265',
  cboRotulo: 'Médico oftalmologista',
  tipoVaga: null,
  protocolo: { codigo: 'OFTALMOLOGIA', nome: 'Oftalmologia' },
  agendasAtivas: null,
  ordem: 1,
});
const PSICO = destino({ id: 'd-psico', codigo: 'PSICOLOGIA', nome: 'Psicologia', tipo: 'SERVICO', cbo: '251510', cboRotulo: 'Psicólogo clínico', protocolo: null, agendasAtivas: 0, ordem: 5 });
const ANTIGO = destino({ id: 'd-antigo', codigo: 'NUTRI_ANTIGA', nome: 'Nutrição (antiga)', cbo: '223710', cboRotulo: 'Nutricionista', protocolo: null, ativo: false, ordem: 2 });

const nenhumaAcao: AcoesDoEncaminhamento = { agendar: false, imprimirGuia: false, acompanhar: [], cancelar: false };

function item(extra: Partial<ItemEncaminhamento> = {}): ItemEncaminhamento {
  return {
    id: 'r1',
    codigo: 123,
    protocolo: 'ENC-2026-000123',
    criadoEm: `${HOJE}T13:00:00.000Z`,
    paciente: PACIENTE,
    atendimento: { id: 'enc-1', codigo: 4321, tipo: 'AMBULATORIAL', situacao: 'EM_ATENDIMENTO', exibida: 'EM_ATENDIMENTO', inicio: `${HOJE}T12:00:00.000Z` },
    unidade: { id: 'un-1', cnes: '9000001', nome: 'Policlínica Inventada', externa: false },
    destino: { id: 'd-cardio', nome: 'Cardiologia', tipo: 'ESPECIALIDADE' },
    via: 'INTERNO',
    cbo: '225120',
    prioridade: 'AMARELA',
    situacao: 'AGUARDANDO_VAGA',
    exibida: 'AGUARDANDO_VAGA',
    solicitante: { id: MED.id, nome: MED.nome },
    agendamento: null,
    marcadoFora: null,
    legado: null,
    acoes: { agendar: true, imprimirGuia: false, acompanhar: [], cancelar: true },
    ...extra,
  };
}

const AGENDAMENTO = {
  id: 'ag-9',
  codigo: 9,
  data: '2026-12-16',
  inicio: '2026-12-16T10:20:00.000Z',
  rotulo: '07:20',
  agenda: { id: 'agenda-cardio', codigo: 21, nome: 'Cardiologia' },
  profissional: { id: 'p-c', nome: 'Dr. Caio Exemplo', ativo: true },
  tipo: { codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' },
  situacao: 'AGENDADO',
  canal: 'ENCAMINHADO',
} as unknown as NonNullable<ItemEncaminhamento['agendamento']>;

const EXTERNO = item({
  id: 'r2',
  codigo: 124,
  protocolo: 'ENC-2026-000124',
  destino: { id: 'd-oftalmo', nome: 'Oftalmologia', tipo: 'ESPECIALIDADE' },
  via: 'EXTERNO',
  cbo: '225265',
  prioridade: 'VERDE',
  situacao: 'EMITIDO',
  exibida: 'EMITIDO',
  acoes: { agendar: false, imprimirGuia: true, acompanhar: ['MARCADO_FORA', 'REALIZADO', 'OBSERVACAO'], cancelar: true },
});

function evento(id: string, em: string, extra: Partial<EventoDoEncaminhamento> = {}): EventoDoEncaminhamento {
  return {
    id,
    tipo: 'CRIADO',
    rotulo: 'Encaminhado',
    em,
    usuario: { id: MED.id, nome: MED.nome },
    papel: 'MEDICO',
    unidade: { id: 'un-1', cnes: '9000001', nome: 'Policlínica Inventada', externa: false },
    de: null,
    para: 'AGUARDANDO_VAGA',
    observacao: null,
    dados: {},
    ...extra,
  };
}

function detalhe(base: ItemEncaminhamento, extra: Partial<DetalheEncaminhamento> = {}): DetalheEncaminhamento {
  return {
    ...base,
    motivo: 'Dor torácica aos esforços há 2 meses.',
    cid: 'I209',
    criterios: [{ codigo: 'ANGINA_INSTAVEL', descricao: 'Angina instável' }],
    pendenciasDoProtocolo: [],
    realizadoEm: null,
    contrarreferencia: null,
    cancelamento: null,
    orientacoes: null,
    eventos: [evento('e1', `${HOJE}T13:00:00.000Z`)],
    ...extra,
  };
}

function lista(itens: ItemEncaminhamento[], extra: Partial<ListaEncaminhamentos> = {}): ListaEncaminhamentos {
  const porSituacao = Object.fromEntries(['AGUARDANDO_VAGA', 'AGENDADO', 'EMITIDO', 'REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO', 'NAO_COMPARECEU', 'AGENDAMENTO_CANCELADO'].map((s) => [s, 0])) as Record<
    SituacaoExibidaEncaminhamento,
    number
  >;
  for (const i of itens) porSituacao[i.exibida] = (porSituacao[i.exibida] ?? 0) + 1;
  return { itens, total: itens.length, pagina: 1, porPagina: 50, porSituacao, ...extra };
}

function encontro(extra: Partial<EncounterDetail> = {}): EncounterDetail {
  return {
    id: 'enc-1',
    unitId: 'un-1',
    patientId: 'pac-1',
    kind: 'AMBULATORIAL',
    status: 'EM_ATENDIMENTO',
    mainCid: null,
    outcome: null,
    startedAt: `${HOJE}T12:00:00.000Z`,
    endedAt: null,
    responsibleId: MED.id,
    unit: { name: 'Policlínica Inventada', type: 'POLICLINICA', cnes: '9000001' },
    patient: { id: 'pac-1', name: 'Joana Fictícia', socialName: null, cns: CNS, cpf: null, birthDate: '1990-05-04', sex: 'F', age: 36, allergies: [], conditions: [] },
    triages: [],
    notes: [],
    prescriptions: [],
    examRequests: [],
    admission: null,
    code: 4321,
    ...extra,
  } as EncounterDetail;
}

describe('a aba Encaminhamentos do atendimento', () => {
  const props = (extra: Partial<Parameters<typeof EncaminhamentosDoAtendimento>[0]> = {}) => ({ encounter: encontro(), cid: 'I209', resumo: 'Avaliação: dor torácica.', podeEncaminhar: true, ...extra });

  it('o médico vê os encaminhamentos do atendimento, Encaminhar, a guia do externo e, na demonstração, a regulação', () => {
    entrar('MEDICO');
    simulado.respostas.set('/encaminhamentos', lista([item({ situacao: 'AGENDADO', exibida: 'AGENDADO', agendamento: AGENDAMENTO, acoes: { ...nenhumaAcao, cancelar: true } }), EXTERNO]));
    const h = html(createElement(EncaminhamentosDoAtendimento, props()));
    expect(simulado.pedidos).toContain('/encaminhamentos?atendimentoId=enc-1&porPagina=200');
    expect(h).toContain('Encaminhamentos deste atendimento');
    expect(abertura(h, 'id="enc-novo"')).not.toContain('disabled=""');
    expect(h).toContain('aria-label="Abrir o encaminhamento ENC-2026-000123 para Cardiologia"');
    expect(h).toContain('ENC-2026-000123 · Interno');
    expect(h).toContain('Qua, 16/12 · 07:20 · 21 · Cardiologia');
    expect(h).toContain('aria-label="Imprimir a guia do encaminhamento ENC-2026-000124"');
    expect(h).not.toContain('aria-label="Imprimir a guia do encaminhamento ENC-2026-000123"');
    expect(h).toContain('<span class="sr-only">Prioridade: </span>');
    // Sem a chave (a demonstração), a regulação própria continua no atendimento.
    expect(h).toContain('Regulação');
    expect(h).toContain('Painel da regulação (simulado)');
  });

  it('com a regulação desligada (a UNIRG), a aba só tem os encaminhamentos', () => {
    entrar('MEDICO', { regulacao: false });
    simulado.respostas.set('/encaminhamentos', lista([]));
    const h = html(createElement(EncaminhamentosDoAtendimento, props()));
    expect(h).not.toContain('Painel da regulação (simulado)');
    expect(h).not.toContain('reg-atendimento-titulo');
    expect(h).toContain('Nenhum encaminhamento neste atendimento.');
    expect(h).toContain('o externo sai com a guia de referência');
  });

  it('no atendimento encerrado, Encaminhar fica desabilitado com o motivo ligado ao botão', () => {
    entrar('MEDICO', { regulacao: false });
    simulado.respostas.set('/encaminhamentos', lista([]));
    const h = html(createElement(EncaminhamentosDoAtendimento, props({ encounter: encontro({ status: 'ENCERRADO' }), podeEncaminhar: false })));
    const botao = abertura(h, 'aria-describedby="enc-novo-motivo"');
    expect(botao).toContain('disabled=""');
    expect(h).toContain('O atendimento está encerrado: encaminhe num atendimento aberto.');
    expect(h).not.toContain('id="enc-novo"');
  });

  it('o acadêmico não lê nem encaminha: a aba diz isso e não pede a lista', () => {
    entrar('ACADEMICO');
    const h = html(createElement(EncaminhamentosDoAtendimento, props({ podeEncaminhar: false })));
    expect(h).toContain('Seu perfil não vê os encaminhamentos nem a regulação.');
    expect(simulado.pedidos.some((p) => p.startsWith('/encaminhamentos'))).toBe(false);
  });
});

describe('Encaminhar', () => {
  const props = {
    atendimentoId: 'enc-1',
    paciente: { id: 'pac-1', nome: 'Joana Fictícia', sexo: 'F' as const },
    codigo: 4321,
    cid: 'I209',
    resumo: 'Avaliação: dor torácica.\nPlano: cardiologia.',
    onFechar: nada,
    onFeito: nada,
  };

  it('os destinos ativos agrupados (o interno sem agenda avisa), a prioridade, o motivo pré-preenchido, o CID e o atalho', () => {
    simulado.respostas.set('/encaminhamentos/destinos', [destino(), OFTALMO, PSICO, ANTIGO]);
    const h = html(createElement(EncaminharDialog, props));
    expect(h).toContain('aria-label="Encaminhar"');
    expect(h).toContain('Atendimento nº 4321');
    expect(h).toContain('<optgroup label="Interno (agenda da instituição)">');
    expect(h).toContain('<optgroup label="Externo (guia de referência)">');
    expect(opcoes(trecho(h, 'id="enc-destino"', '</select>'))).toEqual(['Escolha o destino', 'Psicologia (sem agenda ativa: fica aguardando vaga)', 'Cardiologia', 'Oftalmologia']);
    expect(abertura(h, 'id="enc-destino"')).toContain('aria-required="true"');
    expect(h.match(/name="enc-prioridade-opcao"/g)).toHaveLength(4);
    expect(h).toContain('Avaliação: dor torácica.\nPlano: cardiologia.</textarea>');
    expect(abertura(h, 'id="enc-cid"')).toContain('value="I20.9"');
    expect(abertura(h, 'id="enc-observacao"')).toContain('maxLength="2000"');
    // Sem destino escolhido, ainda não há horário a escolher.
    expect(h).not.toContain('id="enc-vaga"');
    const botao = abertura(h, 'title="Encaminhar (Ctrl+Enter)"');
    expect(botao).toContain('aria-keyshortcuts="Control+Enter"');
    expect(botao).not.toContain('disabled=""');
  });

  it('atendimento com SOAP e atestado depois: o motivo vem da avaliação e do plano do SOAP, não do texto do atestado', () => {
    simulado.respostas.set('/encaminhamentos/destinos', [destino(), OFTALMO]);
    const nota = (extra: Partial<EncounterDetail['notes'][number]>): EncounterDetail['notes'][number] => ({
      id: 'n-1',
      kind: 'SOAP',
      status: 'ASSINADO',
      subjective: null,
      objective: null,
      assessment: null,
      plan: null,
      codes: [],
      data: {},
      authorId: MED.id,
      authorName: MED.nome,
      role: 'MEDICO',
      cbo: '225125',
      signedAt: `${HOJE}T12:30:00.000Z`,
      auditHash: null,
      createdAt: `${HOJE}T12:10:00.000Z`,
      ...extra,
    });
    const notas = [
      nota({ assessment: 'Pneumonia adquirida na comunidade, sem sinais de gravidade.', plan: 'Amoxicilina por 7 dias.', codes: ['CID10:J189'] }),
      nota({ id: 'n-2', kind: 'ATESTADO', plan: 'Atestado de 3 dia(s) de afastamento.', createdAt: `${HOJE}T12:40:00.000Z` }),
    ];
    const h = html(createElement(EncaminharDialog, { ...props, cid: 'J189', resumo: resumoParaEncaminhar(notas, MED.id) }));
    expect(h).toContain('Pneumonia adquirida na comunidade, sem sinais de gravidade.\nAmoxicilina por 7 dias.</textarea>');
    expect(h).not.toContain('Atestado de 3 dia(s) de afastamento.');
    // A aba do atendimento recebe o motivo por essa regra (antes era o último registro, que podia ser o atestado).
    const pagina = readFileSync(fileURLToPath(new URL('../src/app/(app)/atendimento/page.tsx', import.meta.url)), 'utf8');
    expect(pagina).toContain('resumo={resumoParaEncaminhar(e.notes, usuarioId)}');
    expect(pagina).not.toContain('notes.at(-1)');
  });

  it('sem destino no catálogo, avisa onde a gestão cadastra', () => {
    simulado.respostas.set('/encaminhamentos/destinos', []);
    const h = html(createElement(EncaminharDialog, props));
    expect(h).toContain('Nenhum destino no catálogo');
    expect(h).toContain('na aba Destinos');
  });

  it('o horário do interno: o próximo livre, um da lista ou aguardando vaga; o erro ligado ao grupo', () => {
    const vaga = (inicio: string, rotulo: string): VagaLivre => ({
      agenda: { id: 'agenda-cardio', codigo: 21, nome: 'Cardiologia', profissional: { id: 'p-c', nome: 'Dr. Caio Exemplo', ativo: true }, cbo: '225120' },
      data: '2026-12-16',
      inicio,
      rotulo,
      ficha: null,
      posicao: 1,
    });
    simulado.respostas.set('/encaminhamentos/destinos/d-cardio/vagas', { destino: destino(), vagas: [vaga('2026-12-16T10:20:00.000Z', '07:20'), vaga('2026-12-16T10:40:00.000Z', '07:40')] });
    let h = html(
      createElement(EscolhaDoHorario, { id: 'enc-vaga', destinoId: 'd-cardio', pacienteId: 'pac-1', modo: 'ESCOLHIDA', vaga: null, onChange: nada, erro: 'Escolha um horário da lista (ou o próximo livre)', versao: 0 }),
    );
    expect(simulado.pedidos).toContain('/encaminhamentos/destinos/d-cardio/vagas?limite=10&pacienteId=pac-1');
    expect(abertura(h, 'id="enc-vaga"')).toContain('aria-describedby="enc-vaga-erro"');
    expect(h).toContain('O próximo horário livre');
    expect(h).toContain('Agora: Qua, 16/12 · 07:20 · Dr. Caio Exemplo (21 · Cardiologia)');
    expect(h).toContain('role="group" aria-label="Ou escolha um horário"');
    expect(h.match(/name="enc-vaga-opcao"/g)).toHaveLength(4);
    expect(h).toContain('Deixar aguardando vaga');
    expect(h).toContain('id="enc-vaga-erro"');

    // No Agendar do detalhe, sem horário livre: o aviso, sem "aguardando vaga".
    simulado.respostas.set('/encaminhamentos/destinos/d-cardio/vagas', { destino: destino(), vagas: [] });
    h = html(createElement(EscolhaDoHorario, { id: 'agendar-vaga', destinoId: 'd-cardio', pacienteId: 'pac-1', modo: 'PROXIMA', vaga: null, onChange: nada, aguardar: false, versao: 0 }));
    expect(h).toContain('Nenhum horário livre nas agendas de Cardiologia agora.');
    expect(h).not.toContain('Deixar aguardando vaga');
  });
});

describe('a lista /encaminhamentos', () => {
  it('o médico: Enviados e Recebidos, a busca com o atalho, os filtros recolhidos no celular, os chips, os cartões e as páginas', () => {
    entrar('MEDICO');
    simulado.respostas.set('/encaminhamentos/destinos?ativos=false', [ANTIGO]);
    simulado.respostas.set('/encaminhamentos/destinos', [destino(), OFTALMO]);
    simulado.respostas.set('/encaminhamentos', lista([item(), EXTERNO], { total: 120, pagina: 1, porPagina: 50 }));
    const h = html(createElement(EncaminhamentosPage));
    expect(simulado.pedidos).toContain('/encaminhamentos?lado=ENVIADOS');
    expect(simulado.tempoReal).toContain('agenda.alterada');
    expect(h).toContain('role="tablist"');
    expect(h).toContain('Enviados');
    expect(h).toContain('Recebidos');
    expect(h).not.toContain('>Destinos<');
    expect(abertura(h, 'id="enc-busca"')).toContain('aria-keyshortcuts="/"');
    expect(h).toContain('Protocolo (ENC-2026-000123 ou o número), nome ou CNS da pessoa');
    const filtros = abertura(h, 'aria-controls="enc-filtros"');
    expect(filtros).toContain('aria-expanded="false"');
    expect(abertura(h, 'id="enc-filtros"')).toContain('max-lg:hidden');
    expect(opcoes(trecho(h, 'id="enc-periodo"', '</select>'))).toEqual(['Últimos 30 dias', 'Escolher as datas']);
    expect(opcoes(trecho(h, 'id="enc-destino"', '</select>'))).toEqual(['Todos', 'Oftalmologia', 'Cardiologia', 'Nutrição (antiga) (desativado)']);
    expect(opcoes(trecho(h, 'id="enc-prioridade"', '</select>'))).toEqual(['Todas', 'Emergência', 'Urgência', 'Prioridade', 'Eletivo']);
    expect(h).toContain('role="group" aria-label="Situação"');
    expect(texto(h)).toContain('Todas (2)');
    expect(h).toContain('120 encaminhamentos. Página 1 de 3.');
    expect(h).not.toContain('<table');
    expect(h).toContain('<ul class="flex flex-col gap-2" aria-label="Encaminhamentos"');
    expect(h).toContain('aria-label="Abrir o encaminhamento ENC-2026-000123 de Joana Fictícia"');
    expect(h).toContain('CNS 712 3456 7890 0000');
    expect(h).toContain('aria-label="Páginas"');
    expect(h).toContain('Página 1 de 3 · 120 encaminhamentos');
    expect(botao(h, 'Anterior')).toContain('disabled=""');
    expect(botao(h, 'Próxima')).not.toContain('disabled=""');
  });

  it('a lista vazia diz o período; a gestão tem a aba Destinos; sem permissão, o aviso', () => {
    entrar('GESTOR');
    simulado.respostas.set('/encaminhamentos', lista([]));
    let h = html(createElement(EncaminhamentosPage));
    expect(h).toContain('Nenhum encaminhamento nos últimos 30 dias');
    expect(h).toContain('na aba Encaminhamentos');
    expect(h).toContain('>Destinos</button>');

    entrar('SERVICO_SOCIAL');
    simulado.pedidos = [];
    h = html(createElement(EncaminhamentosPage));
    expect(h).toContain('Seu papel não tem acesso aos encaminhamentos.');
    expect(simulado.pedidos).toEqual([]);
  });

  it('quem só cuida do catálogo abre direto na aba Destinos, sem pedir a lista', () => {
    entrar('GESTOR', { permissoes: ['encaminhamento.destinos'] });
    simulado.respostas.set('/encaminhamentos/destinos?ativos=false', []);
    simulado.respostas.set('/encaminhamentos/destinos', [destino()]);
    const h = html(createElement(EncaminhamentosPage));
    expect(simulado.pedidos.some((p) => p.startsWith('/encaminhamentos?'))).toBe(false);
    expect(h).toContain('Novo destino');
    expect(h).toContain('aria-label="Editar Cardiologia"');
  });

  it('a tabela (tela larga) dos recebidos mostra de que unidade veio', () => {
    const h = html(
      createElement(TabelaDeEncaminhamentos, {
        itens: [item({ agendamento: AGENDAMENTO, situacao: 'AGENDADO', exibida: 'AGENDADO' })],
        larga: true,
        lado: 'RECEBIDOS',
        data: (v: string) => v.slice(0, 10),
        dataHora: (v: string) => v,
        onAbrir: nada,
      }),
    );
    expect(h).toContain('<caption class="sr-only">Encaminhamentos recebidos</caption>');
    expect(h).toContain('Especialidade · de Policlínica Inventada');
    expect(h).toContain('Agendamento ou marcação');
    expect(h).toContain('Qua, 16/12 · 07:20 · 21 · Cardiologia');
  });
});

describe('o detalhe do encaminhamento', () => {
  const formatos = { data: (v: string) => `[${v.slice(0, 10)}]`, dataHora: (v: string) => `[${v.slice(0, 16)}]` };

  it('o interno aguardando vaga: o aviso, o atendimento de origem, o motivo com o CID, as pendências e o histórico', () => {
    const e = detalhe(item(), {
      pendenciasDoProtocolo: ['Eletrocardiograma dos últimos 6 meses'],
      eventos: [
        evento('e2', `${HOJE}T14:00:00.000Z`, {
          tipo: 'OBSERVACAO',
          rotulo: 'Observação',
          de: null,
          para: null,
          observacao: 'Ligou para a família',
          unidade: { id: 'un-2', cnes: '9000002', nome: 'UBS Inventada', externa: false },
        }),
        evento('e1', `${HOJE}T13:00:00.000Z`),
      ],
    });
    const h = html(createElement(ConteudoDoDetalhe, { e, ...formatos, abreAtendimento: true, unidadeId: 'un-1' }));
    expect(h).toContain('Aguardando vaga: agende no próximo horário livre do destino ou escolha um.');
    expect(h).toContain(`href="${linkDoAtendimento('enc-1')}"`);
    expect(h).toContain('Nº 4321');
    expect(h).toContain('Sem horário marcado');
    expect(h).toContain('CID-10: I20.9');
    expect(h).toContain('Angina instável');
    expect(h).toContain('Pendências do protocolo na emissão');
    expect(h).toContain('Eletrocardiograma dos últimos 6 meses');
    // O histórico na ordem em que aconteceu; o evento de outra unidade diz qual.
    expect(h.indexOf('Encaminhado')).toBeLessThan(h.indexOf('Observação: Ligou para a família'));
    expect(h).toContain(`[${HOJE}T14:00] · Dra. Clara Inventada (UBS Inventada)`);
    expect(h).toContain('CNS 712 3456 7890 0000');

    const barra = html(createElement(AcoesDoDetalhe, { e, imprimindo: false, onAgendar: nada, onImprimir: nada, onAcompanhar: nada, onCancelar: nada }));
    expect(barra).toContain('id="detalhe-agendar"');
    expect(barra).toContain('id="detalhe-cancelar"');
    expect(barra).not.toContain('id="detalhe-guia"');
  });

  it('o externo marcado fora, do legado, com a contrarreferência; a barra com a guia e o acompanhamento', () => {
    const e = detalhe(
      {
        ...EXTERNO,
        situacao: 'CONTRARREFERENCIA',
        exibida: 'CONTRARREFERENCIA',
        legado: { sistema: 'LEGADO', codigo: 'L-77' },
        marcadoFora: { em: '2026-12-20T11:00:00.000Z', local: 'Hospital Regional', codigoExterno: '998877' },
      },
      { contrarreferencia: { em: '2026-12-22T15:00:00.000Z', texto: 'Catarata inicial: acompanhar na atenção primária.' }, realizadoEm: '2026-12-20T11:30:00.000Z' },
    );
    const h = html(createElement(ConteudoDoDetalhe, { e, ...formatos, abreAtendimento: false }));
    expect(h).toContain('Do legado (L-77)');
    expect(h).toContain('Marcação');
    expect(h).toContain('Marcado fora: [2026-12-20T11:00] · Hospital Regional · código 998877');
    expect(h).toContain('Realizado em');
    expect(h).toContain('Recebida em [2026-12-22T15:00]');
    expect(h).toContain('Catarata inicial: acompanhar na atenção primária.');
    expect(h).not.toContain('href=');

    const barra = html(createElement(AcoesDoDetalhe, { e: detalhe(EXTERNO), imprimindo: false, onAgendar: nada, onImprimir: nada, onAcompanhar: nada, onCancelar: nada }));
    expect(barra).toContain('Imprimir a guia');
    expect(barra).toContain('Registrar acompanhamento');
    expect(barra).not.toContain('id="detalhe-agendar"');
  });

  it('o cancelado mostra quem, quando e o motivo, e a barra diz que é só consulta; sem ação para o perfil, a frase', () => {
    const e = detalhe(item({ situacao: 'CANCELADO', exibida: 'CANCELADO', acoes: nenhumaAcao }), { cancelamento: { em: `${HOJE}T15:00:00.000Z`, por: { id: MED.id, nome: MED.nome }, motivo: 'Encaminhado por engano' } });
    const h = html(createElement(ConteudoDoDetalhe, { e, ...formatos, abreAtendimento: true }));
    expect(h).toContain(`Cancelado em [${HOJE}T15:00] por Dra. Clara Inventada`);
    expect(h).toContain('Encaminhado por engano');
    expect(h).not.toContain('agende no próximo horário');
    expect(html(createElement(AcoesDoDetalhe, { e, imprimindo: false, onAgendar: nada, onImprimir: nada, onAcompanhar: nada, onCancelar: nada }))).toContain('Encaminhamento concluído: só consulta.');
    const semAcao = detalhe({ ...EXTERNO, acoes: nenhumaAcao });
    expect(html(createElement(AcoesDoDetalhe, { e: semAcao, imprimindo: false, onAgendar: nada, onImprimir: nada, onAcompanhar: nada, onCancelar: nada }))).toContain('Nenhuma ação para o seu perfil.');
  });

  it('os diálogos: agendar (sem "aguardando vaga"), o acompanhamento com os campos da ação e cancelar com o motivo', () => {
    simulado.respostas.set('/encaminhamentos/destinos/d-cardio/vagas', { destino: destino(), vagas: [] });
    let h = html(createElement(AgendarEncaminhamentoDialog, { encaminhamento: detalhe(item()), onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Agendar o encaminhamento"');
    expect(h).toContain('Na agenda de Cardiologia, com o canal Encaminhado.');
    expect(h).toContain('id="agendar-vaga"');
    expect(h).not.toContain('Deixar aguardando vaga');

    h = html(createElement(AcompanhamentoDialog, { encaminhamento: detalhe(EXTERNO), acoes: ['MARCADO_FORA', 'REALIZADO', 'OBSERVACAO'], inicial: 'MARCADO_FORA', onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Registrar o acompanhamento"');
    expect(h.match(/name="acomp-acao-opcao"/g)).toHaveLength(3);
    const radios = [...h.matchAll(/<input[^>]*name="acomp-acao-opcao"[^>]*>/g)].map((m) => m[0]);
    expect(radios.map((r) => r.includes('checked=""'))).toEqual([true, false, false]);
    expect(h).toContain('Marcado na regulação do município');
    for (const id of ['acomp-data', 'acomp-hora', 'acomp-local', 'acomp-codigo']) expect(h).toContain(`id="${id}"`);
    // O rótulo "Data" aponta para o campo da data (o id é só dele; o grupo da data e hora é acomp-em).
    expect(h.match(/id="acomp-data"/g)).toHaveLength(1);
    expect(abertura(h, 'id="acomp-data"')).toMatch(/^<input/);
    expect(h).toContain('for="acomp-data"');
    expect(abertura(h, 'id="acomp-em"')).toMatch(/^<fieldset/);
    expect(h).not.toContain('id="acomp-texto"');
    expect(abertura(h, 'id="acomp-codigo"')).toContain('maxLength="40"');

    h = html(createElement(AcompanhamentoDialog, { encaminhamento: detalhe({ ...EXTERNO, situacao: 'REALIZADO', exibida: 'REALIZADO' }), acoes: ['CONTRARREFERENCIA'], onFechar: nada, onFeito: nada }));
    expect(abertura(h, 'name="acomp-acao-opcao"')).toContain('checked=""');
    expect(h).toContain('O que o serviço de destino devolveu');
    expect(abertura(h, 'id="acomp-texto"')).toContain('aria-required="true"');
    expect(h).toContain('(opcional)');

    h = html(createElement(CancelarEncaminhamentoDialog, { encaminhamento: detalhe(item({ situacao: 'AGENDADO', exibida: 'AGENDADO', agendamento: AGENDAMENTO })), onFechar: nada, onFeito: nada }));
    expect(h).toContain('aria-label="Cancelar o encaminhamento"');
    expect(h).toContain('O encaminhamento fica cancelado (o histórico guarda quem, quando e o motivo)');
    expect(h).toContain('O agendamento de 16/12/2026 é desmarcado junto e a vaga fica livre');
    expect(abertura(h, 'id="cancelar-enc-motivo"')).toContain('aria-required="true"');
  });
});

describe('o catálogo de destinos (a gestão)', () => {
  it('a gestão vê os ativos com a contagem de cada chip, as agendas ativas (zero em âmbar) e as ações de cada um', () => {
    entrar('GESTOR');
    simulado.respostas.set('/encaminhamentos/destinos?ativos=false', [ANTIGO]);
    simulado.respostas.set('/encaminhamentos/destinos', [destino(), OFTALMO, PSICO]);
    simulado.respostas.set('/admin/units', [{ id: 'un-1', name: 'Policlínica Inventada', active: true }]);
    simulado.respostas.set('/agenda/tipos-vaga', [{ codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta', ativo: true, sistema: true, ordem: 1 }]);
    const h = html(createElement(CatalogoDeDestinos));
    expect(simulado.pedidos).toEqual(expect.arrayContaining(['/encaminhamentos/destinos', '/encaminhamentos/destinos?ativos=false', '/admin/units', '/agenda/tipos-vaga']));
    expect(h).toContain('role="group" aria-label="Mostrar"');
    expect(texto(h)).toContain('Ativos (3)');
    expect(texto(h)).toContain('Desativados (1)');
    expect(texto(h)).toContain('Todos (4)');
    expect(h).toContain('3 destinos.');
    expect(h).toContain('<ul class="flex flex-col gap-2" aria-label="Destinos">');
    expect(h).not.toContain('Nutrição (antiga)');
    expect(h).toContain('Nenhuma agenda ativa: o encaminhamento fica aguardando vaga');
    expect(h).toContain('2 agendas ativas');
    expect(h).toContain('Guia de referência');
    expect(h).toContain('aria-label="Desativar Cardiologia"');
    expect(h).toContain('aria-label="Editar Oftalmologia"');
    expect(abertura(h, 'id="destinos-busca"')).toContain('type="search"');
  });

  it('o catálogo vazio convida a cadastrar; a tabela (tela larga) reativa o desativado', () => {
    entrar('GESTOR');
    simulado.respostas.set('/encaminhamentos/destinos?ativos=false', []);
    simulado.respostas.set('/encaminhamentos/destinos', []);
    expect(html(createElement(CatalogoDeDestinos))).toContain('Nenhum destino no catálogo');

    const h = html(createElement(ListaDeDestinos, { destinos: [destino(), ANTIGO], larga: true, reativando: null, onEditar: nada, onDesativar: nada, onReativar: nada }));
    expect(h).toContain('<caption class="sr-only">Destinos dos encaminhamentos</caption>');
    expect(h).toContain('aria-label="Reativar Nutrição (antiga)"');
    expect(h).toContain('Desativado');
    expect(h).toContain('Médico cardiologista');
    expect(h).toContain('A unidade de quem encaminha');
  });

  it('novo destino: o código sugerido editável, a via, a unidade e o tipo de vaga do interno, os protocolos e o CBO', () => {
    const h = html(
      createElement(DestinoDialog, { destino: null, unidades: [{ id: 'un-1', nome: 'Policlínica Inventada' }], tiposVaga: [{ codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' }], onFechar: nada, onSalvo: nada }),
    );
    expect(h).toContain('aria-label="Novo destino"');
    expect(abertura(h, 'id="destino-codigo"')).not.toContain('readOnly');
    expect(abertura(h, 'id="destino-nome"')).toContain('maxLength="80"');
    expect(h.match(/name="destino-via-opcao"/g)).toHaveLength(2);
    expect(abertura(h, 'name="destino-via-opcao"')).toContain('checked=""');
    expect(opcoes(trecho(h, 'id="destino-unidade"', '</select>'))).toEqual(['A unidade de quem encaminha', 'Policlínica Inventada']);
    expect(opcoes(trecho(h, 'id="destino-tipo-vaga"', '</select>'))).toEqual(['Escolha o tipo de vaga', 'Primeira consulta']);
    const protocolos = opcoes(trecho(h, 'id="destino-protocolo"', '</select>'));
    expect(protocolos[0]).toBe('Sem protocolo');
    expect(protocolos).toContain('Cardiologia');
    expect(protocolos.slice(1)).toEqual([...protocolos.slice(1)].sort((a, b) => a!.localeCompare(b!, 'pt-BR')));
    expect(h).toContain('<datalist id="destino-cbo-sugestoes">');
    expect(abertura(h, 'id="destino-cbo"')).toContain('aria-required="true"');
    expect(h).toContain('Cadastrar');
  });

  it('editar: o código não muda; o externo não tem unidade nem tipo de vaga; o interno mantém a unidade e a vaga que já tem', () => {
    let h = html(createElement(DestinoDialog, { destino: OFTALMO, unidades: null, tiposVaga: null, onFechar: nada, onSalvo: nada }));
    expect(h).toContain('aria-label="Editar Oftalmologia"');
    expect(abertura(h, 'id="destino-codigo"')).toContain('readOnly=""');
    expect(abertura(h, 'id="destino-codigo"')).toContain('aria-readonly="true"');
    expect(h).not.toContain('id="destino-unidade"');
    expect(h).not.toContain('id="destino-tipo-vaga"');
    expect(abertura(h, 'id="destino-cbo"')).not.toContain('aria-required');
    expect(h).toContain('Salvar');

    const comUnidade = destino({ unidade: { id: 'un-9', cnes: '9000009', nome: 'Clínica-escola Inventada', externa: false }, tipoVaga: { codigo: 'RETORNO', rotulo: 'Retorno' } });
    h = html(createElement(DestinoDialog, { destino: comUnidade, unidades: null, tiposVaga: null, onFechar: nada, onSalvo: nada }));
    expect(opcoes(trecho(h, 'id="destino-unidade"', '</select>'))).toEqual(['A unidade de quem encaminha', 'Clínica-escola Inventada']);
    expect(opcoes(trecho(h, 'id="destino-tipo-vaga"', '</select>'))).toEqual(['Escolha o tipo de vaga', 'Retorno']);
  });

  it('desativar confirma o que acontece; o erro da API aparece no alto', () => {
    const h = html(createElement(DesativarDestinoDialog, { destino: destino(), onConfirmar: nada, onFechar: nada, salvando: false, erro: 'Falha inventada' }));
    expect(h).toContain('aria-label="Desativar Cardiologia"');
    expect(h).toContain('Cardiologia sai da lista do Encaminhar');
    expect(h).toContain('Falha inventada');
    expect(h).toMatch(/aria-keyshortcuts="Enter Control\+Enter"[^>]*>Desativar<\/button>/);
  });
});

describe('o menu por módulo aponta para as telas que existem', () => {
  it('Gerar atendimentos e Encaminhamentos estão no menu, cada um com a sua página', () => {
    for (const href of ['/atendimentos/gerar', '/encaminhamentos']) {
      expect(NAV.some((n) => n.href === href)).toBe(true);
      expect(existsSync(fileURLToPath(new URL(`../src/app/(app)${href}/page.tsx`, import.meta.url))), href).toBe(true);
    }
  });
});
