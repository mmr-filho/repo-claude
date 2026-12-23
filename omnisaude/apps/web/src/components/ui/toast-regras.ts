/**
 * Regras do aviso (toast) sem React e sem DOM, para testar em Node: prazos, o que o leitor de tela fala, repetição,
 * limite de erros, o relógio, o Esc e o clique nas camadas, para onde vai o foco quando o cartão que o tinha sai e a
 * sessão de uso (o aviso de uma tela da sessão que terminou não entra). A pilha (`criarPilhaDeAvisos`) é o estado que o
 * ToastProvider mostra; as ações dela são estáveis, e só o componente da pilha acompanha o estado.
 *
 * O erro não tem prazo: fica até a pessoa fechar (× ou Esc) e é anunciado com prioridade (aria-live assertivo). Sucesso e
 * informação ficam 5 s, com o relógio parado enquanto o ponteiro está sobre a pilha ou o foco está dentro dela (WCAG
 * 2.2.1, 4.1.3). Cada aviso é anunciado uma vez, fora da pilha visual: o texto entra no anunciador e sai depois de 1 s.
 */

export type TipoAviso = 'success' | 'error' | 'info';

export interface Aviso {
  /** Sequência crescente: o maior é o mais recente (a pilha fica sempre nesta ordem). */
  id: number;
  tipo: TipoAviso;
  texto: string;
  /** Milissegundos até sair sozinho; null: fica até a pessoa fechar. */
  resta: number | null;
}

/** O texto que vai ao anunciador (já com o prefixo do tipo). */
export interface Anuncio {
  id: number;
  assertivo: boolean;
  texto: string;
}

export interface EstadoDosAvisos {
  /** Os cartões à vista, do mais antigo ao mais recente. */
  avisos: readonly Aviso[];
  /** O que os anunciadores estão falando agora (cada um sai depois de TEMPO_DO_ANUNCIO). */
  anuncios: readonly Anuncio[];
}

export interface OpcoesDoAviso {
  /**
   * false: o cartão aparece, mas o leitor de tela não fala (a tela já anuncia o mesmo erro, como o Alert do editor
   * clínico). Padrão: true.
   */
  anunciar?: boolean;
}

/** Quanto tempo cada tipo fica à vista. O erro não sai sozinho. */
export const PRAZO: Readonly<Record<TipoAviso, number | null>> = { success: 5000, info: 5000, error: null };

/** O que o leitor de tela fala antes do texto: a cor e o ícone não dizem o tipo a quem não vê. */
export const PREFIXO: Readonly<Record<TipoAviso, string>> = { error: 'Erro:', success: 'Concluído:', info: 'Aviso:' };

/** No máximo três erros à vista: o quarto tira o mais antigo. */
export const LIMITE_DE_ERROS = 3;

/** O texto sai do anunciador depois de 1 s (como o Toast do Radix): a leitura em modo de navegação não o repete. */
export const TEMPO_DO_ANUNCIO = 1000;

/** O passo do relógio, que só anda enquanto há aviso com prazo e nada o segura. */
export const PASSO_DO_RELOGIO = 250;

export type MotivoDaPausa = 'ponteiro' | 'foco';

/** O que o leitor de tela fala: "Erro: Chegada não registrada." */
export function textoDoAnuncio(tipo: TipoAviso, texto: string): string {
  return `${PREFIXO[tipo]} ${texto}`;
}

/**
 * Inclui o aviso novo no fim. O mesmo tipo e texto ainda à vista sai (o novo é anunciado de novo); acima de
 * LIMITE_DE_ERROS erros, sai o erro mais antigo. Devolve também os que saíram, para a regra do foco.
 */
export function incluirAviso(lista: readonly Aviso[], novo: Aviso): { lista: Aviso[]; saiu: Aviso[] } {
  const saiu: Aviso[] = [];
  let resto = lista.filter((a) => {
    const repetido = a.tipo === novo.tipo && a.texto === novo.texto;
    if (repetido) saiu.push(a);
    return !repetido;
  });
  resto.push(novo);
  let excesso = novo.tipo === 'error' ? resto.filter((a) => a.tipo === 'error').length - LIMITE_DE_ERROS : 0;
  if (excesso > 0) {
    resto = resto.filter((a) => {
      if (excesso > 0 && a.tipo === 'error') {
        excesso--;
        saiu.push(a);
        return false;
      }
      return true;
    });
  }
  return { lista: resto, saiu };
}

/** Desconta `ms` de quem tem prazo; sai quem chega a zero. O erro (resta null) nunca vence. */
export function passarTempo(lista: readonly Aviso[], ms: number): { lista: Aviso[]; saiu: Aviso[] } {
  const saiu: Aviso[] = [];
  const resto: Aviso[] = [];
  for (const a of lista) {
    if (a.resta == null) {
      resto.push(a);
      continue;
    }
    const resta = a.resta - ms;
    if (resta <= 0) saiu.push(a);
    else resto.push({ ...a, resta });
  }
  return { lista: resto, saiu };
}

