import { COLUNAS_COTAS_DIA, versaoVigente, type AvisoMigracao, type ListaDaPrevia, type MotivoRecusa, type RecusaMigracao } from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import {
  categoriaDaUnidade,
  categoriaDoMes,
  chaveDeCriacao,
  codigoDaLinha,
  criarUnidadesExternas,
  gravarVinculos,
  hashDe,
  lerData,
  lerInteiro,
  lerListaDeUnidades,
  lerUnidadesDasAgendas,
  lerVinculos,
  nomeProvisorio,
  recusaDaLinha,
  tocarVinculos,
  UnidadesDoLegado,
  valorCurto,
  type AvisoDaLinha,
  type PendenciaDaLinha,
  type RefDeUnidade,
  type UnidadeResumida,
} from './agenda-legado';
import { contarAvisos, ENTIDADE_AGENDAS, LISTA_UNIDADES_EXTERNAS, MAX_RECUSAS_DO_BANCO } from './agendas';
import { conferenciaDosVinculos, tabelaCotasPorMes } from './conferencia-agenda';
import type { ContextoDaEntidade, ImplementacaoDaEntidade, ItemDeAuditoria } from './entidades';
import type { Acumulador, CategoriasDaLinha, DuplicadaDoArquivo, LinhaClassificada } from './processamento';

/**
 * Importação das cotas do dia do legado (opcional; docs/AGENDA.md, seção 12): uma linha por agenda e dia que passou,
 * com as cotas (as vagas oferecidas, a coluna "Cotas" do AG04) e as unidades solicitantes com as vagas. Grava a linha do
 * dia (schedule_days, origem LEGADO) no lugar da que veio da grade importada, e as solicitantes do dia
 * (schedule_day_requesters): o AG04 do OmniSaúde dá, no passado, o mesmo que o do legado. De hoje em diante as vagas vêm
 * da grade: a linha de um dia de hoje ou depois é recusada. Sem trava: o dia que passou ninguém marca.
 *
 * A chave é a agenda (pelo código do legado da importação de agendas) com a data. Reimportar o mesmo dia não muda nada
 * (hash); o dia que mudou no legado é regravado; a linha da grade (ou de outra importação) dá lugar à do legado.
 */

type Db = TenantPrisma.TransactionClient;

export const ENTIDADE_COTAS_DIA = 'COTAS_DIA';
const ROTULOS: Record<string, string> = Object.fromEntries(COLUNAS_COTAS_DIA.map((c) => [c.campo, c.rotulo]));
/** Teto das cotas de um dia (o número que cabe na linha do dia, com folga). */
const MAX_COTAS = 9999;
const SEM_AGENDA = { chave: 'SEM_AGENDA', rotulo: 'Agenda não importada' };

const dataBr = (d: string) => d.split('-').reverse().join('/');

/** O dia aceito pela passada. */
export interface DiaLido {
  linha: number;
  ordem: number;
  /** A chave do vínculo: o código da agenda e a data ("AG1|2026-02-02"). */
  codigo: string;
  agenda: string;
  data: string;
  cotas: number;
  solicitantes: { ref: RefDeUnidade; vagas: number }[];
  avisos: AvisoDaLinha[];
  hash: string;
  categorias: CategoriasDaLinha;
}

interface DadosDasCotas {
  /** A unidade realizadora de cada agenda importada (as categorias da conferência). */
  unidadesDasAgendas: Map<string, UnidadeResumida>;
}

class ClassificadorDeCotas {
  private readonly porChave = new Map<string, { linha: number; hash: string }>();
  private readonly dados: DadosDasCotas;

  constructor(private readonly ctx: ContextoDaEntidade) {
    this.dados = ctx.dados as DadosDasCotas;
  }

