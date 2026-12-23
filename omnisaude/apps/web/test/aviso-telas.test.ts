import { localDateString, ROLE_PERMISSIONS, type DiaDeAtendimentos, type LinhaDoDia, type ResumoAgenda } from '@omnisaude/shared';
import { createElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Entrega 7 da Fase 1, U1 (critério 2), nas telas: o cenário principal fora de diálogo (a chegada no Gerar atendimentos
 * com a API respondendo 500), o Marcar para o Esc em duas etapas e o × do aviso sem fechar o diálogo, e as cinco camadas
 * modais do Radix (o Dialog, a gaveta do encaminhamento, a gaveta do menu, a busca global e o painel de POPs) com o mesmo
 * helper. As telas de verdade, renderizadas no servidor dentro do provedor de verdade; a API (fetch), a sessão, a
 * navegação e o Dialog do Radix são simulados. O Radix simulado guarda as props de cada Dialog.Content, e o teste faz com
 * elas o que o DismissableLayer do Radix faz no navegador (react-dismissable-layer: o Esc da camada mais alta chama
 * onEscapeKeyDown e, sem preventDefault, fecha; o toque fora chama onInteractOutside e, sem preventDefault, fecha; no
 * botão principal do mouse, o toque fora é entregue no click, depois do onClick do ×). O que roda em efeitos o servidor
 * não executa: o ouvinte do Esc no document (aqui, a regra escDoDocumento chamada direto), a marca da camada a cada
 * abertura e o foco ficam para a suíte do navegador (U2). Nomes inventados.
 */

type PropsDaCamada = Record<string, unknown> & {
  onEscapeKeyDown?: (e: unknown) => void;
  onInteractOutside?: (e: unknown) => void;
  onKeyDown?: (e: unknown) => void;
};

const simulado = vi.hoisted(() => ({
  respostas: new Map<string, unknown>(),
  camadas: [] as { classe: string; aberta: boolean; props: PropsDaCamada }[],
  aberta: false,
  abrirTodas: false,
  acoes: null as null | { chegada: (l: unknown) => void },
}));

vi.mock('@/lib/hooks', () => ({
  useApi: (path: string | null) => {
    const chave = !path ? undefined : simulado.respostas.has(path) ? path : [...simulado.respostas.keys()].find((k) => path.startsWith(`${k}?`));
    return { data: chave === undefined ? null : simulado.respostas.get(chave), error: null, loading: false, reload: async () => {}, setData: () => {} };
  },
  useInterval: () => {},
}));

vi.mock('@/lib/session', async () => {
  const { ROLE_PERMISSIONS: papeis } = await import('@omnisaude/shared');
  const permissoes = [...papeis.RECEPCAO, 'pop.consultar'];
  const me = {
    user: { id: 'u-rec', name: 'Rita Recepção Inventada', cpf: '', cns: null, mfaEnabled: true, mustChangePassword: false },
    tenant: { id: 't1', slug: 'inventada', name: 'Instituição Inventada', timeZone: 'America/Sao_Paulo' },
    context: { unitId: 'u1', unitName: 'UBS Jardim Inventado', unitType: 'UBS', role: 'RECEPCAO', roleLabel: 'Recepção', cbo: null, mfa: true },
    permissions: permissoes,
    features: { aiEnabled: false, whatsappEnabled: false, rndsEnabled: false, icpBrasilEnabled: false, ditadoEnabled: false },
    assignments: [],
  };
  return {
    useSession: () => ({ me, loading: false, can: (...p: string[]) => p.some((x) => permissoes.includes(x)), logout: () => {}, selectContext: async () => {}, refresh: async () => {} }),
  };
});

vi.mock('@/lib/realtime', () => ({ useRealtime: () => {} }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/inicio',
}));

vi.mock('@/components/clinical/regulation-panel', () => ({ RegulationPanel: () => null }));