/** O aviso mais recente criado depois de `desde` (a marca de quando a camada abriu); undefined se não há. */
export function maisRecente(lista: readonly Aviso[], desde = 0): Aviso | undefined {
  let achado: Aviso | undefined;
  for (const a of lista) if (a.id > desde && (!achado || a.id > achado.id)) achado = a;
  return achado;
}

/**
 * O cartão cujo × tinha o foco saiu (fechado, vencido, repetido ou acima do limite): o foco vai para o × do aviso
 * seguinte; sem seguinte, para o do anterior; sem nenhum, null (o foco volta para onde estava antes da pilha).
 */
export function avisoParaOFoco(depois: readonly Aviso[], saiu: number): number | null {
  const seguinte = depois.find((a) => a.id > saiu);
  if (seguinte) return seguinte.id;
  for (let i = depois.length - 1; i >= 0; i--) if (depois[i].id < saiu) return depois[i].id;
  return null;
}

/**
 * Quem tinha o foco antes de ele entrar na pilha (para onde ele volta quando o último aviso sai): quem o perdeu
 * (`relatedTarget`); sem ele, o último elemento fora da pilha que teve o foco. É o caso do botão que fica desabilitado
 * enquanto envia (o Registrar chegada do Gerar atendimentos): o foco cai no corpo da página, e quem chega ao × do erro
 * não vem de elemento nenhum.
 */
export function origemDoFoco<T>(perdeu: T | null | undefined, ultimoFora: T | null | undefined): T | null {
  return perdeu ?? ultimoFora ?? null;
}

/**
 * Sem aviso para receber o foco: o elemento de antes da pilha, se continua na página e habilitado (o botão que fica
 * desabilitado enquanto envia não recebe o foco); senão o conteúdo (#conteudo); sem ele (tela de entrada), null.
 */
export function voltaDoFoco<T extends { isConnected?: boolean; matches?: (seletor: string) => boolean }>(antes: T | null | undefined, conteudo: T | null | undefined): T | null {
  if (antes && antes.isConnected && !antes.matches?.(':disabled')) return antes;
  return conteudo ?? null;
}

/** O Esc fecha o aviso mais recente quando ninguém tratou a tecla antes (nem durante a composição de texto). */
export function escFechaAviso(e: { key: string; defaultPrevented?: boolean; isComposing?: boolean }): boolean {
  return e.key === 'Escape' && !e.defaultPrevented && !e.isComposing;
}

/**
 * O alvo está dentro da pilha de avisos (o clique nele não é "clique fora" de um diálogo ou gaveta). Vale também para o
 * cartão que já saiu da página: o diálogo do Radix adia o toque fora para o `click` e entrega o evento no alvo do
 * `pointerdown`, e quando ele chega o onClick do × já tirou o cartão. Com outros avisos à vista, a seção continua na
 * página, e o alvo solto só está dentro do <li data-aviso> que saiu.
 */
export function dentroDosAvisos(alvo: unknown): boolean {
  const el = alvo as { closest?: (seletor: string) => unknown } | null | undefined;
  return typeof el?.closest === 'function' && el.closest('[data-avisos], [data-aviso]') != null;
}

/** O evento de teclado, como o navegador e o Radix o entregam (só o que as regras leem). */
export interface TeclaDoAviso {
  key: string;
  defaultPrevented: boolean;
  isComposing?: boolean;
  preventDefault(): void;
}

/**
 * O Esc na página (ouvinte do document, na fase de bolha): fecha o aviso mais recente, se o Esc não foi tratado antes.
 * As camadas do Radix tratam o Esc delas na captura e marcam o evento; por isso, com um diálogo aberto, este ouvinte não
 * fecha um aviso de antes do diálogo. Diz se fechou algum.
 */
export function escDoDocumento(e: TeclaDoAviso, avisos: { fecharMaisRecente(desde?: number): boolean }): boolean {
  if (!escFechaAviso(e) || !avisos.fecharMaisRecente()) return false;
  e.preventDefault();
  return true;
}

/**
 * O Esc de uma camada modal do Radix (diálogo, gaveta, busca global, POPs), no onEscapeKeyDown dela: fecha antes o aviso
 * mais recente criado depois que a camada abriu (`desde`) e marca o evento, e a camada continua aberta; sem esse aviso,
 * não faz nada, e o Radix fecha a camada como antes. Diz se fechou algum.
 */
export function escDaCamada(e: Pick<TeclaDoAviso, 'defaultPrevented' | 'preventDefault'>, avisos: { fecharMaisRecente(desde?: number): boolean }, desde: number): boolean {
  if (e.defaultPrevented || !avisos.fecharMaisRecente(desde)) return false;
  e.preventDefault();
  return true;
}

/**
 * O clique (ou o foco) fora de uma camada modal do Radix, no onInteractOutside dela: o que cai na pilha de avisos (o × de
 * um aviso) não fecha a camada, e o formulário aberto não se perde.
 */
export function cliqueForaDaCamada(e: { target: unknown; preventDefault(): void }): void {
  if (dentroDosAvisos(e.target)) e.preventDefault();
}

