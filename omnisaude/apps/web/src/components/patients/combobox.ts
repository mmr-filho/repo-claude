/**
 * Regras do campo de busca com lista de resultados (combobox do ARIA): a opção ativa com as setas e o texto anunciado
 * ao leitor de tela. Sem React, para os testes da web.
 */

export type TeclaDeLista = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End';

/** Próxima opção ativa: as setas dão a volta nas pontas; -1 é nenhuma (o foco fica no texto digitado). */
export function moverAtivo(ativo: number, total: number, tecla: TeclaDeLista): number {
  if (total <= 0) return -1;
  switch (tecla) {
    case 'ArrowDown':
      return ativo < 0 || ativo >= total - 1 ? 0 : ativo + 1;
    case 'ArrowUp':
      return ativo <= 0 ? total - 1 : ativo - 1;
    case 'Home':
      return 0;
    case 'End':
      return total - 1;
  }
}

/** O que decide o efeito das setas e do Enter no campo de busca com lista. */
export type BuscaComLista = {
  /** O termo que está no campo (sem os espaços das pontas). */
  termo: string;
  /** O termo da última busca que voltou, dona das opções da lista. */
  buscou: string;
  /** Quantas opções essa busca trouxe. */
  total: number;
  /** A lista está aberta (não foi fechada com Esc, Tab ou clique fora). */
  aberta: boolean;
  /** A opção ativa (-1 é nenhuma). */
  ativo: number;
};

/**
 * Setas e Enter no campo de busca com lista: a nova opção ativa e, no Enter, a escolhida (null: a tecla não faz nada).
 * Só valem as opções da busca do termo que está no campo: enquanto a busca do termo novo não volta, a lista da busca
 * anterior (escondida) não conta, a seta não ativa nada e o Enter não escolhe. O Enter só escolhe a opção ativa da
 * lista aberta.
 */
export function teclaNaLista(tecla: 'ArrowDown' | 'ArrowUp' | 'Enter', b: BuscaComLista): { ativo: number; escolhida: number | null } | null {
  const opcoes = b.buscou === b.termo ? b.total : 0;
  if (!opcoes) return null;
  if (tecla === 'Enter') return b.aberta && b.ativo >= 0 && b.ativo < opcoes ? { ativo: b.ativo, escolhida: b.ativo } : null;
  return { ativo: moverAtivo(b.aberta ? b.ativo : -1, opcoes, tecla), escolhida: null };
}

/** Texto da região anunciada (aria-live) da busca de pessoas. */
export function anuncioDaBusca(e: { termo: string; minimo: number; carregando: boolean; erro: string | null; total: number; limite?: number }): string {
  const termo = e.termo.trim();
  if (!termo) return '';
  if (termo.length < e.minimo && !/\d/.test(termo)) return `Digite ao menos ${e.minimo} letras para buscar.`;
  if (e.carregando) return 'Buscando…';
  if (e.erro) return `Não foi possível buscar: ${e.erro}`;
  if (e.total === 0) return 'Nenhuma pessoa encontrada.';
  const mais = e.limite && e.total >= e.limite ? ' Há mais resultados: refine a busca.' : '';
  return `${e.total === 1 ? '1 pessoa encontrada' : `${e.total} pessoas encontradas`}. Use as setas para escolher e Enter para abrir.${mais}`;
}

/** Texto comparável (sem acento, minúsculo) para filtrar as telas do menu pelo que foi digitado. */
export function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** A tela entra no resultado se cada palavra digitada estiver no nome dela (ou num sinônimo). */
export function telaCorresponde(rotulo: string, termo: string, sinonimos: readonly string[] = []): boolean {
  const palavras = semAcento(termo).split(/\s+/).filter(Boolean);
  if (!palavras.length) return true;
  const alvo = semAcento([rotulo, ...sinonimos].join(' '));
  return palavras.every((p) => alvo.includes(p));
}
