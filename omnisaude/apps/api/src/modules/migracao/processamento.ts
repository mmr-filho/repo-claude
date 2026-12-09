import {
  MAX_AMOSTRAS_MIGRACAO,
  MAX_PENDENCIAS_MIGRACAO,
  MOTIVOS_RECUSA,
  type AlteracaoMigracao,
  type AvisoMigracao,
  type ContagensMigracao,
  type CriterioIdentidade,
  type DuplicadoMigracao,
  type ExtraMigracao,
  type ListaDaPrevia,
  type MotivoAviso,
  type MotivoRecusa,
  type NovoMigracao,
  type PossivelDuplicidadeMigracao,
  type PreviaMigracao,
  type RecusaMigracao,
  type VinculoMigracao,
} from '@omnisaude/shared';
import { categoriasDaLinha, categoriasDaPessoa, chavesDaPessoa, hashDaPessoa, normalizarPessoa, type Categoria, type Categorias, type ContextoNormalizacao, type Pendencia, type Pessoa } from './pessoas';

/**
 * A passada pelo arquivo, linha a linha e em ordem (a mesma na prévia e na aplicação, e de novo na aplicação
 * retomada): normaliza, recusa e acha a duplicidade dentro do arquivo. A primeira linha de uma pessoa vale; as
 * seguintes são duplicadas dela (mesmo código, mesmo CPF ou CNS com o mesmo nome ou nascimento, ou mesmo nome,
 * nascimento e mãe). O CPF ou o CNS de uma linha anterior com nome e nascimento diferentes é de outra pessoa: a linha é
 * recusada. Só as chaves das linhas válidas (e o código das duplicadas) ficam na memória, nunca as linhas.
 */

export interface LinhaValida {
  linha: number;
  /** Posição da linha entre as linhas de dados (a partir de 0): o cursor da aplicação retomável. */
  ordem: number;
  codigo: string;
  pessoa: Pessoa;
  hash: string;
  avisos: Pendencia<MotivoAviso>[];
  /** Linha anterior com o mesmo nome e nascimento, sem a mãe para confirmar (possível duplicidade no arquivo). */
  parecidaCom: number | null;
}

/** As categorias da linha em cada dimensão da conferência (as das pessoas, ou as da entidade da agenda). */
export type CategoriasDaLinha = Record<string, Categoria>;

/** A linha que repete outra do arquivo (o que o motor precisa dela; cada entidade guarda o resto). */
export interface DuplicadaDoArquivo {
  linha: number;
  ordem: number;
  codigo: string;
  criterio: CriterioIdentidade;
  linhaOriginal: number;
  codigoOriginal: string;
  dadosDiferentes: boolean;
  categorias: CategoriasDaLinha;
}

export interface LinhaDuplicada extends DuplicadaDoArquivo {
  pessoa: Pessoa;
  hash: string;
  categorias: Categorias;
}

/**
 * O que a passada faz com cada linha: VALIDA (vai ao banco no lote), RECUSADA, DUPLICADA ou GUARDADA (a entidade junta
 * as linhas e devolve o item no fim da passada: a agenda reúne as linhas dos turnos dela). `linhas`: quantas linhas do
 * arquivo o item reúne (1 sem agrupar); o cursor da aplicação retomável conta as linhas.
 */
export type LinhaClassificada<V = LinhaValida, Dup extends DuplicadaDoArquivo = LinhaDuplicada> =
  | { tipo: 'VALIDA'; valida: V; linhas?: number }
  | { tipo: 'RECUSADA'; linha: number; ordem: number; codigo: string | null; recusas: RecusaMigracao[]; categorias: CategoriasDaLinha; linhas?: number }
  | { tipo: 'DUPLICADA'; duplicada: Dup; avisos: Pendencia<MotivoAviso>[]; linhas?: number }
  | { tipo: 'GUARDADA' };

interface Primeira {
  linha: number;
  codigo: string;
  nome: string;
  nascimento: string;
}

export class ClassificadorDoArquivo {
  /** Código → linha e o começo do hash (para avisar do código repetido com dados diferentes, sem guardar o hash inteiro). */
  private readonly porCodigo = new Map<string, { linha: number; hash: string }>();
  private readonly porCpf = new Map<string, Primeira>();
  private readonly porCns = new Map<string, Primeira>();
  private readonly porNomeNascimentoMae = new Map<string, Primeira>();
  private readonly porNomeNascimento = new Map<string, Primeira>();