  classificar(linha: number, ordem: number, v: Record<string, string>): LinhaClassificada<DiaLido, DuplicadaDoArquivo> {
    const t = (c: string) => (v[c] ?? '').trim();
    const cod = codigoDaLinha(v.codigo_agenda);
    const data = t('data') ? lerData(t('data'), this.ctx.planilha) : null;
    const categorias: CategoriasDaLinha = {
      MES: categoriaDoMes(data),
      UNIDADE: categoriaDaUnidade(cod.codigo ? this.dados.unidadesDasAgendas.get(cod.codigo) : null, SEM_AGENDA),
    };
    const chave = cod.codigo && data ? `${cod.codigo}|${data}` : cod.codigo;
    if (cod.motivo) return { tipo: 'RECUSADA', linha, ordem, codigo: chave, recusas: [recusaDaLinha(linha, chave, { motivo: cod.motivo, campo: 'codigo_agenda' })], categorias };

    const erros: PendenciaDaLinha<MotivoRecusa>[] = [];
    if (!t('data')) erros.push({ motivo: 'CAMPO_OBRIGATORIO', campo: 'data' });
    else if (!data) erros.push({ motivo: 'DATA_INVALIDA', campo: 'data', valor: valorCurto(t('data')) });
    else if (data >= this.ctx.hoje) erros.push({ motivo: 'COTAS_DE_DIA_FUTURO', campo: 'data', valor: dataBr(data) });
    const cotas = t('cotas') ? lerInteiro(t('cotas')) : null;
    if (!t('cotas')) erros.push({ motivo: 'CAMPO_OBRIGATORIO', campo: 'cotas' });
    else if (cotas === null || cotas > MAX_COTAS) erros.push({ motivo: 'VALOR_INVALIDO', campo: 'cotas', valor: valorCurto(t('cotas')) });
    const solicitantes = lerListaDeUnidades(t('solicitantes'));
    if (solicitantes.erro) erros.push({ motivo: 'VALOR_INVALIDO', campo: 'solicitantes', valor: valorCurto(t('solicitantes')) });
    if (erros.length) return { tipo: 'RECUSADA', linha, ordem, codigo: chave, recusas: erros.map((e) => recusaDaLinha(linha, chave, e)), categorias };

    const registro = {
      agenda: cod.codigo,
      data,
      cotas,
      solicitantes: solicitantes.itens.map((s) => `${s.ref.chave}:${s.vagas}`).sort(),
    };
    const hash = hashDe(registro);
    const k = chave!;
    const primeira = this.porChave.get(k);
    if (primeira)
      return {
        tipo: 'DUPLICADA',
        duplicada: { linha, ordem, codigo: k, criterio: 'CODIGO', linhaOriginal: primeira.linha, codigoOriginal: k, dadosDiferentes: primeira.hash !== hash.slice(0, 16), categorias },
        avisos: [],
      };
    this.porChave.set(k, { linha, hash: hash.slice(0, 16) });
    return { tipo: 'VALIDA', valida: { linha, ordem, codigo: k, agenda: cod.codigo!, data: data!, cotas: cotas!, solicitantes: solicitantes.itens, avisos: [], hash, categorias } };
  }
}

// ─── O banco ──────────────────────────────────────────────────────────────────

interface LinhaExistente {
  id: string;
  capacidade: number;
  bloqueadas: number;
  oferecidas: number;
  origem: string;
  /** "unidade:vagas;" em ordem, para comparar. */
  solicitantes: string;
}

type DecisaoCotas =
  | { tipo: 'RECUSADA'; d: DiaLido; recusa: RecusaMigracao }
  | { tipo: 'IGUAL'; d: DiaLido; vinculoId: string | null; diaId: string }
  | {
      tipo: 'NOVO' | 'ALTERADO';
      d: DiaLido;
      agendaId: string;
      versaoId: string | null;
      /** A linha que já existia (da grade ou de outra importação) e que dá lugar à do legado. */
      existente: LinhaExistente | null;
      /** As solicitantes pela unidade (ou `novo:` + a chave da externa a criar), com as vagas somadas. */
      solicitantes: { unidadeId: string; vagas: number }[];
      /** As unidades externas que o dia usa e que não existem (criadas na gravação). */
      novasUnidades: RefDeUnidade[];
      /** As que a passada conta como novas (a primeira linha que trouxe cada uma). */
      unidadesCriadas: RefDeUnidade[];
      avisos: AvisoDaLinha[];
    };