// O Dialog do Radix: sem portal (no servidor o portal não renderiza) e com as props de cada Content guardadas.
vi.mock('radix-ui', async (original) => {
  const real = await original<typeof import('radix-ui')>();
  const { createElement: h, Fragment: F } = await import('react');
  type P = { children?: ReactNode; className?: string; asChild?: boolean; open?: boolean } & Record<string, unknown>;
  const filhos = ({ children }: P) => h(F, null, children);
  return {
    ...real,
    Dialog: {
      ...real.Dialog,
      Root: ({ open, children }: P) => {
        simulado.aberta = !!open;
        return open || simulado.abrirTodas ? h(F, null, children) : null;
      },
      Portal: filhos,
      Overlay: () => null,
      Trigger: ({ children, asChild }: P) => (asChild ? h(F, null, children) : h('button', { type: 'button' }, children)),
      Content: ({ children, className, ...props }: P) => {
        simulado.camadas.push({ classe: String(className ?? ''), aberta: simulado.aberta, props: props as PropsDaCamada });
        return h('div', { role: 'dialog', className }, children);
      },
      Title: ({ children, className }: P) => h('h2', { className }, children),
      Description: ({ children, className }: P) => h('p', { className }, children),
      Close: ({ children, asChild, className, ...p }: P) => (asChild ? h(F, null, children) : h('button', { type: 'button', className, 'aria-label': p['aria-label'] as string }, children)),
    },
  };
});

// As ações de cada linha (a chegada) saem da lista em cartões, que é a lista do servidor (a tela estreita).
vi.mock('@/components/gerar-atendimentos/tabela', async (original) => {
  const real = await original<typeof import('../src/components/gerar-atendimentos/tabela')>();
  const { createElement: h } = await import('react');
  return {
    ...real,
    CartoesDoDia: (p: Parameters<typeof real.CartoesDoDia>[0]) => {
      simulado.acoes = p.acoes as unknown as { chegada: (l: unknown) => void };
      return h(real.CartoesDoDia, p);
    },
  };
});

const { ToastProvider } = await import('../src/components/ui/toast');
const { criarPilhaDeAvisos, escDoDocumento } = await import('../src/components/ui/toast-regras');
const { default: GerarAtendimentosPage } = await import('../src/app/(app)/atendimentos/gerar/page');
const { MarcarDialog } = await import('../src/components/agenda/marcar-dialog');
const { Dialog } = await import('../src/components/ui/dialog');
const { AppShell } = await import('../src/components/shell/app-shell');
const { PopsPanel } = await import('../src/components/shell/pops-panel');
const { DetalheDoEncaminhamento } = await import('../src/components/encaminhamentos/detalhe');
const { API_URL } = await import('../src/lib/api');

type Pilha = ReturnType<typeof criarPilhaDeAvisos>;
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/<!-- -->/g, '');
const textos = (p: Pilha) => p.estado().avisos.map((a) => `${a.tipo}:${a.texto}`);
const falados = (p: Pilha) => p.estado().anuncios.map((a) => `${a.assertivo ? 'assertivo' : 'educado'}:${a.texto}`);
/** Resolve quando a pilha chega a `n` avisos (a resposta da API simulada passa por promessas). */
function quandoHouver(p: Pilha, n: number) {
  return new Promise<void>((ok) => {
    if (p.estado().avisos.length >= n) return ok();
    const sair = p.assinar(() => {
      if (p.estado().avisos.length < n) return;
      sair();
      ok();
    });
  });
}
function tecla(key = 'Escape') {
  const e = {
    key,
    isComposing: false,
    defaultPrevented: false,
    preventDefault() {
      e.defaultPrevented = true;
    },
  };
  return e;
}
/**
 * O toque fora da camada como o Radix entrega: o alvo é o elemento tocado, com um closest que sobe pelos atributos dos
 * pais (e aceita a lista de seletores, como o do navegador). 'pilha': o × do único aviso (o onClick tira a pilha inteira,
 * e o alvo continua dentro da <section data-avisos> solta); 'solto': o × de um entre dois avisos (o onClick tira só o
 * <li data-aviso>, e a seção fica na página com o outro); 'fundo': o fundo escurecido.
 */