  constructor(
    private readonly ctx: ContextoNormalizacao,
    private readonly referencia: string,
  ) {}

  classificar(linha: number, ordem: number, valores: Record<string, string>): LinhaClassificada {
    const n = normalizarPessoa(valores, this.ctx);
    const codigo = (valores.codigo_legado ?? '').trim() || null;
    if (!n.pessoa) {
      const recusas = n.recusas.map((r) => recusa(linha, codigo, r.motivo, r.campo, r.valor));
      return { tipo: 'RECUSADA', linha, ordem, codigo, recusas, categorias: categoriasDaLinha(valores, this.referencia, this.ctx.planilha) };
    }
    const p = n.pessoa;
    const hash = hashDaPessoa(p);
    const cod = p.codigo_legado!;
    const chaves = chavesDaPessoa(p);
    const duplicada = (criterio: CriterioIdentidade, primeira: { linha: number; codigo: string }, dadosDiferentes = false): LinhaClassificada => {
      // O código da linha duplicada por CPF, CNS ou mãe também fica no mapa: a próxima linha com ele (a exportação que
      // repete a linha do cadastro duplicado no legado) é "mesmo código", e não outra duplicada com o mesmo código, que
      // gravaria dois vínculos dele.
      if (criterio !== 'CODIGO') this.porCodigo.set(cod, { linha, hash: hash.slice(0, 16) });
      return {
        tipo: 'DUPLICADA',
        duplicada: { linha, ordem, codigo: cod, pessoa: p, hash, criterio, linhaOriginal: primeira.linha, codigoOriginal: primeira.codigo, dadosDiferentes, categorias: categoriasDaPessoa(p, this.referencia) },
        avisos: n.avisos,
      };
    };

    const mesmoCodigo = this.porCodigo.get(cod);
    if (mesmoCodigo) return duplicada('CODIGO', { linha: mesmoCodigo.linha, codigo: cod }, mesmoCodigo.hash !== hash.slice(0, 16));
    for (const [campo, mapa, criterio, motivo] of [
      ['cpf', this.porCpf, 'CPF', 'CPF_DE_OUTRA_PESSOA_NO_ARQUIVO'],
      ['cns', this.porCns, 'CNS', 'CNS_DE_OUTRA_PESSOA_NO_ARQUIVO'],
    ] as const) {
      const doc = p[campo];
      const primeira = doc ? mapa.get(doc) : undefined;
      if (!primeira) continue;
      if (primeira.nome === chaves.nome || primeira.nascimento === p.data_nascimento) return duplicada(criterio, primeira);
      const r = recusa(linha, cod, motivo, campo);
      r.linhaOutra = primeira.linha;
      r.mensagem = `${MOTIVOS_RECUSA[motivo]} (linha ${primeira.linha}, código ${primeira.codigo})`;
      return { tipo: 'RECUSADA', linha, ordem, codigo: cod, recusas: [r], categorias: categoriasDaPessoa(p, this.referencia) };
    }
    const mesmaMae = chaves.nomeNascimentoMae ? this.porNomeNascimentoMae.get(chaves.nomeNascimentoMae) : undefined;
    if (mesmaMae) return duplicada('NOME_NASCIMENTO_MAE', mesmaMae);

    // Linha válida: as chaves dela passam a valer para as próximas.
    const primeira: Primeira = { linha, codigo: cod, nome: chaves.nome, nascimento: p.data_nascimento! };
    this.porCodigo.set(cod, { linha, hash: hash.slice(0, 16) });
    if (p.cpf) this.porCpf.set(p.cpf, primeira);
    if (p.cns) this.porCns.set(p.cns, primeira);
    if (chaves.nomeNascimentoMae) this.porNomeNascimentoMae.set(chaves.nomeNascimentoMae, primeira);
    const parecida = this.porNomeNascimento.get(chaves.nomeNascimento);
    if (!parecida) this.porNomeNascimento.set(chaves.nomeNascimento, primeira);
    return { tipo: 'VALIDA', valida: { linha, ordem, codigo: cod, pessoa: p, hash, avisos: n.avisos, parecidaCom: parecida?.linha ?? null } };
  }
}

