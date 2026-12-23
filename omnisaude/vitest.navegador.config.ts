import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { atalhos } from './vitest.atalhos';

/**
 * A suíte no navegador (Chromium pelo playwright-core, varredura com o axe-core): fica fora dos projetos de
 * vitest.config.ts, então o npm test não a roda. Cada arquivo sobe a API no próprio processo com o harness dos testes
 * da API (bancos próprios no Postgres de teste) e serve o site estático do build:web da Cloudflare.
 *   npm run test:navegador (o build:web e a suíte inteira)
 *   npx vitest run --config vitest.navegador.config.ts apps/web/test-navegador/<arquivo> (sem o build)
 */
export default defineConfig({
  resolve: { alias: atalhos },
  // Como no projeto api: o harness importa a API, que usa decorators com metadata (o SWC preserva, o esbuild não).
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    name: 'navegador',
    include: ['apps/web/test-navegador/**/*.navegador.ts'],
    environment: 'node',
    // Um arquivo por vez (na raiz, onde o pool lê a opção): cada um tem a API, os bancos e um Chromium.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
