import type { PrismaClient as MasterClient } from '../generated/master/client';
import { connectionUrl, type CredentialsResolver } from '../tenancy';
import { completarDemoNoBanco } from './completar';
import { seedDemo } from './demo';

/**
 * A instituição de demonstração na partida do container (`cli.js boot` com SEED_DEMO=true): a primeira partida a cria
 * com a carga completa (a malha, a consolidação e os encaminhamentos); as seguintes completam a que já existe com o que a
 * carga atual cria e falta nela (completarDemo). Erro na carga derruba a partida; erro na complementação fica no log e a
 * API sobe assim mesmo. O slug é o da demonstração ("demo"); os testes passam outro.
 */
export async function demoNaPartida(o: {
  master: MasterClient;
  credentials: CredentialsResolver;
  primaryHost: string;
  primaryPort: number;
  replicaHost?: string;
  replicaPort?: number;
  platformUser: boolean;
  slug?: string;
  log?: (mensagem: string) => void;
  erro?: (mensagem: string) => void;
}): Promise<void> {
  const log = o.log ?? console.log;
  const erro = o.erro ?? console.error;
  const result = await seedDemo({
    master: o.master,
    credentials: o.credentials,
    primaryHost: o.primaryHost,
    primaryPort: o.primaryPort,
    replicaHost: o.replicaHost,
    replicaPort: o.replicaPort,
    platformUser: o.platformUser,
    slug: o.slug,
    territorioDemo: true,
    encaminhamentosDemo: true,
  });
  log(result.skipped ? `Tenant demo já existe (${result.dbName})` : `Tenant demo criado em ${result.dbName}`);
  if (!result.skipped) return;
  // A carga só roda em instituição vazia: a demonstração já existente recebe as unidades, os acessos e as lotações que a
  // carga atual cria e que faltam nela, e os encaminhamentos de exemplo se não tem nenhum. Falha aqui não impede a API de
  // subir.
  try {
    const feito = await completarDemoNoBanco(connectionUrl(o.primaryHost, o.primaryPort, result.dbName, o.credentials('default', 'oltp')));
    const partes = [
      feito.unidades.length ? `unidades: ${feito.unidades.join(', ')}` : '',
      feito.profissionais.length ? `profissionais: ${feito.profissionais.join(', ')}` : '',
      feito.lotacoes.length ? `lotações: ${feito.lotacoes.join(', ')}` : '',
      feito.destinos.length ? `destinos de encaminhamento: ${feito.destinos.join(', ')}` : '',
      feito.encaminhamentos.length ? `encaminhamentos de exemplo: ${feito.encaminhamentos.length}` : '',
    ].filter(Boolean);
    log(partes.length ? `Demonstração completada (${partes.join('; ')})` : 'Demonstração completa');
  } catch (err) {
    erro(`Demonstração não completada (a API sobe assim mesmo): ${err instanceof Error ? err.message : err}`);
  }
}
