import { randomBytes } from 'node:crypto';
import { fromZonedParts, MOTIVOS_RECUSA, personNameKey, type CriterioIdentidade, type MotivoAviso, type PessoaCitada, type RecusaMigracao } from '@omnisaude/shared';
import { TenantPrisma } from '@omnisaude/database';
import { cancelarPorObito } from '../agenda/eventos';
import { suspenderMensagensDeFalecidos } from '../integrations/mensagens-falecido';
import { recusa, type Acumulador, type LinhaDuplicada, type LinhaValida } from './processamento';
import {
  camposAlterados,
  camposParaCompletar,
  categoriasDaPessoa,
  dadosDoCadastro,
  exibirValor,
  linhaDoInsert,
  ROTULO_CAMPO,
  SELECT_PACIENTE,
  valorDoPaciente,
  type PacienteLido,
  type Pendencia,
  type Pessoa,
  type QuemImporta,
} from './pessoas';

/**
 * Pessoas do legado contra o banco do OmniSaúde, um lote por vez: na prévia só lê; na aplicação, a mesma resolução roda
 * dentro da transação do lote e grava. A ordem da identidade:
 * 1. o vínculo próprio do código (CRIADO ou EXISTENTE, importado antes): o mesmo hash é IGUAL; outro hash é ALTERADO,
 *    com só os campos que mudaram no legado desde a última importação (o que foi mudado no OmniSaúde e não mudou no
 *    legado fica). O vínculo DUPLICADO (a linha que repetiu outra pessoa) não decide nada no cadastro da pessoa: a linha
 *    passa pela identidade como as sem vínculo e continua duplicada enquanto tiver o nome e o nascimento do cadastro;
 * 2. sem vínculo próprio, o cadastro que já existe (VINCULADO): pelo código do sistema anterior digitado no cadastro
 *    (também no cadastro unificado, seguindo até o que ficou), pelo CPF ou CNS (com o mesmo nome ou nascimento; com os
 *    dois diferentes é de outra pessoa e a linha é recusada) ou pelo nome com nascimento e mãe. O vinculado só ganha os
 *    campos vazios; já tomado por outro código, a linha é duplicada;
 * 3. senão, NOVO (mesmo nome e nascimento sem a mãe para confirmar vira possível duplicidade, para a unificação).
 * O cadastro unificado sai da busca, e o vínculo que apontava para ele segue até o cadastro que ficou.
 */

export const ENTIDADE_PESSOAS = 'PESSOAS';

type Db = TenantPrisma.TransactionClient;

export interface VinculoLido {
  id: string;
  legacyCode: string;
  targetId: string;
  contentHash: string;
  data: Pessoa;
  origin: string;
  duplicateOf: string | null;
}

export type Decisao =
  | { tipo: 'NOVO'; v: LinhaValida; parecida: PessoaCitada | null }
  | { tipo: 'IGUAL'; v: LinhaValida; vinculo: VinculoLido; destino: string; atualizarVinculo: boolean }
  | { tipo: 'ALTERADO'; v: LinhaValida; vinculo: VinculoLido; paciente: PacienteLido; campos: string[] }
  | { tipo: 'VINCULADO'; v: LinhaValida; criterio: CriterioIdentidade; paciente: PacienteLido; campos: string[]; avisos: Pendencia<MotivoAviso>[]; definirCodigo: boolean }
  | { tipo: 'DUPLICADO_BASE'; v: LinhaValida; criterio: CriterioIdentidade; paciente: PacienteLido; codigoOriginal: string }
  | { tipo: 'RECUSADO'; v: LinhaValida; recusa: RecusaMigracao };