/** A pilha de avisos: o estado e as ações (todas estáveis, sem `this`). */
export interface PilhaDeAvisos {
  estado(): EstadoDosAvisos;
  assinar(ouvinte: () => void): () => void;
  /**
   * Inclui um aviso e devolve o id dele. `daSessao`: a sessão em que a tela que pede montou (useToast); se ela já
   * terminou (encerrarSessao), o aviso não entra e a resposta é 0.
   */
  incluir(tipo: TipoAviso, texto: string, o?: OpcoesDoAviso, daSessao?: number): number;
  fechar(id: number): void;
  /** Fecha o aviso mais recente criado depois de `desde`; diz se fechou algum. */
  fecharMaisRecente(desde?: number): boolean;
  /** O último id dado: a camada que abre guarda a marca e só fecha pelo Esc o que veio depois dela. */
  marca(): number;
  /** Tira todos os avisos e anúncios (a troca de lotação; a saída e o 401 usam encerrarSessao). */
  limpar(): void;
  /** A sessão de uso em que a pilha está (começa em 0 e muda a cada encerrarSessao). */
  sessao(): number;
  /**
   * A sessão de uso terminou (a saída, ou a API recusou a sessão aberta com 401): tira tudo, como limpar(), e passa à
   * sessão seguinte. O aviso pedido depois disso por uma tela montada na sessão que terminou não entra: a resposta de
   * um pedido que ainda estava em voo (que pode trazer nome de paciente) e o erro do próprio 401 não ficam na tela de
   * entrada para a próxima pessoa do computador compartilhado. A tela montada depois (a entrada, o app do cidadão)
   * avisa normalmente.
   */
  encerrarSessao(): void;
  pausar(motivo: MotivoDaPausa, sim: boolean): void;
  /** Para os relógios (o provedor saiu da página). */
  parar(): void;
}

const VAZIO: EstadoDosAvisos = { avisos: [], anuncios: [] };

export function criarPilhaDeAvisos(): PilhaDeAvisos {
  let estado = VAZIO;
  let ultimo = 0;
  let sessao = 0;
  const ouvintes = new Set<() => void>();
  const pausas = new Set<MotivoDaPausa>();
  const tiraAnuncio = new Map<number, ReturnType<typeof setTimeout>>();
  let relogio: ReturnType<typeof setInterval> | null = null;

  const publicar = (novo: EstadoDosAvisos) => {
    if (!novo.avisos.length) pausas.clear();
    estado = novo;
    acertarRelogio();
    for (const o of [...ouvintes]) o();
  };

  function acertarRelogio() {
    const precisa = pausas.size === 0 && estado.avisos.some((a) => a.resta != null);
    if (precisa && !relogio) relogio = setInterval(() => andar(PASSO_DO_RELOGIO), PASSO_DO_RELOGIO);
    else if (!precisa && relogio) {
      clearInterval(relogio);
      relogio = null;
    }
  }

  function andar(ms: number) {
    const r = passarTempo(estado.avisos, ms);
    publicar({ ...estado, avisos: r.lista });
  }

  const pilha: PilhaDeAvisos = {
    estado: () => estado,
    assinar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    incluir(tipo, texto, o, daSessao) {
      if (daSessao != null && daSessao !== sessao) return 0;
      const id = ++ultimo;
      const r = incluirAviso(estado.avisos, { id, tipo, texto, resta: PRAZO[tipo] });
      let anuncios = estado.anuncios;
      if (o?.anunciar !== false) {
        anuncios = [...anuncios, { id, assertivo: tipo === 'error', texto: textoDoAnuncio(tipo, texto) }];
        tiraAnuncio.set(
          id,
          setTimeout(() => {
            tiraAnuncio.delete(id);
            publicar({ ...estado, anuncios: estado.anuncios.filter((a) => a.id !== id) });
          }, TEMPO_DO_ANUNCIO),
        );
      }
      publicar({ avisos: r.lista, anuncios });
      return id;
    },
    fechar(id) {
      if (!estado.avisos.some((a) => a.id === id)) return;
      publicar({ ...estado, avisos: estado.avisos.filter((a) => a.id !== id) });
    },
    fecharMaisRecente(desde = 0) {
      const alvo = maisRecente(estado.avisos, desde);
      if (!alvo) return false;
      pilha.fechar(alvo.id);
      return true;
    },
    marca: () => ultimo,
    limpar() {
      for (const t of tiraAnuncio.values()) clearTimeout(t);
      tiraAnuncio.clear();
      if (estado.avisos.length || estado.anuncios.length) publicar(VAZIO);
    },
    sessao: () => sessao,
    encerrarSessao() {
      sessao++;
      pilha.limpar();
    },
    pausar(motivo, sim) {
      const antes = pausas.has(motivo);
      if (sim && estado.avisos.length) pausas.add(motivo);
      else pausas.delete(motivo);
      if (antes !== pausas.has(motivo)) acertarRelogio();
    },
    parar() {
      if (relogio) clearInterval(relogio);
      relogio = null;
      for (const t of tiraAnuncio.values()) clearTimeout(t);
      tiraAnuncio.clear();
    },
  };
  return pilha;
}