/** A linha duplicada no arquivo como item da prévia. */
export function duplicadoDaLinha(d: DuplicadaDoArquivo): DuplicadoMigracao {
  return { linha: d.linha, codigo: d.codigo, criterio: d.criterio, onde: 'ARQUIVO', linhaOriginal: d.linhaOriginal, codigoOriginal: d.codigoOriginal, ...(d.dadosDiferentes ? { dadosDiferentes: true } : {}) };
}

export function recusa(linha: number, codigo: string | null, motivo: MotivoRecusa, campo: string | null, valor?: string | null): RecusaMigracao {
  return { linha, codigo, motivo, campo, mensagem: MOTIVOS_RECUSA[motivo], ...(valor ? { valor } : {}) };
}

// ─── Contagens, amostras e o que a conferência precisa das linhas não aceitas ─

/** Por dimensão e categoria: as linhas recusadas e as duplicadas (a parte da origem que não chega ao destino). */
export type NaoAceitos = Partial<Record<string, Record<string, { rotulo: string; recusados: number; duplicados: number }>>>;

export function contagensVazias(): ContagensMigracao {
  return {
    linhas: 0,
    novos: 0,
    alterados: 0,
    iguais: 0,
    vinculados: 0,
    recusados: 0,
    duplicadosNoArquivo: 0,
    duplicadosNaBase: 0,
    possiveisDuplicidades: 0,
    comAviso: 0,
    motivosRecusa: {},
    motivosAviso: {},
    criteriosDuplicado: {},
    criteriosVinculo: {},
  };
}

const mais = <K extends string>(r: Partial<Record<K, number>>, k: K, n = 1) => {
  r[k] = (r[k] ?? 0) + n;
};

/** Soma as contagens `b` em `a` (o resultado acumulado lote a lote). */
export function somarContagens(a: ContagensMigracao, b: ContagensMigracao): ContagensMigracao {
  const r = { ...a, motivosRecusa: { ...a.motivosRecusa }, motivosAviso: { ...a.motivosAviso }, criteriosDuplicado: { ...a.criteriosDuplicado }, criteriosVinculo: { ...a.criteriosVinculo } };
  for (const k of ['linhas', 'novos', 'alterados', 'iguais', 'vinculados', 'recusados', 'duplicadosNoArquivo', 'duplicadosNaBase', 'possiveisDuplicidades', 'comAviso'] as const) r[k] += b[k];
  for (const [k, n] of Object.entries(b.motivosRecusa)) mais(r.motivosRecusa, k as MotivoRecusa, n);
  for (const [k, n] of Object.entries(b.motivosAviso)) mais(r.motivosAviso, k as MotivoAviso, n);
  for (const [k, n] of Object.entries(b.criteriosDuplicado)) mais(r.criteriosDuplicado, k as CriterioIdentidade, n);
  for (const [k, n] of Object.entries(b.criteriosVinculo)) mais(r.criteriosVinculo, k as CriterioIdentidade, n);
  if (a.extras || b.extras) {
    r.extras = { ...a.extras };
    for (const [k, n] of Object.entries(b.extras ?? {})) mais(r.extras, k as ExtraMigracao, n);
  }
  return r;
}

export function somarNaoAceitos(a: NaoAceitos, b: NaoAceitos): NaoAceitos {
  const r: NaoAceitos = structuredClone(a);
  for (const [dim, cats] of Object.entries(b) as [string, Record<string, { rotulo: string; recusados: number; duplicados: number }>][]) {
    const alvo = (r[dim] ??= {});
    for (const [k, v] of Object.entries(cats)) {
      const x = (alvo[k] ??= { rotulo: v.rotulo, recusados: 0, duplicados: 0 });
      x.recusados += v.recusados;
      x.duplicados += v.duplicados;
    }
  }
  return r;
}

/**
 * O que a passada junta: as contagens, as amostras e as listas da prévia (até os tetos) e, por categoria, as linhas
 * que não chegam ao destino (para a conferência).
 */