function toqueFora(onde: 'pilha' | 'solto' | 'fundo') {
  const pais = { pilha: [['data-aviso'], ['data-avisos']], solto: [['data-aviso']], fundo: [['class']] }[onde];
  const cadeia: string[][] = [[], ...pais];
  const closest = (seletores: string) => {
    const nomes = seletores.split(',').map((s) => s.trim().replace(/^\[|\]$/g, ''));
    return cadeia.find((atributos) => nomes.some((n) => atributos.includes(n))) ?? null;
  };
  const e = {
    target: { closest },
    defaultPrevented: false,
    preventDefault() {
      e.defaultPrevented = true;
    },
  };
  return e;
}
/** O Esc com a camada aberta: o Radix (fase de captura, camada mais alta) e depois o ouvinte do provedor no document. */
function escComACamada(camada: PropsDaCamada, pilha: Pilha, fecharCamada: () => void) {
  const e = tecla();
  camada.onEscapeKeyDown?.(e);
  if (!e.defaultPrevented) {
    e.preventDefault();
    fecharCamada();
  }
  escDoDocumento(e, pilha);
}
const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
/** O trecho da pilha visível (a seção nomeada "Avisos"). */
const trechoDaPilha = (h: string) => (h.includes('<section') ? h.slice(h.indexOf('<section'), h.indexOf('</section>') + '</section>'.length) : '');

const FUSO = 'America/Sao_Paulo';
const HOJE = localDateString(new Date(), FUSO);
const MED = { id: 'u-med', nome: 'Dra. Clara Inventada', ativo: true };
const JOSE = { id: 'pac-1', nome: 'José Inventado', cns: null, nascimento: '1990-05-04', idade: 36, sexo: 'M', falecidoEm: null, codigoLegado: null, prontuario: null };
const LINHA = {
  agendamento: {
    id: 'ag-1',
    codigo: 701,
    inicio: `${HOJE}T10:00:00.000Z`,
    rotulo: '07:00',
    ficha: null,
    encaixe: false,
    agenda: { id: 'agenda-12', codigo: 12, nome: 'Clínica médica' },
    profissional: MED,
    tipo: { codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' },
    paciente: JOSE,
    situacao: 'AGENDADO',
    confirmadoEm: null,
    chegadaEm: null,
  },
  atendimento: null,
  situacao: 'AGENDADO',
  acoes: { chegada: true, chegadaTardia: false, desfazerChegada: false },
} as unknown as LinhaDoDia;
const DIA: DiaDeAtendimentos = {
  data: HOJE,
  linhas: [LINHA],
  porFiltro: { TODOS: 1, A_CHEGAR: 1, PRESENTES: 0, CONCLUIDOS: 0, FALTAS: 0, CANCELADOS: 0 },
  agendas: [{ id: 'agenda-12', codigo: 12, nome: 'Clínica médica', profissional: MED }],
  fechamento: null,
};

beforeEach(() => {
  simulado.respostas.clear();
  simulado.camadas = [];
  simulado.abrirTodas = false;
  simulado.acoes = null;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('o cenário principal, fora de diálogo: a chegada no Gerar atendimentos com a API respondendo 500', () => {
  it('o erro fica até a pessoa fechar, é falado uma vez pelo anunciador assertivo e o Esc da página o fecha', async () => {
    expect(ROLE_PERMISSIONS.RECEPCAO).toContain('atendimento.gerar');
    simulado.respostas.set('/atendimento/dia', DIA);
    const pedidos: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        pedidos.push(`${init.method} ${String(url).slice(API_URL.length)} ${String(init.body)}`);
        return resposta(500, { statusCode: 500, message: 'Erro interno' });
      }),
    );
    // O relógio falso só nos temporizadores: a resposta simulada da API continua passando pelas promessas.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const pilha = criarPilhaDeAvisos();
    const tela = () => html(createElement(ToastProvider, { pilha, children: createElement(GerarAtendimentosPage) }));
    expect(trechoDaPilha(tela())).toBe('');
    expect(simulado.acoes).not.toBeNull();

    // O botão "Chegou" da linha (a mesma função que o clique chama).
    const chegou = quandoHouver(pilha, 1);
    simulado.acoes!.chegada(LINHA);
    await chegou;
    expect(pedidos).toEqual(['POST /atendimento/dia/chegadas {"agendamentoIds":["ag-1"]}']);
    expect(textos(pilha)).toEqual(['error:Erro interno']);
    expect(falados(pilha)).toEqual(['assertivo:Erro: Erro interno']);

    // Na tela: o cartão na pilha nomeada, fora das regiões vivas; o anúncio só no assertivo.
    const h = tela();
    expect(h).toContain('aria-live="assertive" data-anunciador="assertivo"><p>Erro: Erro interno</p></div>');
    expect(h).toContain('aria-live="polite" data-anunciador="educado"></div>');
    const pilhaNaTela = trechoDaPilha(h);
    expect(pilhaNaTela).toContain('<span class="sr-only">Erro: </span>Erro interno');
    expect(pilhaNaTela).toContain('aria-label="Fechar o aviso"');
    expect(pilhaNaTela).not.toMatch(/aria-live|role="alert"|role="status"/);

    // O anunciador esvazia em 1 s (a mesma frase depois volta a ser anunciada); o cartão fica, mesmo depois de 1 minuto.
    vi.advanceTimersByTime(1000);
    expect(falados(pilha)).toEqual([]);
    vi.advanceTimersByTime(60_000);
    expect(textos(pilha)).toEqual(['error:Erro interno']);
    const depois = tela();
    expect(trechoDaPilha(depois)).toContain('Erro interno');
    // Uma vez só: a tela renderizada de novo não fala de novo.
    expect(depois).toContain('aria-live="assertive" data-anunciador="assertivo"></div>');

    // A regra do Esc da página (sem diálogo aberto), que o provedor liga no document: fecha o aviso.
    expect(escDoDocumento(tecla(), pilha)).toBe(true);
    expect(pilha.estado().avisos).toEqual([]);
    expect(trechoDaPilha(tela())).toBe('');
  });
});

