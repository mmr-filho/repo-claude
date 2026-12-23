/**
 * Ensaio da importação do legado (docs/uso-real/ENSAIO-IMPORTACAO.md): sobe a API compilada como em produção
 * (`node apps/api/dist/main.js`, NODE_ENV=production, heap de 512 MB), num banco master próprio do cluster de teste,
 * cria as instituições pela plataforma (fuso America/Araguaina, regulação própria desligada, como a UNIRG), cadastra
 * os profissionais (os que saíram, inativos) e importa os arquivos do gerar.ts pela API, como a tela faz: envio,
 * mapeamento, prévia (com o de-para), aplicação e acompanhamento, na ordem da docs/MIGRACAO.md. Mede o tempo, a
 * memória (RSS do processo da API) e a CPU de cada etapa e confere os totais, a reimportação, a retomada depois de
 * derrubar a API no meio, a ordem errada, os problemas do segundo conjunto e as datas perto da meia-noite.
 *
 * Fica fora da suíte e do build (não é *.test.ts; apps/api/tsconfig.json só compila src/). Da raiz do repositório,
 * depois de `npm ci`, `npm run build:libs` e `npx tsc -b apps/api`:
 *   OMNI_TEST_PG=postgresql://<superusuário>:<senha>@127.0.0.1:54329/postgres OMNI_TEST_SUFFIX=<sufixo> \
 *   nice -n 10 npx tsx --tsconfig apps/api/ensaio/tsconfig.json apps/api/ensaio/ensaio.ts --dados <pasta do gerar.ts> \
 *     --saida <pasta> [--etapas principal,reimportar,delta,retomada,problemas,grande] [--porta 3191] [--heap 512]
 * Os bancos criados terminam no sufixo (omni_test_master_ensaio<sufixo> e tenant_db_<nome>_<sufixo>); apague-os no fim.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, totalmem } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as dormir } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { completeCpf, MODULOS_FASE_1, MOTIVOS_AVISO, MOTIVOS_RECUSA } from '@omnisaude/shared';
import { Client } from 'pg';
import { dividirCsv } from './dividir';

const FUSO = 'America/Araguaina';
const SISTEMA = 'ASSESSOR_PUBLICO';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

// ─── Argumentos ───────────────────────────────────────────────────────────────

const { values: args } = parseArgs({
  options: {
    dados: { type: 'string' },
    saida: { type: 'string' },
    etapas: { type: 'string', default: 'principal,reimportar,delta,retomada,problemas,grande' },
    reimportar: { type: 'string', default: 'PESSOAS,AGENDAS,COTAS_DIA,AGENDAMENTOS,ATENDIMENTOS,ENCAMINHAMENTOS' },
    porta: { type: 'string', default: '3191' },
    heap: { type: 'string', default: '512' },
    'grande-aplicar': { type: 'boolean', default: true },
    'parte-mb': { type: 'string', default: '30' },
    /** Minutos com todas as linhas gravadas e a aplicação ainda sem terminar antes de o vigia agir (ver vigiaDoFim). */
    'vigia-min': { type: 'string', default: '4' },
    /** O que o vigia faz: "analisar" (ANALYZE e cancela a consulta parada, como a operação faria) ou "observar"
     * (só registra). */
    'vigia-acao': { type: 'string', default: 'analisar' },
    /** Com "observar": depois de tantos minutos com tudo gravado, passa a "analisar" (o ensaio não fica parado). */
    'vigia-max': { type: 'string', default: '30' },
  },
});
if (!args.dados || !args.saida) throw new Error('Uso: ensaio.ts --dados <pasta do gerar.ts> --saida <pasta> [--etapas ...]');
if (!existsSync('apps/api/dist/main.js') || !existsSync('packages/database/dist/cli.js')) throw new Error('Rode da raiz do repositório, depois de npm run build:libs e npx tsc -b apps/api');
const DADOS = args.dados;
const SAIDA = args.saida;
mkdirSync(SAIDA, { recursive: true });
const ETAPAS = new Set(args.etapas!.split(',').map((x) => x.trim()));
const PG = process.env.OMNI_TEST_PG ?? 'postgresql://postgres@127.0.0.1:54329/postgres';
const SUFIXO = (process.env.OMNI_TEST_SUFFIX ?? 'ensaio').toLowerCase().replace(/[^a-z0-9]/g, '');
const PORTA = Number(args.porta);
const HEAP = Number(args.heap);
const BASE = `http://127.0.0.1:${PORTA}`;
const MASTER_DB = `omni_test_master_ensaio${SUFIXO}`;
const slugDe = (nome: string) => `${nome}-${SUFIXO}`;
const bancoDe = (slug: string) => `tenant_db_${slug.replace(/-/g, '_')}`;

// ─── Registro do que aconteceu ────────────────────────────────────────────────

interface Medida {
  etapa: string;
  volume: string;
  ms: number;
  cpuApiS: number;
  rssPicoMb: number;
  rssInicioMb: number;
  rssFimMb: number;
  cargaInicio: number;
  cargaMax: number;
  observacao: string;
}
interface Conferido {
  grupo: string;
  item: string;
  esperado: unknown;
  obtido: unknown;
  ok: boolean;
}
const R = {
  inicio: new Date().toISOString(),
  ambiente: {} as Json,
  medidas: [] as Medida[],
  conferencias: [] as Conferido[],
  importacoes: [] as Json[],
  eventos: [] as Json[],
  problemas: [] as Json[],
  falhas: [] as string[],
};
const salvar = () => writeFileSync(join(SAIDA, 'resultado.json'), JSON.stringify(R, null, 1));
const log = (msg: string) => {
  const linha = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
  console.log(linha);
  R.eventos.push(linha);
};
function conferir(grupo: string, item: string, esperado: unknown, obtido: unknown, ok = JSON.stringify(esperado) === JSON.stringify(obtido)) {
  R.conferencias.push({ grupo, item, esperado, obtido, ok });
  if (!ok) log(`  DIFERENÇA ${grupo} / ${item}: esperado ${JSON.stringify(esperado)}, obtido ${JSON.stringify(obtido)}`);
  return ok;
}

// ─── O processo da API ────────────────────────────────────────────────────────

const CLK_TCK = 100;
function lerKb(pid: number, campo: 'VmRSS' | 'VmHWM'): number {
  try {
    const s = readFileSync(`/proc/${pid}/status`, 'utf8');
    return Number(new RegExp(`${campo}:\\s+(\\d+)`).exec(s)?.[1] ?? 0);
  } catch {
    return 0;
  }
}
function lerCpuS(pid: number): number {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const campos = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return (Number(campos[11]) + Number(campos[12])) / CLK_TCK;
  } catch {
    return 0;
  }
}

