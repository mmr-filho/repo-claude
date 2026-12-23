import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { TenantPrisma } from '@omnisaude/database';
import { consultaDoCid, formatarCid, type FiltroCid, type ItemCid, type RespostaCid, type ResultadoCargaCid, type SituacaoTabelaCid } from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import type { RequestContext } from '../../core/context';
import { carregarUsuarios } from '../agenda/apresentacao';
import { readZip } from '../billing/zip';
import { erroAtendimento } from './travas';

/** Teto do arquivo da CID-10 (o CID10CSV.ZIP do DATASUS tem menos de 1 MB). */
export const LIMITE_CID_BYTES = 10 * 1024 * 1024;
const LIMITE_BUSCA = { padrao: 20, maximo: 50 } as const;
/** O nome do arquivo guardado na trilha (o que a tela mostra na situação da tabela). */
const TAMANHO_DO_NOME = 120;

/** Uma linha da tabela cid10, como a carga a grava. */
interface LinhaCid {
  code: string;
  description: string;
  shortDescription: string | null;
  category: boolean;
  sexRestriction: 'M' | 'F' | null;
}

/** As duas planilhas do CID10CSV.ZIP e as colunas que a carga lê (o resto do arquivo fica de fora). */
const PLANILHAS = {
  categorias: { arquivo: 'CID-10-CATEGORIAS.CSV', codigo: 'CAT', colunas: ['CAT', 'DESCRICAO', 'DESCRABREV'] },
  subcategorias: { arquivo: 'CID-10-SUBCATEGORIAS.CSV', codigo: 'SUBCAT', colunas: ['SUBCAT', 'RESTRSEXO', 'DESCRICAO', 'DESCRABREV'] },
} as const;

const invalida = (detalhe: string) => erroAtendimento('CARGA_CID_INVALIDA', `O arquivo não é a CID-10 do DATASUS: ${detalhe}`);

/**
 * Teto de quebras de linha de cada planilha, contado nos bytes antes de virar texto (o DATASUS tem menos de 15 mil
 * subcategorias). Sem ele, a planilha só de quebras de linha (16 MB compactam em 16 KB) viraria um vetor de 16 milhões
 * de linhas vazias: mais de 400 MB para recusar no fim, e o processo caía com os 100 MB do teto antigo do zip.
 */
const MAX_LINHAS_CID = 100_000;
/** Teto da soma dos tamanhos declarados no zip (o CID10CSV.ZIP do DATASUS descompacta em poucos MB). */
const MAX_ZIP_CID = 16 * 1024 * 1024;
/**
 * Teto de cada linha das planilhas, medido nos bytes junto com as quebras, antes de virar texto (a linha do DATASUS tem
 * menos de 300 caracteres). Sem ele, o campo entre aspas de quase 16 MB (16 KB compactados) era montado letra a letra
 * e derrubava o processo da API, de todas as instituições.
 */
const MAX_BYTES_LINHA_CID = 4096;

/**
 * Os campos de uma linha separada por ";" (com o campo entre aspas, se vier, e as aspas dobradas dentro dele): cada
 * campo é juntado uma vez só, dos pedaços da linha entre as aspas e os separadores.
 */
function campos(linha: string): string[] {
  if (!linha.includes('"')) return linha.split(';');
  const out: string[] = [];
  let pedacos: string[] = [];
  let de = 0;
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha.charCodeAt(i);
    if (aspas) {
      if (c !== 0x22) continue;
      pedacos.push(linha.slice(de, i));
      // As aspas dobradas ficam como uma: o próximo pedaço começa na segunda.
      if (linha.charCodeAt(i + 1) === 0x22) de = ++i;
      else {
        aspas = false;
        de = i + 1;
      }
    } else if (c === 0x22) {
      pedacos.push(linha.slice(de, i));
      aspas = true;
      de = i + 1;
    } else if (c === 0x3b) {
      pedacos.push(linha.slice(de, i));
      out.push(pedacos.join(''));
      pedacos = [];
      de = i + 1;
    }
  }
  pedacos.push(linha.slice(de));
  out.push(pedacos.join(''));
  return out;
}