describe('o Marcar (diálogo): o Esc em duas etapas e o × do aviso sem fechar o diálogo', () => {
  const REF = { id: 'ag1', codigo: 12, nome: 'Clínica médica - Ana Exemplo' };
  const AGENDA = {
    ...REF,
    unidade: { id: 'u1', cnes: '9000001', nome: 'UBS Jardim Inventado', externa: false },
    profissional: { id: 'p1', nome: 'Ana Exemplo', ativo: true },
    cbo: '225125',
    ocupacao: 'Médico clínico',
    situacao: 'ATIVA',
    vigente: { versaoId: 'v1', numero: 1, de: '2026-01-05', ate: null, modos: ['HORA_MARCADA'] },
    proxima: null,
    vagasPorSemana: 60,
    horizonteDias: 90,
    encaixesPorDia: 3,
    ofereceVagas: true,
    motivoSemVagas: null,
    codigoLegado: null,
  } as unknown as ResumoAgenda;
  const PESSOA = { id: 'pac-2', name: 'Maria Inventada', civilName: 'Maria Inventada', cns: null, cpf: null, birthDate: '1980-01-01', age: 46, sex: 'F' as const, motherName: null };
  const VAGA = { agenda: REF, data: '2027-01-11', inicio: '2027-01-11T10:20:00.000Z', rotulo: '07:20', ficha: null, turno: null, uso: null, pacientesDoDia: null, origem: 'proximas' as const };
  const OCUPADA = 'O horário foi ocupado por outra marcação: escolha outro.';

  it('o 409 da marcação: o × não fecha o diálogo; o 1º Esc fecha o aviso, o 2º o diálogo, o 3º o aviso de antes', async () => {
    simulado.respostas.set('/agenda/tipos-vaga', [{ codigo: 'RETORNO', rotulo: 'Retorno', ativo: true, ordem: 1, sistema: true }]);
    simulado.respostas.set('/agenda/unidades-solicitantes', [{ id: 'u1', cnes: '9000001', nome: 'UBS Jardim Inventado', externa: false, ativa: true }]);
    simulado.respostas.set('/agenda/pacientes/pac-2/agendamentos', { proximos: [], anteriores: [], faltasUltimos12Meses: 0 });
    const marcacoes: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (String(url).endsWith('/agenda/agendamentos') && init.method === 'POST') marcacoes.push(JSON.parse(String(init.body)));
        return resposta(409, { statusCode: 409, message: OCUPADA, code: 'VAGA_OCUPADA' });
      }),
    );
    // O Marcar leva o foco ao campo do horário depois da recusa (setTimeout com o document): o aviso não tira o foco dele.
    const focos: string[] = [];
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        focos.push(id);
        return null;
      },
    });
    const pilha = criarPilhaDeAvisos();
    // Um erro da tela de antes de o diálogo abrir (fica para depois que o diálogo fechar).
    pilha.incluir('error', 'Não foi possível atualizar a grade do dia.');
    const fechou = vi.fn();
    html(createElement(ToastProvider, { pilha, children: createElement(MarcarDialog, { open: true, onOpenChange: fechou, agendas: [AGENDA], inicio: { pessoa: PESSOA, agendaId: 'ag1', vaga: VAGA } }) }));
    const marcar = simulado.camadas.find((c) => c.classe.includes('top-1/2'));
    expect(marcar?.aberta).toBe(true);
    const camada = marcar!.props;
    expect([typeof camada.onEscapeKeyDown, typeof camada.onInteractOutside, typeof camada.onKeyDown]).toEqual(['function', 'function', 'function']);
    // Ctrl+Enter no diálogo (o atalho do Marcar, pelo onKeyDown do ui/dialog.tsx): a API recusa com 409.
    const salvar = () => camada.onKeyDown!({ key: 'Enter', ctrlKey: true, metaKey: false, nativeEvent: { isComposing: false }, preventDefault: () => {} });

    let veio = quandoHouver(pilha, 2);
    salvar();
    await veio;
    expect(marcacoes).toEqual([expect.objectContaining({ agendaId: 'ag1', pacienteId: 'pac-2', inicio: VAGA.inicio, tipo: 'RETORNO', solicitanteId: 'u1', canal: 'RECEPCAO' })]);
    expect(textos(pilha)).toEqual(['error:Não foi possível atualizar a grade do dia.', `error:${OCUPADA}`]);

    // O × do aviso, com dois avisos à vista, na ordem do navegador: o onClick do × tira o cartão, e só depois o Radix
    // entrega o toque fora (adiado para o click), com o alvo já solto da página e sem a seção acima dele. O toque cai
    // fora do diálogo (a pilha fica fora dele), mas não conta como "fora": o diálogo fica.
    pilha.fechar(pilha.estado().avisos.at(-1)!.id);
    const toque = toqueFora('solto');
    camada.onInteractOutside!(toque);
    expect(toque.defaultPrevented).toBe(true);
    expect(textos(pilha)).toEqual(['error:Não foi possível atualizar a grade do dia.']);
    expect(fechou).not.toHaveBeenCalled();
    // O toque fora de verdade (no fundo escurecido) continua fechando o diálogo.
    const fundo = toqueFora('fundo');
    camada.onInteractOutside!(fundo);
    expect(fundo.defaultPrevented).toBe(false);

    // A mesma recusa de novo, e o Esc em duas etapas.
    veio = quandoHouver(pilha, 2);
    salvar();
    await veio;
    expect(textos(pilha)).toHaveLength(2);
    escComACamada(camada, pilha, () => fechou(false));
    expect(textos(pilha)).toEqual(['error:Não foi possível atualizar a grade do dia.']);
    expect(fechou).not.toHaveBeenCalled();
    escComACamada(camada, pilha, () => fechou(false));
    expect(fechou).toHaveBeenCalledExactlyOnceWith(false);
    // O mesmo Esc que fechou o diálogo não fecha o aviso de antes; o seguinte (sem camada, a regra do document), sim.
    expect(textos(pilha)).toEqual(['error:Não foi possível atualizar a grade do dia.']);
    expect(escDoDocumento(tecla(), pilha)).toBe(true);
    expect(textos(pilha)).toEqual([]);
    await new Promise((ok) => setTimeout(ok, 10));
    expect(focos).toEqual(['mar-horario', 'mar-horario']);
  });
});