export class Acumulador {
  readonly contagens = contagensVazias();
  readonly naoAceitos: NaoAceitos = {};
  readonly previa: PreviaMigracao = { novos: [], alterados: [], vinculados: [], possiveisDuplicidades: [], recusados: [], duplicados: [], avisos: [], cortadas: false };

  constructor(private readonly comListas: boolean) {}

  private categoria(categorias: CategoriasDaLinha, tipo: 'recusados' | 'duplicados') {
    for (const [dim, c] of Object.entries(categorias)) {
      const alvo = (this.naoAceitos[dim] ??= {});
      const x = (alvo[c.chave] ??= { rotulo: c.rotulo, recusados: 0, duplicados: 0 });
      x[tipo]++;
    }
  }

  private lista<T>(l: T[], item: T, teto: number) {
    if (!this.comListas) return;
    if (l.length < teto) l.push(item);
    else this.previa.cortadas = true;
  }

  linha(n = 1) {
    this.contagens.linhas += n;
  }

  recusada(recusas: RecusaMigracao[], categorias: CategoriasDaLinha) {
    this.contagens.recusados++;
    for (const r of recusas) {
      mais(this.contagens.motivosRecusa, r.motivo);
      this.lista(this.previa.recusados, r, MAX_PENDENCIAS_MIGRACAO);
    }
    this.categoria(categorias, 'recusados');
  }

  duplicada(d: DuplicadoMigracao, categorias: CategoriasDaLinha) {
    if (d.onde === 'BASE') this.contagens.duplicadosNaBase++;
    else this.contagens.duplicadosNoArquivo++;
    mais(this.contagens.criteriosDuplicado, d.criterio);
    this.lista(this.previa.duplicados, d, MAX_PENDENCIAS_MIGRACAO);
    this.categoria(categorias, 'duplicados');
  }

  avisos(linha: number, codigo: string, avisos: Pendencia<MotivoAviso>[]) {
    if (!avisos.length) return;
    this.contagens.comAviso++;
    for (const a of avisos) {
      mais(this.contagens.motivosAviso, a.motivo);
      const item: AvisoMigracao = { linha, codigo, motivo: a.motivo, campo: a.campo, ...(a.valor ? { valor: a.valor } : {}) };
      this.lista(this.previa.avisos, item, MAX_PENDENCIAS_MIGRACAO);
    }
  }

  novo(n: NovoMigracao) {
    this.contagens.novos++;
    this.lista(this.previa.novos, n, MAX_AMOSTRAS_MIGRACAO);
  }

  alterado(a: AlteracaoMigracao) {
    this.contagens.alterados++;
    this.lista(this.previa.alterados, a, MAX_AMOSTRAS_MIGRACAO);
  }

  igual() {
    this.contagens.iguais++;
  }

  vinculado(v: VinculoMigracao) {
    this.contagens.vinculados++;
    mais(this.contagens.criteriosVinculo, v.criterio);
    this.lista(this.previa.vinculados, v, MAX_AMOSTRAS_MIGRACAO);
  }

  possivel(p: PossivelDuplicidadeMigracao) {
    this.contagens.possiveisDuplicidades++;
    this.lista(this.previa.possiveisDuplicidades, p, MAX_AMOSTRAS_MIGRACAO);
  }

  /** Conta sem lista (as entidades da agenda: as amostras vão nas listas próprias). */
  contar(k: 'novos' | 'alterados' | 'iguais' | 'vinculados', n = 1) {
    this.contagens[k] += n;
  }

  /** Número próprio da entidade (EXTRAS_MIGRACAO). */
  extra(k: ExtraMigracao, n = 1) {
    if (!n) return;
    mais((this.contagens.extras ??= {}), k, n);
  }

  /** Item de uma lista própria da entidade na prévia (até MAX_AMOSTRAS_MIGRACAO; o total conta todos). */
  naLista(def: Omit<ListaDaPrevia, 'itens' | 'total'>, item: ListaDaPrevia['itens'][number]) {
    if (!this.comListas) return;
    const listas = (this.previa.listas ??= []);
    let l = listas.find((x) => x.chave === def.chave);
    if (!l) listas.push((l = { ...def, itens: [], total: 0 }));
    l.total++;
    if (l.itens.length < MAX_AMOSTRAS_MIGRACAO) l.itens.push(item);
    else this.previa.cortadas = true;
  }
}