async function resolverCotas(db: Db, sistema: string, lote: DiaLido[], ctx: ContextoDaEntidade): Promise<DecisaoCotas[]> {
  if (!lote.length) return [];
  const agendas = await lerVinculos(
    db,
    ENTIDADE_AGENDAS,
    sistema,
    lote.map((d) => d.agenda),
  );
  const ids = [...new Set([...agendas.values()].map((v) => v.alvo))];
  const [versoes, existentesDoBanco, vinculos, unidades] = await Promise.all([
    db.scheduleVersion.findMany({ where: { scheduleId: { in: ids }, discardedAt: null }, select: { id: true, scheduleId: true, validFrom: true, validTo: true } }),
    lerLinhas(
      db,
      lote.flatMap((d) => {
        const a = agendas.get(d.agenda);
        return a ? [{ agendaId: a.alvo, data: d.data }] : [];
      }),
    ),
    lerVinculos(
      db,
      ENTIDADE_COTAS_DIA,
      sistema,
      lote.map((d) => d.codigo),
    ),
    UnidadesDoLegado.carregar(
      db,
      sistema,
      lote.flatMap((d) => d.solicitantes.map((s) => s.ref)),
    ),
  ]);
  const versoesDaAgenda = new Map<string, { id: string; vigenciaDe: string; vigenciaAte: string | null; turnos: [] }[]>();
  for (const v of versoes)
    versoesDaAgenda.set(v.scheduleId, [
      ...(versoesDaAgenda.get(v.scheduleId) ?? []),
      { id: v.id, vigenciaDe: v.validFrom.toISOString().slice(0, 10), vigenciaAte: v.validTo?.toISOString().slice(0, 10) ?? null, turnos: [] },
    ]);
  // As unidades externas que a passada já vai criar (a prévia não grava: os lotes seguintes não as acham no banco).
  const jaCriadas = (ctx.estado.get('unidadesNovas') as Set<string> | undefined) ?? new Set<string>();
  ctx.estado.set('unidadesNovas', jaCriadas);

  const out: DecisaoCotas[] = [];
  for (const d of lote) {
    const agenda = agendas.get(d.agenda);
    if (!agenda) {
      out.push({ tipo: 'RECUSADA', d, recusa: recusaDaLinha(d.linha, d.codigo, { motivo: 'AGENDA_NAO_IMPORTADA', campo: 'codigo_agenda', valor: valorCurto(d.agenda) }) });
      continue;
    }
    const existente = existentesDoBanco.get(`${agenda.alvo}|${d.data}`) ?? null;
    const vinculo = vinculos.get(d.codigo);
    if (existente && vinculo && vinculo.hash === d.hash && vinculo.alvo === existente.id) {
      out.push({ tipo: 'IGUAL', d, vinculoId: vinculo.id, diaId: existente.id });
      continue;
    }
    const avisos = [...d.avisos];
    const novasUnidades = new Map<string, RefDeUnidade>();
    const unidadesCriadas: RefDeUnidade[] = [];
    const soma = new Map<string, number>();
    for (const s of d.solicitantes) {
      let unidadeId = unidades.achar(s.ref)?.id;
      if (!unidadeId) {
        const k = chaveDeCriacao(s.ref);
        unidadeId = `novo:${k}`;
        novasUnidades.set(k, s.ref);
        if (!jaCriadas.has(k)) {
          jaCriadas.add(k);
          unidadesCriadas.push(s.ref);
          avisos.push({ motivo: 'UNIDADE_SOLICITANTE_CRIADA', campo: 'solicitantes', valor: valorCurto(s.ref.codigo ?? s.ref.cnes ?? '') });
        }
      }
      soma.set(unidadeId, (soma.get(unidadeId) ?? 0) + s.vagas);
    }
    const solicitantes = [...soma.entries()].map(([unidadeId, vagas]) => ({ unidadeId, vagas })).sort((a, b) => a.unidadeId.localeCompare(b.unidadeId));
    // A linha do legado que já está como o arquivo diz (gravada por outra importação, sem o vínculo de agora).
    const textoSolicitantes = solicitantes.map((s) => `${s.unidadeId}:${s.vagas};`).join('');
    if (existente && existente.origem === 'LEGADO' && existente.capacidade === d.cotas && existente.bloqueadas === 0 && existente.solicitantes === textoSolicitantes) {
      out.push({ tipo: 'IGUAL', d, vinculoId: null, diaId: existente.id });
      continue;
    }
    out.push({
      tipo: existente ? 'ALTERADO' : 'NOVO',
      d,
      agendaId: agenda.alvo,
      versaoId: versaoVigente(versoesDaAgenda.get(agenda.alvo) ?? [], d.data)?.id ?? null,
      existente,
      solicitantes,
      novasUnidades: [...novasUnidades.values()],
      unidadesCriadas,
      avisos,
    });
  }
  return out;
}

