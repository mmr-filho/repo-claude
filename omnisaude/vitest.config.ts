import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { atalhos } from './vitest.atalhos';

// Os testes importam os pacotes internos direto do código-fonte, sem precisar de build (os mesmos atalhos da suíte no
// navegador, vitest.navegador.config.ts, que fica fora daqui e do npm test).
const alias = atalhos;

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'packages',
          include: ['packages/*/test/**/*.test.ts', 'infra/mocks/test/**/*.test.ts', 'apps/cloudflare/test/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        resolve: { alias },
        // A API usa decorators com metadata (injeção de dependência do NestJS): o SWC preserva isso, o esbuild não.
        plugins: [swc.vite({ module: { type: 'es6' } })],
        test: {
          name: 'api',
          include: ['apps/api/test/**/*.test.ts'],
          environment: 'node',
          testTimeout: 30_000,
          hookTimeout: 60_000,
          fileParallelism: false,
        },
      },
      // Lógica da web (app de campo sem internet e regras das telas), com os atalhos do tsconfig da web.
      'apps/web/vitest.config.ts',
    ],
  },
});