class Servidor {
  proc: ChildProcess | null = null;
  /** CPU dos processos da API que já morreram (a retomada derruba e sobe de novo). */
  cpuMortos = 0;
  /** Derrubada de propósito e ainda não subiu de novo. */
  caido = false;
  constructor(private readonly env: NodeJS.ProcessEnv) {}
  get pid(): number {
    return this.proc?.pid ?? 0;
  }
  async subir(): Promise<number> {
    const out = createWriteStream(join(SAIDA, 'api.log'), { flags: 'a' });
    const t0 = Date.now();
    // nice troca de programa sem mudar o pid: o pid é o do node da API.
    this.proc = spawn('nice', ['-n', '10', process.execPath, `--max-old-space-size=${HEAP}`, 'apps/api/dist/main.js'], { env: this.env, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc.stdout!.pipe(out);
    this.proc.stderr!.pipe(out);
    this.caido = false;
    for (;;) {
      if (this.proc.exitCode !== null) throw new Error(`A API saiu com código ${this.proc.exitCode} (veja api.log)`);
      try {
        const r = await fetch(`${BASE}/api/health`);
        if (r.ok) break;
      } catch {
        // ainda subindo
      }
      if (Date.now() - t0 > 180_000) throw new Error('A API não subiu em 3 minutos');
      await dormir(300);
    }
    return Date.now() - t0;
  }
  async matar(): Promise<void> {
    const p = this.proc;
    if (!p || p.exitCode !== null) return;
    this.cpuMortos += lerCpuS(p.pid!);
    const saiu = new Promise((r) => p.once('exit', r));
    p.kill('SIGKILL');
    await saiu;
    this.caido = true;
  }
  async parar(): Promise<void> {
    const p = this.proc;
    if (!p || p.exitCode !== null) return;
    const saiu = new Promise((r) => p.once('exit', r));
    p.kill('SIGTERM');
    await Promise.race([saiu, dormir(15_000)]);
    if (p.exitCode === null) {
      p.kill('SIGKILL');
      await saiu;
    }
  }
}

let servidor: Servidor;

/** Mede uma etapa: tempo de relógio, CPU do processo da API, pico de memória (RSS, com o VmHWM zerado no começo) e a
 * carga da máquina. */
async function medir<T>(etapa: string, volume: string, fn: () => Promise<T>, observacao = ''): Promise<{ r: T; m: Medida }> {
  const pid0 = servidor.pid;
  try {
    writeFileSync(`/proc/${pid0}/clear_refs`, '5');
  } catch {
    // sem permissão: fica a amostragem
  }
  const cpu0 = lerCpuS(pid0) + servidor.cpuMortos;
  const rss0 = lerKb(pid0, 'VmRSS');
  let pico = rss0;
  const carga0 = loadavg()[0]!;
  let cargaMax = carga0;
  const amostra = setInterval(() => {
    pico = Math.max(pico, lerKb(servidor.pid, 'VmRSS'));
    cargaMax = Math.max(cargaMax, loadavg()[0]!);
  }, 250);
  const t0 = performance.now();
  try {
    const r = await fn();
    const ms = Math.round(performance.now() - t0);
    pico = Math.max(pico, lerKb(servidor.pid, 'VmHWM'), lerKb(servidor.pid, 'VmRSS'));
    const m: Medida = {
      etapa,
      volume,
      ms,
      cpuApiS: Math.round((lerCpuS(servidor.pid) + servidor.cpuMortos - cpu0) * 10) / 10,
      rssPicoMb: Math.round(pico / 1024),
      rssInicioMb: Math.round(rss0 / 1024),
      rssFimMb: Math.round(lerKb(servidor.pid, 'VmRSS') / 1024),
      cargaInicio: Math.round(carga0 * 10) / 10,
      cargaMax: Math.round(cargaMax * 10) / 10,
      observacao,
    };
    R.medidas.push(m);
    log(`  ${etapa} (${volume}): ${(ms / 1000).toFixed(1)} s, CPU da API ${m.cpuApiS} s, pico ${m.rssPicoMb} MB, carga ${m.cargaInicio}→${m.cargaMax}`);
    salvar();
    return { r, m };
  } finally {
    clearInterval(amostra);
  }
}

// ─── HTTP ─────────────────────────────────────────────────────────────────────

class Api {
  token = '';
  async req(metodo: string, caminho: string, corpo?: unknown, bruto?: Buffer): Promise<{ status: number; body: Json; texto: string }> {
    const headers: Record<string, string> = {};
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    let body: Buffer | string | undefined;
    if (bruto) {
      headers['content-type'] = 'application/octet-stream';
      body = bruto;
    } else if (corpo !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(corpo);
    }
    const r = await fetch(BASE + caminho, { method: metodo, headers, body });
    const texto = await r.text();
    let json: Json = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      json = null;
    }
    return { status: r.status, body: json, texto };
  }
  async ok(metodo: string, caminho: string, corpo?: unknown, esperado = [200, 201]): Promise<Json> {
    const r = await this.req(metodo, caminho, corpo);
    if (!esperado.includes(r.status)) throw new Error(`${metodo} ${caminho}: ${r.status} ${r.texto.slice(0, 500)}`);
    return r.body;
  }
}

// ─── Bancos ───────────────────────────────────────────────────────────────────

async function sql<T = Json>(banco: string, texto: string, params: unknown[] = []): Promise<T[]> {
  const url = new URL(PG);
  url.pathname = `/${banco}`;
  const c = new Client({ connectionString: url.toString() });
  await c.connect();
  try {
    return (await c.query(texto, params)).rows as T[];
  } finally {
    await c.end();
  }
}

async function prepararBancos(): Promise<void> {
  const nomes = ['ensaio', 'retomada', 'problemas', 'grande'].map((n) => bancoDe(slugDe(n)));
  for (const db of [MASTER_DB, ...nomes]) await sql('postgres', `DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await sql('postgres', `CREATE DATABASE ${MASTER_DB} OWNER omni_app`);
}

function envDaApi(senhaPlataforma: string, emailPlataforma: string): NodeJS.ProcessEnv {
  const url = new URL(PG);
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    PORT: String(PORTA),
    MASTER_DATABASE_URL: `postgresql://omni_app:omni_app@${url.hostname}:${url.port}/${MASTER_DB}`,
    TENANT_DB_HOST: url.hostname,
    TENANT_DB_PORT: url.port,
    TENANT_DB_USER: 'omni_app',
    TENANT_DB_PASSWORD: 'omni_app',
    TENANT_ADMIN_USER: 'omni_admin',
    TENANT_ADMIN_PASSWORD: 'omni_admin',
    TENANT_BI_USER: 'omni_bi_reader',
    TENANT_BI_PASSWORD: 'omni_bi',
    JWT_SECRET: randomBytes(32).toString('hex'),
    DATA_KEY: randomBytes(32).toString('base64'),
    LOCAL_STORAGE_DIR: join(SAIDA, 'arquivos'),
    PLATFORM_ADMIN_PASSWORD: senhaPlataforma,
    PLATFORM_ADMIN_EMAIL: emailPlataforma,
  };
}

async function partida(env: NodeJS.ProcessEnv): Promise<number> {
  const t0 = Date.now();
  await new Promise<void>((ok, falha) => {
    const p = spawn('nice', ['-n', '10', process.execPath, 'packages/database/dist/cli.js', 'boot'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = createWriteStream(join(SAIDA, 'boot.log'));
    p.stdout.pipe(out);
    p.stderr.pipe(out);
    p.on('exit', (c) => (c === 0 ? ok() : falha(new Error(`boot saiu com ${c} (veja boot.log)`))));
  });
  return Date.now() - t0;
}

// ─── Instituição, profissionais e destinos ────────────────────────────────────

interface Instituicao {
  slug: string;
  banco: string;
  unidadeId: string;
  api: Api;
  usuarios: Map<string, string>;
}

let plataforma: Api;
let cnpjSeq = 0;

async function criarInstituicao(nome: string, cnes: string): Promise<Instituicao> {
  const slug = slugDe(nome);
  const cpfGestor = completeCpf(String(869_000_001 + cnpjSeq));
  const corpo = {
    slug,
    name: `Clínica-escola de ensaio (${nome})`,
    kind: 'OUTRO',
    cnpj: String(33_444_555_000_100 + ++cnpjSeq),
    ibgeCode: '1709500',
    uf: 'TO',
    timeZone: FUSO,
    unidade: { nome: 'Ambulatório de ensaio', tipo: 'POLICLINICA', cnes },
    gestor: { nome: 'Gestão do ensaio', cpf: cpfGestor },
    modulos: [...MODULOS_FASE_1],
  };
  const criada = await plataforma.ok('POST', '/api/platform/tenants', corpo, [201]);
  // Como a UNIRG: regulação própria desligada (a IA dos relatórios já nasce desligada).
  await plataforma.ok('PATCH', `/api/platform/tenants/${criada.tenantId}`, { settings: { regulacaoEnabled: false } });
  const api = new Api();
  const login = await api.ok('POST', '/api/auth/login', { tenant: slug, cpf: cpfGestor, password: criada.senhaProvisoria });
  api.token = login.token;
  const a = login.assignments[0];
  api.token = (await api.ok('POST', '/api/auth/context', { unitId: a.unitId, role: a.role })).token;
  await api.ok('POST', '/api/auth/password', { current: criada.senhaProvisoria, next: `Ensaio${randomBytes(6).toString('hex')}9` });
  log(`instituição ${slug} criada (banco ${bancoDe(slug)})`);
  return { slug, banco: bancoDe(slug), unidadeId: criada.unidade.id, api, usuarios: new Map() };
}

async function cadastrarProfissionais(inst: Instituicao, arquivo: string): Promise<void> {
  const lista = JSON.parse(readFileSync(arquivo, 'utf8')) as { cpf: string; nome: string; cbo: string; role: string; ativo: boolean }[];
  await medir(`${inst.slug}: cadastro dos profissionais`, `${lista.length} profissionais (${lista.filter((p) => !p.ativo).length} inativos)`, async () => {
    for (const p of lista) {
      const r = await inst.api.ok('POST', '/api/admin/users', { cpf: p.cpf, name: p.nome, assignments: [{ unitId: inst.unidadeId, role: p.role, cbo: p.cbo }] }, [201]);
      inst.usuarios.set(p.cpf, r.user.id);
      // Quem já saiu entra inativo (a docs/MIGRACAO.md manda cadastrar antes de importar as agendas e os atendimentos).
      if (!p.ativo) await inst.api.ok('PATCH', `/api/admin/users/${r.user.id}`, { active: false });
    }
  });
}

async function cadastrarDestinos(inst: Instituicao, arquivo: string): Promise<void> {
  const lista = JSON.parse(readFileSync(arquivo, 'utf8')) as { codigo: string; nome: string; cbo: string }[];
  for (const d of lista)
    await inst.api.ok('POST', '/api/encaminhamentos/destinos', { codigo: d.codigo, nome: d.nome, tipo: 'ESPECIALIDADE', via: 'INTERNO', cbo: d.cbo, unidadeId: inst.unidadeId, tipoVaga: 'PRIMEIRA_CONSULTA' }, [201]);
}

// ─── Importação pela API, como a tela ─────────────────────────────────────────

const emAndamento = (d: Json) => d?.status === 'PROCESSANDO' || (d?.status === 'APLICANDO' && !!d?.processamento);

/**
 * Acompanha como a tela (GET ?acompanhar=1; a tela pede a cada 2 s, o ensaio a cada segundo, ou a cada 250 ms quando
 * vai derrubar a API no meio) até `fim`; `aoVer` pode encerrar antes (true).
 */
async function acompanhar(api: Api, id: string, fim: (d: Json) => boolean, aoVer?: (d: Json) => Promise<boolean>, intervaloMs = 1000): Promise<Json> {
  for (;;) {
    let d: Json = null;
    try {
      d = (await api.req('GET', `/api/migracao/importacoes/${id}?acompanhar=1`)).body;
    } catch {
      // a API caiu por um instante
    }
    if (d && fim(d)) return d;
    if (d && aoVer && (await aoVer(d))) return d;
    await dormir(intervaloMs);
  }
}

const detalhe = async (api: Api, id: string) => api.ok('GET', `/api/migracao/importacoes/${id}`);

function contagem(d: Json) {
  const c = d?.contagens ?? {};
  return {
    linhas: c.linhas,
    novos: c.novos,
    alterados: c.alterados,
    iguais: c.iguais,
    vinculados: c.vinculados,
    recusados: c.recusados,
    duplicados: c.duplicadosNoArquivo,
    possiveis: c.possiveisDuplicidades,
    comAviso: c.comAviso,
  };
}

interface Passo {
  rotulo: string;
  entidade: string;
  arquivo: string;
  /** Completa o mapeamento sugerido (campo → índice da coluna), como quem escolhe na tela. */
  mapear?: (d: Json) => Record<string, number | null>;
  /** O de-para escolhido depois da primeira prévia (null: fica a primeira). */
  dePara?: (d: Json) => Promise<Record<string, Record<string, string | null>> | null>;
  aplicar?: boolean;
  /** Durante a aplicação (a cada acompanhamento): true encerra o acompanhamento (a retomada derruba a API aqui). */
  aoAplicar?: (d: Json) => Promise<boolean>;
}

interface Registro {
  rotulo: string;
  entidade: string;
  arquivo: string;
  bytes: number;
  id?: string;
  envio?: { status: number; codigo?: string; mensagem?: string; avisos?: string[]; origemMapeamento?: string; codificacao?: string };
  mapeamentoManual?: Record<string, { cabecalho: string; sugerido: number | null; escolhido: number | null }>;
  previas: Json[];
  aplicacao?: Json;
  final?: Json;
  incidentes?: Json[];
  retomadas?: Json[];
}

/** O que o planejador do Postgres sabe das tabelas da importação (para o relatório do vigia). */
async function estatisticas(banco: string): Promise<Json[]> {
  return sql(
    banco,
    `select s.relname tabela, s.n_live_tup vivas, c.reltuples::bigint estimadas, s.n_mod_since_analyze mudadas_desde_analyze,
            to_char(s.last_analyze, 'HH24:MI:SS') ultimo_analyze, to_char(s.last_autoanalyze, 'HH24:MI:SS') ultimo_autoanalyze
       from pg_stat_user_tables s join pg_class c on c.oid = s.relid
      where s.relname in ('legacy_links', 'appointments', 'encounters', 'referrals', 'patients') order by 1`,
  );
}

/**
 * O plano que o Postgres escolhe agora para a ligação das remarcações do fim da importação dos agendamentos (a mesma
 * junção do UPDATE de finalizarAgendamentos em src/modules/migracao/agendamentos.ts, como SELECT, sem executar).
 */
async function planoDasRemarcacoes(banco: string, importacao: string): Promise<string[]> {
  const linhas = await sql<{ 'QUERY PLAN': string }>(
    banco,
    `EXPLAIN SELECT ap.id, o.target_id
       FROM appointments ap, legacy_links l, legacy_links o, appointments orig
      WHERE l.entity = 'AGENDAMENTOS' AND l.source = '${SISTEMA}' AND l.last_import_id = '${importacao}'::uuid AND ap.id = l.target_id
        AND ap.rescheduled_from_id IS NULL AND ap.legacy_data ? 'remarcadoDe'
        AND o.entity = 'AGENDAMENTOS' AND o.source = l.source AND o.legacy_code = ap.legacy_data->>'remarcadoDe'
        AND orig.id = o.target_id AND orig.id <> ap.id AND orig.rescheduled_from_id IS DISTINCT FROM ap.id`,
  );
  return linhas.map((l) => l['QUERY PLAN']);
}

/**
 * O vigia do fim da aplicação: com todas as linhas gravadas e a aplicação ainda rodando há mais de --vigia-min minutos,
 * registra o que o banco está fazendo (pg_stat_activity), o que o planejador sabe das tabelas e o plano da ligação das
 * remarcações. Com --vigia-acao analisar (o padrão), faz o que a operação faria: ANALYZE nas tabelas da importação, o
 * plano de novo, e cancela a consulta parada (a transação final tem teto de 120 s e já está perdida). A API grava o
 * erro e a importação fica para retomar; o importar() retoma, como o botão "Retomar a aplicação". Com observar, só
 * registra (de novo a cada --vigia-min minutos) e, passados --vigia-max minutos com tudo gravado, age como analisar.
 */
function vigiaDoFim(inst: Instituicao, rotulo: string, reg: Registro, importacao: string) {
  let completoDesde = 0;
  let proxima = 0;
  let agiu = false;
  const minutos = Number(args['vigia-min']);
  return async (d: Json): Promise<boolean> => {
    const pr = d.progresso;
    if (agiu || !pr?.total || pr.processados < pr.total || d.status !== 'APLICANDO') return false;
    completoDesde ||= Date.now();
    proxima ||= completoDesde + minutos * 60_000;
    if (Date.now() < proxima) return false;
    proxima = Date.now() + minutos * 60_000;
    const ativas = await sql<{ pid: number; segundos: number; consulta: string }>(
      'postgres',
      `select pid, extract(epoch from now() - query_start)::int segundos, left(regexp_replace(query, '\\s+', ' ', 'g'), 400) consulta
         from pg_stat_activity where datname = $1 and state = 'active' and pid <> pg_backend_pid() order by query_start`,
      [inst.banco],
    );
    const incidente: Json = {
      rotulo,
      minutosComTudoGravado: Math.round((Date.now() - completoDesde) / 6000) / 10,
      ativas,
      em: new Date().toISOString(),
      estatisticasAntes: await estatisticas(inst.banco),
    };
    if (reg.entidade === 'AGENDAMENTOS') incidente.planoAntes = await planoDasRemarcacoes(inst.banco, importacao);
    log(`  VIGIA: ${rotulo} com todas as linhas gravadas há ${incidente.minutosComTudoGravado} min; consultas ativas: ` + `${ativas.map((a) => `${a.segundos} s ${a.consulta.slice(0, 90)}`).join(' | ') || 'nenhuma'}`);
    const passou = Date.now() - completoDesde >= Number(args['vigia-max']) * 60_000;
    if (args['vigia-acao'] === 'analisar' || passou) {
      agiu = true;
      const t0 = Date.now();
      await sql(inst.banco, 'ANALYZE appointments, legacy_links, encounters, referrals, patients');
      incidente.analyzeMs = Date.now() - t0;
      incidente.estatisticasDepois = await estatisticas(inst.banco);
      if (reg.entidade === 'AGENDAMENTOS') incidente.planoDepois = await planoDasRemarcacoes(inst.banco, importacao);
      incidente.cancelados = [];
      for (const a of ativas.filter((x) => x.segundos > 60)) {
        await sql('postgres', 'select pg_cancel_backend($1)', [a.pid]);
        incidente.cancelados.push(a.pid);
      }
      log(`  VIGIA: ANALYZE em ${incidente.analyzeMs} ms; consultas canceladas: ${incidente.cancelados.length}`);
    }
    (reg.incidentes ??= []).push(incidente);
    R.eventos.push({ vigia: incidente });
    salvar();
    return false;
  };
}

async function importar(inst: Instituicao, p: Passo): Promise<Registro> {
  const buf = readFileSync(p.arquivo);
  const reg: Registro = { rotulo: p.rotulo, entidade: p.entidade, arquivo: basename(p.arquivo), bytes: buf.length, previas: [] };
  R.importacoes.push(reg);
  const volume = `${basename(p.arquivo)}, ${(buf.length / 1024 / 1024).toFixed(1)} MB`;
  log(`${inst.slug}: ${p.rotulo} (${volume})`);
  const { r: envio } = await medir(`${p.rotulo}: envio`, volume, () =>
    inst.api
      .req('POST', `/api/migracao/importacoes?entidade=${p.entidade}&nome=${encodeURIComponent(basename(p.arquivo))}&sistema=${SISTEMA}`, undefined, buf)
      .catch((e: Error) => ({ status: 0, body: { message: e.message }, texto: e.message })),
  );
  reg.envio = {
    status: envio.status,
    codigo: envio.body?.code,
    mensagem: envio.body?.message,
    avisos: envio.body?.avisos,
    origemMapeamento: envio.body?.origemMapeamento,
    codificacao: envio.body?.estrutura?.codificacao,
  };
  if (envio.status !== 201) {
    log(`  envio recusado: ${envio.status} ${envio.body?.code ?? ''} ${envio.body?.message ?? envio.texto.slice(0, 200)}`);
    salvar();
    return reg;
  }
  const id = envio.body.id as string;
  reg.id = id;
  if (envio.body.avisos?.length) log(`  avisos do envio: ${envio.body.avisos.join(' | ')}`);
  const mapeamento: Record<string, number | null> = { ...(envio.body.mapeamento ?? {}) };
  if (p.mapear) {
    const manual = p.mapear(envio.body);
    reg.mapeamentoManual = {};
    for (const [campo, indice] of Object.entries(manual)) {
      reg.mapeamentoManual[campo] = { cabecalho: indice === null ? '' : (envio.body.estrutura.colunas[indice]?.cabecalho ?? ''), sugerido: mapeamento[campo] ?? null, escolhido: indice };
      mapeamento[campo] = indice;
    }
  }
  const linhasArquivo = buf.toString('latin1').split('\n').length - 2;
  const gerarPrevia = async (dePara?: Record<string, Record<string, string | null>>) => {
    const { r } = await medir(`${p.rotulo}: prévia${dePara ? ' com o de-para' : ''}`, `${linhasArquivo} linhas`, async () => {
      const resp = await inst.api.req('POST', `/api/migracao/importacoes/${id}/previa`, { mapeamento, ...(dePara ? { dePara } : {}) });
      if (resp.status !== 200 && resp.status !== 202) throw new Error(`prévia: ${resp.status} ${resp.texto.slice(0, 400)}`);
      if (resp.status === 202) await acompanhar(inst.api, id, (d) => !emAndamento(d));
      return detalhe(inst.api, id);
    });
    reg.previas.push({ status: r.status, erro: r.erro, contagens: r.contagens, dePara: r.previa?.dePara, cortadas: r.previa?.cortadas });
    log(`  prévia: ${r.status} ${JSON.stringify(contagem(r))}${r.erro ? ` erro ${r.erro.codigo}: ${r.erro.mensagem}` : ''}`);
    return r;
  };
  let prev = await gerarPrevia();
  if (prev.status !== 'PREVIA') {
    R.falhas.push(`${p.rotulo}: a prévia não ficou pronta (${prev.status} ${prev.erro?.mensagem ?? ''})`);
    return reg;
  }
  const escolhido = p.dePara ? await p.dePara(prev) : null;
  if (escolhido) prev = await gerarPrevia(escolhido);
  salvar();
  if (p.aplicar === false) return reg;
  const vigia = vigiaDoFim(inst, p.rotulo, reg, id);
  const aoVer = async (d: Json) => (p.aoAplicar ? await p.aoAplicar(d) : false) || (await vigia(d));
  let recusaAplicar: Json = null;
  let { r: apl } = await medir(`${p.rotulo}: aplicação`, `${prev.contagens.novos + prev.contagens.alterados + (prev.contagens.vinculados ?? 0)} gravações em ${linhasArquivo} linhas`, async () => {
    const resp = await inst.api.req('POST', `/api/migracao/importacoes/${id}/aplicar`);
    if (resp.status !== 200 && resp.status !== 202) recusaAplicar = { status: resp.status, codigo: resp.body?.code, mensagem: resp.body?.message };
    else if (resp.status === 202) {
      const ultimo = await acompanhar(inst.api, id, (d) => !emAndamento(d), aoVer, p.aoAplicar ? 250 : 1000);
      // A API foi derrubada de propósito no meio (a retomada): fica o último acompanhamento.
      if (servidor.caido) return ultimo;
    }
    return detalhe(inst.api, id);
  });
  if (recusaAplicar) {
    log(`  aplicar recusado: ${recusaAplicar.status} ${recusaAplicar.codigo} ${recusaAplicar.mensagem}`);
    reg.aplicacao = { recusa: recusaAplicar, status: apl.status };
    R.falhas.push(`${p.rotulo}: aplicar recusado (${recusaAplicar.status} ${recusaAplicar.codigo}: ${recusaAplicar.mensagem})`);
    salvar();
    return reg;
  }
  // Parou com erro (sem a API ter caído de propósito): retoma, como o botão "Retomar a aplicação", até duas vezes.
  for (let tentativa = 1; tentativa <= 2 && apl.status === 'APLICANDO' && apl.erro && !p.aoAplicar; tentativa++) {
    log(`  a aplicação parou: ${apl.erro.codigo}: ${apl.erro.mensagem} — retomando (${tentativa})`);
    const parada = { erro: apl.erro, progresso: apl.progresso };
    const { r, m } = await medir(`${p.rotulo}: retomar a aplicação (${tentativa})`, `${linhasArquivo} linhas`, async () => {
      const resp = await inst.api.req('POST', `/api/migracao/importacoes/${id}/aplicar`);
      if (resp.status !== 200 && resp.status !== 202) throw new Error(`retomar: ${resp.status} ${resp.texto.slice(0, 400)}`);
      if (resp.status === 202) await acompanhar(inst.api, id, (d) => !emAndamento(d), vigiaDoFim(inst, `${p.rotulo} (retomada)`, reg, id));
      return detalhe(inst.api, id);
    });
    (reg.retomadas ??= []).push({ ...parada, ms: m.ms, depois: r.status });
    apl = r;
  }
  reg.aplicacao = { status: apl.status, erro: apl.erro, resultado: apl.resultado, conferencia: apl.conferencia?.totais, confere: apl.confere, aplicacaoIniciadaEm: apl.aplicacaoIniciadaEm, concluidoEm: apl.concluidoEm };
  reg.final = apl;
  log(`  aplicação: ${apl.status}${apl.erro ? ` erro ${apl.erro.codigo}` : ''} resultado ${JSON.stringify(contagem({ contagens: apl.resultado }))} lotes ${apl.resultado?.lotes ?? '-'} confere ${apl.confere}`);
  salvar();
  return reg;
}

// ─── Conferência com o esperado ───────────────────────────────────────────────

function tabela(d: Json, chave: string) {
  const t = d?.conferencia?.tabelas?.find((x: Json) => x.chave === chave);
  if (!t) return null;
  const idx: Record<string, number> = Object.fromEntries(t.colunas.map((c: Json, i: number) => [c.chave, i]));
  const linhas = new Map<string, number[]>(t.linhas.map((l: Json) => [l.chave, l.valores]));
  const total = (col: string) => [...linhas.values()].reduce((s, v) => s + Number(v[idx[col]!] ?? 0), 0);
  return { idx, linhas, total, colunas: t.colunas.map((c: Json) => `${c.chave}=${c.rotulo}`) };
}

/** Compara mês a mês: devolve os meses com diferença. */
function porMes(t: ReturnType<typeof tabela>, col: string, esperado: Record<string, number>) {
  if (!t) return ['sem tabela'];
  const meses = new Set([...Object.keys(esperado), ...t.linhas.keys()]);
  const dif: string[] = [];
  for (const m of [...meses].sort()) {
    const obtido = Number(t.linhas.get(m)?.[t.idx[col]!] ?? 0);
    if (obtido !== (esperado[m] ?? 0)) dif.push(`${m}: ${esperado[m] ?? 0}≠${obtido}`);
  }
  return dif;
}

async function contarNoBanco(banco: string, tabelaSql: string) {
  const [r] = await sql<{ n: string; distintos: string }>(banco, `select count(*) n, count(distinct legacy_code) distintos from ${tabelaSql} where legacy_source = $1`, [SISTEMA]);
  return { linhas: Number(r!.n), codigosDistintos: Number(r!.distintos) };
}

// ─── 1. O conjunto principal ──────────────────────────────────────────────────

async function principal(): Promise<Instituicao> {
  const dir = join(DADOS, 'principal');
  const esp = JSON.parse(readFileSync(join(dir, 'esperado.json'), 'utf8'));
  const inst = await criarInstituicao('ensaio', esp.unidade.cnes);
  await cadastrarProfissionais(inst, join(dir, 'profissionais.json'));
  await cadastrarDestinos(inst, join(dir, 'destinos.json'));
  const G = 'principal';

  const pes = await importar(inst, { rotulo: 'Pessoas', entidade: 'PESSOAS', arquivo: join(dir, 'pessoas.csv') });
  conferir(G, 'pessoas: novos', esp.pessoas.linhas, pes.final?.resultado?.novos);
  conferir(G, 'pessoas: recusados', 0, pes.final?.resultado?.recusados);
  conferir(G, 'pessoas no banco (linhas, códigos distintos)', { linhas: esp.pessoas.linhas, codigosDistintos: esp.pessoas.linhas }, await contarNoBanco(inst.banco, 'patients'));
  conferir(G, 'pessoas: conferência sem diferença não explicada', 0, pes.final?.conferencia?.totais?.naoExplicada);

  const age = await importar(inst, { rotulo: 'Agendas', entidade: 'AGENDAS', arquivo: join(dir, 'agendas.csv') });
  conferir(G, 'agendas: novas', esp.agendas.agendas, age.final?.resultado?.novos);
  conferir(G, 'agendas: recusadas', 0, age.final?.resultado?.recusados);
  conferir(G, 'agendas no banco', { linhas: esp.agendas.agendas, codigosDistintos: esp.agendas.agendas }, await contarNoBanco(inst.banco, 'schedules'));
  const semLotacao = (age.final?.resultado?.avisosNaAplicacao ?? age.previas.at(-1)?.contagens?.motivosAviso ?? null) as Json;
  conferir(G, 'agendas: aviso de profissional inativo (por motivo)', esp.agendas.deProfissionalInativo, age.previas.at(-1)?.contagens?.motivosAviso?.PROFISSIONAL_SEM_LOTACAO ?? semLotacao?.PROFISSIONAL_SEM_LOTACAO);

  const cot = await importar(inst, { rotulo: 'Cotas do dia', entidade: 'COTAS_DIA', arquivo: join(dir, 'cotas-dia.csv') });
  conferir(G, 'cotas do dia: recusadas', 0, cot.final?.resultado?.recusados);
  const tc = tabela(cot.final, 'COTAS_POR_MES');
  conferir(G, 'cotas do dia: cotas por mês (meses com diferença)', [], porMes(tc, 'COTAS', esp.cotasDia.cotasPorMes));

  const agd = await importar(inst, { rotulo: 'Agendamentos', entidade: 'AGENDAMENTOS', arquivo: join(dir, 'agendamentos.csv') });
  conferir(G, 'agendamentos: novos', esp.agendamentos.linhas, agd.final?.resultado?.novos);
  conferir(G, 'agendamentos: recusados', 0, agd.final?.resultado?.recusados);
  conferir(G, 'agendamentos no banco', { linhas: esp.agendamentos.linhas, codigosDistintos: esp.agendamentos.linhas }, await contarNoBanco(inst.banco, 'appointments'));
  const ta = tabela(agd.final, 'AGENDAMENTOS_POR_MES');
  const COL_AG: Record<string, string> = { Agendado: 'AGENDADO', Confirmado: 'CONFIRMADO', Atendido: 'ATENDIDO', Faltou: 'FALTOU', Cancelado: 'CANCELADO', Remarcado: 'REMARCADO' };
  for (const [sit, col] of Object.entries(COL_AG)) {
    const e: Record<string, number> = {};
    for (const [k, n] of Object.entries(esp.agendamentos.porMesSituacao as Record<string, number>)) if (k.endsWith(`|${sit}`)) e[k.slice(0, 7)] = n;
    conferir(G, `agendamentos: "${sit}" por mês (meses com diferença)`, [], porMes(ta, col, e));
  }
  conferir(G, 'agendamentos: conferência sem diferença não explicada', 0, agd.final?.conferencia?.totais?.naoExplicada);
  const remarcados = await sql(inst.banco, `select count(*)::int n from appointments where rescheduled_from_id is not null and legacy_source = $1`, [SISTEMA]);
  conferir(G, 'agendamentos: remarcações ligadas à de origem', esp.agendamentos.remarcacoes, remarcados[0].n);

  const atd = await importar(inst, { rotulo: 'Atendimentos', entidade: 'ATENDIMENTOS', arquivo: join(dir, 'atendimentos.csv') });
  conferir(G, 'atendimentos: novos', esp.atendimentos.linhas, atd.final?.resultado?.novos);
  conferir(G, 'atendimentos: recusados', 0, atd.final?.resultado?.recusados);
  conferir(G, 'atendimentos no banco', { linhas: esp.atendimentos.linhas, codigosDistintos: esp.atendimentos.linhas }, await contarNoBanco(inst.banco, 'encounters'));
  const tt = tabela(atd.final, 'ATENDIMENTOS_POR_MES');
  conferir(G, 'atendimentos: total sem os cancelados por mês (meses com diferença)', [], porMes(tt, 'TOTAL', esp.atendimentos.porMesSemCancelados));
  conferir(
    G,
    'atendimentos: por situação',
    { realizados: esp.atendimentos.porSituacao.Atendido ?? 0, evasao: esp.atendimentos.porSituacao.Evadiu ?? 0, cancelados: esp.atendimentos.porSituacao.Cancelado ?? 0 },
    tt ? { realizados: tt.total('REALIZADOS'), evasao: tt.total('EVASAO'), cancelados: tt.total('CANCELADOS') } : null,
  );
  conferir(G, 'atendimentos: sem agendamento (Sem Agenda, AG09)', esp.atendimentos.semAgendamento, tt?.total('SEM_AGENDA'));

  const enc = await importar(inst, { rotulo: 'Encaminhamentos', entidade: 'ENCAMINHAMENTOS', arquivo: join(dir, 'encaminhamentos.csv') });
  conferir(G, 'encaminhamentos: novos', esp.encaminhamentos.linhas, enc.final?.resultado?.novos);
  conferir(G, 'encaminhamentos: recusados', 0, enc.final?.resultado?.recusados);
  conferir(G, 'encaminhamentos no banco', { linhas: esp.encaminhamentos.linhas, codigosDistintos: esp.encaminhamentos.linhas }, await contarNoBanco(inst.banco, 'referrals'));
  const te = tabela(enc.final, 'ENCAMINHAMENTOS_POR_MES');
  conferir(G, 'encaminhamentos: total por mês (meses com diferença)', [], porMes(te, 'TOTAL', esp.encaminhamentos.porMes));
  const sitE = esp.encaminhamentos.porSituacao;
  conferir(
    G,
    'encaminhamentos: por situação',
    { pendentes: sitE.Pendente ?? 0, agendados: sitE.Agendado ?? 0, realizados: sitE.Realizado ?? 0, contrarreferencia: sitE['Contrarreferência'] ?? 0, cancelados: sitE.Cancelado ?? 0 },
    te ? { pendentes: te.total('PENDENTES'), agendados: te.total('AGENDADOS'), realizados: te.total('REALIZADOS'), contrarreferencia: te.total('CONTRARREFERENCIA'), cancelados: te.total('CANCELADOS') } : null,
  );

  // Perto da meia-noite: o dia e a hora no fuso da instituição.
  // As colunas são timestamp sem fuso, em UTC (o Prisma grava assim): UTC → instante → hora local da instituição.
  const fmt = (col: string) => `to_char((${col} at time zone 'UTC') at time zone '${FUSO}', 'YYYY-MM-DD HH24:MI')`;
  const at = await sql<{ legacy_code: string; local: string }>(inst.banco, `select legacy_code, ${fmt('started_at')} local from encounters where legacy_code like 'ATMN%'`);
  const en = await sql<{ legacy_code: string; local: string }>(inst.banco, `select legacy_code, ${fmt('created_at')} local from referrals where legacy_code like 'ENMN%'`);
  const dig = esp.digitacaoMeiaNoite as { codigo: string; local: string }[];
  const ag = await sql<{ legacy_code: string; local: string }>(inst.banco, `select legacy_code, ${fmt('created_at')} local from appointments where legacy_code = any($1)`, [dig.map((x) => x.codigo)]);
  const obtidos = new Map([...at, ...en, ...ag].map((x) => [x.legacy_code, x.local]));
  for (const m of [...(esp.meiaNoite as { codigo: string; local: string }[]), ...dig]) conferir('meia-noite', m.codigo, m.local, obtidos.get(m.codigo) ?? null);
  return inst;
}

// ─── 2. Reimportar os mesmos arquivos ─────────────────────────────────────────

const ARQUIVO_DA_ENTIDADE: Record<string, string> = {
  PESSOAS: 'pessoas.csv',
  AGENDAS: 'agendas.csv',
  COTAS_DIA: 'cotas-dia.csv',
  AGENDAMENTOS: 'agendamentos.csv',
  ATENDIMENTOS: 'atendimentos.csv',
  ENCAMINHAMENTOS: 'encaminhamentos.csv',
};
const TABELA_DA_ENTIDADE: Record<string, string> = { PESSOAS: 'patients', AGENDAS: 'schedules', AGENDAMENTOS: 'appointments', ATENDIMENTOS: 'encounters', ENCAMINHAMENTOS: 'referrals' };

async function reimportar(inst: Instituicao): Promise<void> {
  const dir = join(DADOS, 'principal');
  for (const entidade of args.reimportar!.split(',').map((x) => x.trim())) {
    const tabelaSql = TABELA_DA_ENTIDADE[entidade];
    const antes = tabelaSql ? await contarNoBanco(inst.banco, tabelaSql) : null;
    const reg = await importar(inst, { rotulo: `Reimportação: ${entidade}`, entidade, arquivo: join(dir, ARQUIVO_DA_ENTIDADE[entidade]!) });
    const G = 'reimportação';
    conferir(
      G,
      `${entidade}: aviso do mesmo arquivo no envio`,
      true,
      (reg.envio?.avisos ?? []).some((a) => a.includes('já foi aplicado')),
    );
    const c = reg.previas.at(-1)?.contagens ?? {};
    conferir(G, `${entidade}: prévia sem novos nem alterados`, { novos: 0, alterados: 0 }, { novos: c.novos, alterados: c.alterados });
    if (tabelaSql) conferir(G, `${entidade}: banco igual depois de aplicar`, antes, await contarNoBanco(inst.banco, tabelaSql));
  }
}

// ─── 3. O delta (a carga final dos agendamentos recentes) ─────────────────────

async function delta(inst: Instituicao): Promise<void> {
  const dir = join(DADOS, 'principal');
  const esp = JSON.parse(readFileSync(join(dir, 'esperado.json'), 'utf8'));
  const antes = await contarNoBanco(inst.banco, 'appointments');
  const reg = await importar(inst, { rotulo: 'Delta dos agendamentos', entidade: 'AGENDAMENTOS', arquivo: join(dir, 'agendamentos-delta.csv') });
  const c = reg.previas.at(-1)?.contagens ?? {};
  conferir('delta', 'prévia (novos, alterados, iguais)', { novos: esp.delta.novos, alterados: esp.delta.alterados, iguais: esp.delta.iguais }, { novos: c.novos, alterados: c.alterados, iguais: c.iguais });
  conferir('delta', 'agendamentos no banco depois', { linhas: antes.linhas + esp.delta.novos, codigosDistintos: antes.codigosDistintos + esp.delta.novos }, await contarNoBanco(inst.banco, 'appointments'));
}

// ─── 4. Parar no meio e retomar; encerrar e reenviar ──────────────────────────

async function retomada(): Promise<void> {
  const dir = join(DADOS, 'principal');
  const esp = JSON.parse(readFileSync(join(dir, 'esperado.json'), 'utf8'));
  const inst = await criarInstituicao('retomada', esp.unidade.cnes);
  await cadastrarProfissionais(inst, join(dir, 'profissionais.json'));
  const G = 'retomada';

  // a) Pessoas: derruba a API (kill -9) com uns 40% gravados, sobe de novo e retoma.
  let derrubouEm: Json = null;
  const derrubar = (fracao: number) => async (d: Json) => {
    const pr = d.progresso;
    if (!pr?.total || pr.processados / pr.total < fracao) return false;
    derrubouEm = { ...pr, em: new Date().toISOString() };
    log(`  derrubando a API (kill -9) com ${pr.processados} de ${pr.total} linhas`);
    await servidor.matar();
    return true;
  };
  const pes = await importar(inst, { rotulo: 'Retomada: Pessoas (derrubada no meio)', entidade: 'PESSOAS', arquivo: join(dir, 'pessoas.csv'), aoAplicar: derrubar(0.4) });
  R.eventos.push({ derrubouEm });
  await esperarInterrupcaoERetomar(inst, pes, esp.pessoas.linhas, 'patients', G, 'pessoas');

  await importar(inst, { rotulo: 'Retomada: Agendas', entidade: 'AGENDAS', arquivo: join(dir, 'agendas.csv') });

  // b) Agendamentos: derruba com uns 50%, encerra sem terminar ("Encerrar sem terminar") e reenvia o mesmo arquivo.
  const agd = await importar(inst, { rotulo: 'Retomada: Agendamentos (derrubada e encerrada)', entidade: 'AGENDAMENTOS', arquivo: join(dir, 'agendamentos.csv'), aoAplicar: derrubar(0.5) });
  await servidor.subir();
  const interrompida = await esperarInterrupcao(inst, agd.id!);
  const gravados = await contarNoBanco(inst.banco, 'appointments');
  log(`  agendamentos gravados antes de encerrar: ${gravados.linhas}`);
  const enc = await inst.api.req('POST', `/api/migracao/importacoes/${agd.id}/descartar`);
  conferir(G, 'agendamentos: encerrar a aplicação interrompida', 'DESCARTADA', enc.body?.status);
  R.eventos.push({ encerrar: { status: enc.status, situacao: enc.body?.status, erro: enc.body?.erro, interrompida: interrompida?.erro } });
  conferir(G, 'agendamentos: o que foi gravado fica depois de encerrar', gravados, await contarNoBanco(inst.banco, 'appointments'));
  const de_novo = await importar(inst, { rotulo: 'Retomada: Agendamentos (reenvio depois de encerrar)', entidade: 'AGENDAMENTOS', arquivo: join(dir, 'agendamentos.csv') });
  const c = de_novo.previas.at(-1)?.contagens ?? {};
  conferir(G, 'agendamentos: no reenvio, o já gravado aparece como igual', gravados.linhas, (c.iguais ?? 0) + (c.vinculados ?? 0));
  conferir(G, 'agendamentos: no reenvio, o resto entra como novo', esp.agendamentos.linhas - gravados.linhas, c.novos);
  conferir(G, 'agendamentos no banco depois do reenvio', { linhas: esp.agendamentos.linhas, codigosDistintos: esp.agendamentos.linhas }, await contarNoBanco(inst.banco, 'appointments'));
  const remarcados = await sql(inst.banco, `select count(*)::int n from appointments where rescheduled_from_id is not null`);
  conferir(G, 'agendamentos: remarcações ligadas depois do reenvio', esp.agendamentos.remarcacoes, remarcados[0].n);
}

/** Depois da queda: sobe a API, tenta retomar na hora (registra a resposta), espera a importação aparecer como
 * interrompida e retoma. */
async function esperarInterrupcaoERetomar(inst: Instituicao, reg: Registro, total: number, tabelaSql: string, G: string, nome: string): Promise<void> {
  const ms = await servidor.subir();
  log(`  API de volta em ${(ms / 1000).toFixed(1)} s`);
  const naHora = await inst.api.req('POST', `/api/migracao/importacoes/${reg.id}/aplicar`);
  R.eventos.push({ retomarNaHora: { status: naHora.status, codigo: naHora.body?.code, mensagem: naHora.body?.message, situacao: naHora.body?.status } });
  log(`  retomar logo depois de subir: ${naHora.status} ${naHora.body?.code ?? naHora.body?.status ?? ''} ${naHora.body?.message ?? ''}`);
  let det: Json;
  if (naHora.status === 200 || naHora.status === 202) {
    // A API aceitou retomar na hora: acompanha até o fim.
    det = await acompanhar(inst.api, reg.id!, (d) => !emAndamento(d));
  } else {
    await esperarInterrupcao(inst, reg.id!);
    const { r } = await medir(`Retomada: ${nome} (retomar a aplicação)`, `${total} linhas`, async () => {
      const resp = await inst.api.req('POST', `/api/migracao/importacoes/${reg.id}/aplicar`);
      if (resp.status !== 200 && resp.status !== 202) throw new Error(`retomar: ${resp.status} ${resp.texto.slice(0, 300)}`);
      if (resp.status === 202) await acompanhar(inst.api, reg.id!, (d) => !emAndamento(d));
      return detalhe(inst.api, reg.id!);
    });
    det = r;
  }
  det = await detalhe(inst.api, reg.id!);
  reg.final = det;
  conferir(G, `${nome}: a retomada termina aplicada`, 'APLICADA', det.status);
  conferir(G, `${nome} no banco depois de retomar (sem repetir)`, { linhas: total, codigosDistintos: total }, await contarNoBanco(inst.banco, tabelaSql));
  conferir(G, `${nome}: conferência depois de retomar`, 0, det.conferencia?.totais?.naoExplicada);
}

/** Espera (abrindo o histórico, como a tela) a importação aparecer como interrompida; mede quanto demora. */
async function esperarInterrupcao(inst: Instituicao, id: string): Promise<Json> {
  const t0 = Date.now();
  for (;;) {
    await inst.api.req('GET', '/api/migracao/importacoes');
    const d = await detalhe(inst.api, id);
    if (d.erro?.codigo || (d.status === 'APLICANDO' && !d.processamento)) {
      const s = Math.round((Date.now() - t0) / 1000);
      log(`  interrompida depois de ${s} s: ${d.erro?.codigo ?? ''} ${d.erro?.mensagem ?? ''}`);
      R.eventos.push({ interrompida: { segundos: s, erro: d.erro, progresso: d.progresso } });
      return d;
    }
    if (Date.now() - t0 > 10 * 60_000) throw new Error('A importação não apareceu como interrompida em 10 minutos');
    await dormir(5000);
  }
}

// ─── 5. O conjunto com problemas ──────────────────────────────────────────────

function lerCsv(texto: string): string[][] {
  const out: string[][] = [];
  let campo = '';
  let linha: string[] = [];
  let aspas = false;
  const t = texto.replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (aspas) {
      if (ch === '"' && t[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (ch === '"') aspas = false;
      else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === ';') {
      linha.push(campo);
      campo = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      linha.push(campo);
      out.push(linha);
      linha = [];
      campo = '';
    } else campo += ch;
  }
  if (campo || linha.length) {
    linha.push(campo);
    out.push(linha);
  }
  return out;
}

const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();

/** As escolhas da gestão no de-para (campo → valor normalizado → começo do rótulo da opção). O resto fica sem
 * correspondência. */
const ESCOLHAS_DE_PARA: Record<string, Record<string, string>> = {
  dia_semana: { '2': 'Segunda' },
  situacao: { DESMARCADO: 'Cancelad', 'NAO ATENDIDO': 'Falt', 'EM ANALISE': 'Pendente' },
};

function escolherDePara(d: Json): Record<string, Record<string, string | null>> | null {
  const out: Record<string, Record<string, string | null>> = {};
  for (const c of (d.previa?.dePara ?? []) as Json[]) {
    const escolhas = ESCOLHAS_DE_PARA[c.campo];
    if (!escolhas) continue;
    for (const v of c.valores as Json[]) {
      if (v.codigo) continue;
      const alvo = escolhas[normalizar(String(v.exemplo ?? v.chave))] ?? escolhas[normalizar(String(v.chave))];
      if (!alvo) continue;
      const op = (c.opcoes as Json[]).find((o) => normalizar(o.rotulo).startsWith(normalizar(alvo)));
      if (op) (out[c.campo] ??= {})[v.chave] = op.codigo;
    }
  }
  return Object.keys(out).length ? out : null;
}

async function pendencias(inst: Instituicao, id: string): Promise<string[][]> {
  const r = await inst.api.req('GET', `/api/migracao/importacoes/${id}/pendencias.csv`);
  return r.status === 200 ? lerCsv(r.texto).slice(1) : [];
}

/**
 * O que a prévia mostrou para cada linha com problema posto. Na fase "prévia com o de-para", o esperado é o comDePara
 * da linha (o valor que o ensaio escolheu no de-para deixa de recusar), se houver.
 */
async function resultadoDasLinhas(inst: Instituicao, reg: Pick<Registro, 'id' | 'entidade'>, injetados: Json[], fase: string): Promise<void> {
  if (!reg.id) return;
  const d = await detalhe(inst.api, reg.id);
  const pend = await pendencias(inst, reg.id);
  const msgRecusa = Object.fromEntries(Object.entries(MOTIVOS_RECUSA as Record<string, string>).map(([k, v]) => [v, k]));
  const msgAviso = Object.fromEntries(Object.entries(MOTIVOS_AVISO as Record<string, string>).map(([k, v]) => [v, k]));
  for (const inj of injetados.filter((x) => x.entidade === reg.entidade)) {
    const p = d.previa ?? {};
    const rec = (p.recusados ?? []).filter((x: Json) => x.linha === inj.linha);
    const dup = (p.duplicados ?? []).find((x: Json) => x.linha === inj.linha);
    const pos = (p.possiveisDuplicidades ?? []).find((x: Json) => x.linha === inj.linha);
    const avi = (p.avisos ?? []).filter((x: Json) => x.linha === inj.linha);
    const doCsv = pend.filter((l) => Number(l[1]) === inj.linha);
    let obtido: Json;
    if (rec.length)
      obtido = { tipo: 'recusada', motivos: rec.map((x: Json) => x.motivo), mensagens: rec.map((x: Json) => x.mensagem), campos: rec.map((x: Json) => x.campo), valores: rec.map((x: Json) => x.valor ?? null) };
    else if (doCsv.some((l) => l[0] === 'Recusada')) {
      const ls = doCsv.filter((l) => l[0] === 'Recusada');
      obtido = { tipo: 'recusada', motivos: ls.map((l) => msgRecusa[l[3]!] ?? '?'), mensagens: ls.map((l) => l[3]), campos: ls.map((l) => l[4]), valores: ls.map((l) => l[5]) };
    } else if (dup || doCsv.some((l) => l[0]!.startsWith('Duplicada'))) obtido = { tipo: 'duplicado', detalhe: dup ?? doCsv.find((l) => l[0]!.startsWith('Duplicada')) };
    else if (pos || doCsv.some((l) => l[0] === 'Possível duplicidade')) obtido = { tipo: 'possivel' };
    else if (avi.length || doCsv.some((l) => l[0] === 'Aviso')) {
      const ls = doCsv.filter((l) => l[0] === 'Aviso');
      obtido = { tipo: 'aviso', motivos: avi.length ? avi.map((x: Json) => x.motivo) : ls.map((l) => msgAviso[l[3]!] ?? '?'), mensagens: ls.map((l) => l[3]), campos: ls.map((l) => l[4]), valores: ls.map((l) => l[5]) };
    } else obtido = { tipo: 'aceita' };
    const esperado = (fase === 'prévia com o de-para' ? (inj.comDePara ?? inj.esperado) : inj.esperado) as string;
    const ok = esperado === 'aceita' ? obtido.tipo === 'aceita' || obtido.tipo === 'aviso' : esperado === 'duplicado' || esperado === 'possivel' ? obtido.tipo === esperado : (obtido.motivos ?? []).includes(esperado);
    R.problemas.push({ fase, entidade: inj.entidade, linha: inj.linha, codigo: inj.codigo, problema: inj.problema, esperado, obtido, ok });
    if (!ok) log(`  linha ${inj.linha} (${inj.problema}): esperado ${esperado}, obtido ${JSON.stringify(obtido).slice(0, 200)}`);
  }
  salvar();
}

async function problemas(): Promise<void> {
  const dir = join(DADOS, 'problemas');
  const esp = JSON.parse(readFileSync(join(dir, 'esperado.json'), 'utf8'));
  const inj = JSON.parse(readFileSync(join(dir, 'injetados.json'), 'utf8'));
  const inst = await criarInstituicao('problemas', esp.unidade.cnes);
  await cadastrarProfissionais(inst, join(dir, 'profissionais.json'));
  await cadastrarDestinos(inst, join(dir, 'destinos.json'));
  const G = 'ordem';

  // A ordem errada: cada entidade antes da que ela precisa.
  for (const [entidade, arquivo] of [
    ['AGENDAS', 'agendas.csv'],
    ['COTAS_DIA', 'agendas.csv'],
    ['AGENDAMENTOS', 'agendamentos.csv'],
    ['ATENDIMENTOS', 'atendimentos.csv'],
    ['ENCAMINHAMENTOS', 'encaminhamentos.csv'],
  ] as const) {
    const r = await inst.api.req('POST', `/api/migracao/importacoes?entidade=${entidade}&nome=${arquivo}&sistema=${SISTEMA}`, undefined, readFileSync(join(dir, arquivo)));
    conferir(G, `${entidade} antes da dependência: recusado`, 422, r.status);
    R.eventos.push({ ordemErrada: { entidade, status: r.status, codigo: r.body?.code, mensagem: r.body?.message } });
    log(`  ordem errada ${entidade}: ${r.status} ${r.body?.code} ${r.body?.message}`);
  }

  // Pessoas em Latin-1, com os cabeçalhos do sistema anterior: o que não for reconhecido se escolhe, como na tela.
  const cab = inj.cabecalhosPessoas as Record<string, string>;
  const pes = await importar(inst, {
    rotulo: 'Problemas: Pessoas',
    entidade: 'PESSOAS',
    arquivo: join(dir, 'pessoas.csv'),
    mapear: (d) => {
      const out: Record<string, number | null> = {};
      for (const [campo, titulo] of Object.entries(cab)) {
        const col = (d.estrutura.colunas as Json[]).find((c) => normalizar(c.cabecalho) === normalizar(titulo));
        if (col && d.mapeamento?.[campo] !== col.indice) out[campo] = col.indice;
      }
      return out;
    },
  });
  // A prévia mostrada antes da aplicação (a aplicação refaz as listas do banco).
  await resultadoDasLinhas(inst, pes, inj.injetados, 'prévia');
  const r33 = await sql(inst.banco, `select legacy_code, name from patients where legacy_code in ('PX33', '100001', '100002')`);
  R.eventos.push({ nomesNoBanco: r33 });

  // Ordem errada no meio: atendimentos depois das pessoas, sem as agendas e os agendamentos.
  const meio = await inst.api.req('POST', `/api/migracao/importacoes?entidade=ATENDIMENTOS&nome=atendimentos.csv&sistema=${SISTEMA}`, undefined, readFileSync(join(dir, 'atendimentos.csv')));
  conferir(G, 'ATENDIMENTOS depois das pessoas, sem os agendamentos: recusado', 422, meio.status);
  R.eventos.push({ ordemErradaNoMeio: { status: meio.status, codigo: meio.body?.code, mensagem: meio.body?.message } });

  for (const [rotulo, entidade, arquivo] of [
    ['Problemas: Agendas', 'AGENDAS', 'agendas.csv'],
    ['Problemas: Agendamentos', 'AGENDAMENTOS', 'agendamentos.csv'],
    ['Problemas: Atendimentos', 'ATENDIMENTOS', 'atendimentos.csv'],
    ['Problemas: Encaminhamentos', 'ENCAMINHAMENTOS', 'encaminhamentos.csv'],
  ] as const) {
    let comDePara = false;
    const reg = await importar(inst, {
      rotulo,
      entidade,
      arquivo: join(dir, arquivo),
      // A primeira prévia (o que a gestão vê antes de escolher o de-para); depois, as escolhas de ESCOLHAS_DE_PARA.
      dePara: async (d) => {
        await resultadoDasLinhas(inst, { id: d.id, entidade }, inj.injetados, 'prévia');
        const escolhas = escolherDePara(d);
        comDePara = !!escolhas;
        return escolhas;
      },
      aplicar: false,
    });
    // As linhas com problema na prévia com o de-para escolhido; depois aplica, para a entidade seguinte.
    if (comDePara) await resultadoDasLinhas(inst, reg, inj.injetados, 'prévia com o de-para');
    const { r: apl } = await medir(`${rotulo}: aplicação`, `${reg.previas.at(-1)?.contagens?.linhas ?? '?'} linhas`, async () => {
      const resp = await inst.api.req('POST', `/api/migracao/importacoes/${reg.id}/aplicar`);
      if (resp.status === 202) await acompanhar(inst.api, reg.id!, (d) => !emAndamento(d));
      return detalhe(inst.api, reg.id!);
    });
    reg.final = apl;
    reg.aplicacao = { status: apl.status, resultado: apl.resultado, conferencia: apl.conferencia?.totais, confere: apl.confere };
    log(`  aplicação: ${apl.status} ${JSON.stringify(contagem({ contagens: apl.resultado }))}`);
  }
  salvar();
}

// ─── 6. O arquivo grande ──────────────────────────────────────────────────────

async function grande(): Promise<void> {
  const dir = join(DADOS, 'grande');
  const arquivo = join(dir, 'pessoas-grande.csv');
  if (!existsSync(arquivo)) {
    R.falhas.push('grande: rode o gerar.ts com --grande');
    return;
  }
  const inst = await criarInstituicao('grande', '9900074');
  const G = 'grande';
  const reg = await importar(inst, { rotulo: 'Grande: arquivo inteiro', entidade: 'PESSOAS', arquivo });
  conferir(G, 'arquivo acima de 60 MB recusado no envio', 413, reg.envio?.status);
  const partes = dividirCsv(arquivo, join(SAIDA, 'partes'), { maxBytes: Number(args['parte-mb']) * 1024 * 1024 });
  R.eventos.push({ partes: partes.map((p) => ({ arquivo: basename(p.caminho), linhas: p.linhas, bytes: p.bytes })) });
  log(`  dividido em ${partes.length} partes: ${partes.map((p) => `${p.linhas} linhas/${(p.bytes / 1024 / 1024).toFixed(1)} MB`).join(', ')}`);
  let total = 0;
  for (const [i, p] of partes.entries()) {
    const r = await importar(inst, { rotulo: `Grande: parte ${i + 1} de ${partes.length}`, entidade: 'PESSOAS', arquivo: p.caminho, aplicar: args['grande-aplicar'] });
    total += p.linhas;
    if (args['grande-aplicar']) conferir(G, `parte ${i + 1}: novos`, p.linhas, r.final?.resultado?.novos);
  }
  if (args['grande-aplicar']) conferir(G, 'pessoas no banco depois das partes', { linhas: total, codigosDistintos: total }, await contarNoBanco(inst.banco, 'patients'));
}

// ─── Execução ─────────────────────────────────────────────────────────────────

async function main() {
  R.ambiente = {
    cpus: cpus().length,
    memoriaGb: Math.round(totalmem() / 1024 ** 3),
    node: process.version,
    heapMb: HEAP,
    nice: 10,
    cargaNoInicio: loadavg(),
    dados: DADOS,
    etapas: [...ETAPAS],
    arquivos: Object.fromEntries(
      ['principal', 'problemas', 'grande'].flatMap((sub) => {
        const d = join(DADOS, sub);
        return existsSync(d)
          ? Object.values(ARQUIVO_DA_ENTIDADE)
              .concat(['agendamentos-delta.csv', 'pessoas-grande.csv'])
              .filter((f) => existsSync(join(d, f)))
              .map((f) => [`${sub}/${f}`, statSync(join(d, f)).size])
          : [];
      }),
    ),
  };
  R.ambiente.postgres = (await sql('postgres', 'select version()'))[0].version;
  await prepararBancos();
  const senha = `Ensaio${randomBytes(9).toString('hex')}7`;
  const email = 'operacao@ensaio.invalid';
  const env = envDaApi(senha, email);
  R.ambiente.bootMs = await partida(env);
  servidor = new Servidor(env);
  R.ambiente.subidaMs = await servidor.subir();
  R.ambiente.rssEmRepousoMb = Math.round(lerKb(servidor.pid, 'VmRSS') / 1024);
  log(`API no ar (pid ${servidor.pid}), ${R.ambiente.rssEmRepousoMb} MB em repouso`);
  plataforma = new Api();
  plataforma.token = (await plataforma.ok('POST', '/api/platform/login', { email, password: senha })).token;
  try {
    let inst: Instituicao | null = null;
    if (ETAPAS.has('principal')) inst = await principal();
    if (inst && ETAPAS.has('reimportar')) await reimportar(inst);
    if (inst && ETAPAS.has('delta')) await delta(inst);
    if (ETAPAS.has('problemas')) await problemas();
    if (ETAPAS.has('grande')) await grande();
    if (ETAPAS.has('retomada')) await retomada();
    R.ambiente.bancos = await sql('postgres', `select datname, pg_size_pretty(pg_database_size(datname)) tamanho from pg_database where datname like $1 or datname like $2 order by 1`, [
      `%ensaio${SUFIXO}`,
      `tenant_db_%_${SUFIXO}`,
    ]);
  } catch (e) {
    R.falhas.push(`erro: ${(e as Error).stack ?? e}`);
    log(`ERRO: ${(e as Error).message}`);
  } finally {
    R.ambiente.cargaNoFim = loadavg();
    R.ambiente.rssNoFimMb = Math.round(lerKb(servidor.pid, 'VmRSS') / 1024);
    await servidor.parar();
    salvar();
    const dif = R.conferencias.filter((c) => !c.ok);
    const prob = R.problemas.filter((p) => !p.ok);
    log(`fim: ${R.conferencias.length} conferências (${dif.length} com diferença), ${R.problemas.length} linhas com problema posto (${prob.length} diferente do previsto), ${R.falhas.length} falhas`);
  }
}

void main();
