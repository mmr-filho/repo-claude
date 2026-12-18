/**
 * Regras do aviso (toast) sem React e sem DOM, para testar em Node: prazos, o que o leitor de tela fala, repetição,
 * limite de erros, o relógio e para onde vai o foco quando o cartão que o tinha sai. A pilha (`criarPilhaDeAvisos`) é
 * o estado que o ToastProvider mostra; as ações dela são estáveis, e só o componente da pilha acompanha o estado.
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

/** Sem aviso para receber o foco: o elemento de antes da pilha, se continua na página; senão o conteúdo (#conteudo). */
export function voltaDoFoco<T extends { isConnected?: boolean }>(antes: T | null | undefined, conteudo: T | null | undefined): T | null {
  if (antes && antes.isConnected) return antes;
  return conteudo ?? null;
}

/** O Esc fecha o aviso mais recente quando ninguém tratou a tecla antes (nem durante a composição de texto). */
export function escFechaAviso(e: { key: string; defaultPrevented?: boolean; isComposing?: boolean }): boolean {
  return e.key === 'Escape' && !e.defaultPrevented && !e.isComposing;
}

/** O alvo está dentro da pilha de avisos (o clique nele não é "clique fora" de um diálogo ou gaveta). */
export function dentroDosAvisos(alvo: unknown): boolean {
  const el = alvo as { closest?: (seletor: string) => unknown } | null | undefined;
  return typeof el?.closest === 'function' && el.closest('[data-avisos]') != null;
}

/** A pilha de avisos: o estado e as ações (todas estáveis, sem `this`). */
export interface PilhaDeAvisos {
  estado(): EstadoDosAvisos;
  assinar(ouvinte: () => void): () => void;
  /** Inclui um aviso e devolve o id dele. */
  incluir(tipo: TipoAviso, texto: string, o?: OpcoesDoAviso): number;
  fechar(id: number): void;
  /** Fecha o aviso mais recente criado depois de `desde`; diz se fechou algum. */
  fecharMaisRecente(desde?: number): boolean;
  /** O último id dado: a camada que abre guarda a marca e só fecha pelo Esc o que veio depois dela. */
  marca(): number;
  /** Tira todos os avisos e anúncios (saída, sessão vencida, troca de lotação). */
  limpar(): void;
  pausar(motivo: MotivoDaPausa, sim: boolean): void;
  /** Para os relógios (o provedor saiu da página). */
  parar(): void;
}

const VAZIO: EstadoDosAvisos = { avisos: [], anuncios: [] };

export function criarPilhaDeAvisos(): PilhaDeAvisos {
  let estado = VAZIO;
  let ultimo = 0;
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
    incluir(tipo, texto, o) {
      const id = ++ultimo;
      const r = incluirAviso(estado.avisos, { id, tipo, texto, resta: PRAZO[tipo] });
      let anuncios = estado.anuncios;
      if (o?.anunciar !== false) {
        anuncios = [...anuncios, { id, assertivo: tipo === 'error', texto: `${PREFIXO[tipo]} ${texto}` }];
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