/** A descrição abreviada sem o código que o DATASUS põe na frente ("A00.0 Colera dev..." vira "Colera dev..."). */
function abreviada(texto: string, codigo: string): string | null {
  let t = texto.replace(/\s+/g, ' ').trim();
  const [primeira, ...resto] = t.split(' ');
  if (primeira && (primeira.toUpperCase() === codigo || primeira.toUpperCase() === formatarCid(codigo))) t = resto.join(' ');
  return t ? t.slice(0, TAMANHO_DO_NOME) : null;
}

/**
 * Lê uma planilha do DATASUS (ISO-8859-1, separada por ";"): confere o cabeçalho pelas colunas que a carga usa e o
 * código de cada linha (categoria: letra e 2 números; subcategoria: letra e 3 números, sem o ponto).
 */
function lerPlanilha(dados: Buffer, qual: keyof typeof PLANILHAS): LinhaCid[] {
  const p = PLANILHAS[qual];
  let quebras = 0;
  for (let de = 0, i = dados.indexOf(0x0a); ; de = i + 1, i = dados.indexOf(0x0a, de)) {
    if ((i < 0 ? dados.length : i) - de > MAX_BYTES_LINHA_CID) {
      throw invalida(`a linha ${quebras + 1} de ${p.arquivo} passa de ${MAX_BYTES_LINHA_CID.toLocaleString('pt-BR')} caracteres`);
    }
    if (i < 0) break;
    if (++quebras > MAX_LINHAS_CID) throw invalida(`${p.arquivo} passa de ${MAX_LINHAS_CID.toLocaleString('pt-BR')} linhas`);
  }
  const linhas = dados.toString('latin1').replace(/^﻿/, '').split(/\r?\n/);
  const inicio = linhas.findIndex((l) => l.trim() !== '');
  if (inicio < 0) throw invalida(`${p.arquivo} está vazio`);
  const cabecalho = campos(linhas[inicio]!).map((c) => c.trim().toUpperCase());
  const indice = Object.fromEntries(p.colunas.map((c) => [c, cabecalho.indexOf(c)])) as Record<string, number>;
  const faltam = p.colunas.filter((c) => indice[c]! < 0);
  if (faltam.length) throw invalida(`${p.arquivo} sem a coluna ${faltam.join(', ')}`);
  const categoria = qual === 'categorias';
  const formato = categoria ? /^[A-Z]\d{2}$/ : /^[A-Z]\d{3}$/;
  const out: LinhaCid[] = [];
  for (let i = inicio + 1; i < linhas.length; i++) {
    const linha = linhas[i]!;
    if (!linha.trim()) continue;
    const f = campos(linha);
    const codigo = (f[indice[p.codigo]!] ?? '').replace(/[.\s]/g, '').toUpperCase();
    const descricao = (f[indice.DESCRICAO!] ?? '').replace(/\s+/g, ' ').trim();
    if (!formato.test(codigo)) throw invalida(`linha ${i + 1} de ${p.arquivo} com o código "${codigo.slice(0, 10)}"`);
    if (!descricao) throw invalida(`linha ${i + 1} de ${p.arquivo} sem a descrição`);
    const sexo = categoria ? '' : (f[indice.RESTRSEXO!] ?? '').trim().toUpperCase();
    if (sexo && sexo !== 'M' && sexo !== 'F') throw invalida(`linha ${i + 1} de ${p.arquivo} com a restrição de sexo "${sexo.slice(0, 5)}"`);
    out.push({
      code: codigo,
      description: descricao,
      shortDescription: abreviada(f[indice.DESCRABREV!] ?? '', codigo),
      category: categoria,
      sexRestriction: sexo === 'M' || sexo === 'F' ? sexo : null,
    });
  }
  if (!out.length) throw invalida(`${p.arquivo} sem códigos`);
  return out;
}

/**
 * As linhas da tabela a partir do zip: as duas planilhas (pelo nome, em qualquer pasta do zip). A categoria não tem a
 * restrição de sexo no arquivo do DATASUS: herda a das subcategorias quando todas têm a mesma (N40 a N51, só
 * masculino; O00 a O99, só feminino); a que não tem subcategoria fica sem restrição.
 */
