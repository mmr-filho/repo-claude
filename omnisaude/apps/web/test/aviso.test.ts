import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * Entrega 7 da Fase 1, U1 (critério 2): o aviso de erro fica até a pessoa fechar (× ou Esc) e é anunciado com
 * prioridade, uma vez só; sucesso e informação ficam 5 s, com pausa sob o ponteiro e o foco. Aqui, em Node: as regras
 * puras (toast-regras.ts), a pilha com o relógio falso, a marcação do provedor renderizada no servidor, as regras do Esc
 * e do clique nas camadas (as funções que o Radix e o ouvinte do document chamam), a folga do rodapé, o aviso do editor
 * clínico e a sessão que limpa os avisos na saída e na troca de lotação. O cenário da tela (o Gerar atendimentos) e as
 * camadas de verdade ficam em aviso-telas.test.ts. O que roda em efeitos o Node não executa (sem DOM): o ouvinte do Esc
 * no document, a marca da camada a cada abertura, o foco e a limpeza no 401 ficam para a suíte do navegador (U2).
 * Textos e nomes inventados.
 */

const regras = await import('../src/components/ui/toast-regras');
const { ToastProvider, useAvisos, useToast } = await import('../src/components/ui/toast');
const { Dialog } = await import('../src/components/ui/dialog');
const { aplicarFolgaDoRodape, avisosSobreACamada, avisosSobreAPagina, folgaDaBarra, rolagemDaBarra } = await import('../src/components/agenda/hooks');
const { avisoDaFalha } = await import('../src/components/clinical/soap-editor');
const { SessionProvider, useSession } = await import('../src/lib/session');
const { criarPilhaDeAvisos, PRAZO, PREFIXO, LIMITE_DE_ERROS, TEMPO_DO_ANUNCIO } = regras;
type Aviso = import('../src/components/ui/toast-regras').Aviso;

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/<!-- -->/g, '');
const aviso = (id: number, tipo: Aviso['tipo'], texto: string): Aviso => ({ id, tipo, texto, resta: PRAZO[tipo] });
const textos = (p: ReturnType<typeof criarPilhaDeAvisos>) => p.estado().avisos.map((a) => `${a.tipo}:${a.texto}`);
const falados = (p: ReturnType<typeof criarPilhaDeAvisos>) => p.estado().anuncios.map((a) => `${a.assertivo ? 'assertivo' : 'educado'}:${a.texto}`);
/**
 * Um elemento como o Radix o entrega no evento, só com o que o closest lê: os atributos e o pai (o closest aceita a lista
 * de seletores de atributo, como o do navegador). O × de um aviso fica no <li data-aviso>, dentro da <section
 * data-avisos>; o cartão que o onClick do × acabou de tirar da página não tem mais a seção acima dele (com outro aviso
 * à vista, a seção continua na página).
 */
