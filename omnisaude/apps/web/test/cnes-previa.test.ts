import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AvisoDaPendente,
  avisoDaPendente,
  completaAUnidade,
  corpoDaAplicacao,
  escolhasDaPendente,
  SituacaoDoEstabelecimento,
  unidadeCompletadaNoResumo,
  type LinhaDaPrevia,
  type UnidadePendente,
} from '../src/components/admin/cnes-previa';

/*
 * Fase 1, correção L1: a importação do CNES completa a unidade sem CNES (a unidade inicial criada pela plataforma sem o
 * número). A prévia avisa no topo e pergunta qual estabelecimento é ela, com as sugestões primeiro num seletor nativo
 * rotulado; a linha escolhida aparece como "completa a unidade X" e vai em completarPendente.
 */

const fonte = (caminho: string) => readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), 'utf8');

const pendente: UnidadePendente = { id: '01a00000-0000-7000-8000-000000000001', nome: 'Policlínica Ulisses do Centro', tipo: 'POLICLINICA' };
const linha = (cnes: string, name: string, extra: Partial<LinhaDaPrevia> = {}): LinhaDaPrevia => ({ cnes, name, active: true, existing: null, action: 'novo', changes: [], ...extra });
const rows: LinhaDaPrevia[] = [
  linha('9000011', 'UBS Centro', { existing: { id: 'u1' }, action: 'atualizar', changes: ['e-mail'] }),
  linha('3331326', 'UPA Dra. Márcia Mucky'),
  linha('2546434', 'Unidade Básica de Saúde Ulisses Moreira Milhomem', { sugestao: true }),
  linha('2546523', 'Posto Antigo Desativado', { active: false, action: 'inativo' }),
  linha('9695214', 'Reavitta Centro de Saúde', { sugestao: true }),
];

