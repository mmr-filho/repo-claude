import { Injectable, Logger } from '@nestjs/common';
import { validateBiQuery } from '@omnisaude/ai-engine';
import { ERROS_RELATORIO, TEMPO_LIMITE_RELATORIO_MS, type FormatoExportacao } from '@omnisaude/shared/relatorios';
import { types as pgTypes, type Pool, type PoolClient } from 'pg';
import { TenantsService } from '../../core/database';
import { DomainError } from '../../core/errors';
import { RELACOES_RELATORIOS } from './catalogo';
import { FUNCOES_RELATORIOS, type ConsultaSql } from './compilador';
import type { Linha } from './resultado';

/**
 * Execução dos relatórios (docs/RELATORIOS.md, "Execução"): pool só de leitura (papel omni_bi, search_path = bi),
 * transação READ ONLY num retrato só do banco (REPEATABLE READ) e sem JIT, tempo limite da tela ou da exportação
 * contado desde a chegada (a espera pela vez entra), no máximo 2 relatórios por instituição ao mesmo tempo (o pool tem 4
 * conexões), um PDF por vez no processo inteiro e o validateBiQuery como segunda barreira de todo SQL gerado.
 */

/** Relatórios rodando ao mesmo tempo por instituição; os outros esperam a vez (a espera conta no tempo limite). */
export const RELATORIOS_SIMULTANEOS = 2;
/**
 * PDFs ao mesmo tempo no processo inteiro, de todas as instituições (a produção é um processo só, com o heap de uns 512
 * MB): o PDF fica na memória até o fim, e o teto do peso (`TETO_PESO_PDF`) é o orçamento de um PDF, não de vários.
 */
export const PDFS_SIMULTANEOS = 1;
/** Linhas por FETCH na exportação. */
export const LOTE_EXPORTACAO = 1000;
/** Tamanho máximo do SQL gerado (o padrão do guarda é 20.000; a maior especificação passa disso). */
export const TAMANHO_MAXIMO_SQL = 200_000;
/**
 * Nós da árvore do SQL que o guarda analisa (o padrão do guarda é 5.000): a maior especificação do sintético, com os
 * grupos vazios e o limite, passa de 5.600 (o teste de segurança compila a maior de cada fonte e confere a folga).
 */
export const NOS_MAXIMOS_SQL = 20_000;
/**
 * Início da transação: só leitura e um retrato só do banco para todas as consultas do relatório (a contagem, os grupos,
 * os totais, a página e o cursor da exportação). No READ COMMITTED, cada consulta veria o que foi gravado entre uma e
 * outra: linha fora do grupo, totais que não batem com as linhas e o arquivo com mais linhas que o X-Total-Rows. A
 * réplica (hot standby) aceita o REPEATABLE READ (só o SERIALIZABLE é recusado nela).
 */
export const INICIO_TRANSACAO = 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY';
/**
 * Sem JIT nos relatórios (só nesta transação): no volume de uma instituição, compilar a consulta custa mais que rodá-la.
 * A cadeia de remarcações dos encaminhamentos (WITH RECURSIVE em bi.rel_referencias) e as subconsultas por linha inflam
 * a estimativa de custo acima do limite do JIT, e a compilação levava de 200 a 970 ms em consultas que rodam em 30 a
 * 190 ms (docs/RELATORIOS.md, "Migração 0040_construtor"). Não muda resultado nenhum.
 */
export const SEM_JIT = 'SET LOCAL jit = off';

export type TipoExecucao = keyof typeof TEMPO_LIMITE_RELATORIO_MS;

const INT8 = 20;
const NUMERIC = 1700;
const DATE = 1082;

/** Contagens e somas (bigint, numeric) viram número; a data chega como texto (as do compilador já são texto). */
const tipos = {
  getTypeParser: (oid: number, format?: string) => (oid === INT8 || oid === NUMERIC ? (v: string) => Number(v) : oid === DATE ? (v: string) => v : pgTypes.getTypeParser(oid, format as 'text')),
};

const demorada = () => new DomainError('CONSULTA_DEMORADA', ERROS_RELATORIO.CONSULTA_DEMORADA.mensagem, ERROS_RELATORIO.CONSULTA_DEMORADA.status);
const falhou = () => new DomainError('CONSULTA_FALHOU', ERROS_RELATORIO.CONSULTA_FALHOU.mensagem, ERROS_RELATORIO.CONSULTA_FALHOU.status);

/** Vez de rodar: até `limite` ao mesmo tempo; quem passa do prazo esperando sai com CONSULTA_DEMORADA. */
class Fila {
  private ativos = 0;
  private readonly espera: { vez: () => void }[] = [];

  constructor(private readonly limite: number) {}

  entrar(prazo: number): Promise<() => void> {
    if (this.ativos < this.limite) {
      this.ativos++;
      return Promise.resolve(this.saida());
    }
    return new Promise((resolve, reject) => {
      const item = {
        vez: () => {
          clearTimeout(relogio);
          this.ativos++;
          resolve(this.saida());
        },
      };
      const relogio = setTimeout(
        () => {
          const i = this.espera.indexOf(item);
          if (i >= 0) this.espera.splice(i, 1);
          reject(demorada());
        },
        Math.max(0, prazo - Date.now()),
      );
      this.espera.push(item);
    });
  }

  get ocupada() {
    return this.ativos + this.espera.length > 0;
  }

  private saida(): () => void {
    let saiu = false;
    return () => {
      if (saiu) return;
      saiu = true;
      this.ativos--;
      this.espera.shift()?.vez();
    };
  }
}

