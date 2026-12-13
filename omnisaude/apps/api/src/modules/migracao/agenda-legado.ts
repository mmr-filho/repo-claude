import { createHash } from 'node:crypto';
import {
  chaveDoValor,
  cnesProvisorio,
  isValidCnes,
  isValidCpf,
  MOTIVOS_RECUSA,
  PREFIXO_EXEMPLO,
  SEM_DATA_VALIDA,
  type CampoDePara,
  type DeParaValores,
  type MotivoAviso,
  type MotivoRecusa,
  type RecusaMigracao,
} from '@omnisaude/shared';
import { canonicalJson, type TenantPrisma } from '@omnisaude/database';
import type { ItemDeAuditoria } from './entidades';
import { lerDataDoLegado, type Categoria } from './pessoas';
import { uuidv7 } from './pessoas-banco';
import { recusa } from './processamento';

/**
 * A leitura comum das agendas, das cotas do dia e dos agendamentos do legado (docs/AGENDA.md, seção 12): os valores
 * (data, hora, número, sim ou não), o de-para dos valores escolhido na prévia, as unidades (pelo código do sistema
 * anterior ou pelo CNES, e a externa criada para a solicitante que não existe), os vínculos (legacy_links) e o acerto
 * das sequências dos códigos.
 */

type Db = TenantPrisma.TransactionClient;

/** Entidades dos vínculos que só a importação da agenda grava (o vínculo da unidade criada e o do profissional). */
export const ENTIDADE_UNIDADE = 'UNIDADE';
export const ENTIDADE_PROFISSIONAL = 'PROFISSIONAL';

/** Até onde o texto livre do legado entra (observação, motivo do cancelamento). */
export const MAX_TEXTO = 500;

/** Pendência de uma linha (o motivo, o campo e o valor curto). */
export interface PendenciaDaLinha<M extends string> {
  motivo: M;
  campo: string | null;
  valor?: string | null;
  /** Mensagem própria (a do motivo com o detalhe). */
  mensagem?: string;
}

export const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
const espacos = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Valor curto para a lista de pendências (nunca o documento). */
export const valorCurto = (v: string) => (v.length > 60 ? `${v.slice(0, 57)}...` : v);

/** Só os dígitos depois de tirar a máscara (ponto, traço, barra, espaço); null se sobrar outro sinal. */
export function digitos(v: string): string | null {
  const s = v.replace(/[\s.\-/()]/g, '');
  return /^\d*$/.test(s) ? s : null;
}

/** O código do legado da linha (a chave): vazio, longo ou o da linha de exemplo do modelo viram recusa. */
export function codigoDaLinha(texto: string | undefined): { codigo: string | null; motivo: MotivoRecusa | null } {
  const codigo = espacos(texto ?? '');
  if (!codigo) return { codigo: null, motivo: 'SEM_CODIGO' };
  if (codigo.length > 40) return { codigo: codigo.slice(0, 40), motivo: 'CODIGO_LONGO' };
  if (codigo.toUpperCase().startsWith(PREFIXO_EXEMPLO)) return { codigo, motivo: 'LINHA_EXEMPLO' };
  return { codigo, motivo: null };
}

/** Recusa com a mensagem própria (a do motivo, com o detalhe). */
export function recusaDaLinha(linha: number, codigo: string | null, p: PendenciaDaLinha<MotivoRecusa>): RecusaMigracao {
  const r = recusa(linha, codigo, p.motivo, p.campo, p.valor);
  if (p.mensagem) r.mensagem = p.mensagem;
  return r;
}

export type AvisoDaLinha = PendenciaDaLinha<MotivoAviso>;

/** Data do legado (dd/mm/aaaa, aaaa-mm-dd, a célula de data da planilha) → AAAA-MM-DD. */
export function lerData(texto: string, planilha: boolean): string | null {
  return lerDataDoLegado(texto, planilha);
}