export function lerCid10(zip: Buffer): LinhaCid[] {
  let entradas: { name: string; data: Buffer }[];
  try {
    entradas = readZip(zip, { maxTotal: MAX_ZIP_CID });
  } catch {
    throw invalida('o zip não abriu');
  }
  const achar = (nome: string) => entradas.find((e) => (e.name.split('/').pop() ?? '').toUpperCase() === nome);
  const cat = achar(PLANILHAS.categorias.arquivo);
  const sub = achar(PLANILHAS.subcategorias.arquivo);
  if (!cat || !sub) throw invalida(`faltam ${[!cat && PLANILHAS.categorias.arquivo, !sub && PLANILHAS.subcategorias.arquivo].filter(Boolean).join(' e ')}`);
  const categorias = lerPlanilha(cat.data, 'categorias');
  const subcategorias = lerPlanilha(sub.data, 'subcategorias');
  const sexos = new Map<string, Set<string | null>>();
  for (const s of subcategorias) {
    const c = s.code.slice(0, 3);
    if (!sexos.has(c)) sexos.set(c, new Set());
    sexos.get(c)!.add(s.sexRestriction);
  }
  for (const c of categorias) {
    const s = sexos.get(c.code);
    if (s?.size === 1) c.sexRestriction = [...s][0] as 'M' | 'F' | null;
  }
  // A última linha de um código repetido vale (o arquivo oficial não repete).
  return [...new Map([...categorias, ...subcategorias].map((l) => [l.code, l])).values()];
}

const mesma = (a: LinhaCid, b: LinhaCid) => a.description === b.description && a.shortDescription === b.shortDescription && a.category === b.category && a.sexRestriction === b.sexRestriction;

/** O nome do arquivo enviado, limpo, para a trilha (sem caminho nem caracteres de controle). */
export function nomeDoArquivo(nome: string | null | undefined): string | null {
  const n = (nome ?? '')
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, TAMANHO_DO_NOME);
  return n || null;
}

/**
 * A CID-10 do DATASUS (docs/ATENDIMENTO.md, decisão (g)): a busca por código ou pelas palavras, sem acento, pela coluna
 * gerada search_key (omni_chave_busca, a regra de chaveDeBusca), sem os códigos do outro sexo; a situação da tabela; e a
 * carga do CID10CSV.ZIP, que troca a tabela numa transação (só grava o que mudou: repetir o arquivo não muda nada).
 *
 * A trilha guarda só o hash do conteúdo: a carga grava o sha256 do arquivo e o nome dele no entity_id da entrada
 * `cid10.carregar` (`<sha256>` ou `<sha256>:<nome>`), de onde a situação os lê.
 */
@Injectable()
export class CidService {
  constructor(private readonly audit: AuditService) {}

  /** GET /atendimento/cid. */
  async buscar(ctx: RequestContext, f: FiltroCid): Promise<RespostaCid> {
    const [estado] = await ctx.db.$queryRaw<{ carregada: boolean }[]>`SELECT EXISTS (SELECT 1 FROM cid10) AS carregada`;
    const tabelaCarregada = !!estado?.carregada;
    const consulta = consultaDoCid(f.q ?? '');
    if (!tabelaCarregada || consulta.tipo === 'VAZIA') return { itens: [], tabelaCarregada };
    const limite = Math.min(Math.max(f.limite ?? LIMITE_BUSCA.padrao, 1), LIMITE_BUSCA.maximo);
    const onde =
      consulta.tipo === 'CODIGO'
        ? TenantPrisma.sql`code LIKE ${`${consulta.prefixo}%`}`
        : TenantPrisma.join(
            consulta.termos.map((t) => TenantPrisma.sql`(' ' || search_key) LIKE ${`% ${t}%`}`),
            ' AND ',
          );
    const sexo = f.sexo ? TenantPrisma.sql`AND (sex_restriction IS NULL OR sex_restriction = ${f.sexo})` : TenantPrisma.empty;
    const rows = await ctx.db.$queryRaw<{ code: string; description: string; category: boolean; sex_restriction: string | null }[]>`
      SELECT code, description, category, sex_restriction
        FROM cid10
       WHERE ${onde} ${sexo}
       ORDER BY code
       LIMIT ${limite}`;
    const itens: ItemCid[] = rows.map((r) => ({
      codigo: r.code,
      exibicao: formatarCid(r.code),
      descricao: r.description,
      categoria: r.category,
      sexo: r.sex_restriction === 'M' || r.sex_restriction === 'F' ? r.sex_restriction : null,
    }));
    return { itens, tabelaCarregada };
  }