/** UUID versão 7 (tempo + aleatório), o formato que o Prisma gera para o id. */
export function uuidv7(): string {
  const b = randomBytes(16);
  const ms = Date.now();
  b[0] = Math.floor(ms / 2 ** 40) & 0xff;
  b[1] = Math.floor(ms / 2 ** 32) & 0xff;
  b[2] = Math.floor(ms / 2 ** 24) & 0xff;
  b[3] = Math.floor(ms / 2 ** 16) & 0xff;
  b[4] = Math.floor(ms / 2 ** 8) & 0xff;
  b[5] = ms & 0xff;
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const citar = (p: { id: string; name: string; socialName?: string | null; birthDate: Date }): PessoaCitada => ({ id: p.id, nome: p.socialName ?? p.name, nascimento: p.birthDate.toISOString().slice(0, 10) });
const fmt = (iso: string) => iso.split('-').reverse().join('/');

/** Cadastros pelos ids, seguindo as unificações até o cadastro que ficou (id pedido → cadastro final, ou ausente). */
export async function seguirUnificacoes(db: Db, ids: string[]): Promise<Map<string, PacienteLido>> {
  const final = new Map<string, PacienteLido>();
  let pendentes = new Map<string, string[]>([...new Set(ids)].map((id) => [id, [id]]));
  for (let salto = 0; salto < 20 && pendentes.size; salto++) {
    const rows = (await db.patient.findMany({ where: { id: { in: [...pendentes.keys()] } }, select: SELECT_PACIENTE })) as PacienteLido[];
    const proximos = new Map<string, string[]>();
    for (const r of rows) {
      const origens = pendentes.get(r.id)!;
      if (!r.mergedIntoId) for (const o of origens) final.set(o, r);
      else proximos.set(r.mergedIntoId, [...(proximos.get(r.mergedIntoId) ?? []), ...origens]);
    }
    pendentes = proximos;
  }
  return final;
}

/**
 * Resolve um lote de linhas válidas contra o banco. `reivindicados` (cadastro que já existia → código da linha que o
 * vinculou nesta passada) vale entre os lotes: o mesmo cadastro não é vinculado a dois códigos. O cadastro já ligado a
 * outro código por um vínculo gravado aparece pela consulta dos vínculos; o das linhas com vínculo deste lote, pelo
 * mapa do lote (só os vinculados ficam na memória da passada inteira).
 */
export async function resolverLote(db: Db, sistema: string, lote: LinhaValida[], reivindicados: Map<string, string>): Promise<Decisao[]> {
  if (!lote.length) return [];
  const vinculos = (await db.legacyLink.findMany({
    where: { entity: ENTIDADE_PESSOAS, source: sistema, legacyCode: { in: lote.map((v) => v.codigo) } },
    select: { id: true, legacyCode: true, targetId: true, contentHash: true, data: true, origin: true, duplicateOf: true },
  })) as VinculoLido[];
  const vinculoPorCodigo = new Map(vinculos.map((l) => [l.legacyCode, l]));
  const destinos = await seguirUnificacoes(
    db,
    vinculos.map((l) => l.targetId),
  );
  // O vínculo próprio do código (não o DUPLICADO, que só aponta para o cadastro de outro código).
  const proprio = (codigo: string) => {
    const l = vinculoPorCodigo.get(codigo);
    return l && l.origin !== 'DUPLICADO' && destinos.has(l.targetId) ? l : undefined;
  };
  const doLote = new Map<string, string>();
  for (const l of vinculos) {
    const d = destinos.get(l.targetId);
    if (d && l.origin !== 'DUPLICADO' && !doLote.has(d.id)) doLote.set(d.id, l.legacyCode);
  }

  const semVinculo = lote.filter((v) => !proprio(v.codigo));
  const candidatos = new Map<string, PacienteLido>();
  const porCodigo = new Map<string, PacienteLido>();
  /** Códigos achados num cadastro unificado: o código fica nele (é único), e não vai para o cadastro que ficou. */
  const codigoNoUnificado = new Set<string>();
  const porCpf = new Map<string, PacienteLido>();
  const porCns = new Map<string, PacienteLido>();
  const porNome = new Map<string, PacienteLido[]>();
  if (semVinculo.length) {
    const codigos = semVinculo.map((v) => v.codigo);
    const cpfs = semVinculo.flatMap((v) => (v.pessoa.cpf ? [v.pessoa.cpf] : []));
    const cnss = semVinculo.flatMap((v) => (v.pessoa.cns ? [v.pessoa.cns] : []));
    const ou: TenantPrisma.PatientWhereInput[] = [{ legacySource: sistema, legacyCode: { in: codigos } }];
    if (cpfs.length) ou.push({ cpf: { in: cpfs } });
    if (cnss.length) ou.push({ cns: { in: cnss } });
    const nomes = semVinculo.map((v) => personNameKey(v.pessoa.nome ?? ''));
    const nascimentos = semVinculo.map((v) => v.pessoa.data_nascimento!);
    const mesmosNomes = await db.$queryRaw<{ id: string }[]>`
      SELECT p.id::text AS id FROM patients p
      JOIN unnest(${nomes}::text[], ${nascimentos}::date[]) AS k(nome, nascimento) ON p.name_key = k.nome AND p.birth_date = k.nascimento
      WHERE p.merged_into_id IS NULL`;
    if (mesmosNomes.length) ou.push({ id: { in: mesmosNomes.map((r) => r.id) } });
    const rows = (await db.patient.findMany({ where: { OR: ou, mergedIntoId: null }, select: SELECT_PACIENTE, orderBy: { createdAt: 'asc' } })) as PacienteLido[];
    for (const r of rows) {
      candidatos.set(r.id, r);
      if (r.legacySource === sistema && r.legacyCode) porCodigo.set(r.legacyCode, r);
      if (r.cpf) porCpf.set(r.cpf, r);
      if (r.cns) porCns.set(r.cns, r);
      const k = `${r.nameKey}|${r.birthDate.toISOString().slice(0, 10)}`;
      porNome.set(k, [...(porNome.get(k) ?? []), r]);
    }
    // O código digitado num cadastro que depois foi unificado continua nele quando o que ficou já tinha o seu
    // (patients.service, unificação): segue a unificação até o cadastro que ficou, como o vínculo.
    const unificados = await db.patient.findMany({ where: { legacySource: sistema, legacyCode: { in: codigos }, mergedIntoId: { not: null } }, select: { id: true, legacyCode: true } });
    if (unificados.length) {
      const finais = await seguirUnificacoes(
        db,
        unificados.map((u) => u.id),
      );
      for (const u of unificados) {
        const f = finais.get(u.id);
        if (!f || !u.legacyCode || porCodigo.has(u.legacyCode)) continue;
        candidatos.set(f.id, f);
        porCodigo.set(u.legacyCode, f);
        codigoNoUnificado.add(u.legacyCode);
      }
    }
  }
  // Cadastros já tomados por vínculos de outros códigos (de qualquer importação).
  const tomados = new Map<string, string>();
  if (candidatos.size) {
    for (const l of await db.legacyLink.findMany({
      where: { entity: ENTIDADE_PESSOAS, source: sistema, targetId: { in: [...candidatos.keys()] }, origin: { not: 'DUPLICADO' } },
      select: { targetId: true, legacyCode: true },
    }))
      if (!tomados.has(l.targetId)) tomados.set(l.targetId, l.legacyCode);
  }

  const decisoes: Decisao[] = [];
  for (const v of lote) {
    const p = v.pessoa;
    const vinculo = proprio(v.codigo);
    const destino = vinculo ? destinos.get(vinculo.targetId) : undefined;
    if (vinculo && destino) {
      if (v.hash === vinculo.contentHash) {
        decisoes.push({ tipo: 'IGUAL', v, vinculo, destino: destino.id, atualizarVinculo: destino.id !== vinculo.targetId });
        continue;
      }
      const campos = camposAlterados(vinculo.data, p);
      if (!campos.length) decisoes.push({ tipo: 'IGUAL', v, vinculo, destino: destino.id, atualizarVinculo: true });
      else decisoes.push({ tipo: 'ALTERADO', v, vinculo, paciente: destino, campos });
      continue;
    }
    const nomeChave = `${personNameKey(p.nome ?? '')}|${p.data_nascimento}`;
    let achado: { paciente: PacienteLido; criterio: CriterioIdentidade } | null = null;
    let conflito: RecusaMigracao | null = null;
    const doCodigo = porCodigo.get(v.codigo);
    if (doCodigo) achado = { paciente: doCodigo, criterio: 'CODIGO' };
    for (const [campo, mapa, criterio, motivo] of [
      ['cpf', porCpf, 'CPF', 'CPF_DE_OUTRA_PESSOA'],
      ['cns', porCns, 'CNS', 'CNS_DE_OUTRA_PESSOA'],
    ] as const) {
      if (achado || conflito || !p[campo]) continue;
      const q = mapa.get(p[campo]!);
      if (!q) continue;
      const mesma = q.nameKey === personNameKey(p.nome ?? '') || q.birthDate.toISOString().slice(0, 10) === p.data_nascimento;
      if (mesma) achado = { paciente: q, criterio };
      else {
        conflito = recusa(v.linha, v.codigo, motivo, campo);
        conflito.pessoa = citar(q);
        conflito.mensagem = `${MOTIVOS_RECUSA[motivo]}: ${q.socialName ?? q.name}, nascida(o) em ${fmt(q.birthDate.toISOString().slice(0, 10))}`;
      }
    }
    if (conflito) {
      decisoes.push({ tipo: 'RECUSADO', v, recusa: conflito });
      continue;
    }
    let parecida: PacienteLido | null = null;
    let continuaDuplicado = false;
    if (!achado) {
      const mesmos = porNome.get(nomeChave) ?? [];
      const mae = p.nome_mae ? personNameKey(p.nome_mae) : '';
      const comMae = mae ? mesmos.find((q) => q.motherName && personNameKey(q.motherName) === mae) : undefined;
      if (comMae) achado = { paciente: comMae, criterio: 'NOME_NASCIMENTO_MAE' };
      else parecida = mesmos[0] ?? null;
      // O código que já entrou como duplicado de um cadastro continua duplicado dele enquanto a linha tiver o nome e o
      // nascimento do cadastro (sem uma mãe diferente): o legado que limpa o cadastro duplicado (tira o CPF, inativa) não
      // cria outro cadastro nem mexe no da pessoa. Sem isso (o CPF corrigido do homônimo), a linha segue como NOVO.
      const dup = vinculoPorCodigo.get(v.codigo);
      const alvo = dup?.origin === 'DUPLICADO' && dup.duplicateOf ? destinos.get(dup.targetId) : undefined;
      if (!achado && alvo && mesmos.some((q) => q.id === alvo.id) && !(mae && alvo.motherName && personNameKey(alvo.motherName) !== mae)) {
        decisoes.push({ tipo: 'DUPLICADO_BASE', v, criterio: 'DUPLICADO_ANTES', paciente: alvo, codigoOriginal: dup!.duplicateOf! });
        continuaDuplicado = true;
      }
    }
    if (continuaDuplicado) continue;
    if (!achado) {
      decisoes.push({ tipo: 'NOVO', v, parecida: parecida ? citar(parecida) : null });
      continue;
    }
    const pac = achado.paciente;
    const dono = reivindicados.get(pac.id) ?? doLote.get(pac.id) ?? tomados.get(pac.id);
    if (dono && dono !== v.codigo) {
      decisoes.push({ tipo: 'DUPLICADO_BASE', v, criterio: achado.criterio, paciente: pac, codigoOriginal: dono });
      continue;
    }
    reivindicados.set(pac.id, v.codigo);
    const avisos: Pendencia<MotivoAviso>[] = [];
    const outroCodigo = !!pac.legacyCode && (pac.legacyCode !== v.codigo || pac.legacySource !== sistema);
    if (outroCodigo) avisos.push({ motivo: 'OUTRO_CODIGO_NO_CADASTRO', campo: 'codigo_legado', valor: pac.legacyCode });
    decisoes.push({ tipo: 'VINCULADO', v, criterio: achado.criterio, paciente: pac, campos: camposParaCompletar(p, pac), avisos, definirCodigo: !pac.legacyCode && !codigoNoUnificado.has(v.codigo) });
  }
  return conferirDocumentos(db, decisoes);
}

/**
 * O CPF e o CNS que o lote vai gravar não podem estar em outro cadastro (são únicos no banco, inclusive no unificado):
 * o novo e o alterado são recusados; o vinculado fica sem o documento, com aviso.
 */
async function conferirDocumentos(db: Db, decisoes: Decisao[]): Promise<Decisao[]> {
  const gravar = (d: Decisao, campo: 'cpf' | 'cns'): string | null => {
    const p = d.v.pessoa;
    if (!p[campo]) return null;
    if (d.tipo === 'NOVO') return p[campo]!;
    if ((d.tipo === 'ALTERADO' || d.tipo === 'VINCULADO') && d.campos.includes(campo)) return p[campo]!;
    return null;
  };
  const cpfs = decisoes.flatMap((d) => gravar(d, 'cpf') ?? []);
  const cnss = decisoes.flatMap((d) => gravar(d, 'cns') ?? []);
  if (!cpfs.length && !cnss.length) return decisoes;
  const donos = await db.patient.findMany({
    where: { OR: [...(cpfs.length ? [{ cpf: { in: cpfs } }] : []), ...(cnss.length ? [{ cns: { in: cnss } }] : [])] },
    select: { id: true, cpf: true, cns: true, name: true, socialName: true, birthDate: true },
  });
  const donoCpf = new Map(donos.filter((d) => d.cpf).map((d) => [d.cpf!, d]));
  const donoCns = new Map(donos.filter((d) => d.cns).map((d) => [d.cns!, d]));
  return decisoes.map((d) => {
    const destino = d.tipo === 'ALTERADO' || d.tipo === 'VINCULADO' ? d.paciente.id : null;
    for (const [campo, mapa, motivo] of [
      ['cpf', donoCpf, 'CPF_DE_OUTRA_PESSOA'],
      ['cns', donoCns, 'CNS_DE_OUTRA_PESSOA'],
    ] as const) {
      const doc = gravar(d, campo);
      const dono = doc ? mapa.get(doc) : undefined;
      if (!dono || dono.id === destino) continue;
      if (d.tipo === 'VINCULADO') {
        d.campos = d.campos.filter((c) => c !== campo);
        d.avisos.push({ motivo: 'DOCUMENTO_EM_OUTRO_CADASTRO', campo });
        continue;
      }
      const r = recusa(d.v.linha, d.v.codigo, motivo, campo);
      r.pessoa = citar(dono);
      r.mensagem = `${MOTIVOS_RECUSA[motivo]}: ${dono.socialName ?? dono.name}, nascida(o) em ${fmt(dono.birthDate.toISOString().slice(0, 10))}`;
      return { tipo: 'RECUSADO', v: d.v, recusa: r } satisfies Decisao;
    }
    return d;
  });
}

/** Registra no acumulador o que o banco decidiu para cada linha válida do lote (e guarda as recusas do banco, até o teto). */
export function contarDecisoes(acc: Acumulador, decisoes: Decisao[], referencia: string, recusasDoBanco?: RecusaMigracao[], teto = 1000) {
  for (const d of decisoes) {
    const v = d.v;
    const p = v.pessoa;
    switch (d.tipo) {
      case 'NOVO':
        acc.novo({ linha: v.linha, codigo: v.codigo, nome: p.nome!, nascimento: p.data_nascimento!, sexo: p.sexo! });
        if (d.parecida) acc.possivel({ linha: v.linha, codigo: v.codigo, nome: p.nome!, nascimento: p.data_nascimento!, onde: 'BASE', linhaOutra: null, pessoa: d.parecida });
        else if (v.parecidaCom) acc.possivel({ linha: v.linha, codigo: v.codigo, nome: p.nome!, nascimento: p.data_nascimento!, onde: 'ARQUIVO', linhaOutra: v.parecidaCom, pessoa: null });
        acc.avisos(v.linha, v.codigo, v.avisos);
        break;
      case 'IGUAL':
        acc.igual();
        acc.avisos(v.linha, v.codigo, v.avisos);
        break;
      case 'ALTERADO':
        acc.alterado({
          linha: v.linha,
          codigo: v.codigo,
          pessoa: citar(d.paciente),
          campos: d.campos.map((c) => ({ campo: c, rotulo: ROTULO_CAMPO[c] ?? c, antes: exibirValor(c, valorDoPaciente(c, d.paciente)), depois: exibirValor(c, p[c] ?? null) })),
        });
        acc.avisos(v.linha, v.codigo, v.avisos);
        break;
      case 'VINCULADO':
        acc.vinculado({ linha: v.linha, codigo: v.codigo, criterio: d.criterio, pessoa: citar(d.paciente) });
        acc.avisos(v.linha, v.codigo, [...v.avisos, ...d.avisos]);
        break;
      case 'DUPLICADO_BASE':
        acc.duplicada({ linha: v.linha, codigo: v.codigo, criterio: d.criterio, onde: 'BASE', linhaOriginal: null, codigoOriginal: d.codigoOriginal }, categoriasDaPessoa(p, referencia));
        break;
      case 'RECUSADO':
        acc.recusada([d.recusa], categoriasDaPessoa(p, referencia));
        if (recusasDoBanco && recusasDoBanco.length < teto) recusasDoBanco.push(d.recusa);
        break;
    }
  }
}

// ─── Gravação do lote (dentro da transação) ───────────────────────────────────

export interface ResultadoGravacao {
  /** Código → cadastro de destino das linhas aceitas do lote (para os duplicados do arquivo acharem o da primeira). */
  destinos: Map<string, string>;
  auditoria: { action: string; entityType: string; entityId: string; payload: unknown }[];
  obitosNovos: number;
}

interface LinhaVinculo {
  id: string;
  legacy_code: string;
  target_id: string;
  content_hash: string;
  data: Pessoa;
  origin: 'CRIADO' | 'EXISTENTE' | 'DUPLICADO';
  duplicate_of: string | null;
}

/** Registros por comando (SQL com um parâmetro JSON só: o Prisma 7 guarda os argumentos das últimas chamadas). */
const POR_COMANDO = 250;

export async function gravarLote(tx: Db, args: { importacao: string; sistema: string; quem: QuemImporta; fuso: string; decisoes: Decisao[]; duplicadas: LinhaDuplicada[] }): Promise<ResultadoGravacao> {
  const { importacao, sistema, quem } = args;
  const agora = quem.agora.toISOString();
  const destinos = new Map<string, string>();
  const auditoria: ResultadoGravacao['auditoria'] = [];
  let vinculos: LinhaVinculo[] = [];
  const tocar: { id: string; target_id: string }[] = [];
  const obitos: { id: string; data: string }[] = [];

  // Cadastros novos.
  const novos = args.decisoes.filter((d): d is Extract<Decisao, { tipo: 'NOVO' }> => d.tipo === 'NOVO').map((d) => ({ d, id: uuidv7() }));
  for (let i = 0; i < novos.length; i += POR_COMANDO) {
    const linhas = novos.slice(i, i + POR_COMANDO).map(({ d, id }) => linhaDoInsert(id, d.v.pessoa, quem));
    await tx.$executeRaw`
      INSERT INTO patients (id, name, name_key, social_name, mother_name, father_name, birth_date, sex, cpf, cns, raca_cor, etnia, nationality, phone,
        landline_phone, message_phone, message_contact, email, cep, street, number, complement, district, city, uf, ibge_code, reference_point,
        rg, rg_issuer, rg_uf, nis, status, status_reason, status_changed_at, status_changed_by, deceased_at, deceased_source, deceased_notes,
        deceased_recorded_at, deceased_recorded_by, guardian_name, guardian_cpf, guardian_relationship, legacy_source, legacy_code, created_at, updated_at)
      SELECT r.id::uuid, r.name, r.name_key, r.social_name, r.mother_name, r.father_name, r.birth_date::date, r.sex::"Sex", r.cpf, r.cns, r.raca_cor,
        r.etnia, r.nationality, r.phone, r.landline_phone, r.message_phone, r.message_contact, r.email, r.cep, r.street, r.number, r.complement,
        r.district, r.city, r.uf, r.ibge_code, r.reference_point, r.rg, r.rg_issuer, r.rg_uf, r.nis, r.status::"PatientStatus", r.status_reason,
        r.status_changed_at::timestamptz AT TIME ZONE 'UTC', r.status_changed_by::uuid, r.deceased_at::timestamptz AT TIME ZONE 'UTC',
        r.deceased_source, r.deceased_notes, r.deceased_recorded_at::timestamptz AT TIME ZONE 'UTC', r.deceased_recorded_by::uuid,
        r.guardian_name, r.guardian_cpf, r.guardian_relationship, r.legacy_source, r.legacy_code,
        ${agora}::timestamptz AT TIME ZONE 'UTC', ${agora}::timestamptz AT TIME ZONE 'UTC'
      FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb) AS r(id text, name text, name_key text, social_name text, mother_name text,
        father_name text, birth_date text, sex text, cpf text, cns text, raca_cor text, etnia text, nationality text, phone text, landline_phone text,
        message_phone text, message_contact text, email text, cep text, street text, number text, complement text, district text, city text,
        uf text, ibge_code text, reference_point text, rg text, rg_issuer text, rg_uf text, nis text, status text, status_reason text,
        status_changed_at text, status_changed_by text, deceased_at text, deceased_source text, deceased_notes text, deceased_recorded_at text,
        deceased_recorded_by text, guardian_name text, guardian_cpf text, guardian_relationship text, legacy_source text, legacy_code text)`;
  }
  for (const { d, id } of novos) {
    destinos.set(d.v.codigo, id);
    vinculos.push({ id: uuidv7(), legacy_code: d.v.codigo, target_id: id, content_hash: d.v.hash, data: d.v.pessoa, origin: 'CRIADO', duplicate_of: null });
    auditoria.push({ action: 'migracao.pessoa.criar', entityType: 'Patient', entityId: id, payload: { importacao, codigo: d.v.codigo, hash: d.v.hash } });
  }

  for (const d of args.decisoes) {
    if (d.tipo === 'ALTERADO') {
      const dados = dadosDoCadastro(d.v.pessoa, d.campos, quem);
      await tx.patient.update({ where: { id: d.paciente.id }, data: dados as TenantPrisma.PatientUpdateInput });
      if (d.campos.includes('data_obito') && d.v.pessoa.data_obito && !d.paciente.deceasedAt) obitos.push({ id: d.paciente.id, data: d.v.pessoa.data_obito });
      destinos.set(d.v.codigo, d.paciente.id);
      vinculos.push({ id: d.vinculo.id, legacy_code: d.v.codigo, target_id: d.paciente.id, content_hash: d.v.hash, data: d.v.pessoa, origin: d.vinculo.origin === 'CRIADO' ? 'CRIADO' : 'EXISTENTE', duplicate_of: null });
      auditoria.push({ action: 'migracao.pessoa.atualizar', entityType: 'Patient', entityId: d.paciente.id, payload: { importacao, codigo: d.v.codigo, campos: d.campos, hash: d.v.hash } });
    } else if (d.tipo === 'VINCULADO') {
      const dados = dadosDoCadastro(d.v.pessoa, d.campos, quem);
      if (d.definirCodigo) Object.assign(dados, { legacySource: sistema, legacyCode: d.v.codigo });
      if (Object.keys(dados).length) await tx.patient.update({ where: { id: d.paciente.id }, data: dados as TenantPrisma.PatientUpdateInput });
      if (d.campos.includes('data_obito') && d.v.pessoa.data_obito) obitos.push({ id: d.paciente.id, data: d.v.pessoa.data_obito });
      destinos.set(d.v.codigo, d.paciente.id);
      vinculos.push({ id: uuidv7(), legacy_code: d.v.codigo, target_id: d.paciente.id, content_hash: d.v.hash, data: d.v.pessoa, origin: 'EXISTENTE', duplicate_of: null });
      auditoria.push({ action: 'migracao.pessoa.vincular', entityType: 'Patient', entityId: d.paciente.id, payload: { importacao, codigo: d.v.codigo, criterio: d.criterio, campos: d.campos } });
    } else if (d.tipo === 'IGUAL') {
      destinos.set(d.v.codigo, d.destino);
      if (d.atualizarVinculo)
        vinculos.push({ id: d.vinculo.id, legacy_code: d.v.codigo, target_id: d.destino, content_hash: d.v.hash, data: d.v.pessoa, origin: d.vinculo.origin === 'CRIADO' ? 'CRIADO' : 'EXISTENTE', duplicate_of: null });
      else tocar.push({ id: d.vinculo.id, target_id: d.destino });
    } else if (d.tipo === 'DUPLICADO_BASE') {
      vinculos.push({ id: uuidv7(), legacy_code: d.v.codigo, target_id: d.paciente.id, content_hash: d.v.hash, data: d.v.pessoa, origin: 'DUPLICADO', duplicate_of: d.codigoOriginal });
    }
  }

  // Linhas repetidas do arquivo com outro código: o código delas aponta para o cadastro da primeira. O código que já tem
  // vínculo próprio (um cadastro dele, de outra importação) fica como está: o vínculo não muda de cadastro sozinho, e os
  // dois cadastros ficam para a unificação.
  let outras = args.duplicadas.filter((x) => x.criterio !== 'CODIGO');
  if (outras.length) {
    const proprios = new Set(
      (
        await tx.legacyLink.findMany({
          where: { entity: ENTIDADE_PESSOAS, source: sistema, legacyCode: { in: outras.map((x) => x.codigo) }, origin: { not: 'DUPLICADO' } },
          select: { legacyCode: true },
        })
      ).map((l) => l.legacyCode),
    );
    outras = outras.filter((x) => !proprios.has(x.codigo));
    const faltam = outras.filter((x) => !destinos.has(x.codigoOriginal)).map((x) => x.codigoOriginal);
    if (faltam.length)
      for (const l of await tx.legacyLink.findMany({ where: { entity: ENTIDADE_PESSOAS, source: sistema, legacyCode: { in: faltam } }, select: { legacyCode: true, targetId: true } }))
        destinos.set(l.legacyCode, l.targetId);
    for (const x of outras) {
      const alvo = destinos.get(x.codigoOriginal);
      if (alvo) vinculos.push({ id: uuidv7(), legacy_code: x.codigo, target_id: alvo, content_hash: x.hash, data: x.pessoa, origin: 'DUPLICADO', duplicate_of: x.codigoOriginal });
    }
  }

  // Um vínculo por código no lote (o ON CONFLICT DO UPDATE não aceita o mesmo código duas vezes no comando): vale o
  // primeiro, e os próprios (das decisões) vêm antes dos DUPLICADO das linhas repetidas. Os valores guardados (data)
  // juntam os de antes com os da linha: a coluna que não veio nesta importação guarda o valor da anterior, e a seguinte
  // com a coluna não passa por cima do que a recepção corrigiu quando o legado não mudou.
  const vistos = new Set<string>();
  vinculos = vinculos.filter((x) => !vistos.has(x.legacy_code) && !!vistos.add(x.legacy_code));
  for (let i = 0; i < vinculos.length; i += POR_COMANDO) {
    const linhas = vinculos.slice(i, i + POR_COMANDO);
    await tx.$executeRaw`
      INSERT INTO legacy_links (id, entity, source, legacy_code, target_id, content_hash, data, origin, duplicate_of, first_import_id, last_import_id, created_at, updated_at)
      SELECT x.id::uuid, ${ENTIDADE_PESSOAS}, ${sistema}, x.legacy_code, x.target_id::uuid, x.content_hash, x.data, x.origin, x.duplicate_of,
        ${importacao}::uuid, ${importacao}::uuid, ${agora}::timestamptz AT TIME ZONE 'UTC', ${agora}::timestamptz AT TIME ZONE 'UTC'
      FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb) AS x(id text, legacy_code text, target_id text, content_hash text, data jsonb, origin text, duplicate_of text)
      ON CONFLICT (entity, source, legacy_code) DO UPDATE SET target_id = EXCLUDED.target_id, content_hash = EXCLUDED.content_hash, data = legacy_links.data || EXCLUDED.data,
        origin = EXCLUDED.origin, duplicate_of = EXCLUDED.duplicate_of, last_import_id = EXCLUDED.last_import_id, updated_at = EXCLUDED.updated_at`;
  }
  for (let i = 0; i < tocar.length; i += POR_COMANDO) {
    const linhas = tocar.slice(i, i + POR_COMANDO);
    await tx.$executeRaw`
      UPDATE legacy_links l SET last_import_id = ${importacao}::uuid, target_id = x.target_id::uuid, updated_at = ${agora}::timestamptz AT TIME ZONE 'UTC'
      FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb) AS x(id text, target_id text)
      WHERE l.id = x.id::uuid`;
  }

  if (obitos.length) await efeitosDoObito(tx, obitos, args.fuso, quem);
  return { destinos, auditoria, obitosNovos: obitos.length };
}

/**
 * O óbito que chega pela migração num cadastro que já existia tem os efeitos do registro na ficha
 * (PatientsService.registrarObito): os agendamentos a partir do dia do óbito são cancelados, as mensagens agendadas
 * suspensas (a resposta da ouvidoria continua) e a pessoa sai da lista de espera.
 */
async function efeitosDoObito(tx: Db, obitos: { id: string; data: string }[], fuso: string, quem: QuemImporta) {
  // O cancelamento com o evento CANCELADO (canal SISTEMA e quem importou), como o registro na ficha.
  const autor = { usuarioId: quem.userId, papel: quem.papel ?? null, unidadeId: quem.unidadeId ?? null };
  for (const o of obitos) {
    const [y, m, d] = o.data.split('-').map(Number) as [number, number, number];
    const inicio = fromZonedParts({ year: y, month: m, day: d, hour: 0, minute: 0, second: 0 }, fuso);
    await cancelarPorObito(tx, { pacienteId: o.id, desde: inicio, agora: quem.agora, autor });
  }
  const ids = obitos.map((o) => o.id);
  await suspenderMensagensDeFalecidos(tx, ids);
  await tx.waitlistEntry.updateMany({ where: { patientId: { in: ids }, status: { in: ['AGUARDANDO', 'OFERTADO'] } }, data: { status: 'DESISTIU' } });
}
