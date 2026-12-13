import { Client } from 'pg';

/**
 * Concorrência de verdade nos testes da API (docs/ATENDIMENTO.md, seção 5.8): outra conexão segura uma trava
 * (`travaExterna`), os pedidos da API param nela, e o monitor conta quantos estão parados (`esperandoTrava`).
 *
 * O monitor é uma conexão só dele, fora de transação. Dentro de uma transação o Postgres congela a lista de
 * pg_stat_activity no primeiro acesso (a conexão do pool que o pedido abre depois não aparece, e a contagem não chega),
 * então a conexão que segura a trava não serve para contar. A espera é limitada a 3 s, abaixo do timeout das transações
 * (5 s, o padrão do Prisma; 60 s nas que usam OPCOES_TX): o teste falha pela contagem, e não por uma transação vencida.
 */
export interface TravasDoBanco {
  /** Quantos pedidos estão parados numa trava do banco agora. */
  esperando(): Promise<number>;
  /** Espera até `quantos` pedidos estarem parados numa trava (até 3 s, ou até `parar` dizer que basta); devolve quantos estão. */
  esperandoTrava(quantos: number, parar?: () => boolean): Promise<number>;
  /** Abre uma transação noutra conexão e trava com `sql`; a trava fica até `soltar` (COMMIT) ou até `soltarTodas`. */
  travaExterna(sql: string, params?: unknown[]): Promise<{ conexao: Client; soltar: () => Promise<void> }>;
  /** Desfaz e fecha as travas que um teste deixou (no afterEach, para o teste que falhou no meio não prender os outros). */
  soltarTodas(): Promise<void>;
  fechar(): Promise<void>;
}

const ESPERA_MS = 3_000;
const PASSO_MS = 20;

export async function travasDoBanco(url: string): Promise<TravasDoBanco> {
  const monitor = new Client({ connectionString: url });
  await monitor.connect();
  const abertas = new Set<Client>();
  const esperando = async () =>
    (await monitor.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`)).rows[0]!.n;
  const soltarTodas = async () => {
    for (const c of abertas) {
      await c.query('ROLLBACK').catch(() => undefined);
      await c.end().catch(() => undefined);
    }
    abertas.clear();
  };
  return {
    esperando,
    async esperandoTrava(quantos, parar = () => false) {
      let n = 0;
      for (let i = 0; i < ESPERA_MS / PASSO_MS && n < quantos && !parar(); i++) {
        await new Promise((r) => setTimeout(r, PASSO_MS));
        n = await esperando();
      }
      return n;
    },
    async travaExterna(sql, params = []) {
      const c = new Client({ connectionString: url });
      await c.connect();
      abertas.add(c);
      await c.query('BEGIN');
      await c.query(sql, params);
      return {
        conexao: c,
        soltar: async () => {
          abertas.delete(c);
          await c.query('COMMIT');
          await c.end();
        },
      };
    },
    soltarTodas,
    async fechar() {
      await soltarTodas();
      await monitor.end();
    },
  };
}