/** As linhas dos dias (agenda e data) que já existem, com as solicitantes. */
async function lerLinhas(db: Db, dias: { agendaId: string; data: string }[]): Promise<Map<string, LinhaExistente>> {
  if (!dias.length) return new Map();
  const rows = await db.$queryRaw<{ id: string; agenda_id: string; data: string; capacity: number; blocked: number; offered: number; source: string; solicitantes: string | null }[]>`
    SELECT d.id::text AS id, d.schedule_id::text AS agenda_id, d.date::text AS data, d.capacity, d.blocked, d.offered, d.source,
           (SELECT string_agg(r.requesting_unit_id::text || ':' || r.quota || ';', '' ORDER BY r.requesting_unit_id::text) FROM schedule_day_requesters r WHERE r.day_id = d.id) AS solicitantes
      FROM schedule_days d
      JOIN unnest(${dias.map((x) => x.agendaId)}::uuid[], ${dias.map((x) => x.data)}::date[]) AS p(agenda_id, data) ON d.schedule_id = p.agenda_id AND d.date = p.data`;
  return new Map(
    rows.map((r) => [`${r.agenda_id}|${r.data}`, { id: r.id, capacidade: r.capacity, bloqueadas: r.blocked, oferecidas: r.offered, origem: r.source, solicitantes: r.solicitantes ?? '' }]),
  );
}

const LISTA_NOVOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'diasNovos',
  rotulo: 'Dias novos',
  descricao: 'Os dias que a importação grava com as cotas do sistema anterior (amostra).',
  colunas: ['Agenda no sistema anterior', 'Data', 'Cotas', 'Unidades solicitantes'],
};
const LISTA_ALTERADOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'diasAlterados',
  rotulo: 'Dias que mudam',
  descricao: 'Dias que já tinham linha (da grade importada ou de outra importação): as cotas do sistema anterior tomam o lugar.',
  colunas: ['Agenda no sistema anterior', 'Data', 'Cotas antes', 'Origem antes', 'Cotas do sistema anterior'],
};
const ORIGEM: Record<string, string> = { GRADE: 'Grade', LEGADO: 'Sistema anterior', MIGRACAO: 'Migração da agenda' };

const AVISOS_DO_BANCO: ReadonlySet<string> = new Set(['UNIDADE_SOLICITANTE_CRIADA']);
const RECUSAS_DO_BANCO: ReadonlySet<string> = new Set(['AGENDA_NAO_IMPORTADA']);

