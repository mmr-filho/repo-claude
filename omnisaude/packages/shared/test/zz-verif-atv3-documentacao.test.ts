import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Verificação adversarial da entrega 3 (atv3, foco: legado e relatórios): o docs/ATENDIMENTO.md ficou como o desenho,
 * sem acompanhar o que foi feito (o que a entrega 4 e a publicação vão ler).
 */
const raiz = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const atendimento = readFileSync(raiz('docs/ATENDIMENTO.md'), 'utf8');
const migracao = readFileSync(raiz('docs/MIGRACAO.md'), 'utf8');

describe('verificação atv3: docs/ATENDIMENTO.md acompanha o que a entrega 3 fez', () => {
  it('a tabela da situação não diz "esqueleto" nem "desenho; outra etapa" do que já está feito (API, telas e importação)', () => {
    expect(existsSync(raiz('apps/api/src/modules/migracao/atendimentos.ts'))).toBe(true);
    expect(existsSync(raiz('apps/api/src/modules/atendimento/atendimento.service.ts'))).toBe(true);
    const tabela = atendimento
      .split('\n')
      .filter((l) => l.startsWith('|') && /esqueleto|desenho; outra etapa/.test(l))
      .map((l) => l.slice(0, 60) + ' … ' + l.slice(-45));
    expect(tabela).toEqual([]);
  });

  it('a seção 10 (de-para da situação) traz o "não compareceu" e a evasão que o MIGRACAO.md e o código têm', () => {
    expect(migracao).toContain('"Não compareceu", não compareceu; Evadiu ou Evasão, evasão');
    const secao10 = atendimento.slice(atendimento.indexOf('## 10.'), atendimento.indexOf('## 11.'));
    expect(/n[ãa]o compareceu/i.test(secao10), 'seção 10 sem a opção "não compareceu" do de-para').toBe(true);
  });

  it('a 0037 dos relatórios não está "na outra cópia": está nesta, publicada (a seção 11 é para esta cópia)', () => {
    expect(existsSync(raiz('packages/database/prisma/tenant/migrations/0037_relatorios/migration.sql'))).toBe(true);
    expect(
      atendimento
        .split('\n')
        .filter((l) => l.includes('na outra cópia'))
        .map((l) => l.slice(0, 100)),
    ).toEqual([]);
  });
});