interface No {
  atributos: readonly string[];
  pai: No | null;
  closest(seletores: string): No | null;
}
function no(atributos: readonly string[], pai: No | null = null): No {
  const el: No = {
    atributos,
    pai,
    closest(seletores) {
      const nomes = seletores.split(',').map((s) => s.trim().replace(/^\[|\]$/g, ''));
      for (let n: No | null = el; n; n = n.pai) {
        const atual = n;
        if (nomes.some((a) => atual.atributos.includes(a))) return atual;
      }
      return null;
    },
  };
  return el;
}
/** O × de um aviso à vista. */
const dentro = no([], no(['data-aviso'], no(['data-avisos'])));
/** O × do cartão que o onClick já tirou da página (dois avisos à vista: a seção ficou, com o outro). */
const solto = no([], no(['data-aviso']));
const fora = no([], no(['class']));
/** O evento de teclado mínimo, com o preventDefault de verdade (marca defaultPrevented). */
function tecla(key = 'Escape', extra: { isComposing?: boolean } = {}) {
  const e = {
    key,
    defaultPrevented: false,
    isComposing: extra.isComposing ?? false,
    preventDefault() {
      e.defaultPrevented = true;
    },
  };
  return e;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('as regras do aviso (toast-regras.ts)', () => {
  it('o erro não tem prazo; sucesso e informação, 5 s; o leitor de tela ouve o tipo antes do texto; no máximo 3 erros', () => {
    expect(PRAZO).toEqual({ success: 5000, info: 5000, error: null });
    expect(PREFIXO).toEqual({ error: 'Erro:', success: 'Concluído:', info: 'Aviso:' });
    expect(LIMITE_DE_ERROS).toBe(3);
    expect(TEMPO_DO_ANUNCIO).toBe(1000);
    expect(regras.textoDoAnuncio('error', 'Chegada não registrada.')).toBe('Erro: Chegada não registrada.');
  });

  it('o mesmo tipo e texto ainda à vista sai, e o novo entra no fim com id novo; o mesmo texto de outro tipo fica', () => {
    const lista = [aviso(1, 'error', 'Sem conexão'), aviso(2, 'success', 'Salvo'), aviso(3, 'info', 'Sem conexão')];
    const r = regras.incluirAviso(lista, aviso(4, 'error', 'Sem conexão'));
    expect(r.lista.map((a) => a.id)).toEqual([2, 3, 4]);
    expect(r.saiu.map((a) => a.id)).toEqual([1]);
  });

  it('o quarto erro tira o erro mais antigo e não mexe no sucesso nem na informação', () => {
    const lista = [aviso(1, 'error', 'A'), aviso(2, 'success', 'Salvo'), aviso(3, 'error', 'B'), aviso(4, 'info', 'Dica'), aviso(5, 'error', 'C')];
    const r = regras.incluirAviso(lista, aviso(6, 'error', 'D'));
    expect(r.lista.map((a) => `${a.id}:${a.texto}`)).toEqual(['2:Salvo', '3:B', '4:Dica', '5:C', '6:D']);
    expect(r.saiu.map((a) => a.id)).toEqual([1]);
    // Sucessos não têm limite nem derrubam erro.
    expect(regras.incluirAviso(r.lista, aviso(7, 'success', 'Outro')).saiu).toEqual([]);
  });

  it('o tempo nunca vence o erro; o sucesso sai quando a soma chega a 5000 ms', () => {
    const lista = [aviso(1, 'error', 'Falhou'), aviso(2, 'success', 'Salvo')];
    const quase = regras.passarTempo(lista, 4999);
    expect(quase.lista.map((a) => [a.id, a.resta])).toEqual([
      [1, null],
      [2, 1],
    ]);
    const venceu = regras.passarTempo(quase.lista, 1);
    expect([venceu.lista.map((a) => a.id), venceu.saiu.map((a) => a.id)]).toEqual([[1], [2]]);
    expect(regras.passarTempo(venceu.lista, 24 * 3_600_000).lista.map((a) => a.id)).toEqual([1]);
  });

  it('o mais recente depois da marca da camada; o foco vai ao × seguinte, ao anterior ou volta para onde estava', () => {
    const lista = [aviso(2, 'error', 'A'), aviso(5, 'success', 'B'), aviso(7, 'error', 'C')];
    expect(regras.maisRecente(lista)?.id).toBe(7);
    expect(regras.maisRecente(lista, 5)?.id).toBe(7);
    expect(regras.maisRecente(lista, 7)).toBeUndefined();
    // Fechado o 5 (que tinha o foco): o seguinte; fechado o último: o anterior; sem nenhum: null.
    expect(regras.avisoParaOFoco([aviso(2, 'error', 'A'), aviso(7, 'error', 'C')], 5)).toBe(7);
    expect(regras.avisoParaOFoco([aviso(2, 'error', 'A'), aviso(5, 'success', 'B')], 7)).toBe(5);
    expect(regras.avisoParaOFoco([], 7)).toBeNull();
  });

  it('a regra do foco vale quando o cartão sai pelo limite ou pela repetição (não só pelo ×)', () => {
    // O × do erro 1 tinha o foco; o quarto erro o tira: o foco vai para o × do erro seguinte (o 3).
    const tres = [aviso(1, 'error', 'A'), aviso(3, 'error', 'B'), aviso(4, 'error', 'C')];
    const limite = regras.incluirAviso(tres, aviso(8, 'error', 'D'));
    expect(limite.saiu.map((a) => a.id)).toEqual([1]);
    expect(regras.avisoParaOFoco(limite.lista, 1)).toBe(3);
    // O × do único aviso tinha o foco e o mesmo erro voltou: o foco vai para o × do novo cartão (não cai no corpo).
    const repetido = regras.incluirAviso([aviso(2, 'error', 'Sem conexão')], aviso(9, 'error', 'Sem conexão'));
    expect(repetido.saiu.map((a) => a.id)).toEqual([2]);
    expect(regras.avisoParaOFoco(repetido.lista, 2)).toBe(9);
  });

  it('quem tinha o foco antes da pilha: quem o perdeu; vindo do corpo da página, o último elemento fora dela', () => {
    const rodape = { nome: 'Registrar chegada (1)' };
    const linha = { nome: 'Registrar a chegada de José Inventado' };
    expect(regras.origemDoFoco(linha, rodape)).toBe(linha);
    // O Registrar ficou desabilitado enquanto enviava e o foco caiu no corpo: quem chega ao × não vem de nenhum
    // elemento, e o foco volta ao último que o teve fora da pilha (de novo habilitado quando o pedido termina).
    expect(regras.origemDoFoco(null, rodape)).toBe(rodape);
    expect(regras.origemDoFoco(undefined, undefined)).toBeNull();
  });

  it('sem aviso para o foco: quem o tinha antes, se continua na página e habilitado; senão o conteúdo', () => {
    type Alvo = { isConnected: boolean; matches?: (seletor: string) => boolean; nome: string };
    const conteudo: Alvo = { isConnected: true, nome: 'conteudo' };
    const botao: Alvo = { isConnected: true, matches: (s: string) => s === ':disabled' && false, nome: 'Registrar' };
    expect(regras.voltaDoFoco(botao, conteudo)?.nome).toBe('Registrar');
    expect(regras.voltaDoFoco({ ...botao, isConnected: false }, conteudo)?.nome).toBe('conteudo');
    // O botão que ficou desabilitado (enviando) não recebe o foco.
    expect(regras.voltaDoFoco({ ...botao, matches: (s: string) => s === ':disabled' }, conteudo)?.nome).toBe('conteudo');
    // A tela de entrada não tem #conteudo: o foco fica com o navegador.
    expect(regras.voltaDoFoco(null, null)).toBeNull();
  });

  it('o Esc só fecha o aviso quando ninguém tratou a tecla, fora da composição; o clique na pilha não é "fora"', () => {
    expect(regras.escFechaAviso({ key: 'Escape' })).toBe(true);
    expect(regras.escFechaAviso({ key: 'Escape', defaultPrevented: true })).toBe(false);
    expect(regras.escFechaAviso({ key: 'Escape', isComposing: true })).toBe(false);
    expect(regras.escFechaAviso({ key: 'Enter' })).toBe(false);
    expect([dentro, solto, fora, null, {}].map((alvo) => regras.dentroDosAvisos(alvo))).toEqual([true, true, false, false, false]);
  });
});

describe('a pilha de avisos, com o relógio falso', () => {
  it('o erro continua à vista depois de 1 hora; o anunciador assertivo fala uma vez e esvazia em 1 s', () => {
    vi.useFakeTimers();
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'Chegada de José Inventado não registrada.');
    expect(falados(p)).toEqual(['assertivo:Erro: Chegada de José Inventado não registrada.']);
    vi.advanceTimersByTime(999);
    expect(falados(p)).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(falados(p)).toEqual([]);
    vi.advanceTimersByTime(3_600_000);
    expect(textos(p)).toEqual(['error:Chegada de José Inventado não registrada.']);
    // Só erro na tela: nenhum relógio rodando.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('o sucesso e a informação saem em 5 s pelo anunciador educado; o relógio só roda com aviso de prazo e sem pausa', () => {
    vi.useFakeTimers();
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'Falhou', { anunciar: false });
    expect(vi.getTimerCount()).toBe(0);
    p.incluir('success', 'Rascunho salvo');
    p.incluir('info', 'O dia mudou.');
    expect(falados(p)).toEqual(['educado:Concluído: Rascunho salvo', 'educado:Aviso: O dia mudou.']);
    // O relógio (um só) e os dois anúncios.
    expect(vi.getTimerCount()).toBe(3);
    vi.advanceTimersByTime(4999);
    expect(textos(p)).toEqual(['error:Falhou', 'success:Rascunho salvo', 'info:O dia mudou.']);
    vi.advanceTimersByTime(1);
    expect(textos(p)).toEqual(['error:Falhou']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('o ponteiro ou o foco sobre a pilha seguram o sucesso; ao sair, o tempo continua de onde parou', () => {
    vi.useFakeTimers();
    const p = criarPilhaDeAvisos();
    p.incluir('success', 'Agendamento confirmado');
    vi.advanceTimersByTime(1000);
    p.pausar('ponteiro', true);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(textos(p)).toEqual(['success:Agendamento confirmado']);
    p.pausar('foco', true);
    p.pausar('ponteiro', false);
    vi.advanceTimersByTime(60_000);
    expect(textos(p)).toHaveLength(1);
    p.pausar('foco', false);
    vi.advanceTimersByTime(3999);
    expect(textos(p)).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(textos(p)).toEqual([]);
  });

  it('o mesmo erro de novo é anunciado de novo, num cartão só; { anunciar: false } mostra sem falar', () => {
    vi.useFakeTimers();
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'Sem conexão com o servidor.');
    p.incluir('error', 'Sem conexão com o servidor.');
    expect(textos(p)).toEqual(['error:Sem conexão com o servidor.']);
    expect(falados(p)).toEqual(['assertivo:Erro: Sem conexão com o servidor.', 'assertivo:Erro: Sem conexão com o servidor.']);
    expect(new Set(p.estado().anuncios.map((a) => a.id)).size).toBe(2);
    p.incluir('error', 'Campo obrigatório', { anunciar: false });
    expect(textos(p)).toHaveLength(2);
    expect(falados(p)).toHaveLength(2);
  });

  it('limpar tira os cartões e o que o anunciador ia falar; o relógio não traz nada de volta', () => {
    vi.useFakeTimers();
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'Paciente Maria Inventada já tem agendamento nesta hora.');
    p.incluir('success', 'Salvo');
    p.limpar();
    expect(p.estado()).toEqual({ avisos: [], anuncios: [] });
    vi.advanceTimersByTime(10_000);
    expect(p.estado()).toEqual({ avisos: [], anuncios: [] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a sessão: encerrar tira tudo, e o aviso pedido por uma tela da sessão que terminou não entra nem é falado', () => {
    vi.useFakeTimers();
    const p = criarPilhaDeAvisos();
    const daTela = p.sessao();
    expect(daTela).toBe(0);
    p.incluir('error', 'Chegada de Maria Inventada não registrada.', undefined, daTela);
    p.incluir('success', 'Rascunho salvo', undefined, daTela);
    p.encerrarSessao();
    expect([p.sessao(), p.estado()]).toEqual([1, { avisos: [], anuncios: [] }]);
    // A resposta que estava em voo chega depois da saída (ou o erro do próprio 401): nada entra, nada é falado.
    expect(p.incluir('error', 'Paciente Maria Inventada já tem agendamento nesta hora.', undefined, daTela)).toBe(0);
    expect(p.estado()).toEqual({ avisos: [], anuncios: [] });
    expect(vi.getTimerCount()).toBe(0);
    // A tela montada na sessão nova avisa (e quem não diz a sessão também).
    p.incluir('info', 'Agenda atualizada.', undefined, p.sessao());
    p.incluir('error', 'Sem conexão com o servidor.');
    expect(textos(p)).toEqual(['info:Agenda atualizada.', 'error:Sem conexão com o servidor.']);
    // Limpar (a troca de lotação) não muda a sessão: as telas que continuam abertas seguem avisando.
    p.limpar();
    expect(p.sessao()).toBe(1);
  });

  it('a marca da camada: fecharMaisRecente(desde) só fecha o que veio depois dela', () => {
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'De antes do diálogo');
    const desde = p.marca();
    expect(p.fecharMaisRecente(desde)).toBe(false);
    p.incluir('error', 'Horário ocupado');
    expect(p.fecharMaisRecente(desde)).toBe(true);
    expect(textos(p)).toEqual(['error:De antes do diálogo']);
    expect(p.fecharMaisRecente()).toBe(true);
    expect(p.fecharMaisRecente()).toBe(false);
  });

  it('quem assina ouve cada mudança; o estado só muda de objeto quando muda', () => {
    const p = criarPilhaDeAvisos();
    const ouvinte = vi.fn();
    const sair = p.assinar(ouvinte);
    const antes = p.estado();
    expect(p.estado()).toBe(antes);
    p.incluir('error', 'X', { anunciar: false });
    expect(ouvinte).toHaveBeenCalledTimes(1);
    expect(p.estado()).not.toBe(antes);
    sair();
    p.limpar();
    expect(ouvinte).toHaveBeenCalledTimes(1);
  });
});

describe('o Esc e o clique nas camadas: as regras que o Radix e o ouvinte do document chamam', () => {
  /** O que o DismissableLayer do Radix faz com o Esc da camada mais alta (react-dismissable-layer, handleKeyDown). */
  function escNoRadix(p: ReturnType<typeof criarPilhaDeAvisos>, desde: number, e: ReturnType<typeof tecla>) {
    regras.escDaCamada(e, p, desde);
    if (e.defaultPrevented) return false;
    e.preventDefault();
    return true;
  }

  it('a regra do Esc da página (escDoDocumento): fecha o aviso mais recente; o Esc já tratado por outro componente, não', () => {
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'Primeiro');
    p.incluir('error', 'Segundo');
    const e = tecla();
    expect(regras.escDoDocumento(e, p)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(textos(p)).toEqual(['error:Primeiro']);
    const tratada = tecla();
    tratada.preventDefault();
    expect(regras.escDoDocumento(tratada, p)).toBe(false);
    expect(regras.escDoDocumento(tecla('Escape', { isComposing: true }), p)).toBe(false);
    expect(regras.escDoDocumento(tecla('a'), p)).toBe(false);
    expect(textos(p)).toEqual(['error:Primeiro']);
  });

  it('com a camada aberta: o 1º Esc fecha o aviso de depois da abertura, o 2º fecha a camada, o 3º o aviso de antes', () => {
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'Erro da tela, de antes do diálogo');
    const desde = p.marca();
    p.incluir('error', 'Horário ocupado: escolha outro.');
    const e1 = tecla();
    expect(escNoRadix(p, desde, e1)).toBe(false);
    regras.escDoDocumento(e1, p);
    expect(textos(p)).toEqual(['error:Erro da tela, de antes do diálogo']);
    const e2 = tecla();
    expect(escNoRadix(p, desde, e2)).toBe(true);
    // O Radix marcou o evento ao fechar a camada: o Esc da página não fecha o aviso de antes no mesmo toque.
    regras.escDoDocumento(e2, p);
    expect(textos(p)).toHaveLength(1);
    expect(regras.escDoDocumento(tecla(), p)).toBe(true);
    expect(textos(p)).toEqual([]);
  });

  it('o clique no × de um aviso não conta como clique fora da camada, também com o cartão já fora da página', () => {
    const clique = (alvo: unknown) => {
      const e = {
        target: alvo,
        defaultPrevented: false,
        preventDefault() {
          e.defaultPrevented = true;
        },
      };
      regras.cliqueForaDaCamada(e);
      return e.defaultPrevented;
    };
    expect(clique(dentro)).toBe(true);
    // Dois avisos à vista: o onClick do × já tirou o cartão quando o Radix entrega o toque fora (adiado para o click);
    // a seção ficou na página, com o outro aviso, e o alvo solto só está dentro do <li data-aviso>.
    expect(clique(solto)).toBe(true);
    // O clique fora de verdade (o fundo escurecido) continua fechando a camada.
    expect(clique(fora)).toBe(false);
  });
});

