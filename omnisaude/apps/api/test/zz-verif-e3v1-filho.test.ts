/**
 * Verificação e3v1 (integração dos relatórios): a API inteira carregada num processo filho pelo vite-node, com a mesma
 * configuração que o vigilancia-importacao-r3-memoria.test.ts monta para o filho dele (CONFIG_VITE, o SWC e os atalhos
 * dos pacotes). O AppModule agora traz o RelatoriosModule, que importa '@omnisaude/shared/relatorios'; o atalho
 * '@omnisaude/shared' daquela configuração é de prefixo e casa também com o subcaminho, que vira
 * ".../packages/shared/src/index.ts/relatorios" e não existe. O filho não sobe e o teste imp-memoria do r3 falha na suíte
 * da api ("o servidor filho não respondeu ... Cannot find module '@omnisaude/shared/relatorios'"). O vitest.config.ts da
 * raiz e o do web ganharam o atalho do subcaminho antes do pacote; o filho dos testes de memória, não.
 *
 * O primeiro teste usa a configuração como está no r3 (falha: é o achado); o segundo, o controle, só acrescenta o atalho
 * do subcaminho antes do pacote, como o vitest.config.ts da raiz, e a API carrega.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = resolve(__dirname, '../../..');

/** A configuração do filho do r3 (CONFIG_VITE), com um atalho a mais no começo quando `antes` vem. */
const configVite = (antes = '') => `
import swc from '${join(RAIZ, 'node_modules/unplugin-swc/dist/index.js')}';
const pkg = (n) => '${RAIZ}/packages/' + n + '/src/index.ts';
export default {
  plugins: [swc.vite({ module: { type: 'es6' } })],
  resolve: {
    alias: {${antes}
      '@omnisaude/shared': pkg('shared'),
      '@omnisaude/database': pkg('database'),
      '@omnisaude/ai-engine': pkg('ai-engine'),
      '@omnisaude/messaging': pkg('messaging'),
      '@omnisaude/fhir': pkg('fhir'),
      '@omnisaude/esus': pkg('esus'),
      '@omnisaude/accessibility': pkg('accessibility'),
    },
  },
};
`;

/** Carrega o AppModule (o que o harness do filho importa) e diz se carregou. */
const FILHO = `
import { AppModule } from '${RAIZ}/apps/api/src/app.module';
console.log('@@CARREGOU ' + typeof AppModule);
`;

function carregarApi(config: string) {
  const dir = mkdtempSync(join(tmpdir(), 'omni-e3v1-filho-'));
  try {
    writeFileSync(join(dir, 'vite.config.mjs'), config);
    writeFileSync(join(dir, 'filho.ts'), FILHO);
    const r = spawnSync(process.execPath, ['--max-old-space-size=512', join(RAIZ, 'node_modules/vite-node/vite-node.mjs'), '--root', RAIZ, '--config', join(dir, 'vite.config.mjs'), join(dir, 'filho.ts')], {
      cwd: RAIZ,
      env: process.env,
      encoding: 'utf8',
      timeout: 150_000,
    });
    const saida = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    return { carregou: (r.stdout ?? '').includes('@@CARREGOU function'), erro: /Cannot find module '@[^']*'(?: imported from '[^']*')?/.exec(saida)?.[0]?.replace(RAIZ, '<raiz>') ?? null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('verificação e3v1: a API no filho do vite-node dos testes de memória da vigilância', () => {
  it('com a configuração do filho do r3-memoria, o AppModule (agora com os relatórios) carrega', () => {
    expect(carregarApi(configVite())).toEqual({ carregou: true, erro: null });
  }, 180_000);

  it('controle: com o atalho do subcaminho antes do pacote (como o vitest.config.ts da raiz), carrega', () => {
    const subcaminho = `\n      '@omnisaude/shared/relatorios': '${RAIZ}/packages/shared/src/relatorios.ts',`;
    expect(carregarApi(configVite(subcaminho))).toEqual({ carregou: true, erro: null });
  }, 180_000);
});