describe('as cinco camadas modais do Radix usam o mesmo helper', () => {
  // O helper está em cada camada: o toque no aviso (à vista ou já solto) não fecha, o fundo fecha, e o Esc fecha antes o
  // aviso que veio depois da marca. A marca de cada abertura é tomada num efeito, que a renderização no servidor não
  // roda: aqui as camadas montadas fechadas ficam com a marca do primeiro render. O Esc em duas etapas depois de abrir
  // a camada (o aviso de antes fica) é da suíte do navegador (U2); a camada que nasce aberta está no teste seguinte.
  it('o Dialog, a gaveta do encaminhamento, a gaveta do menu, a busca global e o painel de POPs', () => {
    simulado.abrirTodas = true;
    const pilha = criarPilhaDeAvisos();
    html(createElement(ToastProvider, { pilha, children: createElement(AppShell, null, createElement('p', null, 'Tela')) }));
    html(createElement(ToastProvider, { pilha, children: createElement(DetalheDoEncaminhamento, { id: 'enc-1', onFechar: () => {} }) }));
    html(createElement(ToastProvider, { pilha, children: createElement(PopsPanel, { open: true, onOpenChange: () => {} }) }));
    html(createElement(ToastProvider, { pilha, children: createElement(Dialog, { open: true, onOpenChange: () => {}, title: 'Excluir o modelo', children: 'Confirma?' }) }));
    const achar = (trecho: string) => simulado.camadas.filter((c) => c.classe.includes(trecho));
    const camadas = {
      gavetaDoMenu: achar('inset-y-0 left-0'),
      buscaGlobal: achar('top-[8vh]'),
      painelDePops: achar('max-w-md flex-col bg-white shadow-2xl'),
      gavetaDoEncaminhamento: achar('max-w-xl flex-col bg-white shadow-2xl'),
      dialog: achar('left-1/2 top-1/2'),
    };
    // O AppShell tem o painel de POPs e dois diálogos (a troca de lotação e a chamada de intérprete de Libras); com o
    // painel e o Dialog avulsos, dois painéis e três diálogos.
    expect(Object.fromEntries(Object.entries(camadas).map(([k, v]) => [k, v.length]))).toEqual({ gavetaDoMenu: 1, buscaGlobal: 1, painelDePops: 2, gavetaDoEncaminhamento: 1, dialog: 3 });
    for (const [nome, lista] of Object.entries(camadas)) {
      for (const { props } of lista) {
        const [dentro, solto, fora] = [toqueFora('pilha'), toqueFora('solto'), toqueFora('fundo')];
        for (const toque of [dentro, solto, fora]) props.onInteractOutside!(toque);
        expect([nome, dentro.defaultPrevented, solto.defaultPrevented, fora.defaultPrevented]).toEqual([nome, true, true, false]);
        // Com um aviso que apareceu com a camada aberta, o Esc o fecha e a camada fica; sem ele, o Esc é da camada.
        pilha.incluir('error', `Aviso com ${nome} aberta`);
        const esc = tecla();
        props.onEscapeKeyDown!(esc);
        expect([nome, esc.defaultPrevented, pilha.estado().avisos.length]).toEqual([nome, true, 0]);
        const vazio = tecla();
        props.onEscapeKeyDown!(vazio);
        expect([nome, vazio.defaultPrevented]).toEqual([nome, false]);
      }
    }
  });

  it('a camada que já nasce aberta não fecha pelo Esc o aviso de antes dela', () => {
    const pilha = criarPilhaDeAvisos();
    pilha.incluir('error', 'Erro da lista de encaminhamentos');
    html(createElement(ToastProvider, { pilha, children: createElement(DetalheDoEncaminhamento, { id: 'enc-1', onFechar: () => {} }) }));
    const gaveta = simulado.camadas.find((c) => c.classe.includes('max-w-xl flex-col bg-white shadow-2xl'))!.props;
    const esc = tecla();
    gaveta.onEscapeKeyDown!(esc);
    expect([esc.defaultPrevented, textos(pilha)]).toEqual([false, ['error:Erro da lista de encaminhamentos']]);
  });
});

// Usado só para o tipo do Fragment no Radix simulado (o vi.mock é içado antes dos imports).
void Fragment;