/** O que o motor faz dentro da transação de leitura. */
export interface SessaoLeitura {
  /** Roda uma consulta (validada pelo guarda) e devolve as linhas. */
  consultar(q: ConsultaSql): Promise<Linha[]>;
  /** Percorre a consulta em lotes (cursor), sem trazer tudo para a memória. */
  percorrer(q: ConsultaSql, porLote: (linhas: Linha[]) => Promise<void> | void): Promise<void>;
}

@Injectable()
export class ExecucaoRelatorios {
  private readonly logger = new Logger('Relatorios');
  private readonly filas = new Map<string, Fila>();
  private readonly pdfs = new Fila(PDFS_SIMULTANEOS);

  constructor(private readonly tenants: TenantsService) {}

  /**
   * A vez do arquivo no processo: o PDF roda um de cada vez, de todas as instituições (os outros formatos não esperam).
   * Quem baixa pega a vez antes da consulta e solta depois do arquivo pronto (o `arquivo()` fica fora da vez da
   * instituição); a espera conta no `prazo` da exportação, o mesmo que vai para o `executar`.
   */
  async vezDoArquivo<T>(formato: FormatoExportacao, prazo: number, trabalho: () => Promise<T>): Promise<T> {
    if (formato !== 'pdf') return trabalho();
    const sair = await this.pdfs.entrar(prazo);
    try {
      return await trabalho();
    } finally {
      sair();
    }
  }

  /**
   * Abre a transação de leitura e roda `trabalho` dentro do tempo limite. `teto`: linhas do formato (o maxRows do guarda
   * é o teto + 1). Erro do banco: 57014 (tempo) → CONSULTA_DEMORADA; o resto → CONSULTA_FALHOU, com o detalhe só no log.
   * `prazo`: o fim do tempo limite, quando ele começou a contar antes (a espera pela vez do PDF); sem ele, desde agora.
   */
  async executar<T>(tenantId: string, tipo: TipoExecucao, teto: number, trabalho: (sessao: SessaoLeitura) => Promise<T>, prazo = Date.now() + TEMPO_LIMITE_RELATORIO_MS[tipo]): Promise<T> {
    let fila = this.filas.get(tenantId);
    if (!fila) this.filas.set(tenantId, (fila = new Fila(RELATORIOS_SIMULTANEOS)));
    const sair = await fila.entrar(prazo);
    try {
      const pool = await this.tenants.readonlyPool(tenantId);
      const client = await this.conectar(pool, prazo);
      let aberta = false;
      try {
        await client.query(INICIO_TRANSACAO);
        aberta = true;
        await client.query(SEM_JIT);
        const resultado = await trabalho(this.sessao(client, prazo, teto));
        await client.query('COMMIT');
        aberta = false;
        return resultado;
      } catch (err) {
        if (aberta) await client.query('ROLLBACK').catch(() => undefined);
        throw this.traduzir(err);
      } finally {
        client.release();
      }
    } finally {
      sair();
      if (!fila.ocupada) this.filas.delete(tenantId);
    }
  }

  /** A conexão do pool dentro do prazo; a que chegar tarde volta para o pool. */
  private async conectar(pool: Pool, prazo: number): Promise<PoolClient> {
    const conexao = pool.connect();
    let relogio: NodeJS.Timeout | undefined;
    const tempo = new Promise<never>((_, reject) => {
      relogio = setTimeout(() => reject(demorada()), Math.max(0, prazo - Date.now()));
    });
    try {
      return await Promise.race([conexao, tempo]);
    } catch (err) {
      conexao.then((c) => c.release()).catch(() => undefined);
      throw err instanceof DomainError ? err : this.traduzir(err);
    } finally {
      clearTimeout(relogio);
    }
  }

  private sessao(client: PoolClient, prazo: number, teto: number): SessaoLeitura {
    const restante = async () => {
      const ms = Math.floor(prazo - Date.now());
      if (ms < 1) throw demorada();
      // Número gerado aqui (não vem do pedido): o SET não aceita parâmetro.
      await client.query(`SET LOCAL statement_timeout = ${ms}`);
    };
    const validar = async (q: ConsultaSql) => {
      const r = await validateBiQuery(q.sql, {
        allowedRelations: RELACOES_RELATORIOS,
        allowedFunctions: FUNCOES_RELATORIOS,
        maxRows: teto + 1,
        maxLength: TAMANHO_MAXIMO_SQL,
        maxNodes: NOS_MAXIMOS_SQL,
        allowParams: true,
      });
      if (!r.ok) {
        this.logger.error(`SQL do relatório recusado pelo validador: ${r.errors.join('; ')}`);
        throw falhou();
      }
    };
    return {
      consultar: async (q) => {
        await validar(q);
        await restante();
        const r = await client.query<Linha>({ text: q.sql, values: q.valores, types: tipos });
        return r.rows;
      },
      percorrer: async (q, porLote) => {
        await validar(q);
        await restante();
        await client.query({ text: `DECLARE relatorio NO SCROLL CURSOR FOR ${q.sql}`, values: q.valores });
        for (;;) {
          await restante();
          const r = await client.query<Linha>({ text: `FETCH ${LOTE_EXPORTACAO} FROM relatorio`, types: tipos });
          if (r.rows.length) await porLote(r.rows);
          if (r.rows.length < LOTE_EXPORTACAO) break;
        }
        await client.query('CLOSE relatorio');
      },
    };
  }

  private traduzir(err: unknown): DomainError {
    if (err instanceof DomainError) return err;
    const codigo = (err as { code?: unknown }).code;
    if (codigo === '57014') return demorada();
    this.logger.error(`Relatório falhou${typeof codigo === 'string' ? ` (${codigo})` : ''}: ${err instanceof Error ? err.message : String(err)}`);
    return falhou();
  }
}