describe('a marcação do provedor (renderizada no servidor)', () => {
  it('sem aviso: os dois anunciadores ocultos já estão na página (educado e assertivo), sem pilha e sem role="status"', () => {
    const h = html(createElement(ToastProvider, null, createElement('main', { id: 'conteudo' }, 'Tela')));
    expect(h).toContain('<div class="sr-only" aria-live="polite" data-anunciador="educado"></div>');
    expect(h).toContain('<div class="sr-only" aria-live="assertive" data-anunciador="assertivo"></div>');
    expect(h).not.toContain('data-avisos');
    expect(h).not.toContain('role="status"');
  });

  it('com avisos: a pilha nomeada fora das regiões vivas, o tipo dito ao leitor, o × de 32 px e a folga do rodapé', () => {
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'Chegada de José Inventado não registrada.');
    p.incluir('success', 'Rascunho salvo');
    const h = html(createElement(ToastProvider, { pilha: p, children: createElement('main', { id: 'conteudo' }, 'Tela') }));
    // Os anunciadores falam o tipo e o texto; o erro no assertivo, o sucesso no educado.
    expect(h).toContain('aria-live="polite" data-anunciador="educado"><p>Concluído: Rascunho salvo</p></div>');
    expect(h).toContain('aria-live="assertive" data-anunciador="assertivo"><p>Erro: Chegada de José Inventado não registrada.</p></div>');
    // A pilha começa depois dos anunciadores e não tem região viva dentro: a leitura em modo de navegação não repete.
    const pilha = h.slice(h.indexOf('<section'), h.indexOf('</section>') + '</section>'.length);
    expect(h.indexOf('<section')).toBeGreaterThan(h.indexOf('data-anunciador="assertivo"'));
    expect(pilha).toMatch(/^<section data-avisos="" aria-label="Avisos" class="no-print pointer-events-none fixed right-4 z-\[60\][^"]*" style="bottom:calc\(var\(--folga-do-rodape, 0px\) \+ 1rem\)">/);
    expect(pilha).not.toMatch(/aria-live|role="status"|role="alert"/);
    expect(pilha.match(/<li /g)).toHaveLength(2);
    expect(pilha).toContain('<span class="sr-only">Erro: </span>Chegada de José Inventado não registrada.');
    expect(pilha).toContain('<span class="sr-only">Concluído: </span>Rascunho salvo');
    // O botão de fechar: nome, dica com o Esc, alvo de 32 px (h-8 w-8) e o ícone escondido do leitor.
    const botoes = [...pilha.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    expect(botoes).toHaveLength(2);
    for (const b of botoes) {
      expect(b).toContain('type="button"');
      expect(b).toContain('aria-label="Fechar o aviso"');
      expect(b).toContain('title="Fechar (Esc)"');
      expect(b).toMatch(/\bh-8 w-8\b/);
    }
    expect(pilha.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(4);
    // Os seletores estáveis da suíte do navegador: o cartão diz o id e o tipo.
    expect(pilha).toMatch(/<li data-aviso="1" data-tipo="error"/);
    expect(pilha).toMatch(/<li data-aviso="2" data-tipo="success"/);
  });

  it('useToast mantém o contrato das chamadas de hoje (toast.error(m) e toast[tom](texto)) e aceita { anunciar: false }', () => {
    const p = criarPilhaDeAvisos();
    let toast: ReturnType<typeof useToast> | null = null;
    const Captura = () => {
      toast = useToast();
      return null;
    };
    html(createElement(ToastProvider, { pilha: p, children: createElement(Captura) }));
    const m = { tom: 'error' as const, texto: 'Chegada recusada' };
    toast!.success('Salvo');
    toast![m.tom](m.texto);
    toast!.info('Dica');
    toast!.error('Já dito pelo Alert', { anunciar: false });
    expect(textos(p)).toEqual(['success:Salvo', 'error:Chegada recusada', 'info:Dica', 'error:Já dito pelo Alert']);
    expect(falados(p)).toEqual(['educado:Concluído: Salvo', 'assertivo:Erro: Chegada recusada', 'educado:Aviso: Dica']);
  });

  it('useToast guarda a sessão de quando a tela montou: depois da saída, o aviso dela não entra; a tela nova avisa', () => {
    const p = criarPilhaDeAvisos();
    const telas: ReturnType<typeof useToast>[] = [];
    const Captura = () => {
      telas.push(useToast());
      return null;
    };
    html(createElement(ToastProvider, { pilha: p, children: createElement(Captura) }));
    const antiga = telas[0]!;
    antiga.error('Chegada de Maria Inventada não registrada.');
    p.encerrarSessao();
    // A resposta que a tela da sessão encerrada ainda esperava (ou o erro do próprio 401) chega depois da saída.
    antiga.error('Sessão encerrada: entre de novo');
    antiga.success('Agendamento de Maria Inventada confirmado');
    expect(p.estado()).toEqual({ avisos: [], anuncios: [] });
    // A tela montada depois (a próxima pessoa, ou o app do cidadão) avisa normalmente.
    html(createElement(ToastProvider, { pilha: p, children: createElement(Captura) }));
    telas[1]!.info('Bem-vindo de volta.');
    expect(textos(p)).toEqual(['info:Bem-vindo de volta.']);
  });

  it('as ações do contexto são as da pilha (estáveis) e não levam o estado; sem provedor, tudo é inofensivo', () => {
    const p = criarPilhaDeAvisos();
    const vistos: ReturnType<typeof useAvisos>[] = [];
    const Captura = () => {
      vistos.push(useAvisos());
      return null;
    };
    html(createElement(ToastProvider, { pilha: p, children: createElement(Captura) }));
    html(createElement(ToastProvider, { pilha: p, children: createElement(Captura) }));
    expect(Object.keys(vistos[0]!).sort()).toEqual(['encerrarSessao', 'fecharMaisRecente', 'incluir', 'limpar', 'marca', 'sessao']);
    expect([vistos[0]!.incluir === p.incluir, vistos[1]!.incluir === p.incluir, vistos[1]!.limpar === p.limpar, vistos[1]!.encerrarSessao === p.encerrarSessao]).toEqual([true, true, true, true]);
    // Sem provedor (testes que montam só um pedaço da tela): nada acontece e nada quebra.
    html(createElement(Captura));
    const sem = vistos[2]!;
    expect([sem.incluir('error', 'x'), sem.marca(), sem.fecharMaisRecente(), sem.sessao()]).toEqual([0, 0, false, 0]);
    expect(() => sem.limpar()).not.toThrow();
    expect(() => sem.encerrarSessao()).not.toThrow();
    let toast: ReturnType<typeof useToast> | null = null;
    html(
      createElement(() => {
        toast = useToast();
        return null;
      }),
    );
    expect(() => toast!.error('Sem provedor')).not.toThrow();
  });

  it('o Dialog de verdade renderiza sem o provedor (o padrão inofensivo do useAvisos)', () => {
    expect(() => html(createElement(Dialog, { open: true, onOpenChange: () => {}, title: 'Excluir o modelo', children: createElement('p', null, 'Confirma?') }))).not.toThrow();
  });
});

describe('a folga do rodapé (useFolgaDoRodape): a pilha sobe acima da barra fixa', () => {
  function estilo(inicial = '') {
    const props = new Map<string, string>();
    return {
      scrollPaddingBottom: inicial,
      props,
      setProperty: (k: string, v: string | null) => void props.set(k, v ?? ''),
      removeProperty: (k: string) => {
        const v = props.get(k) ?? '';
        props.delete(k);
        return v;
      },
    };
  }

  it('a variável --folga-do-rodape é a altura da maior barra; sem barra, o <html> volta ao que era', () => {
    const s = estilo('24px');
    const daPagina = (folga: number) => ({ folga, naPagina: true });
    aplicarFolgaDoRodape(s, [daPagina(56)], '24px');
    expect([s.scrollPaddingBottom, s.props.get('--folga-do-rodape')]).toEqual(['72px', '56px']);
    aplicarFolgaDoRodape(s, [daPagina(56), daPagina(120)], '24px');
    expect([s.scrollPaddingBottom, s.props.get('--folga-do-rodape')]).toEqual(['136px', '120px']);
    aplicarFolgaDoRodape(s, [], '24px');
    expect([s.scrollPaddingBottom, s.props.has('--folga-do-rodape')]).toEqual(['24px', false]);
  });

  it('o rodapé do diálogo (o Marcar), o da gaveta e a barra da página: a pilha sobe até o topo só quando passaria por cima', () => {
    // Medidas do Chromium com dois avisos de antes (a pilha tem 124 px; na tela estreita, 140 px). `conteudo`: o fundo
    // sem o espaçamento de baixo (py-3, 12 px) e a borda (a barra da página tem 1 px; o rodapé do diálogo, nenhuma).
    const dois = (esquerda: number, altura = 124) => ({ esquerda, altura });
    // 1280×720: o diálogo fica no meio, e embaixo do rodapé não cabe a pilha: ela sobe até o topo dele (não a altura).
    const marcar1280 = { altura: 61, topo: 625.6, fundo: 687, conteudo: 675, direita: 1024, janela: 720 };
    expect(folgaDaBarra(marcar1280, dois(880))).toBe(95);
    // 768×1024: a pilha cabe inteira embaixo do rodapé; fica no fim da janela, sem cobrir o fim do diálogo.
    expect(folgaDaBarra({ altura: 61, topo: 795, fundo: 856, conteudo: 844, direita: 768, janela: 1024 }, dois(368))).toBe(0);
    // 1920×1080: a pilha fica à direita do diálogo e não passa por cima dele.
    expect(folgaDaBarra({ altura: 61, topo: 824, fundo: 885, conteudo: 873, direita: 1344, janela: 1080 }, dois(1520))).toBe(0);
    // O diálogo em tela cheia no celular e a gaveta: o rodapé vai até o fim da janela, e a pilha sobe a altura dele.
    expect(folgaDaBarra({ altura: 65, topo: 779, fundo: 844, conteudo: 832, direita: 390, janela: 844 }, dois(16, 140))).toBe(65);
    // Sem a medida da pilha (antes de ela aparecer), sobe; o rodapé fora da janela não dá folga negativa.
    expect(folgaDaBarra(marcar1280, null)).toBe(95);
    expect(folgaDaBarra({ altura: 61, topo: 800, fundo: 861, conteudo: 849, direita: 1024, janela: 720 }, dois(880))).toBe(0);
    // A barra presa no fim da página: a altura dela.
    expect(folgaDaBarra({ altura: 56, topo: 664, fundo: 720, conteudo: 707, direita: 1280, janela: 720 }, dois(880))).toBe(56);
    // A barra da página com a lista curta (Gerar atendimentos no Chromium, 1366×860): fica onde a página acaba, 60 px
    // acima do fim da janela. Um aviso (50 px) cabe embaixo dos botões dela (no máximo sobre o espaçamento de baixo,
    // 794 ≥ 787) e fica no fim da janela: erguido, cobria as últimas linhas da lista (o "Chegada" da linha de cima).
    const lote = { altura: 66, topo: 734, fundo: 800, conteudo: 787, direita: 1350, janela: 860 };
    expect(folgaDaBarra(lote, { esquerda: 966, altura: 50 })).toBe(0);
    // Um pixel a mais e a pilha passaria por cima do botão do lote: sobe até o topo da barra, não a altura dela.
    expect(folgaDaBarra({ ...lote, conteudo: 795 }, { esquerda: 966, altura: 50 })).toBe(126);
    // Três erros (166 px) não cabem embaixo: a pilha sobe até o topo da barra.
    expect(folgaDaBarra(lote, { esquerda: 966, altura: 166 })).toBe(126);
    // A mesma barra numa janela mais alta: os três cabem embaixo dela e ficam no fim da janela.
    expect(folgaDaBarra({ ...lote, janela: 1000 }, { esquerda: 966, altura: 166 })).toBe(0);
    // A barra que saiu da janela pelo alto (a página rolou além dela) não ergue a pilha.
    expect(folgaDaBarra({ altura: 66, topo: -80, fundo: -14, conteudo: -27, direita: 1350, janela: 860 }, null)).toBe(0);
    const s = estilo('24px');
    // Só o diálogo: a pilha sobe, e a rolagem da página fica como era (o foco que volta à tela não pula).
    aplicarFolgaDoRodape(s, [{ folga: 120, naPagina: false }], '24px');
    expect([s.scrollPaddingBottom, s.props.get('--folga-do-rodape')]).toEqual(['24px', '120px']);
    // O diálogo sobre a tela com a barra do rodapé: a rolagem segue a barra da página; a pilha, a maior folga.
    aplicarFolgaDoRodape(
      s,
      [
        { folga: 56, naPagina: true },
        { folga: 180, naPagina: false },
      ],
      '24px',
    );
    expect([s.scrollPaddingBottom, s.props.get('--folga-do-rodape')]).toEqual(['72px', '180px']);
    aplicarFolgaDoRodape(
      s,
      [
        { folga: 56, naPagina: true },
        { folga: 30, naPagina: false },
      ],
      '24px',
    );
    expect([s.scrollPaddingBottom, s.props.get('--folga-do-rodape')]).toEqual(['72px', '56px']);
    // A barra da página no meio da janela: a pilha sobe pela posição dela; a rolagem, pelo que a barra deixa nela.
    aplicarFolgaDoRodape(s, [{ folga: 126, naPagina: true, rolagem: 66 }], '24px');
    expect([s.scrollPaddingBottom, s.props.get('--folga-do-rodape')]).toEqual(['82px', '126px']);
    aplicarFolgaDoRodape(s, [{ folga: 126, naPagina: true, rolagem: 316 }], '24px');
    expect([s.scrollPaddingBottom, s.props.get('--folga-do-rodape')]).toEqual(['332px', '126px']);
  });

  it('a pilha erguida pela barra da página entra na folga da rolagem: o campo que recebe o foco para acima dela', () => {
    // A barra presa no fim da janela (1366×860, lista longa) e três erros (166 px): a pilha fica de 612 a 778; a rolagem
    // deixa embaixo a folga, a pilha e 24 px (e mais 16 no <html>), e o foco pelo Tab para em 860 − 272 = 588 < 612.
    const presa = { altura: 66, topo: 794, fundo: 860, conteudo: 847, direita: 1350, janela: 860 };
    const tres = { esquerda: 966, altura: 165.5 };
    const folga = folgaDaBarra(presa, tres);
    expect(folga).toBe(66);
    expect(rolagemDaBarra(presa, folga, tres)).toBe(66 + 166 + 24);
    // A lista curta: a barra no meio da janela, a pilha erguida até o topo dela (de 552 a 718; o foco para em 528).
    const lote = { altura: 66, topo: 734, fundo: 800, conteudo: 787, direita: 1350, janela: 860 };
    expect(rolagemDaBarra(lote, folgaDaBarra(lote, tres), tres)).toBe(126 + 166 + 24);
    // A pilha que não sobe (cabe embaixo ou fica à direita) e a tela sem aviso: só a altura da barra.
    expect(rolagemDaBarra(lote, folgaDaBarra(lote, { esquerda: 966, altura: 50 }), { esquerda: 966, altura: 50 })).toBe(66);
    expect(rolagemDaBarra(presa, folgaDaBarra(presa, { esquerda: 1400, altura: 166 }), { esquerda: 1400, altura: 166 })).toBe(66);
    expect(rolagemDaBarra(presa, folgaDaBarra(presa, null), null)).toBe(66);
  });

  it('com avisos e uma barra da página, o fim da página ganha a altura da pilha (sem depender da folga)', () => {
    const pilha = { esquerda: 966, altura: 165.5 };
    // No fim da rolagem, a barra sobe acima desse espaço e a pilha cabe embaixo dela: as últimas linhas aparecem.
    expect(avisosSobreAPagina([{ folga: 126, naPagina: true }], pilha)).toBe(182);
    // Também com a folga zero: o espaço muda onde a barra fica no fim da rolagem (e a folga com ele), e não pode
    // sumir quando a folga zera (a página encolheria e a rolagem voltaria para cima).
    expect(avisosSobreAPagina([{ folga: 0, naPagina: true }], pilha)).toBe(182);
    // Só o rodapé de uma camada (o corpo dela tem o próprio espaço), sem barra ou sem aviso: nada.
    expect(avisosSobreAPagina([{ folga: 65, naPagina: false }], pilha)).toBe(0);
    expect(avisosSobreAPagina([], pilha)).toBe(0);
    expect(avisosSobreAPagina([{ folga: 126, naPagina: true }], null)).toBe(0);
  });

  it('a pilha que sobe pelo rodapé da camada cobre o fim do corpo: a altura dela e o 1rem viram folga no corpo', () => {
    const pilha = { esquerda: 16, altura: 139.5 };
    // O diálogo em tela cheia no celular (ou a gaveta) com a pilha erguida: o corpo ganha 156 px no fim e na rolagem.
    expect(avisosSobreACamada([{ folga: 65, naPagina: false }], pilha)).toBe(156);
    // A pilha que cabe embaixo do rodapé (folga 0), só a barra da página, ou sem aviso: o corpo fica como era.
    expect(avisosSobreACamada([{ folga: 0, naPagina: false }], pilha)).toBe(0);
    expect(avisosSobreACamada([{ folga: 56, naPagina: true }], pilha)).toBe(0);
    expect(avisosSobreACamada([{ folga: 65, naPagina: false }], null)).toBe(0);
  });
});

describe('o editor clínico: o erro geral já anunciado pelo Alert não é falado de novo pelo aviso', () => {
  it('erro geral: o aviso aparece calado; erro de campo e erro sem detalhe: falados', () => {
    expect(avisoDaFalha({ campos: {}, geral: 'O registro já foi assinado.' }, 'Erro 409')).toEqual({ texto: 'O registro já foi assinado.', anunciar: false });
    expect(avisoDaFalha({ campos: { procedimentos: 'Procedimento bloqueado para o CBO' }, geral: null }, 'Erro 422')).toEqual({ texto: 'Procedimento bloqueado para o CBO', anunciar: true });
    expect(avisoDaFalha({ campos: {}, geral: null }, 'Sem conexão com o servidor.')).toEqual({ texto: 'Sem conexão com o servidor.', anunciar: true });
  });
});

describe('a sessão limpa os avisos: o erro fica até fechar, e o texto pode ter nome de paciente', () => {
  type Sessao = ReturnType<typeof useSession>;
  function montar(p: ReturnType<typeof criarPilhaDeAvisos>) {
    let sessao: Sessao | null = null;
    const Captura = () => {
      sessao = useSession();
      return null;
    };
    html(createElement(ToastProvider, { pilha: p, children: createElement(SessionProvider, null, createElement(Captura)) }));
    return sessao! as Sessao;
  }
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
  const ME = {
    user: { id: 'u1', name: 'Rita Recepção Inventada', cpf: '', cns: null, mfaEnabled: false, mustChangePassword: false },
    tenant: { id: 't1', slug: 'inventada', name: 'Instituição Inventada', timeZone: 'America/Sao_Paulo' },
    context: { unitId: 'un-2', unitName: 'UBS Norte Inventada', unitType: 'UBS', role: 'RECEPCAO', roleLabel: 'Recepção', cbo: '', mfa: false },
    permissions: [],
    features: { aiEnabled: false, whatsappEnabled: false, rndsEnabled: false, icpBrasilEnabled: false },
    assignments: [],
  };

  it('a saída (o computador da recepção é compartilhado): nenhum aviso nem anúncio fica para a próxima pessoa', () => {
    const p = criarPilhaDeAvisos();
    const daTela = p.sessao();
    p.incluir('error', 'Chegada de Maria Inventada não registrada.', undefined, daTela);
    p.incluir('success', 'Agendamento de Maria Inventada confirmado', undefined, daTela);
    montar(p).logout();
    expect(p.estado()).toEqual({ avisos: [], anuncios: [] });
    // O pedido que estava em voo responde depois da saída: o aviso da tela da sessão que terminou não entra.
    p.incluir('error', 'Paciente Maria Inventada já tem agendamento nesta hora.', undefined, daTela);
    expect(p.estado()).toEqual({ avisos: [], anuncios: [] });
  });

  it('a troca de lotação limpa os avisos depois que a API aceita; recusada, os avisos ficam (a pessoa continua na lotação)', async () => {
    const pedidos: string[] = [];
    let aceita = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        pedidos.push(String(url).replace(/^.*\/api/, ''));
        if (String(url).endsWith('/auth/context')) return aceita ? json({ token: 'token-inventado' }) : json({ code: 'PROIBIDO', message: 'Lotação não permitida.' }, 403);
        return json(ME);
      }),
    );
    const p = criarPilhaDeAvisos();
    p.incluir('error', 'Paciente Joana Inventada já está na fila.');
    const sessao = montar(p);
    await expect(sessao.selectContext('un-2', 'RECEPCAO')).rejects.toThrow('Lotação não permitida.');
    expect(textos(p)).toEqual(['error:Paciente Joana Inventada já está na fila.']);
    aceita = true;
    await sessao.selectContext('un-2', 'RECEPCAO');
    expect(p.estado()).toEqual({ avisos: [], anuncios: [] });
    expect(pedidos).toEqual(['/auth/context', '/auth/context', '/auth/me']);
  });
});