describe('importação do CNES: a unidade sem CNES', () => {
  it('só os estabelecimentos ativos e de nenhuma outra unidade podem ser ela; os de nome parecido primeiro', () => {
    const { sugestoes, outras } = escolhasDaPendente(rows);
    expect(sugestoes.map((r) => r.cnes)).toEqual(['2546434', '9695214']);
    expect(outras.map((r) => r.cnes)).toEqual(['3331326']);
  });

  it('o aviso no topo pergunta qual estabelecimento é ela, com seletor rotulado e as sugestões no primeiro grupo', () => {
    const html = renderToStaticMarkup(createElement(AvisoDaPendente, { pendente, rows, escolhido: '', onEscolher: () => {} }));
    expect(avisoDaPendente(pendente)).toBe('A unidade Policlínica Ulisses do Centro está sem CNES. Qual estabelecimento do CNES é ela?');
    expect(html).toContain(avisoDaPendente(pendente));
    expect(html).toContain('<label class="text-sm font-medium text-slate-700" for="cnes-pendente">Estabelecimento do CNES da unidade Policlínica Ulisses do Centro');
    expect(html).toMatch(/<select[^>]*id="cnes-pendente"[^>]*aria-describedby="cnes-pendente-dica"/);
    expect(html).toContain('2 com nome parecido no início da lista');
    const ordem = ['Nenhum destes (a unidade continua sem CNES)', 'label="Nome parecido"', '(CNES 2546434)', '(CNES 9695214)', 'label="Outros estabelecimentos ativos no CNES"', '(CNES 3331326)'].map((t) =>
      html.indexOf(t),
    );
    expect(ordem.every((i) => i >= 0)).toBe(true);
    expect([...ordem].sort((a, b) => a - b)).toEqual(ordem);
    // O já cadastrado e o desativado não aparecem na escolha.
    expect(html).not.toContain('(CNES 9000011)');
    expect(html).not.toContain('(CNES 2546523)');
    // A escolha feita fica marcada.
    const marcado = renderToStaticMarkup(createElement(AvisoDaPendente, { pendente, rows, escolhido: '2546434', onEscolher: () => {} }));
    expect(marcado).toMatch(/<option value="2546434" selected="">/);
    // Sem nome parecido, a dica diz para procurar na lista.
    const semSugestao = renderToStaticMarkup(createElement(AvisoDaPendente, { pendente, rows: rows.map((r) => ({ ...r, sugestao: false })), escolhido: '', onEscolher: () => {} }));
    expect(semSugestao).toContain('Nenhum estabelecimento com nome parecido: procure na lista');
    expect(semSugestao).not.toContain('label="Nome parecido"');
  });

  it('a linha escolhida aparece como "completa a unidade X"; as outras, com a situação de sempre', () => {
    const escolhida = renderToStaticMarkup(createElement(SituacaoDoEstabelecimento, { row: rows[2]!, pendente, escolhido: '2546434' }));
    expect(completaAUnidade(pendente)).toBe('completa a unidade Policlínica Ulisses do Centro');
    expect(escolhida).toContain('completa a unidade Policlínica Ulisses do Centro');
    expect(renderToStaticMarkup(createElement(SituacaoDoEstabelecimento, { row: rows[2]!, pendente, escolhido: '' }))).toContain('>Nova<');
    const outra = renderToStaticMarkup(createElement(SituacaoDoEstabelecimento, { row: rows[0]!, pendente, escolhido: '2546434' }));
    expect(outra).toContain('>Completar<');
    expect(outra).toContain('Preenche: e-mail');
    // Sem unidade sem CNES, nada de "completa a unidade".
    expect(renderToStaticMarkup(createElement(SituacaoDoEstabelecimento, { row: rows[2]!, pendente: null, escolhido: '2546434' }))).not.toContain('completa a unidade');
  });

  it('a escolha vai em completarPendente, sem tipo e fora da lista dos que viram unidade nova; sem escolha, o corpo de sempre', () => {
    const tipos = { '2546434': 'UBS' as const, '3331326': 'UPA' as const };
    expect(corpoDaAplicacao({ selecionados: new Set(['3331326', '2546434']), tipos, substituirNomes: false, escolhido: '' })).toEqual({
      cnes: ['3331326', '2546434'],
      types: tipos,
      updateNames: false,
    });
    expect(corpoDaAplicacao({ selecionados: new Set(['3331326', '2546434']), tipos, substituirNomes: true, escolhido: '2546434' })).toEqual({
      cnes: ['3331326'],
      types: { '3331326': 'UPA' },
      updateNames: true,
      completarPendente: '2546434',
    });
  });

  it('o histórico mostra a unidade completada', () => {
    expect(unidadeCompletadaNoResumo({ total: 8, unidadeCompletada: { id: 'x', nome: 'Policlínica Ulisses do Centro', cnes: '2546434' } })).toBe(
      'Unidade sem CNES completada: Policlínica Ulisses do Centro (CNES 2546434)',
    );
    expect(unidadeCompletadaNoResumo({ total: 8 })).toBeNull();
  });

  it('a tela da importação usa o aviso no topo da prévia, a situação da linha e o corpo com a escolha', () => {
    const tela = fonte('../src/components/admin/cnes-admin.tsx');
    const aviso = tela.indexOf('<AvisoDaPendente');
    expect(aviso).toBeGreaterThan(0);
    // No topo: antes dos números da prévia e da tabela.
    expect(aviso).toBeLessThan(tela.indexOf('no CNES</Badge>'));
    expect(aviso).toBeLessThan(tela.indexOf('<Table>'));
    expect(tela).toContain('<SituacaoDoEstabelecimento row={r} pendente={pendente} escolhido={escolha} />');
    expect(tela).toContain("corpoDaAplicacao({ selecionados: selected, tipos: types, substituirNomes: updateNames, escolhido: preview.pendente ? escolhido : '' })");
    expect(tela).toContain('unidadeCompletadaNoResumo(i.summary)');
    // Nova prévia, nova escolha.
    expect(tela).toMatch(/setTypes\(\{\}\);\s*setEscolhido\(''\);/);
  });
});
