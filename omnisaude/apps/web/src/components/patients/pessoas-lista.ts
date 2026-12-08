import { lerDataCivil, onlyDigits } from '@omnisaude/shared';

/**
 * Filtros da lista do módulo Pessoas (GET /patients/lista): a busca livre, os atalhos de situação, a busca avançada
 * (nascimento, mãe, telefone e código do sistema anterior), a ordem e a página. Sem React, para os testes da web.
 */

export type Atalho = 'ATIVOS' | 'INATIVOS' | 'FALECIDOS' | 'TODOS';

export const ATALHOS: { valor: Atalho; rotulo: string }[] = [
  { valor: 'ATIVOS', rotulo: 'Ativos' },
  { valor: 'INATIVOS', rotulo: 'Inativos' },
  { valor: 'FALECIDOS', rotulo: 'Falecidos' },
  { valor: 'TODOS', rotulo: 'Todos' },
];

export interface FiltrosPessoas {
  busca: string;
  atalho: Atalho;
  nascimento: string;
  mae: string;
  telefone: string;
  codigoLegado: string;
  ordem: 'nome' | 'recentes';
  pagina: number;
  porPagina: number;
}

export const FILTROS_INICIAIS: FiltrosPessoas = { busca: '', atalho: 'ATIVOS', nascimento: '', mae: '', telefone: '', codigoLegado: '', ordem: 'nome', pagina: 1, porPagina: 25 };

/** Erros da busca avançada, no próprio campo (o filtro com erro não vai para a consulta). */
export function errosDosFiltros(f: Pick<FiltrosPessoas, 'nascimento' | 'telefone'>): { nascimento?: string; telefone?: string } {
  const e: { nascimento?: string; telefone?: string } = {};
  if (f.nascimento.trim() && f.nascimento.replace(/\D/g, '').length >= 8 && !lerDataCivil(f.nascimento)) e.nascimento = 'Data inválida: use dd/mm/aaaa';
  else if (f.nascimento.trim() && f.nascimento.replace(/\D/g, '').length < 8) e.nascimento = 'Complete a data: dd/mm/aaaa';
  const fone = onlyDigits(f.telefone);
  if (f.telefone.trim() && fone.length < 8) e.telefone = 'Informe ao menos 8 dígitos do telefone';
  return e;
}

/** "01021990" → "01/02/1990" enquanto digita. */
export function mascaraData(value: string): string {
  const d = value.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** Parâmetros da consulta da lista (o que estiver vazio ou com erro fica de fora). */
export function consultaDaLista(f: FiltrosPessoas): string {
  const p = new URLSearchParams();
  const busca = f.busca.trim();
  if (busca) p.set('busca', busca);
  if (f.atalho === 'ATIVOS') {
    p.set('situacao', 'ATIVO');
    p.set('falecidos', 'excluir');
  } else if (f.atalho === 'INATIVOS') p.set('situacao', 'INATIVO');
  else if (f.atalho === 'FALECIDOS') p.set('falecidos', 'somente');
  const erros = errosDosFiltros(f);
  const nascimento = lerDataCivil(f.nascimento);
  if (nascimento && !erros.nascimento) p.set('nascimento', nascimento);
  if (f.mae.trim()) p.set('mae', f.mae.trim());
  if (f.telefone.trim() && !erros.telefone) p.set('telefone', onlyDigits(f.telefone));
  if (f.codigoLegado.trim()) p.set('codigoLegado', f.codigoLegado.trim());
  if (f.ordem !== 'nome') p.set('ordem', f.ordem);
  p.set('pagina', String(Math.max(1, f.pagina)));
  p.set('porPagina', String(f.porPagina));
  return p.toString();
}

/** Quantos filtros da busca avançada estão em uso (para o rótulo do botão). */
export function filtrosAvancadosEmUso(f: Pick<FiltrosPessoas, 'nascimento' | 'mae' | 'telefone' | 'codigoLegado'>): number {
  return [f.nascimento, f.mae, f.telefone, f.codigoLegado].filter((x) => x.trim()).length;
}

/** "Mostrando 26–50 de 132" e o número de páginas. */
export function faixaDaPagina(total: number, pagina: number, porPagina: number): { de: number; ate: number; paginas: number; texto: string } {
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  if (total === 0) return { de: 0, ate: 0, paginas, texto: 'Nenhuma pessoa encontrada' };
  const de = (pagina - 1) * porPagina + 1;
  const ate = Math.min(total, pagina * porPagina);
  const n = total === 1 ? '1 pessoa' : `${total.toLocaleString('pt-BR')} pessoas`;
  return { de, ate, paginas, texto: paginas > 1 ? `${n} · mostrando ${de}–${ate}` : n };
}