  /** GET /atendimento/cid/situacao: as contagens e a última carga (da trilha cid10.carregar). */
  async situacao(ctx: RequestContext): Promise<SituacaoTabelaCid> {
    const [contagem, ultima] = await Promise.all([
      ctx.db.cid10.groupBy({ by: ['category'], _count: { _all: true } }),
      ctx.db.auditEntry.findFirst({ where: { entityType: 'Cid10', action: 'cid10.carregar' }, orderBy: { seq: 'desc' }, select: { at: true, userId: true, entityId: true } }),
    ]);
    const categorias = contagem.find((c) => c.category)?._count._all ?? 0;
    const subcategorias = contagem.find((c) => !c.category)?._count._all ?? 0;
    const usuarios = await carregarUsuarios(ctx.db, [ultima?.userId]);
    const id = ultima?.entityId ?? '';
    return {
      carregada: categorias + subcategorias > 0,
      categorias,
      subcategorias,
      carregadaEm: ultima?.at.toISOString() ?? null,
      carregadaPor: ultima?.userId ? (usuarios.get(ultima.userId) ?? { id: ultima.userId, nome: '' }) : null,
      arquivo: id.length > 65 ? id.slice(65) : null,
      sha256: /^[0-9a-f]{64}/.test(id) ? id.slice(0, 64) : null,
    };
  }

  /**
   * POST /atendimento/cid/carga: lê o zip, compara com a tabela e grava, numa transação, as novas e as alteradas
   * (upsert) e remove as que saíram. Duas cargas ao mesmo tempo se enfileiram (trava da carga).
   */
  async carga(ctx: RequestContext, zip: Buffer, arquivo: string | null): Promise<ResultadoCargaCid> {
    const sha256 = createHash('sha256').update(zip).digest('hex');
    const linhas = lerCid10(zip);
    const nome = nomeDoArquivo(arquivo);
    const categorias = linhas.filter((l) => l.category).length;
    const subcategorias = linhas.length - categorias;
    return ctx.db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('omnisaude_cid10_carga'))`;
        const atuais = new Map((await tx.cid10.findMany()).map((r) => [r.code, { ...r, sexRestriction: r.sexRestriction === 'M' || r.sexRestriction === 'F' ? r.sexRestriction : null } satisfies LinhaCid]));
        const novas = linhas.filter((l) => !atuais.has(l.code));
        const alteradas = linhas.filter((l) => atuais.has(l.code) && !mesma(atuais.get(l.code)!, l));
        const ficam = new Set(linhas.map((l) => l.code));
        const removidas = [...atuais.keys()].filter((c) => !ficam.has(c));
        if (removidas.length) await tx.$executeRaw`DELETE FROM cid10 WHERE code = ANY(${removidas}::varchar[])`;
        const gravar = [...novas, ...alteradas];
        for (let i = 0; i < gravar.length; i += 5000) {
          const parte = gravar.slice(i, i + 5000);
          await tx.$executeRaw`
            INSERT INTO cid10 (code, description, short_description, category, sex_restriction)
            SELECT * FROM unnest(${parte.map((l) => l.code)}::varchar[], ${parte.map((l) => l.description)}::text[], ${parte.map((l) => l.shortDescription)}::varchar[],
                                 ${parte.map((l) => l.category)}::boolean[], ${parte.map((l) => l.sexRestriction)}::char(1)[])
            ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description, short_description = EXCLUDED.short_description,
                                             category = EXCLUDED.category, sex_restriction = EXCLUDED.sex_restriction`;
        }
        const resultado: ResultadoCargaCid = { categorias, subcategorias, novas: novas.length, alteradas: alteradas.length, removidas: removidas.length, sha256 };
        await this.audit.record(ctx, tx, { action: 'cid10.carregar', entityType: 'Cid10', entityId: nome ? `${sha256}:${nome}` : sha256, payload: { ...resultado, arquivo: nome } });
        return resultado;
      },
      { timeout: 120_000, maxWait: 30_000 },
    );
  }
}
