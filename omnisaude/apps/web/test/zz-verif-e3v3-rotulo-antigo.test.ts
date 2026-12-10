import { ROLE_PERMISSIONS } from '@omnisaude/shared';
import { catalogoPermitido, rotuloDoCampo } from '@omnisaude/shared/relatorios';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LinhaOrdem, LinhaTotal } from '../src/components/relatorios/construtor-partes';
import type { TotalizadorTela } from '../src/components/relatorios/construtor-estado';

/**
 * Verificação e3v3 (achado): docs/RELATORIOS.md, "Integração com a agenda": "No construtor, o item que saiu aparece com o
 * rótulo antigo (`rotuloDoCampo`)". A coluna, o grupo e o filtro seguem; o critério de ordem e o total de um modelo
 * antigo de Vagas (hora_inicial, cotas_primeira) mostram a chave interna.
 */
const vagas = catalogoPermitido(ROLE_PERMISSIONS.GESTOR).find((f) => f.chave === 'vagas')!;
const semErro = () => undefined;
const texto = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('e3v3: campo que saiu no construtor (ordem e total)', () => {
  it('o critério de ordem pelo campo que saiu mostra o rótulo antigo', () => {
    expect(rotuloDoCampo(vagas, 'hora_inicial')).toBe('Hora inicial');
    const html = renderToStaticMarkup(
      createElement(LinhaOrdem, {
        ordem: { uid: 'o1', campo: 'hora_inicial', direcao: 'asc' },
        opcoes: vagas.campos.map((c) => ({ valor: c.chave, rotulo: c.rotulo })),
        indice: 0,
        total: 1,
        prefixo: 'ordenacao.0',
        erro: semErro,
        onChange: () => undefined,
        onMover: () => undefined,
        onRemover: () => undefined,
      }),
    );
    expect(texto(html)).toContain('Hora inicial (indisponível)');
    expect(texto(html)).not.toContain('hora_inicial');
  });

  it('o total pelo campo que saiu mostra o rótulo antigo (na lista e no título do total)', () => {
    expect(rotuloDoCampo(vagas, 'cotas_primeira')).toBe('Cotas de primeira consulta');
    const total: TotalizadorTela = { uid: 't1', id: 't1', funcao: 'soma', campo: 'cotas_primeira', condicoes: [], operacao: 'subtracao', operandos: ['', ''], rotulo: '', casasDecimais: '' };
    const html = renderToStaticMarkup(
      createElement(LinhaTotal, {
        total,
        todos: [total],
        fonte: vagas,
        indice: 0,
        prefixo: 'totalizadores.0',
        erro: semErro,
        hoje: '2026-12-09',
        onChange: () => undefined,
        onRemover: () => undefined,
        nomes: {},
        onNome: () => undefined,
      }),
    );
    expect(texto(html)).toContain('Cotas de primeira consulta (não serve)');
    expect(texto(html)).not.toContain('cotas_primeira');
  });
});
