/**
 * Verificação e3v3 (entrega 2, junção do motor de relatórios com a agenda): a tabela da especificação no
 * docs/RELATORIOS.md diz quais chaves `fonte` aceita. Depois da junção o catálogo tem 7 fontes (entrou
 * `remarcacoes`), e o docs/ARQUITETURA.md já fala em 7; a linha `fonte` da tabela precisa acompanhar.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FONTES_RELATORIO } from '../src/relatorios';

describe('e3v3: RELATORIOS.md e o catálogo', () => {
  it('a linha `fonte` da tabela da especificação lista todas as fontes do catálogo', () => {
    const doc = readFileSync(join(__dirname, '../../../docs/RELATORIOS.md'), 'utf-8');
    const linha = doc.split('\n').find((l) => l.startsWith('| `fonte`'));
    expect(linha, 'linha `fonte` da tabela').toBeDefined();
    const faltam = FONTES_RELATORIO.filter((f) => !linha!.includes(`\`${f}\``));
    expect(faltam, `fontes do catálogo que a linha não cita: ${faltam.join(', ')}`).toEqual([]);
  });
});
