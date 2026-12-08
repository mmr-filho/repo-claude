import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ROLE_PERMISSIONS, type Role } from '@omnisaude/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { anuncioDaBusca, moverAtivo, teclaNaLista, telaCorresponde } from '../src/components/patients/combobox';
import { PatientSearch } from '../src/components/patients/patient-search';
import { consultaDaLista, errosDosFiltros, faixaDaPagina, FILTROS_INICIAIS, mascaraData } from '../src/components/patients/pessoas-lista';
import { anuncioGlobal, telasDaBusca } from '../src/components/shell/busca-global';
import { riskClass } from '../src/components/ui/badge';
import { Field, Input } from '../src/components/ui/input';
import { itensDoMenu, NAV } from '../src/lib/nav';

/*
 * Fase 1, entrega 1 (Pessoa): acessibilidade das telas de pessoa e do shell. O campo liga a mensagem ao controle
 * (aria-invalid, aria-describedby) e marca o obrigatório; a busca de pessoa é um combobox operável pelo teclado; os
 * selos de risco e o placeholder passam de 4,5:1; o menu mostra Pessoas a quem cadastra; a busca global acha as telas
 * do menu; o shell tem o "Pular para o conteúdo" e a gaveta com foco preso.
 */

const fonte = (caminho: string) => readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), 'utf8');