/**
 * Hora do legado → "HH:MM": 7:00, 07:00, 07:00:00, 0700, 7h, 7h30 e, na planilha, a fração do dia da célula de hora
 * (0,291666… = 07:00). "24:00" só com `fimDoDia`.
 */
export function lerHora(texto: string, planilha: boolean, fimDoDia = false): string | null {
  const t = texto.trim().toLowerCase();
  if (!t) return null;
  let h: number;
  let m: number;
  let x: RegExpExecArray | null;
  if ((x = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(t))) [h, m] = [Number(x[1]), Number(x[2])];
  else if ((x = /^(\d{1,2})h(\d{2})?(?:min)?$/.exec(t))) [h, m] = [Number(x[1]), Number(x[2] ?? 0)];
  else if ((x = /^(\d{2})(\d{2})$/.exec(t))) [h, m] = [Number(x[1]), Number(x[2])];
  else if (planilha && (x = /^(0?[.,]\d+|1(?:[.,]0+)?)$/.exec(t))) {
    const minutos = Math.round(Number(t.replace(',', '.')) * 24 * 60);
    [h, m] = [Math.floor(minutos / 60), minutos % 60];
  } else return null;
  if (h === 24 && m === 0) return fimDoDia ? '24:00' : null;
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Data com hora opcional ("20/01/2026 09:15", "2026-01-20T09:15", a célula de data) → a data e a hora (ou null). */
export function lerDataHora(texto: string, planilha: boolean): { data: string; hora: string | null } | null {
  const t = texto.trim();
  if (!t) return null;
  const x = /^(.*?)[T ]+(\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:Z|[+-]\d{2}:?\d{2})?$/.exec(t);
  if (x) {
    const data = lerData(x[1]!, planilha);
    const hora = lerHora(x[2]!, false);
    return data && hora ? { data, hora } : null;
  }
  if (planilha && /^\d{1,7}[.,]\d+$/.test(t)) {
    const n = Number(t.replace(',', '.'));
    const data = lerData(String(Math.floor(n)), true);
    const minutos = Math.round((n - Math.floor(n)) * 24 * 60);
    return data ? { data, hora: minutos >= 24 * 60 ? '23:59' : `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}` } : null;
  }
  const data = lerData(t, planilha);
  return data ? { data, hora: null } : null;
}

/** Número inteiro (sem casas: "12", "12.0" da planilha); null para o resto. */
export function lerInteiro(texto: string): number | null {
  const t = texto.trim().replace(/[.,]0+$/, '');
  return /^\d{1,9}$/.test(t) ? Number(t) : null;
}

const SIM = new Set(['S', 'SIM', '1', 'X', 'VERDADEIRO', 'TRUE', 'Y', 'YES']);
const NAO = new Set(['N', 'NAO', '0', 'FALSO', 'FALSE', 'NO']);

/** Sim ou não; null para o resto (vazio é não). */
export function lerSimNao(texto: string): boolean | null {
  const s = semAcento(texto);
  if (!s || NAO.has(s)) return false;
  if (SIM.has(s)) return true;
  return null;
}

/** CPF com 11 dígitos válidos (com ou sem máscara; os 9 ou 10 dígitos que a planilha comeu ganham os zeros). */
export function lerCpf(texto: string): string | null {
  let d = digitos(texto.trim());
  if (!d) return null;
  if (d.length >= 9 && d.length < 11) d = d.padStart(11, '0');
  return d.length === 11 && isValidCpf(d) ? d : null;
}

/** Texto livre com espaços simples e cortado no tamanho do campo (null: vazio). */
export function lerTexto(texto: string | undefined, max: number): { valor: string | null; cortado: boolean } {
  const t = espacos(texto ?? '');
  if (!t) return { valor: null, cortado: false };
  return t.length > max ? { valor: t.slice(0, max), cortado: true } : { valor: t, cortado: false };
}

/** SHA-256 do registro normalizado (chaves em ordem): igual, nada mudou no legado desde a última importação. */
export function hashDe(registro: unknown): string {
  return createHash('sha256').update(canonicalJson(registro), 'utf8').digest('hex');
}

// ─── De-para dos valores ──────────────────────────────────────────────────────

/** Um campo com de-para: as opções do OmniSaúde e o reconhecimento automático do valor inequívoco. */
export interface DefinicaoDePara {
  campo: string;
  rotulo: string;
  opcoes: { codigo: string; rotulo: string }[];
  /** O código do valor reconhecido sozinho (o nome inequívoco); null: a pessoa escolhe na prévia. */
  automatico(chave: string): string | null;
  /** O código do valor vazio (a coluna opcional sem valor), quando há um padrão; sem ele, o vazio também se escolhe. */
  padraoDoVazio?: string;
}

/**
 * O de-para da passada: cada valor do arquivo (pela chave sem acento nem caixa) vira o código escolhido na prévia (ou
 * guardado da instituição) ou o reconhecido sozinho; sem nenhum, a linha é recusada (VALOR_SEM_DE_PARA). Conta as
 * linhas de cada valor para a tela do de-para.
 */
export class DeParaDoArquivo {
  private readonly vistos = new Map<string, Map<string, { exemplo: string; linhas: number }>>();
  private readonly defs: Map<string, DefinicaoDePara>;

  constructor(
    defs: readonly DefinicaoDePara[],
    private readonly escolhido: DeParaValores,
  ) {
    this.defs = new Map(defs.map((d) => [d.campo, d]));
  }

  /** O código do valor (null: sem de-para). O valor vazio tem a chave "" e precisa de escolha. */
  resolver(campo: string, texto: string): string | null {
    const def = this.defs.get(campo);
    if (!def) return null;
    const chave = chaveDoValor(texto);
    const valores = this.vistos.get(campo) ?? new Map<string, { exemplo: string; linhas: number }>();
    this.vistos.set(campo, valores);
    const v = valores.get(chave);
    if (v) v.linhas++;
    else valores.set(chave, { exemplo: espacos(texto).slice(0, 60), linhas: 1 });
    return this.codigo(def, chave);
  }

  private codigo(def: DefinicaoDePara, chave: string): string | null {
    const escolha = this.escolhido[def.campo];
    if (escolha && Object.hasOwn(escolha, chave)) {
      const c = escolha[chave];
      // A escolha que não é mais uma opção (o tipo de vaga desativado) vale como sem escolha.
      if (c === null || def.opcoes.some((o) => o.codigo === c)) return c ?? null;
    }
    return chave ? def.automatico(chave) : (def.padraoDoVazio ?? null);
  }

  /** O de-para de cada campo com os valores que o arquivo trouxe (para a prévia), do mais frequente ao menos. */
  resumo(): CampoDePara[] {
    return [...this.defs.values()]
      .filter((d) => this.vistos.get(d.campo)?.size)
      .map((d) => ({
        campo: d.campo,
        rotulo: d.rotulo,
        opcoes: d.opcoes,
        valores: [...this.vistos.get(d.campo)!.entries()]
          .map(([chave, v]) => {
            const escolha = this.escolhido[d.campo];
            const escolhido = !!escolha && Object.hasOwn(escolha, chave);
            const codigo = this.codigo(d, chave);
            return { chave, exemplo: v.exemplo || '(vazio)', linhas: v.linhas, codigo, automatico: !escolhido && codigo !== null };
          })
          .sort((a, b) => b.linhas - a.linhas || a.chave.localeCompare(b.chave)),
      }));
  }
}

/** Junta o de-para guardado da instituição com o escolhido agora (o de agora vale). */
export function juntarDePara(guardado: DeParaValores | null | undefined, agora: DeParaValores | null | undefined): DeParaValores {
  const r: DeParaValores = {};
  for (const fonte of [guardado ?? {}, agora ?? {}]) for (const [campo, valores] of Object.entries(fonte)) r[campo] = { ...(r[campo] ?? {}), ...valores };
  return r;
}

// ─── Unidades ─────────────────────────────────────────────────────────────────

/** A unidade como a importação a usa. */
export interface UnidadeLida {
  id: string;
  cnes: string;
  nome: string;
  externa: boolean;
  ativa: boolean;
  codigoLegado: string | null;
}

/** A referência de uma unidade numa linha: o código do sistema anterior e o CNES (de outra coluna ou o próprio valor). */
export interface RefDeUnidade {
  /** Chave da referência na passada (código e CNES). */
  chave: string;
  codigo: string | null;
  cnes: string | null;
  nome: string | null;
}

/** A referência da unidade: o valor (código do legado, ou o CNES quando tem 7 dígitos válidos) e o CNES da outra coluna. */
export function refDeUnidade(valor: string, cnesColuna?: string, nome?: string | null): RefDeUnidade | null {
  const v = espacos(valor);
  const c = (cnesColuna ?? '').replace(/\D/g, '');
  const cnes = c.length === 7 && isValidCnes(c) ? c : null;
  if (!v && !cnes) return null;
  const codigo = v ? v.slice(0, 40) : null;
  const cnesDoValor = codigo && /^\d{7}$/.test(codigo) && isValidCnes(codigo) ? codigo : null;
  const n = nome ? espacos(nome).slice(0, 150) || null : null;
  return { chave: `${codigo ?? ''}|${cnes ?? cnesDoValor ?? ''}`, codigo, cnes: cnes ?? cnesDoValor, nome: n };
}

/** As unidades do banco que as referências podem ser: pelo código do legado (do sistema) e pelo CNES. */
export class UnidadesDoLegado {
  private readonly porCodigo = new Map<string, UnidadeLida>();
  private readonly porCnes = new Map<string, UnidadeLida>();

  static async carregar(db: Db, sistema: string, refs: readonly (RefDeUnidade | null)[]): Promise<UnidadesDoLegado> {
    const u = new UnidadesDoLegado();
    const codigos = [...new Set(refs.flatMap((r) => (r?.codigo ? [r.codigo] : [])))];
    const cnes = [...new Set(refs.flatMap((r) => [r?.cnes, r?.codigo && /^\d{7}$/.test(r.codigo) ? r.codigo : null]).filter((x): x is string => !!x))];
    if (!codigos.length && !cnes.length) return u;
    const rows = await db.unit.findMany({
      where: { OR: [...(codigos.length ? [{ legacySource: sistema, legacyCode: { in: codigos } }] : []), ...(cnes.length ? [{ cnes: { in: cnes } }] : [])] },
      select: { id: true, cnes: true, name: true, external: true, active: true, legacySource: true, legacyCode: true },
    });
    for (const r of rows) {
      const l: UnidadeLida = { id: r.id, cnes: r.cnes, nome: r.name, externa: r.external, ativa: r.active, codigoLegado: r.legacySource === sistema ? r.legacyCode : null };
      if (l.codigoLegado) u.porCodigo.set(l.codigoLegado, l);
      u.porCnes.set(r.cnes, l);
    }
    return u;
  }

  /** A unidade da referência: pelo código do legado; senão, pelo CNES (da coluna ou o próprio valor de 7 dígitos). */
  achar(ref: RefDeUnidade | null): UnidadeLida | null {
    if (!ref) return null;
    return (ref.codigo ? this.porCodigo.get(ref.codigo) : undefined) ?? (ref.cnes ? this.porCnes.get(ref.cnes) : undefined) ?? (ref.codigo ? this.porCnes.get(ref.codigo) : undefined) ?? null;
  }

  /** Guarda a unidade criada ou marcada no lote (a próxima linha com a mesma referência a acha). */
  lembrar(ref: RefDeUnidade, u: UnidadeLida) {
    if (ref.codigo) this.porCodigo.set(ref.codigo, u);
    this.porCnes.set(u.cnes, u);
  }
}

/** Nome da unidade externa criada sem o nome no arquivo. */
export const nomeProvisorio = (ref: RefDeUnidade) => `Unidade ${ref.codigo ?? ref.cnes} do sistema anterior`;

/**
 * Cria a unidade solicitante externa da referência que não existe (CNES válido e livre, ou o provisório X + 6 dígitos),
 * com o código do legado e o vínculo UNIDADE (origem CRIADO). Devolve a unidade criada.
 */
export async function criarUnidadeExterna(tx: Db, a: { sistema: string; importacao: string; ref: RefDeUnidade; ibge: string; agora: Date }): Promise<UnidadeLida> {
  let cnes = a.ref.cnes && !(await tx.unit.findUnique({ where: { cnes: a.ref.cnes }, select: { id: true } })) ? a.ref.cnes : null;
  if (!cnes) {
    const [seq] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('units_provisional_cnes_seq') AS n`;
    cnes = cnesProvisorio(Number(seq!.n));
  }
  const codigo = a.ref.codigo ?? cnes;
  const livre = !(await tx.unit.findFirst({ where: { legacySource: a.sistema, legacyCode: codigo }, select: { id: true } }));
  const u = await tx.unit.create({
    data: { name: a.ref.nome ?? nomeProvisorio(a.ref), cnes, type: 'UBS', ibgeCode: a.ibge, external: true, source: 'MANUAL', ...(livre ? { legacySource: a.sistema, legacyCode: codigo } : {}) },
    select: { id: true, cnes: true, name: true },
  });
  await gravarVinculos(tx, ENTIDADE_UNIDADE, a.sistema, a.importacao, a.agora, [
    { codigo, alvo: u.id, hash: hashDe({ codigo, cnes: a.ref.cnes, nome: a.ref.nome }), dados: { nome: u.name, cnes: u.cnes }, origem: 'CRIADO' },
  ]);
  return { id: u.id, cnes: u.cnes, nome: u.name, externa: true, ativa: true, codigoLegado: livre ? codigo : null };
}

/** A chave da unidade externa a criar (a mesma referência em duas linhas cria uma unidade só). */
export const chaveDeCriacao = (ref: RefDeUnidade) => (ref.codigo ?? ref.cnes)!;

/**
 * As unidades externas das referências que não existiam (`novo:` + a chave de cada uma): a que alguém já criou é usada,
 * a que falta é criada (criarUnidadeExterna). Devolve `novo:<chave>` → id e o que vai para a trilha.
 */
export async function criarUnidadesExternas(
  tx: Db,
  a: { sistema: string; importacao: string; refs: ReadonlyMap<string, RefDeUnidade>; ibge: () => Promise<string>; agora: Date },
): Promise<{ ids: Map<string, string>; auditoria: ItemDeAuditoria[] }> {
  const ids = new Map<string, string>();
  const auditoria: ItemDeAuditoria[] = [];
  if (!a.refs.size) return { ids, auditoria };
  const existentes = await UnidadesDoLegado.carregar(tx, a.sistema, [...a.refs.values()]);
  const ibge = await a.ibge();
  for (const [k, ref] of a.refs) {
    const ja = existentes.achar(ref);
    const u = ja ?? (await criarUnidadeExterna(tx, { sistema: a.sistema, importacao: a.importacao, ref, ibge, agora: a.agora }));
    existentes.lembrar(ref, u);
    ids.set(`novo:${k}`, u.id);
    if (!ja) auditoria.push({ action: 'migracao.unidade.criar', entityType: 'Unit', entityId: u.id, payload: { importacao: a.importacao, codigo: ref.codigo, cnes: u.cnes, externa: true } });
  }
  return { ids, auditoria };
}

/** Grava o código do legado na unidade achada pelo CNES (a próxima importação a acha pelo código), se ele estiver livre. */
export async function marcarCodigoNaUnidade(tx: Db, sistema: string, u: UnidadeLida, codigo: string): Promise<boolean> {
  if (u.codigoLegado || codigo === u.cnes) return false;
  const usado = await tx.unit.findFirst({ where: { legacySource: sistema, legacyCode: codigo }, select: { id: true } });
  if (usado) return false;
  const { count } = await tx.unit.updateMany({ where: { id: u.id, legacyCode: null }, data: { legacySource: sistema, legacyCode: codigo } });
  if (count) u.codigoLegado = codigo;
  return count > 0;
}

/** "Unidade:vagas; Unidade:vagas" (também com vírgula entre os itens) → as referências e as vagas. */
export function lerListaDeUnidades(texto: string): { itens: { ref: RefDeUnidade; vagas: number }[]; erro: boolean } {
  const t = texto.trim();
  if (!t) return { itens: [], erro: false };
  const itens: { ref: RefDeUnidade; vagas: number }[] = [];
  for (const parte of t.split(/[;,|]/)) {
    const p = parte.trim();
    if (!p) continue;
    const x = /^(.+?)\s*[:=]\s*(\d{1,4})$/.exec(p);
    const ref = x ? refDeUnidade(x[1]!) : null;
    if (!x || !ref) return { itens: [], erro: true };
    itens.push({ ref, vagas: Number(x[2]) });
  }
  return { itens, erro: false };
}

// ─── Vínculos ─────────────────────────────────────────────────────────────────

export interface VinculoGravado {
  id: string;
  codigo: string;
  alvo: string;
  hash: string;
  dados: Record<string, unknown>;
}

/** Os vínculos (legacy_links) dos códigos de uma entidade e sistema. */
export async function lerVinculos(db: Db, entidade: string, sistema: string, codigos: readonly string[]): Promise<Map<string, VinculoGravado>> {
  const unicos = [...new Set(codigos)];
  if (!unicos.length) return new Map();
  const rows = await db.legacyLink.findMany({ where: { entity: entidade, source: sistema, legacyCode: { in: unicos } }, select: { id: true, legacyCode: true, targetId: true, contentHash: true, data: true } });
  return new Map(rows.map((r) => [r.legacyCode, { id: r.id, codigo: r.legacyCode, alvo: r.targetId, hash: r.contentHash, dados: (r.data ?? {}) as Record<string, unknown> }]));
}

/** Grava (ou atualiza) os vínculos: o destino, o hash do registro, os dados e a importação. */
export async function gravarVinculos(
  tx: Db,
  entidade: string,
  sistema: string,
  importacao: string,
  agora: Date,
  vinculos: readonly { codigo: string; alvo: string; hash: string; dados: Record<string, unknown>; origem: 'CRIADO' | 'EXISTENTE' }[],
): Promise<void> {
  const vistos = new Set<string>();
  const linhas = vinculos.filter((v) => !vistos.has(v.codigo) && !!vistos.add(v.codigo)).map((v) => ({ id: uuidv7(), legacy_code: v.codigo, target_id: v.alvo, content_hash: v.hash, data: v.dados, origin: v.origem }));
  for (let i = 0; i < linhas.length; i += 500) {
    const parte = linhas.slice(i, i + 500);
    await tx.$executeRaw`
      INSERT INTO legacy_links (id, entity, source, legacy_code, target_id, content_hash, data, origin, duplicate_of, first_import_id, last_import_id, created_at, updated_at)
      SELECT x.id::uuid, ${entidade}, ${sistema}, x.legacy_code, x.target_id::uuid, x.content_hash, x.data, x.origin, NULL,
        ${importacao}::uuid, ${importacao}::uuid, ${agora.toISOString()}::timestamptz AT TIME ZONE 'UTC', ${agora.toISOString()}::timestamptz AT TIME ZONE 'UTC'
      FROM jsonb_to_recordset(${JSON.stringify(parte)}::jsonb) AS x(id text, legacy_code text, target_id text, content_hash text, data jsonb, origin text)
      ON CONFLICT (entity, source, legacy_code) DO UPDATE SET target_id = EXCLUDED.target_id, content_hash = EXCLUDED.content_hash, data = EXCLUDED.data,
        last_import_id = EXCLUDED.last_import_id, updated_at = EXCLUDED.updated_at`;
  }
}

/** Marca os vínculos que vieram iguais com esta importação (a conferência conta os da importação mais recente). */
export async function tocarVinculos(tx: Db, ids: readonly string[], importacao: string, agora: Date): Promise<void> {
  for (let i = 0; i < ids.length; i += 1000) {
    await tx.legacyLink.updateMany({ where: { id: { in: ids.slice(i, i + 1000) } }, data: { lastImportId: importacao, updatedAt: agora } });
  }
}

// ─── Códigos e sequências ─────────────────────────────────────────────────────

/** As tabelas cujo código de exibição pode ser o código numérico do legado (agendas, agendamentos e atendimentos). */
export type TabelaComCodigo = 'schedules' | 'appointments' | 'encounters';

/** O código do legado que serve de código de exibição (o número inteiro positivo que cabe no int). */
export function codigoNumerico(codigo: string): number | null {
  return /^\d{1,9}$/.test(codigo) && Number(codigo) > 0 ? Number(codigo) : null;
}

/**
 * Acerta a sequência dos códigos na transação do lote: o próximo código dado pelo sistema fica depois do maior gravado e
 * de `minimo` (o maior código do legado que o lote vai gravar à mão), sem voltar atrás. Antes do INSERT, o código dado
 * pelo sistema a outra linha do mesmo lote não esbarra num do legado; depois, o próximo não esbarra num importado (o
 * nextval não sabe dos códigos gravados à mão; docs/AGENDA.md, seção 12).
 */
export async function acertarSequencia(tx: Db, tabela: TabelaComCodigo, minimo = 0): Promise<void> {
  if (tabela === 'schedules')
    await tx.$executeRaw`SELECT setval('schedules_code_seq', GREATEST(${minimo}::int + 1, COALESCE((SELECT max(code) FROM schedules), 0) + 1,
      (SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM schedules_code_seq)), false)`;
  else if (tabela === 'appointments')
    await tx.$executeRaw`SELECT setval('appointments_code_seq', GREATEST(${minimo}::int + 1, COALESCE((SELECT max(code) FROM appointments), 0) + 1,
      (SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM appointments_code_seq)), false)`;
  else
    await tx.$executeRaw`SELECT setval('encounters_code_seq', GREATEST(${minimo}::int + 1, COALESCE((SELECT max(code) FROM encounters), 0) + 1,
      (SELECT CASE WHEN is_called THEN last_value + 1 ELSE last_value END FROM encounters_code_seq)), false)`;
}

/** Os códigos (dos pedidos) que já estão em uso na tabela. */
export async function codigosEmUso(db: Db, tabela: TabelaComCodigo, codigos: readonly number[]): Promise<Set<number>> {
  if (!codigos.length) return new Set();
  const where = { code: { in: [...codigos] } };
  const rows =
    tabela === 'schedules'
      ? await db.schedule.findMany({ where, select: { code: true } })
      : tabela === 'appointments'
        ? await db.appointment.findMany({ where, select: { code: true } })
        : await db.encounter.findMany({ where, select: { code: true } });
  return new Set(rows.map((r) => r.code));
}

/** Mensagem do motivo com um detalhe ("Grade inválida: ..."). */
export const comDetalhe = (motivo: MotivoRecusa, detalhe: string) => `${MOTIVOS_RECUSA[motivo]}: ${detalhe}`;

// ─── Categorias da conferência ────────────────────────────────────────────────

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** A categoria do mês de uma data (AAAA-MM, "mar/2026"); sem data válida, a sua. */
export function categoriaDoMes(data: string | null): Categoria {
  if (!data) return { chave: SEM_DATA_VALIDA, rotulo: 'Sem data válida' };
  const mes = data.slice(0, 7);
  return { chave: mes, rotulo: rotuloDoMes(mes) };
}

/** "2026-03" → "mar/2026". */
export function rotuloDoMes(mes: string): string {
  const [a, m] = mes.split('-');
  return `${MESES[Number(m) - 1] ?? m}/${a}`;
}

/** A categoria da unidade (pelo id, com o nome); sem unidade, a da agenda não importada. */
export function categoriaDaUnidade(u: { id: string; nome: string } | null | undefined, semUnidade: Categoria = { chave: 'SEM_AGENDA', rotulo: 'Agenda não importada' }): Categoria {
  return u ? { chave: u.id, rotulo: u.nome } : semUnidade;
}

// ─── O que a passada lê do banco antes (preparar) ─────────────────────────────

/** Um tipo de vaga do catálogo (as opções do de-para do tipo). */
export interface TipoDeVaga {
  codigo: string;
  rotulo: string;
  ativo: boolean;
}

export async function lerTiposDeVaga(db: Db): Promise<TipoDeVaga[]> {
  const rows = await db.slotType.findMany({ orderBy: [{ sortOrder: 'asc' }, { label: 'asc' }], select: { code: true, label: true, active: true } });
  return rows.map((r) => ({ codigo: r.code, rotulo: r.label, ativo: r.active }));
}

/** O de-para do tipo de vaga: as opções são os tipos ativos; o código ou o nome do tipo é reconhecido sozinho. */
export function deParaDoTipo(campo: string, rotulo: string, tipos: readonly TipoDeVaga[], padraoDoVazio?: string): DefinicaoDePara {
  const ativos = tipos.filter((t) => t.ativo);
  const porChave = new Map<string, string>();
  for (const t of ativos) for (const k of [t.codigo, t.codigo.replace(/_/g, ' '), t.rotulo]) porChave.set(chaveDoValor(k), t.codigo);
  return { campo, rotulo, opcoes: ativos.map((t) => ({ codigo: t.codigo, rotulo: t.rotulo })), automatico: (k) => porChave.get(k) ?? null, ...(padraoDoVazio ? { padraoDoVazio } : {}) };
}

/** Uma unidade como as categorias da conferência a mostram. */
export interface UnidadeResumida {
  id: string;
  nome: string;
}

/** As unidades pelo código do legado (do sistema) e pelo CNES: a categoria da unidade da linha na passada. */
export interface MapaDeUnidades {
  porCodigo: Map<string, UnidadeResumida>;
  porCnes: Map<string, UnidadeResumida>;
}

export async function lerMapaDeUnidades(db: Db, sistema: string): Promise<MapaDeUnidades> {
  const rows = await db.unit.findMany({ select: { id: true, name: true, cnes: true, legacySource: true, legacyCode: true } });
  const m: MapaDeUnidades = { porCodigo: new Map(), porCnes: new Map() };
  for (const r of rows) {
    const u = { id: r.id, nome: r.name };
    if (r.legacySource === sistema && r.legacyCode) m.porCodigo.set(r.legacyCode, u);
    m.porCnes.set(r.cnes, u);
  }
  return m;
}

/** A unidade da referência no mapa (o código do legado; senão, o CNES). */
export function unidadeDoMapa(m: MapaDeUnidades, ref: RefDeUnidade | null): UnidadeResumida | null {
  if (!ref) return null;
  return (ref.codigo ? m.porCodigo.get(ref.codigo) : undefined) ?? (ref.cnes ? m.porCnes.get(ref.cnes) : undefined) ?? (ref.codigo ? m.porCnes.get(ref.codigo) : undefined) ?? null;
}

/** A unidade realizadora de cada agenda importada do sistema (pelo código da agenda no legado). */
export async function lerUnidadesDasAgendas(db: Db, sistema: string): Promise<Map<string, UnidadeResumida>> {
  const rows = await db.$queryRaw<{ codigo: string; id: string; nome: string }[]>`
    SELECT l.legacy_code AS codigo, u.id::text AS id, u.name AS nome
      FROM legacy_links l JOIN schedules s ON s.id = l.target_id JOIN units u ON u.id = s.unit_id
     WHERE l.entity = 'AGENDAS' AND l.source = ${sistema}`;
  return new Map(rows.map((r) => [r.codigo, { id: r.id, nome: r.nome }]));
}