function contarCotas(acc: Acumulador, decisoes: DecisaoCotas[], _referencia: string, recusasDoBanco?: RecusaMigracao[], avisosDoBanco?: AvisoMigracao[]) {
  for (const x of decisoes) {
    if (x.tipo === 'RECUSADA') {
      acc.recusada([x.recusa], x.d.categorias);
      if (recusasDoBanco && recusasDoBanco.length < MAX_RECUSAS_DO_BANCO) recusasDoBanco.push(x.recusa);
      continue;
    }
    if (x.tipo === 'IGUAL') {
      acc.contar('iguais');
      contarAvisos(
        acc,
        x.d.codigo,
        x.d.avisos.map((aviso) => ({ linha: x.d.linha, aviso })),
        AVISOS_DO_BANCO,
      );
      continue;
    }
    acc.contar(x.tipo === 'NOVO' ? 'novos' : 'alterados');
    acc.extra('unidadesNovas', x.unidadesCriadas.length);
    const solicitantes = x.d.solicitantes.map((s) => `${s.ref.codigo ?? s.ref.cnes}: ${s.vagas}`).join('; ') || '—';
    if (x.tipo === 'NOVO') acc.naLista(LISTA_NOVOS, { linha: x.d.linha, codigo: x.d.codigo, valores: [x.d.agenda, dataBr(x.d.data), x.d.cotas, solicitantes] });
    else {
      acc.extra('diasAtualizados');
      acc.naLista(LISTA_ALTERADOS, {
        linha: x.d.linha,
        codigo: x.d.codigo,
        valores: [x.d.agenda, dataBr(x.d.data), x.existente!.oferecidas, ORIGEM[x.existente!.origem] ?? x.existente!.origem, x.d.cotas],
      });
    }
    for (const ref of x.unidadesCriadas) acc.naLista(LISTA_UNIDADES_EXTERNAS, { linha: x.d.linha, codigo: ref.codigo, valores: [ref.codigo, ref.cnes, ref.nome ?? nomeProvisorio(ref)] });
    contarAvisos(
      acc,
      x.d.codigo,
      x.avisos.map((aviso) => ({ linha: x.d.linha, aviso })),
      AVISOS_DO_BANCO,
      avisosDoBanco,
    );
  }
}

// ─── Gravação ─────────────────────────────────────────────────────────────────