describe('campo com rótulo, dica, erro e obrigatório', () => {
  it('com erro: aria-invalid, a mensagem ligada por aria-describedby e o asterisco escondido do leitor', () => {
    const html = renderToStaticMarkup(createElement(Field, { label: 'CPF', htmlFor: 'cpf', error: 'CPF inválido', required: true }, createElement(Input, { id: 'cpf' })));
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="cpf-erro"');
    expect(html).toContain('id="cpf-erro"');
    expect(html).toContain('aria-required="true"');
    expect(html).toMatch(/<span class="text-red-700" aria-hidden="true">\s*\*<\/span>/);
  });

  it('sem erro: a dica é a descrição; nada de aria-invalid', () => {
    const html = renderToStaticMarkup(createElement(Field, { label: 'NIS', htmlFor: 'nis', hint: '11 dígitos' }, createElement(Input, { id: 'nis' })));
    expect(html).toContain('aria-describedby="nis-dica"');
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('aria-required');
  });

  it('o placeholder usa slate-500 (4,76:1 sobre o branco), não o slate-400 (2,56:1)', () => {
    const html = renderToStaticMarkup(createElement(Input, { placeholder: 'x' }));
    expect(html).toContain('placeholder:text-slate-500');
    expect(html).not.toContain('placeholder:text-slate-400');
    expect(contraste('#64748b', '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});

/** Razão de contraste do WCAG entre duas cores. */
function contraste(a: string, b: string) {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

describe('selos de risco', () => {
  // Cores do Tailwind e dos tokens do protocolo (globals.css) usadas no fundo dos selos.
  const FUNDO: Record<string, string> = {
    'bg-risk-vermelho': '#dc2626',
    'bg-orange-700': '#c2410c',
    'bg-risk-amarelo': '#eab308',
    'bg-green-700': '#15803d',
    'bg-risk-azul': '#2563eb',
  };
  const TEXTO: Record<string, string> = { 'text-white': '#ffffff', 'text-slate-900': '#0f172a' };

  it('todo selo tem contraste de ao menos 4,5:1 entre o texto e o fundo', () => {
    for (const [cor, classes] of Object.entries(riskClass)) {
      const [fundo, texto] = classes.split(' ');
      expect(FUNDO[fundo!], `fundo conhecido para ${cor}`).toBeTruthy();
      expect(contraste(FUNDO[fundo!]!, TEXTO[texto!]!), `contraste do selo ${cor}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('o verde e o laranja antigos (3,3:1 e 3,6:1) não voltam', () => {
    expect(riskClass.VERDE).not.toContain('bg-risk-verde');
    expect(riskClass.LARANJA).not.toContain('bg-risk-laranja');
    expect(contraste('#16a34a', '#ffffff')).toBeLessThan(4.5);
  });
});

describe('busca de pessoa como combobox', () => {
  it('o campo é um combobox ligado à lista de opções, com as instruções e a região anunciada', () => {
    const html = renderToStaticMarkup(createElement(PatientSearch, { onSelect: () => {} }));
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).toContain('aria-expanded="false"');
    const lista = /aria-controls="([^"]+)"/.exec(html)?.[1];
    expect(lista).toBeTruthy();
    expect(html).toContain(`id="${lista}" role="listbox"`);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Buscar pessoa"');
  });

  it('setas dão a volta nas pontas; sem opções, nenhuma ativa', () => {
    expect(moverAtivo(-1, 3, 'ArrowDown')).toBe(0);
    expect(moverAtivo(2, 3, 'ArrowDown')).toBe(0);
    expect(moverAtivo(0, 3, 'ArrowUp')).toBe(2);
    expect(moverAtivo(-1, 3, 'ArrowUp')).toBe(2);
    expect(moverAtivo(1, 3, 'End')).toBe(2);
    expect(moverAtivo(0, 0, 'ArrowDown')).toBe(-1);
  });

  it('a seta e o Enter só valem para a lista do termo que está no campo (nunca escolhem a pessoa da busca anterior)', () => {
    // A recepção digita "Maria" e a lista mostra duas pessoas; completa " Silva" e, antes de a busca nova voltar (a
    // espera do campo e a rede), desce com a seta e confirma com Enter: a lista de "Maria" já está escondida.
    const antesDeVoltar = { termo: 'Maria Silva', buscou: 'Maria', total: 2, aberta: true, ativo: -1 };
    expect(teclaNaLista('ArrowDown', antesDeVoltar)).toBeNull();
    expect(teclaNaLista('ArrowUp', antesDeVoltar)).toBeNull();
    expect(teclaNaLista('Enter', { ...antesDeVoltar, ativo: 0 })).toBeNull();
    // A busca de "Maria Silva" volta com uma pessoa: a seta ativa a primeira e o Enter escolhe a ativa.
    const voltou = { termo: 'Maria Silva', buscou: 'Maria Silva', total: 1, aberta: true, ativo: -1 };
    expect(teclaNaLista('ArrowDown', voltou)).toEqual({ ativo: 0, escolhida: null });
    expect(teclaNaLista('Enter', voltou)).toBeNull();
    expect(teclaNaLista('Enter', { ...voltou, ativo: 0 })).toEqual({ ativo: 0, escolhida: 0 });
    // Lista fechada (Esc): o Enter não escolhe às cegas e a seta reabre a lista na primeira opção.
    expect(teclaNaLista('Enter', { ...voltou, aberta: false, ativo: 0 })).toBeNull();
    expect(teclaNaLista('ArrowDown', { ...voltou, aberta: false, ativo: 0 })).toEqual({ ativo: 0, escolhida: null });
    // A opção ativa que não existe na lista atual não é escolhida.
    expect(teclaNaLista('Enter', { ...voltou, ativo: 3 })).toBeNull();
    // O campo de busca de pessoa usa essa regra nas setas e no Enter.
    expect(fonte('../src/components/patients/patient-search.tsx')).toContain('teclaNaLista(e.key');
  });

  it('o resultado é anunciado ao leitor de tela', () => {
    expect(anuncioDaBusca({ termo: 'ma', minimo: 3, carregando: false, erro: null, total: 0 })).toBe('Digite ao menos 3 letras para buscar.');
    expect(anuncioDaBusca({ termo: 'maria', minimo: 3, carregando: true, erro: null, total: 0 })).toBe('Buscando…');
    expect(anuncioDaBusca({ termo: 'maria', minimo: 3, carregando: false, erro: null, total: 0 })).toBe('Nenhuma pessoa encontrada.');
    expect(anuncioDaBusca({ termo: 'maria', minimo: 3, carregando: false, erro: null, total: 2 })).toMatch(/^2 pessoas encontradas\. Use as setas/);
    expect(anuncioDaBusca({ termo: 'maria', minimo: 3, carregando: false, erro: null, total: 20, limite: 20 })).toContain('refine a busca');
  });
});

describe('menu e busca global', () => {
  const menu = (role: Role) => itensDoMenu({ permissions: [...ROLE_PERMISSIONS[role]], modulos: undefined }).map((i) => i.href);

  it('Pessoas aparece para quem cadastra (recepção, ACS) e para quem lê o prontuário; o item antigo sai', () => {
    expect(menu('RECEPCAO')).toContain('/pessoas');
    expect(menu('ACS')).toContain('/pessoas');
    expect(menu('MEDICO')).toContain('/pessoas');
    expect(menu('ACE')).not.toContain('/pessoas');
    expect(NAV.map((i) => i.href)).not.toContain('/pacientes');
    // A recepção vê Pessoas sem ganhar o prontuário.
    expect(ROLE_PERMISSIONS.RECEPCAO).not.toContain('prontuario.ler');
  });

  it('as telas do menu são achadas sem acento, por palavra e por sinônimo', () => {
    const itens = itensDoMenu({ permissions: [...ROLE_PERMISSIONS.RECEPCAO], modulos: undefined });
    expect(telasDaBusca(itens, 'recepcao').map((i) => i.href)).toEqual(['/recepcao']);
    expect(telasDaBusca(itens, 'pacientes').map((i) => i.href)).toContain('/pessoas');
    expect(telasDaBusca(itens, 'MINHA conta').map((i) => i.href)).toEqual(['/configuracoes']);
    expect(telasDaBusca(itens, 'faturamento')).toEqual([]);
    expect(telaCorresponde('Classificação de risco', 'classificacao')).toBe(true);
  });

  it('o resultado da busca global é anunciado', () => {
    expect(anuncioGlobal('', 0, 9, false)).toBe('9 telas do menu. Digite para buscar pessoas e telas.');
    expect(anuncioGlobal('maria', 2, 1, false)).toBe('2 pessoas e 1 tela. Use as setas e Enter para abrir.');
    expect(anuncioGlobal('zzz', 0, 0, false)).toBe('Nada encontrado.');
  });

  it('o shell tem o "Pular para o conteúdo", a gaveta como diálogo (foco preso e Esc) e a busca global', () => {
    const shell = fonte('../src/components/shell/app-shell.tsx');
    expect(shell).toContain('Pular para o conteúdo');
    expect(shell).toContain('id="conteudo"');
    expect(shell).toContain('<D.Root open={drawer} onOpenChange={setDrawer}>');
    expect(shell).toContain('onCloseAutoFocus');
    expect(shell).toContain('<BuscaGlobal />');
    // O link de pular vem antes do menu lateral (primeiro item do teclado).
    expect(shell.indexOf('Pular para o conteúdo')).toBeLessThan(shell.indexOf('<aside'));
    const busca = fonte('../src/components/shell/busca-global.tsx');
    expect(busca).toContain("e.key.toLowerCase() === 'k'");
    expect(busca).toContain('aria-activedescendant');
  });
});

describe('lista de Pessoas', () => {
  it('os atalhos viram os filtros da API; o filtro com erro fica de fora', () => {
    expect(consultaDaLista(FILTROS_INICIAIS)).toBe('situacao=ATIVO&falecidos=excluir&pagina=1&porPagina=25');
    expect(consultaDaLista({ ...FILTROS_INICIAIS, atalho: 'FALECIDOS', busca: ' maria ' })).toBe('busca=maria&falecidos=somente&pagina=1&porPagina=25');
    expect(consultaDaLista({ ...FILTROS_INICIAIS, atalho: 'TODOS', nascimento: '01/02/1990', telefone: '(63) 9999', mae: 'Rosa', ordem: 'recentes', pagina: 3 })).toBe(
      'nascimento=1990-02-01&mae=Rosa&ordem=recentes&pagina=3&porPagina=25',
    );
  });

  it('nascimento e telefone da busca avançada com mensagem no campo', () => {
    expect(errosDosFiltros({ nascimento: '01/02', telefone: '' })).toEqual({ nascimento: 'Complete a data: dd/mm/aaaa' });
    expect(errosDosFiltros({ nascimento: '31/02/1990', telefone: '999' })).toEqual({ nascimento: 'Data inválida: use dd/mm/aaaa', telefone: 'Informe ao menos 8 dígitos do telefone' });
    expect(errosDosFiltros({ nascimento: '01/02/1990', telefone: '(63) 3215-0000' })).toEqual({});
    expect(mascaraData('01021990')).toBe('01/02/1990');
    expect(mascaraData('0102')).toBe('01/02');
  });

  it('a faixa da página', () => {
    expect(faixaDaPagina(0, 1, 25).texto).toBe('Nenhuma pessoa encontrada');
    expect(faixaDaPagina(1, 1, 25).texto).toBe('1 pessoa');
    expect(faixaDaPagina(60, 2, 25)).toMatchObject({ de: 26, ate: 50, paginas: 3, texto: '60 pessoas · mostrando 26–50' });
  });
});
