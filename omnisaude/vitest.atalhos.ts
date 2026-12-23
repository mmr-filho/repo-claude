import { fileURLToPath } from 'node:url';

const pkg = (name: string) => fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

/**
 * Os atalhos dos pacotes internos para o código-fonte, sem precisar de build: usados pelos projetos packages e api de
 * vitest.config.ts e pela suíte no navegador (vitest.navegador.config.ts), que sobe a API com o harness da API.
 */
export const atalhos = {
  // O subcaminho vem antes do pacote: o atalho do pacote também casaria com '@omnisaude/shared/relatorios'.
  '@omnisaude/shared/relatorios': fileURLToPath(new URL('./packages/shared/src/relatorios.ts', import.meta.url)),
  '@omnisaude/shared': pkg('shared'),
  '@omnisaude/database': pkg('database'),
  '@omnisaude/ai-engine': pkg('ai-engine'),
  '@omnisaude/messaging': pkg('messaging'),
  '@omnisaude/fhir': pkg('fhir'),
  '@omnisaude/esus': pkg('esus'),
  '@omnisaude/accessibility': pkg('accessibility'),
};