async function gravarCotas(
  tx: Db,
  args: { importacao: string; sistema: string; quem: { userId: string; agora: Date }; decisoes: DecisaoCotas[]; ctx: ContextoDaEntidade },
): Promise<{ auditoria: ItemDeAuditoria[] }> {
  const { importacao, sistema, quem, ctx } = args;
  const agora = quem.agora;
  const gravar = args.decisoes.filter((d): d is Extract<DecisaoCotas, { tipo: 'NOVO' | 'ALTERADO' }> => d.tipo === 'NOVO' || d.tipo === 'ALTERADO');
  const criar = new Map<string, RefDeUnidade>();
  for (const d of gravar) for (const ref of d.novasUnidades) criar.set(chaveDeCriacao(ref), ref);
  const externas = await criarUnidadesExternas(tx, { sistema, importacao, refs: criar, ibge: ctx.ibgeDaInstituicao, agora });
  const auditoria: ItemDeAuditoria[] = [...externas.auditoria];

  const vinculos: Parameters<typeof gravarVinculos>[5][number][] = [];
  for (const d of gravar) {
    let diaId: string;
    if (d.existente) {
      diaId = d.existente.id;
      await tx.scheduleDay.update({ where: { id: diaId }, data: { capacity: d.d.cotas, blocked: 0, offered: d.d.cotas, closedReason: null, source: 'LEGADO', computedAt: agora } });
      await tx.scheduleDayRequester.deleteMany({ where: { dayId: diaId } });
    } else {
      const [linha] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO schedule_days (id, schedule_id, date, version_id, capacity, blocked, offered, closed_reason, source, computed_at)
        VALUES (gen_random_uuid(), ${d.agendaId}::uuid, ${d.d.data}::date, ${d.versaoId}::uuid, ${d.d.cotas}, 0, ${d.d.cotas}, NULL, 'LEGADO', ${agora.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        ON CONFLICT (schedule_id, date) DO UPDATE SET capacity = EXCLUDED.capacity, blocked = 0, offered = EXCLUDED.offered, closed_reason = NULL, source = 'LEGADO', computed_at = EXCLUDED.computed_at
        RETURNING id::text AS id`;
      diaId = linha!.id;
      await tx.scheduleDayRequester.deleteMany({ where: { dayId: diaId } });
    }
    if (d.solicitantes.length)
      await tx.scheduleDayRequester.createMany({ data: d.solicitantes.map((s) => ({ dayId: diaId, requestingUnitId: externas.ids.get(s.unidadeId) ?? s.unidadeId, quota: s.vagas })) });
    vinculos.push({ codigo: d.d.codigo, alvo: diaId, hash: d.d.hash, dados: { cat: d.d.categorias }, origem: d.existente ? 'EXISTENTE' : 'CRIADO' });
    auditoria.push({
      action: d.existente ? 'migracao.dia.atualizar' : 'migracao.dia.criar',
      entityType: 'ScheduleDay',
      entityId: diaId,
      payload: { importacao, agendaId: d.agendaId, data: d.d.data, cotas: d.d.cotas, antes: d.existente ? { cotas: d.existente.oferecidas, origem: d.existente.origem } : null },
    });
  }
  await gravarVinculos(tx, ENTIDADE_COTAS_DIA, sistema, importacao, agora, vinculos);
  const iguais = args.decisoes.filter((d): d is Extract<DecisaoCotas, { tipo: 'IGUAL' }> => d.tipo === 'IGUAL');
  const tocar = iguais.flatMap((d) => (d.vinculoId ? [d.vinculoId] : []));
  if (tocar.length) await tocarVinculos(tx, tocar, importacao, agora);
  // O dia igual sem o vínculo de agora (gravado por outra importação): o vínculo passa a guardar o arquivo de agora.
  const regravar = iguais.filter((d) => !d.vinculoId).map((d) => ({ codigo: d.d.codigo, alvo: d.diaId, hash: d.d.hash, dados: { cat: d.d.categorias }, origem: 'EXISTENTE' as const }));
  if (regravar.length) await gravarVinculos(tx, ENTIDADE_COTAS_DIA, sistema, importacao, agora, regravar);
  return { auditoria };
}

// ─── Conferência ──────────────────────────────────────────────────────────────

async function destinoDosDias(db: Db, ids: string[]): Promise<Map<string, CategoriasDaLinha>> {
  const rows = await db.scheduleDay.findMany({ where: { id: { in: ids } }, select: { id: true, date: true, schedule: { select: { unit: { select: { id: true, name: true } } } } } });
  return new Map(rows.map((d) => [d.id, { MES: categoriaDoMes(d.date.toISOString().slice(0, 10)), UNIDADE: { chave: d.schedule.unit.id, rotulo: d.schedule.unit.name } }]));
}

export const COTAS_DIA: ImplementacaoDaEntidade<DecisaoCotas, DiaLido, DuplicadaDoArquivo> = {
  rotulosDosCampos: ROTULOS,
  motivosDoBanco: { recusas: RECUSAS_DO_BANCO, avisos: AVISOS_DO_BANCO },
  preparar: async (db, sistema) => ({ unidadesDasAgendas: await lerUnidadesDasAgendas(db, sistema) }) satisfies DadosDasCotas,
  classificador: (ctx) => new ClassificadorDeCotas(ctx),
  resolverLote: (db, sistema, lote, _r, ctx) => resolverCotas(db, sistema, lote, ctx),
  contarDecisoes: contarCotas,
  gravarLote: (tx, a) => gravarCotas(tx, a),
  conferencia: async (db, a) => {
    const tabela = await tabelaCotasPorMes(db, { entidade: 'COTAS_DIA', importacao: a.importacao, sistema: a.sistema });
    return conferenciaDosVinculos(db, {
      ...a,
      entidade: ENTIDADE_COTAS_DIA,
      dimensoes: [
        { chave: 'MES', rotulo: 'Mês', ordem: 'CHAVE' },
        { chave: 'UNIDADE', rotulo: 'Unidade realizadora' },
      ],
      destino: destinoDosDias,
      rotulos: { origem: 'Dias no arquivo', destino: 'Dias no OmniSaúde ligados ao arquivo' },
      tabelas: tabela ? [tabela] : [],
    });
  },
};
