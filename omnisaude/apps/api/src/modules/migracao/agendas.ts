import {
  cboLabel,
  COLUNAS_AGENDAS,
  HORIZONTE_PADRAO_DIAS,
  NAO_INFORMADO,
  NOMES_DIAS_SEMANA,
  planejarNovaVersao,
  SITUACOES_ATIVAS,
  somarDias,
  validarGrade,
  versaoVigente,
  type AvisoMigracao,
  type CotaDoTurno,
  type ListaDaPrevia,
  type MotivoRecusa,
  type RecusaMigracao,
  type TurnoDaGrade,
  type VersaoDaGrade,
} from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import type { AgendaCarregada, VagasService } from '../agenda/vagas.service';
import {
  acertarSequencia,
  categoriaDaUnidade,
  codigoDaLinha,
  codigoNumerico,
  codigosEmUso,
  comDetalhe,
  criarUnidadeExterna,
  DeParaDoArquivo,
  deParaDoTipo,
  ENTIDADE_PROFISSIONAL,
  gravarVinculos,
  hashDe,
  lerCpf,
  lerData,
  lerHora,
  lerInteiro,
  lerListaDeUnidades,
  lerMapaDeUnidades,
  lerTexto,
  lerTiposDeVaga,
  lerVinculos,
  marcarCodigoNaUnidade,
  nomeProvisorio,
  recusaDaLinha,
  refDeUnidade,
  semAcento,
  tocarVinculos,
  unidadeDoMapa,
  UnidadesDoLegado,
  valorCurto,
  type AvisoDaLinha,
  type DefinicaoDePara,
  type MapaDeUnidades,
  type PendenciaDaLinha,
  type RefDeUnidade,
  type TipoDeVaga,
} from './agenda-legado';
import { conferenciaDosVinculos } from './conferencia-agenda';
import type { ContextoDaEntidade, ImplementacaoDaEntidade, ItemDeAuditoria } from './entidades';
import type { Acumulador, CategoriasDaLinha, DuplicadaDoArquivo, LinhaClassificada } from './processamento';

/**
 * Importação das agendas do legado (docs/AGENDA.md, seção 12): uma linha por turno de uma versão da grade. As linhas
 * com o mesmo código formam a agenda (a passada guarda as linhas e devolve a agenda no fim); com o mesmo começo de
 * vigência, a versão (numerada pela data; o fim vazio vai até a véspera da próxima). A grade passa por validarGrade com
 * o passado permitido, e as versões sobrepostas recusam a agenda inteira (como o erro em qualquer linha dela).
 *
 * No banco: a unidade realizadora pelo código do legado ou pelo CNES (sem ela, recusa); o profissional pelo CPF entre
 * os usuários (sem ele, recusa); as unidades das reservas que não existem entram como externas. A agenda nova guarda o
 * código do legado (e o número dele como código, se livre), as versões, as linhas dos dias que passaram (pela grade, que
 * o AG04 do passado lê) e as de hoje até o horizonte. Reimportar a mesma agenda não muda nada (hash); a que mudou no
 * legado muda só o que mudou: o nome, a situação e a grade de hoje em diante (versão nova, com os afetados). A versão do
 * passado que mudou vira aviso (o passado não muda); a versão do passado que faltava entra.
 */

type Db = TenantPrisma.TransactionClient;

export const ENTIDADE_AGENDAS = 'AGENDAS';
/** O motivo do encerramento da agenda inativa no legado (reabrir só a que a importação encerrou). */
export const MOTIVO_INATIVA = 'Inativa no sistema anterior';
const MOTIVO_VERSAO = 'Importada do sistema anterior';
const ROTULOS: Record<string, string> = Object.fromEntries(COLUNAS_AGENDAS.map((c) => [c.campo, c.rotulo]));

const NAO_ENCONTRADA = { chave: 'NAO_ENCONTRADA', rotulo: 'Unidade não encontrada' };
const SEM_UNIDADE = { chave: NAO_INFORMADO, rotulo: 'Não informada' };
const SITUACAO = {
  ATIVA: { chave: 'ATIVA', rotulo: 'Ativa' },
  INATIVA: { chave: 'INATIVA', rotulo: 'Inativa' },
  INVALIDA: { chave: 'INVALIDA', rotulo: 'Situação inválida' },
} as const;

// ─── De-para e valores ────────────────────────────────────────────────────────

const DIAS: Record<string, number> = { DOMINGO: 0, DOM: 0, SEGUNDA: 1, SEG: 1, TERCA: 2, TER: 2, QUARTA: 3, QUA: 3, QUINTA: 4, QUI: 4, SEXTA: 5, SEX: 5, SABADO: 6, SAB: 6 };

/** O dia pelo nome (segunda, segunda-feira, seg); o número do legado (1 é domingo ou segunda?) se escolhe na prévia. */
export const DE_PARA_DIA: DefinicaoDePara = {
  campo: 'dia_semana',
  rotulo: 'Dia da semana',
  opcoes: NOMES_DIAS_SEMANA.map((n, i) => ({ codigo: String(i), rotulo: n })),
  automatico: (chave) => {
    const d = DIAS[chave.replace(/[-\s]*FEIRA$/, '').replace(/\.$/, '').trim()];
    return d === undefined ? null : String(d);
  },
};

const ATIVA = new Set(['ATIVA', 'ATIVO', 'A', 'S', 'SIM', '1', 'TRUE', 'VERDADEIRO']);
const INATIVA = new Set(['INATIVA', 'INATIVO', 'I', 'N', 'NAO', '0', 'FALSE', 'FALSO', 'ENCERRADA', 'ENCERRADO']);

/** A situação da agenda: vazio é ativa; null para o resto. */
export function lerSituacaoDaAgenda(texto: string): boolean | null {
  const s = semAcento(texto);
  if (!s || ATIVA.has(s)) return true;
  if (INATIVA.has(s)) return false;
  return null;
}

/** "Primeira consulta:8; Retorno:4" (também com vírgula): o texto de cada tipo e a cota (sem número: sem teto). */
function lerCotas(texto: string): { tipo: string; cota: number | null }[] | null {
  const out: { tipo: string; cota: number | null }[] = [];
  for (const parte of texto.split(/[;,|]/)) {
    const p = parte.trim();
    if (!p) continue;
    const x = /^(.+?)\s*[:=]\s*(\S+)$/.exec(p);
    if (!x) {
      out.push({ tipo: p, cota: null });
      continue;
    }
    if (!/^\d{1,4}$/.test(x[2]!)) return null;
    out.push({ tipo: x[1]!.trim(), cota: Number(x[2]) });
  }
  return out;
}

/** A assinatura de um turno (o que a grade é, sem o id): duas grades com as mesmas assinaturas são a mesma. */
function assinaturaDoTurno(t: TurnoDaGrade): string {
  const fichas = t.fichas != null;
  return JSON.stringify([
    t.diaSemana,
    t.inicio,
    t.fim,
    fichas ? null : t.duracaoMin,
    fichas ? 1 : t.vagasPorHorario,
    t.fichas ?? null,
    t.cotas.map((c) => `${c.tipo}:${c.cota ?? ''}`).sort(),
    t.reservas.map((r) => `${r.unidadeId}:${r.vagas}`).sort(),
  ]);
}
const assinatura = (v: Pick<VersaoDaGrade, 'turnos'> | null) => (v ? v.turnos.map(assinaturaDoTurno).sort().join('|') : '');

// ─── A passada pelo arquivo ───────────────────────────────────────────────────

/** Um turno lido (a reserva ainda pela referência da unidade). */
interface TurnoLido {
  linha: number;
  vigenciaDe: string;
  vigenciaAte: string | null;
  turno: TurnoDaGrade;
  reservas: { ref: RefDeUnidade; vagas: number }[];
}

interface LinhaGuardada {
  linha: number;
  erros: PendenciaDaLinha<MotivoRecusa>[];
  avisos: AvisoDaLinha[];
  /** Os valores da agenda (não do turno) que as linhas da mesma agenda têm de repetir, normalizados. */
  comparar: Record<string, string>;
  unidade: RefDeUnidade | null;
  cpf: string | null;
  codigoProfissional: string | null;
  nomeProfissional: string | null;
  cbo: string | null;
  nome: string | null;
  /** null: a linha não disse (vale a das outras; sem nenhuma, ativa). */
  ativa: boolean | null;
  turno: TurnoLido | null;
}

interface Grupo {
  codigo: string;
  ordem: number;
  categorias: CategoriasDaLinha;
  linhas: LinhaGuardada[];
}

/** A versão lida do arquivo (as reservas pela referência). */
export interface VersaoLida {
  vigenciaDe: string;
  vigenciaAte: string | null;
  turnos: TurnoLido[];
}

/** A agenda aceita pela passada (todas as linhas dela sem erro). */
export interface AgendaLida {
  linha: number;
  ordem: number;
  codigo: string;
  /** Linhas do arquivo da agenda. */
  linhas: number;
  unidade: RefDeUnidade;
  cpf: string;
  codigoProfissional: string | null;
  nomeProfissional: string | null;
  cbo: string;
  nome: string | null;
  ativa: boolean;
  versoes: VersaoLida[];
  avisos: { linha: number; aviso: AvisoDaLinha }[];
  hash: string;
  registro: Record<string, unknown>;
  categorias: CategoriasDaLinha;
}

/** O que a passada das agendas lê do banco antes: os tipos de vaga e as unidades (as categorias). */
interface DadosDasAgendas {
  tipos: TipoDeVaga[];
  unidades: MapaDeUnidades;
}

const CAMPO_DA_GRADE: Record<string, string> = {
  diaSemana: 'dia_semana',
  inicio: 'inicio',
  fim: 'fim',
  duracaoMin: 'duracao_min',
  fichas: 'fichas',
  vagasPorHorario: 'vagas_por_horario',
  cotas: 'cotas',
  reservas: 'reservas',
  modo: 'duracao_min',
};

class ClassificadorDeAgendas {
  private readonly grupos = new Map<string, Grupo>();
  private readonly dePara: DeParaDoArquivo;
  private readonly dados: DadosDasAgendas;

  constructor(private readonly ctx: ContextoDaEntidade) {
    this.dados = ctx.dados as DadosDasAgendas;
    this.dePara = new DeParaDoArquivo([DE_PARA_DIA, deParaDoTipo('cotas', 'Tipos de vaga das cotas', this.dados.tipos)], ctx.dePara);
  }

  private categorias(valores: Record<string, string>): CategoriasDaLinha {
    const ref = refDeUnidade(valores.unidade ?? '', valores.unidade_cnes);
    const situacao = lerSituacaoDaAgenda(valores.situacao ?? '');
    return {
      UNIDADE: ref ? categoriaDaUnidade(unidadeDoMapa(this.dados.unidades, ref), NAO_ENCONTRADA) : SEM_UNIDADE,
      SITUACAO: situacao === null ? SITUACAO.INVALIDA : situacao ? SITUACAO.ATIVA : SITUACAO.INATIVA,
    };
  }

  classificar(linha: number, ordem: number, valores: Record<string, string>): LinhaClassificada<AgendaLida, DuplicadaDoArquivo> {
    const cod = codigoDaLinha(valores.codigo_agenda);
    if (cod.motivo)
      return { tipo: 'RECUSADA', linha, ordem, codigo: cod.codigo, recusas: [recusaDaLinha(linha, cod.codigo, { motivo: cod.motivo, campo: 'codigo_agenda' })], categorias: this.categorias(valores) };
    let g = this.grupos.get(cod.codigo!);
    if (!g) this.grupos.set(cod.codigo!, (g = { codigo: cod.codigo!, ordem, categorias: this.categorias(valores), linhas: [] }));
    g.linhas.push(this.lerLinha(linha, valores));
    return { tipo: 'GUARDADA' };
  }

  private lerLinha(linha: number, v: Record<string, string>): LinhaGuardada {
    const planilha = this.ctx.planilha;
    const erros: PendenciaDaLinha<MotivoRecusa>[] = [];
    const avisos: AvisoDaLinha[] = [];
    const comparar: Record<string, string> = {};
    const t = (c: string) => (v[c] ?? '').trim();
    const erro = (motivo: MotivoRecusa, campo: string, valor?: string) => erros.push({ motivo, campo, ...(valor ? { valor: valorCurto(valor) } : {}) });

    const unidade = refDeUnidade(t('unidade'), v.unidade_cnes);
    if (!unidade) erro('CAMPO_OBRIGATORIO', 'unidade');
    else comparar.unidade = unidade.chave;
    let cpf: string | null = null;
    if (!t('cpf_profissional')) erro('CAMPO_OBRIGATORIO', 'cpf_profissional');
    else if (!(cpf = lerCpf(t('cpf_profissional')))) erro('CPF_INVALIDO', 'cpf_profissional');
    else comparar.cpf_profissional = cpf;
    const codigoProfissional = lerTexto(v.codigo_profissional, 40).valor;
    if (codigoProfissional) comparar.codigo_profissional = codigoProfissional;
    const nomeProfissional = lerTexto(v.nome_profissional, 150).valor;
    let cbo: string | null = null;
    const cboTexto = t('cbo').replace(/[.\-\s]/g, '');
    if (!t('cbo')) erro('CAMPO_OBRIGATORIO', 'cbo');
    else if (!/^\d{6}$/.test(cboTexto)) erro('CBO_INVALIDO', 'cbo', t('cbo'));
    else comparar.cbo = cbo = cboTexto;
    const nome = lerTexto(v.nome, 150);
    if (nome.cortado) avisos.push({ motivo: 'TEXTO_CORTADO', campo: 'nome' });
    if (nome.valor) comparar.nome = nome.valor;
    let ativa: boolean | null = null;
    if (t('situacao')) {
      ativa = lerSituacaoDaAgenda(t('situacao'));
      if (ativa === null) erro('SITUACAO_DA_AGENDA_INVALIDA', 'situacao', t('situacao'));
      else comparar.situacao = ativa ? 'A' : 'I';
    }

    // O turno.
    const data = (campo: string, obrigatoria: boolean): string | null | undefined => {
      if (!t(campo)) {
        if (obrigatoria) erro('CAMPO_OBRIGATORIO', campo);
        return obrigatoria ? undefined : null;
      }
      const d = lerData(t(campo), planilha);
      if (!d) erro('DATA_INVALIDA', campo, t(campo));
      return d ?? undefined;
    };
    const vigenciaDe = data('vigencia_de', true);
    const vigenciaAte = data('vigencia_ate', false);
    let dia: number | null = null;
    if (!t('dia_semana')) erro('CAMPO_OBRIGATORIO', 'dia_semana');
    else {
      const c = this.dePara.resolver('dia_semana', t('dia_semana'));
      if (c === null) erro('VALOR_SEM_DE_PARA', 'dia_semana', t('dia_semana'));
      else dia = Number(c);
    }
    const hora = (campo: string, fimDoDia: boolean) => {
      if (!t(campo)) {
        erro('CAMPO_OBRIGATORIO', campo);
        return null;
      }
      const h = lerHora(t(campo), planilha, fimDoDia);
      if (!h) erro('HORARIO_INVALIDO', campo, t(campo));
      return h;
    };
    const inicio = hora('inicio', false);
    const fim = hora('fim', true);
    const inteiro = (campo: string): number | null | undefined => {
      if (!t(campo)) return null;
      const n = lerInteiro(t(campo));
      if (n === null) erro('VALOR_INVALIDO', campo, t(campo));
      return n ?? undefined;
    };
    const duracao = inteiro('duracao_min');
    const fichas = inteiro('fichas');
    const vagas = inteiro('vagas_por_horario');
    if (t('duracao_min') && t('fichas')) erro('MODO_DO_TURNO', 'fichas');
    else if (!t('duracao_min') && !t('fichas')) erro('MODO_DO_TURNO', 'duracao_min');

    let cotas: CotaDoTurno[] = [];
    if (!t('cotas'))
      cotas = this.dados.tipos.filter((x) => x.ativo && (x.codigo === 'PRIMEIRA_CONSULTA' || x.codigo === 'RETORNO')).map((x) => ({ tipo: x.codigo, cota: null }));
    else {
      const lidas = lerCotas(t('cotas'));
      if (!lidas || !lidas.length) erro('VALOR_INVALIDO', 'cotas', t('cotas'));
      else
        for (const c of lidas) {
          const tipo = this.dePara.resolver('cotas', c.tipo);
          if (tipo === null) erro('VALOR_SEM_DE_PARA', 'cotas', c.tipo);
          else cotas.push({ tipo, cota: c.cota });
        }
    }
    const reservas = lerListaDeUnidades(t('reservas'));
    if (reservas.erro) erro('VALOR_INVALIDO', 'reservas', t('reservas'));

    const ok = !erros.length && vigenciaDe && vigenciaAte !== undefined && dia !== null && inicio && fim && duracao !== undefined && fichas !== undefined && vagas !== undefined;
    const turno: TurnoLido | null = ok
      ? {
          linha,
          vigenciaDe: vigenciaDe!,
          vigenciaAte: vigenciaAte ?? null,
          turno: {
            diaSemana: dia!,
            inicio: inicio!,
            fim: fim!,
            modo: fichas !== null ? 'ORDEM_CHEGADA' : 'HORA_MARCADA',
            duracaoMin: fichas !== null ? null : (duracao ?? null),
            vagasPorHorario: vagas ?? 1,
            fichas: fichas ?? null,
            cotas,
            // A reserva fica pela chave da referência até o banco dizer qual é a unidade.
            reservas: reservas.itens.map((r) => ({ unidadeId: r.ref.chave, vagas: r.vagas })),
          },
          reservas: reservas.itens,
        }
      : null;
    return { linha, erros, avisos, comparar, unidade, cpf, codigoProfissional, nomeProfissional, cbo, nome: nome.valor, ativa, turno };
  }

  /** As agendas guardadas, na ordem da primeira linha de cada uma. */
  fim(): LinhaClassificada<AgendaLida, DuplicadaDoArquivo>[] {
    return [...this.grupos.values()].map((g) => this.agenda(g));
  }

  private agenda(g: Grupo): LinhaClassificada<AgendaLida, DuplicadaDoArquivo> {
    const porLinha = new Map<number, PendenciaDaLinha<MotivoRecusa>[]>(g.linhas.map((l) => [l.linha, [...l.erros]]));
    const marcar = (linha: number, p: PendenciaDaLinha<MotivoRecusa>) => porLinha.get(linha)!.push(p);

    // As linhas da agenda dizem a mesma unidade, profissional, CBO, nome e situação (a que não disse segue as outras).
    for (const campo of ['unidade', 'cpf_profissional', 'codigo_profissional', 'cbo', 'nome', 'situacao']) {
      const primeira = g.linhas.find((l) => l.comparar[campo] !== undefined)?.comparar[campo];
      if (primeira === undefined) continue;
      for (const l of g.linhas) if (l.comparar[campo] !== undefined && l.comparar[campo] !== primeira) marcar(l.linha, { motivo: 'AGENDA_INCONSISTENTE', campo });
    }

    // As versões: as linhas com o mesmo começo de vigência; o fim vazio vai até a véspera da próxima.
    const turnos = g.linhas.flatMap((l) => (l.turno ? [l.turno] : []));
    const porDe = new Map<string, TurnoLido[]>();
    for (const t of turnos) porDe.set(t.vigenciaDe, [...(porDe.get(t.vigenciaDe) ?? []), t]);
    const des = [...porDe.keys()].sort();
    const versoes: VersaoLida[] = des.map((de, i) => {
      const ts = porDe.get(de)!;
      const ate = ts.find((t) => t.vigenciaAte !== null)?.vigenciaAte ?? null;
      for (const t of ts) if ((t.vigenciaAte ?? ate) !== ate) marcar(t.linha, { motivo: 'AGENDA_INCONSISTENTE', campo: 'vigencia_ate' });
      return { vigenciaDe: de, vigenciaAte: ate ?? (des[i + 1] ? somarDias(des[i + 1]!, -1) : null), turnos: ts };
    });
    versoes.forEach((v, i) => {
      const proxima = versoes[i + 1];
      if (proxima && v.vigenciaAte !== null && v.vigenciaAte >= proxima.vigenciaDe) {
        const msg = comDetalhe('VERSOES_SOBREPOSTAS', `a de ${dataBr(v.vigenciaDe)} vai até ${dataBr(v.vigenciaAte)} e a seguinte começa em ${dataBr(proxima.vigenciaDe)}`);
        for (const t of proxima.turnos) marcar(t.linha, { motivo: 'VERSOES_SOBREPOSTAS', campo: 'vigencia_de', mensagem: msg });
      }
      const r = validarGrade(
        { vigenciaDe: v.vigenciaDe, vigenciaAte: v.vigenciaAte, turnos: v.turnos.map((t) => t.turno) },
        { hoje: this.ctx.hoje, tiposAtivos: this.dados.tipos.filter((x) => x.ativo).map((x) => x.codigo), permitirPassado: true },
      );
      for (const e of r.erros) {
        const x = /^turnos\.(\d+)\.(\w+)/.exec(e.campo);
        const t = x ? v.turnos[Number(x[1])] : undefined;
        marcar(t?.linha ?? v.turnos[0]!.linha, {
          motivo: 'GRADE_INVALIDA',
          campo: x ? (CAMPO_DA_GRADE[x[2]!] ?? null) : e.campo === 'vigenciaAte' ? 'vigencia_ate' : 'vigencia_de',
          mensagem: comDetalhe('GRADE_INVALIDA', e.mensagem),
        });
      }
    });

    const linhas = g.linhas.length;
    const primeira = g.linhas[0]!;
    if ([...porLinha.values()].some((p) => p.length)) {
      const recusas: RecusaMigracao[] = g.linhas.flatMap((l) => {
        const p = porLinha.get(l.linha)!;
        return p.length ? p.map((x) => recusaDaLinha(l.linha, g.codigo, x)) : [recusaDaLinha(l.linha, g.codigo, { motivo: 'AGENDA_COM_ERRO', campo: null })];
      });
      return { tipo: 'RECUSADA', linha: primeira.linha, ordem: g.ordem, codigo: g.codigo, recusas, categorias: g.categorias, linhas };
    }

    const valor = <K extends keyof LinhaGuardada>(k: K) => g.linhas.find((l) => l.ativa !== undefined && l[k] !== null)?.[k] ?? null;
    const a = {
      unidade: primeira.unidade!,
      cpf: primeira.cpf!,
      codigoProfissional: valor('codigoProfissional') as string | null,
      nomeProfissional: valor('nomeProfissional') as string | null,
      cbo: primeira.cbo!,
      nome: valor('nome') as string | null,
      ativa: (valor('ativa') as boolean | null) ?? true,
    };
    const registro = {
      codigo: g.codigo,
      unidade: a.unidade.chave,
      cpf: a.cpf,
      codigoProfissional: a.codigoProfissional,
      cbo: a.cbo,
      nome: a.nome,
      ativa: a.ativa,
      versoes: versoes.map((v) => ({ de: v.vigenciaDe, ate: v.vigenciaAte, turnos: v.turnos.map((t) => assinaturaDoTurno(t.turno)).sort() })),
    };
    return {
      tipo: 'VALIDA',
      linhas,
      valida: {
        linha: primeira.linha,
        ordem: g.ordem,
        codigo: g.codigo,
        linhas,
        ...a,
        versoes,
        avisos: g.linhas.flatMap((l) => l.avisos.map((aviso) => ({ linha: l.linha, aviso }))),
        hash: hashDe(registro),
        registro,
        categorias: g.categorias,
      },
    };
  }

  dePara() {
    return this.dePara.resumo();
  }
}

const dataBr = (d: string) => d.split('-').reverse().join('/');

// ─── O banco ──────────────────────────────────────────────────────────────────

/** A versão planejada (a gravar): as reservas já com a unidade (ou `novo:` + a chave da unidade externa a criar). */
interface VersaoPlanejada {
  vigenciaDe: string;
  vigenciaAte: string | null;
  turnos: TurnoDaGrade[];
}

interface PlanoDaAgenda {
  unidadeId: string;
  profissionalId: string;
  nome: string;
  /** Versões a gravar (as novas do passado que faltavam e as de hoje em diante), numeradas a partir de `numero`. */
  novas: VersaoPlanejada[];
  numero: number;
  encerrar: { id: string; vigenciaAte: string }[];
  descartar: string[];
  /** A grade muda a partir deste dia (hoje ou depois). */
  desde: string | null;
  /** Faixas de dias que passaram a materializar (as das versões novas do passado). */
  passado: { de: string; ate: string }[];
  /** A situação muda: encerrar (inativa no legado) ou reabrir (a que a importação encerrou e voltou a ser ativa). */
  encerrarAgenda: boolean;
  reabrir: boolean;
  renomear: boolean;
  afetados: number;
  /** As unidades externas que a agenda usa e que não existem (criadas na gravação). */
  novasUnidades: RefDeUnidade[];
  mudancas: string[];
}

type DecisaoAgenda =
  | { tipo: 'RECUSADA'; a: AgendaLida; recusa: RecusaMigracao }
  | { tipo: 'IGUAL'; a: AgendaLida; agendaId: string; vinculoId: string }
  | { tipo: 'NOVA' | 'ALTERADA' | 'VINCULADA'; a: AgendaLida; agendaId: string | null; codigoAgenda: number | null; plano: PlanoDaAgenda; profissional: string; avisos: { linha: number; aviso: AvisoDaLinha }[]; unidadesCriadas: RefDeUnidade[] };

/** A chave da unidade externa a criar (a mesma referência em duas linhas cria uma unidade só). */
const chaveDeCriacao = (ref: RefDeUnidade) => (ref.codigo ?? ref.cnes)!;

/**
 * A comparação da grade do arquivo com a do banco, dia a dia nos pontos em que alguma versão começa ou termina: a
 * primeira data de hoje em diante em que as duas diferem (a grade muda dela em diante), os trechos do passado sem
 * versão no banco que o arquivo cobre (versões que faltavam) e se o passado que o banco tem mudou no arquivo.
 */
function compararGrades(arquivo: readonly VersaoDaGrade[], banco: readonly VersaoDaGrade[], hoje: string) {
  const pontos = new Set<string>([hoje]);
  for (const v of [...arquivo, ...banco]) {
    if (v.descartada) continue;
    pontos.add(v.vigenciaDe);
    if (v.vigenciaAte) pontos.add(somarDias(v.vigenciaAte, 1));
  }
  const lista = [...pontos].sort();
  const r = { desde: null as string | null, lacunas: [] as VersaoPlanejada[], passadoMudou: false };
  for (let i = 0; i < lista.length; i++) {
    const s = lista[i]!;
    const f = versaoVigente(arquivo, s);
    const b = versaoVigente(banco, s);
    if (assinatura(f) === assinatura(b)) continue;
    if (s >= hoje) {
      r.desde = s;
      break;
    }
    const e = somarDias(lista[i + 1]!, -1);
    if (!b && f) {
      const ultima = r.lacunas.at(-1);
      if (ultima && somarDias(ultima.vigenciaAte!, 1) === s && ultima.turnos === f.turnos) ultima.vigenciaAte = e;
      else r.lacunas.push({ vigenciaDe: s, vigenciaAte: e, turnos: f.turnos as TurnoDaGrade[] });
    } else r.passadoMudou = true;
  }
  return r;
}

async function resolverAgendas(db: Db, sistema: string, lote: AgendaLida[], ctx: ContextoDaEntidade): Promise<DecisaoAgenda[]> {
  if (!lote.length) return [];
  const hoje = ctx.hoje;
  const codigos = lote.map((a) => a.codigo);
  const vinculos = await lerVinculos(db, ENTIDADE_AGENDAS, sistema, codigos);
  const porLegado = await db.schedule.findMany({ where: { legacySource: sistema, legacyCode: { in: codigos } }, select: { id: true, legacyCode: true } });
  const idDe = new Map<string, string>();
  for (const v of vinculos.values()) idDe.set(v.codigo, v.alvo);
  for (const s of porLegado) if (!idDe.has(s.legacyCode!)) idDe.set(s.legacyCode!, s.id);
  const ids = [...new Set(idDe.values())].sort();
  // Na aplicação, a agenda que já existe é travada (FOR NO KEY UPDATE, a trava das versões) antes de ler a grade.
  if (ctx.modo === 'APLICACAO' && ids.length) await db.$queryRaw`SELECT id FROM schedules WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
  const existentes = new Map((await ctx.vagas.carregarAgendas(db, { id: { in: ids } }, ctx.fuso)).map((a) => [a.id, a]));
  const unidades = await UnidadesDoLegado.carregar(db, sistema, [...lote.map((a) => a.unidade), ...lote.flatMap((a) => a.versoes.flatMap((v) => v.turnos.flatMap((t) => t.reservas.map((r) => r.ref))))]);
  const usuarios = await db.user.findMany({
    where: { cpf: { in: [...new Set(lote.map((a) => a.cpf))] } },
    select: { id: true, name: true, socialName: true, active: true, cpf: true, assignments: { where: { active: true }, select: { unitId: true } } },
  });
  const usuarioPorCpf = new Map(usuarios.map((u) => [u.cpf!, u]));
  // As unidades externas que a passada já vai criar (a prévia não grava: os lotes seguintes não as acham no banco).
  const jaCriadas = (ctx.estado.get('unidadesNovas') as Set<string> | undefined) ?? new Set<string>();
  ctx.estado.set('unidadesNovas', jaCriadas);

  const out: DecisaoAgenda[] = [];
  for (const a of lote) {
    const recusar = (motivo: MotivoRecusa, campo: string, valor?: string | null) => out.push({ tipo: 'RECUSADA', a, recusa: recusaDaLinha(a.linha, a.codigo, { motivo, campo, valor: valor ?? null }) });
    const unidade = unidades.achar(a.unidade);
    if (!unidade || unidade.externa) {
      recusar('UNIDADE_NAO_ENCONTRADA', 'unidade', a.unidade.codigo ?? a.unidade.cnes);
      continue;
    }
    const prof = usuarioPorCpf.get(a.cpf);
    if (!prof) {
      recusar('PROFISSIONAL_NAO_ENCONTRADO', 'cpf_profissional', a.nomeProfissional);
      continue;
    }
    const id = idDe.get(a.codigo) ?? null;
    const existente = id ? (existentes.get(id) ?? null) : null;
    if (existente && (existente.unidadeId !== unidade.id || existente.profissionalId !== prof.id || existente.cbo !== a.cbo)) {
      recusar('AGENDA_COM_OUTRO_DONO', existente.unidadeId !== unidade.id ? 'unidade' : existente.profissionalId !== prof.id ? 'cpf_profissional' : 'cbo');
      continue;
    }
    const vinculo = vinculos.get(a.codigo);
    if (existente && vinculo && vinculo.hash === a.hash) {
      out.push({ tipo: 'IGUAL', a, agendaId: existente.id, vinculoId: vinculo.id });
      continue;
    }

    // As reservas pela unidade (a que não existe entra como externa: `novo:` até ser criada).
    const avisos = [...a.avisos];
    const novasUnidades = new Map<string, RefDeUnidade>();
    const unidadesCriadas: RefDeUnidade[] = [];
    const versoes: VersaoPlanejada[] = a.versoes.map((v) => ({
      vigenciaDe: v.vigenciaDe,
      vigenciaAte: v.vigenciaAte,
      turnos: v.turnos.map((t) => {
        const soma = new Map<string, number>();
        for (const r of t.reservas) {
          const u = unidades.achar(r.ref);
          let unidadeId = u?.id;
          if (!unidadeId) {
            const k = chaveDeCriacao(r.ref);
            unidadeId = `novo:${k}`;
            novasUnidades.set(k, r.ref);
            if (!jaCriadas.has(k)) {
              jaCriadas.add(k);
              unidadesCriadas.push(r.ref);
              avisos.push({ linha: t.linha, aviso: { motivo: 'UNIDADE_SOLICITANTE_CRIADA', campo: 'reservas', valor: valorCurto(r.ref.codigo ?? r.ref.cnes ?? '') } });
            }
          }
          soma.set(unidadeId, (soma.get(unidadeId) ?? 0) + r.vagas);
        }
        return { ...t.turno, reservas: [...soma.entries()].map(([unidadeId, vagas]) => ({ unidadeId, vagas })) };
      }),
    }));
    if (!prof.active || !prof.assignments.some((x) => x.unitId === unidade.id)) avisos.push({ linha: a.linha, aviso: { motivo: 'PROFISSIONAL_SEM_LOTACAO', campo: 'cpf_profissional', valor: a.nomeProfissional } });
    const nomeProfissional = prof.socialName ?? prof.name;
    const nome = (a.nome ?? `${cboLabel(a.cbo) ?? a.cbo} - ${nomeProfissional}`).slice(0, 150);

    if (!existente) {
      const primeira = versoes[0]!.vigenciaDe;
      out.push({
        tipo: 'NOVA',
        a,
        agendaId: null,
        codigoAgenda: codigoNumerico(a.codigo),
        profissional: nomeProfissional,
        avisos,
        unidadesCriadas,
        plano: {
          unidadeId: unidade.id,
          profissionalId: prof.id,
          nome,
          novas: versoes,
          numero: 1,
          encerrar: [],
          descartar: [],
          desde: versoes.some((v) => (v.vigenciaAte ?? '9999-12-31') >= hoje) ? (primeira > hoje ? primeira : hoje) : null,
          passado: versoes.filter((v) => v.vigenciaDe < hoje).map((v) => ({ de: v.vigenciaDe, ate: v.vigenciaAte !== null && v.vigenciaAte < hoje ? v.vigenciaAte : somarDias(hoje, -1) })),
          encerrarAgenda: !a.ativa,
          reabrir: false,
          renomear: false,
          afetados: 0,
          novasUnidades: [...novasUnidades.values()],
          mudancas: [],
        },
      });
      continue;
    }

    // A agenda que existe: só o que mudou no legado.
    const cmp = compararGrades(versoes, existente.versoes, hoje);
    const plano = cmp.desde ? planejarNovaVersao(existente.versoes, { vigenciaDe: cmp.desde, vigenciaAte: null }) : null;
    const novasDoFuturo: VersaoPlanejada[] = cmp.desde
      ? versoes.filter((v) => (v.vigenciaAte ?? '9999-12-31') >= cmp.desde!).map((v) => ({ ...v, vigenciaDe: v.vigenciaDe > cmp.desde! ? v.vigenciaDe : cmp.desde! }))
      : [];
    const novas = [...cmp.lacunas, ...novasDoFuturo].sort((x, y) => x.vigenciaDe.localeCompare(y.vigenciaDe));
    const encerrarAgenda = existente.ativa && !a.ativa;
    const reabrir = !existente.ativa && a.ativa && existente.motivoEncerramento === MOTIVO_INATIVA;
    const renomear = !!a.nome && a.nome.slice(0, 150) !== existente.nome;
    const mudancas: string[] = [];
    if (cmp.desde) mudancas.push(`Grade nova a partir de ${dataBr(cmp.desde)}`);
    if (cmp.lacunas.length) mudancas.push(`Versão do passado que faltava (${cmp.lacunas.map((l) => `${dataBr(l.vigenciaDe)} a ${dataBr(l.vigenciaAte!)}`).join(', ')})`);
    if (cmp.passadoMudou) {
      mudancas.push('A grade do passado mudou no sistema anterior (não aplicada)');
      avisos.push({ linha: a.linha, aviso: { motivo: 'VERSAO_PASSADA_MUDOU', campo: 'vigencia_de' } });
    }
    if (renomear) mudancas.push('Nome');
    if (encerrarAgenda) mudancas.push('Encerrada (inativa no sistema anterior)');
    if (reabrir) mudancas.push('Reaberta (ativa no sistema anterior)');
    let afetados = 0;
    if (encerrarAgenda)
      afetados = await db.appointment.count({ where: { scheduleId: existente.id, status: { in: [...SITUACOES_ATIVAS] }, date: { gte: new Date(`${hoje}T00:00:00.000Z`) } } });
    else if (cmp.desde) {
      const encerrar = new Map(plano!.encerrar.map((e) => [e.id, e.vigenciaAte]));
      const planejadas: VersaoDaGrade[] = [
        ...existente.versoes.filter((v) => !v.descartada && !plano!.descartar.includes(v.id)).map((v) => ({ ...v, vigenciaAte: encerrar.get(v.id) ?? v.vigenciaAte })),
        ...novas,
      ];
      afetados = (await ctx.vagas.afetados(db, { fuso: ctx.fuso, agora: ctx.agora, agendaIds: [existente.id], de: cmp.desde, versoes: new Map([[existente.id, planejadas]]) })).length;
    }
    if (!mudancas.length && !vinculo) mudancas.push('Vínculo com o código do sistema anterior');
    if (!mudancas.length) {
      // O legado mudou só o que não muda a agenda (o código do profissional, a forma da referência da unidade).
      out.push({ tipo: 'IGUAL', a, agendaId: existente.id, vinculoId: '' });
      continue;
    }
    out.push({
      tipo: vinculo ? 'ALTERADA' : 'VINCULADA',
      a,
      agendaId: existente.id,
      codigoAgenda: existente.codigo,
      profissional: nomeProfissional,
      avisos,
      unidadesCriadas,
      plano: {
        unidadeId: unidade.id,
        profissionalId: prof.id,
        nome: renomear ? a.nome!.slice(0, 150) : existente.nome,
        novas,
        numero: existente.versoes.reduce((m, v) => Math.max(m, v.numero), 0) + 1,
        encerrar: plano?.encerrar ?? [],
        descartar: plano?.descartar ?? [],
        desde: cmp.desde,
        passado: cmp.lacunas.map((l) => ({ de: l.vigenciaDe, ate: l.vigenciaAte! })),
        encerrarAgenda,
        reabrir,
        renomear,
        afetados,
        novasUnidades: [...novasUnidades.values()],
        mudancas,
      },
    });
  }
  return out;
}

const LISTA_NOVAS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'agendasNovas',
  rotulo: 'Agendas novas',
  descricao: 'As agendas que a importação cria (amostra).',
  colunas: ['Código no sistema anterior', 'Nome', 'Profissional', 'Versões', 'Turnos', 'Situação'],
};
const LISTA_ALTERADAS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'agendasAlteradas',
  rotulo: 'Agendas que mudam',
  descricao: 'Agendas que já existem no OmniSaúde e mudaram no sistema anterior: o que muda e os agendados que a grade nova deixa fora.',
  colunas: ['Código no sistema anterior', 'Código no OmniSaúde', 'O que muda', 'Agendados afetados'],
};
export const LISTA_UNIDADES_EXTERNAS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'unidadesExternas',
  rotulo: 'Unidades externas novas',
  descricao: 'Unidades solicitantes que não existem no OmniSaúde: entram como externas (confira o nome depois, na Administração).',
  colunas: ['Código no sistema anterior', 'CNES', 'Nome'],
};

/** Os avisos da agenda por linha (uma linha com aviso conta uma vez) e os decididos contra o banco. */
export function contarAvisos(acc: Acumulador, codigo: string, avisos: readonly { linha: number; aviso: AvisoDaLinha }[], doBanco: ReadonlySet<string>, avisosDoBanco?: AvisoMigracao[]) {
  const porLinha = new Map<number, AvisoDaLinha[]>();
  for (const x of avisos) porLinha.set(x.linha, [...(porLinha.get(x.linha) ?? []), x.aviso]);
  for (const [linha, lista] of porLinha) {
    acc.avisos(linha, codigo, lista);
    if (avisosDoBanco)
      for (const a of lista)
        if (doBanco.has(a.motivo) && avisosDoBanco.length < MAX_AVISOS_APLICACAO) avisosDoBanco.push({ linha, codigo, motivo: a.motivo, campo: a.campo, ...(a.valor ? { valor: a.valor } : {}) });
  }
}

/** Teto dos avisos decididos contra o banco guardados no resultado da aplicação. */
export const MAX_AVISOS_APLICACAO = 5000;
export const MAX_RECUSAS_DO_BANCO = 1000;

const AVISOS_DO_BANCO: ReadonlySet<string> = new Set(['UNIDADE_SOLICITANTE_CRIADA', 'PROFISSIONAL_SEM_LOTACAO', 'VERSAO_PASSADA_MUDOU']);
const RECUSAS_DO_BANCO: ReadonlySet<string> = new Set(['UNIDADE_NAO_ENCONTRADA', 'PROFISSIONAL_NAO_ENCONTRADO', 'AGENDA_COM_OUTRO_DONO']);

function contarAgendas(acc: Acumulador, decisoes: DecisaoAgenda[], _referencia: string, recusasDoBanco?: RecusaMigracao[], avisosDoBanco?: AvisoMigracao[]) {
  for (const d of decisoes) {
    if (d.tipo === 'RECUSADA') {
      acc.recusada([d.recusa], d.a.categorias);
      if (recusasDoBanco && recusasDoBanco.length < MAX_RECUSAS_DO_BANCO) recusasDoBanco.push(d.recusa);
      continue;
    }
    acc.extra('linhasDeTurno', d.a.linhas);
    if (d.tipo === 'IGUAL') {
      acc.contar('iguais');
      contarAvisos(acc, d.a.codigo, d.a.avisos, AVISOS_DO_BANCO);
      continue;
    }
    const p = d.plano;
    acc.contar(d.tipo === 'NOVA' ? 'novos' : d.tipo === 'ALTERADA' ? 'alterados' : 'vinculados');
    acc.extra('versoesNovas', p.novas.length);
    if (p.encerrarAgenda) acc.extra('encerradas');
    acc.extra('afetados', p.afetados);
    acc.extra('unidadesNovas', d.unidadesCriadas.length);
    if (d.tipo === 'NOVA')
      acc.naLista(LISTA_NOVAS, {
        linha: d.a.linha,
        codigo: d.a.codigo,
        valores: [d.a.codigo, p.nome, d.profissional, p.novas.length, p.novas.reduce((t, v) => t + v.turnos.length, 0), d.a.ativa ? 'Ativa' : 'Inativa (entra encerrada)'],
      });
    else acc.naLista(LISTA_ALTERADAS, { linha: d.a.linha, codigo: d.a.codigo, valores: [d.a.codigo, d.codigoAgenda, p.mudancas.join('; '), p.afetados] });
    for (const ref of d.unidadesCriadas) acc.naLista(LISTA_UNIDADES_EXTERNAS, { linha: d.a.linha, codigo: ref.codigo, valores: [ref.codigo, ref.cnes, ref.nome ?? nomeProvisorio(ref)] });
    contarAvisos(acc, d.a.codigo, d.avisos, AVISOS_DO_BANCO, avisosDoBanco);
  }
}

// ─── Gravação ─────────────────────────────────────────────────────────────────

const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);

/** Grava a versão com os turnos, as cotas e as reservas (como a Gerar agenda). */
async function gravarVersao(tx: Db, agendaId: string, v: { numero: number; vigenciaDe: string; vigenciaAte: string | null; turnos: readonly TurnoDaGrade[] }, autor: string) {
  const versao = await tx.scheduleVersion.create({
    data: { scheduleId: agendaId, number: v.numero, validFrom: dataDb(v.vigenciaDe), validTo: v.vigenciaAte ? dataDb(v.vigenciaAte) : null, reason: MOTIVO_VERSAO, createdBy: autor },
    select: { id: true },
  });
  for (const t of v.turnos) {
    const fichas = t.fichas != null;
    await tx.scheduleRule.create({
      data: {
        scheduleId: agendaId,
        versionId: versao.id,
        weekday: t.diaSemana,
        startTime: t.inicio,
        endTime: t.fim,
        slotMinutes: fichas ? null : t.duracaoMin,
        capacity: fichas ? 1 : t.vagasPorHorario,
        tickets: fichas ? t.fichas : null,
        quotas: { create: t.cotas.map((c) => ({ slotType: c.tipo, quota: c.cota })) },
        requesters: { create: t.reservas.map((r) => ({ requestingUnitId: r.unidadeId, quota: r.vagas })) },
      },
    });
  }
}

/**
 * As linhas dos dias que passaram, pela grade importada (o AG04 do passado): a agenda como estava (o profissional ativo,
 * sem o encerramento de agora) e os feriados e bloqueios cadastrados; só os dias com vaga na grade (o dia sem vaga não
 * tem linha, como no legado). O dia que já tem linha (das cotas do legado, de outra importação) fica como está.
 */
export async function materializarPassado(tx: Db, vagas: VagasService, agenda: AgendaCarregada, faixas: readonly { de: string; ate: string }[], fuso: string, hoje: string): Promise<number> {
  const ontem = somarDias(hoje, -1);
  const datas = new Set<string>();
  for (const f of faixas) for (let d = f.de; d <= (f.ate < ontem ? f.ate : ontem); d = somarDias(d, 1)) datas.add(d);
  if (!datas.size) return 0;
  const lista = [...datas].sort();
  const comoEstava: AgendaCarregada = { ...agenda, profissionalAtivo: true, encerradaAPartirDe: null };
  const fech = await vagas.carregarFechamentos(tx, [agenda.unidadeId], lista[0]!, lista.at(-1)!, fuso);
  const comVaga = lista.filter((d) => vagas.diaDaAgenda(comoEstava, d, fuso, fech).capacidade > 0);
  return vagas.garantirDias(tx, comoEstava, comVaga, fuso, fech);
}

async function gravarAgendas(
  tx: Db,
  args: { importacao: string; sistema: string; quem: { userId: string; agora: Date }; fuso: string; decisoes: DecisaoAgenda[]; ctx: ContextoDaEntidade },
): Promise<{ auditoria: ItemDeAuditoria[] }> {
  const { importacao, sistema, quem, fuso, ctx } = args;
  const agora = quem.agora;
  const hoje = ctx.hoje;
  const auditoria: ItemDeAuditoria[] = [];
  const gravar = args.decisoes.filter((d): d is Extract<DecisaoAgenda, { tipo: 'NOVA' | 'ALTERADA' | 'VINCULADA' }> => d.tipo === 'NOVA' || d.tipo === 'ALTERADA' || d.tipo === 'VINCULADA');

  // As unidades externas das reservas (uma por referência) e a unidade realizadora achada pelo CNES ganha o código.
  const criar = new Map<string, RefDeUnidade>();
  for (const d of gravar) for (const ref of d.plano.novasUnidades) criar.set(chaveDeCriacao(ref), ref);
  const criadas = new Map<string, string>();
  if (criar.size) {
    const existentes = await UnidadesDoLegado.carregar(tx, sistema, [...criar.values()]);
    const ibge = await ctx.ibgeDaInstituicao();
    for (const [k, ref] of criar) {
      const ja = existentes.achar(ref);
      const u = ja ?? (await criarUnidadeExterna(tx, { sistema, importacao, ref, ibge, agora }));
      criadas.set(`novo:${k}`, u.id);
      if (!ja) auditoria.push({ action: 'migracao.unidade.criar', entityType: 'Unit', entityId: u.id, payload: { importacao, codigo: ref.codigo, cnes: u.cnes, externa: true } });
    }
  }
  const comUnidades = (turnos: readonly TurnoDaGrade[]) => turnos.map((t) => ({ ...t, reservas: t.reservas.map((r) => ({ unidadeId: criadas.get(r.unidadeId) ?? r.unidadeId, vagas: r.vagas })) }));
  const realizadoras = await UnidadesDoLegado.carregar(
    tx,
    sistema,
    gravar.map((d) => d.a.unidade),
  );
  for (const d of gravar) {
    const u = realizadoras.achar(d.a.unidade);
    if (u && d.a.unidade.codigo) await marcarCodigoNaUnidade(tx, sistema, u, d.a.unidade.codigo);
  }

  // Os códigos do legado que viram o código da agenda (número livre); a sequência fica depois deles antes de gravar.
  const novas = gravar.filter((d) => d.tipo === 'NOVA');
  const usados = await codigosEmUso(
    tx,
    'schedules',
    novas.flatMap((d) => (d.codigoAgenda ? [d.codigoAgenda] : [])),
  );
  const noLote = new Set<number>();
  const codigo = new Map<DecisaoAgenda, number | null>();
  for (const d of novas) {
    const n = d.codigoAgenda !== null && !usados.has(d.codigoAgenda) && !noLote.has(d.codigoAgenda) ? d.codigoAgenda : null;
    if (n !== null) noLote.add(n);
    codigo.set(d, n);
  }
  await acertarSequencia(tx, 'schedules', Math.max(0, ...noLote));

  const vinculos: Parameters<typeof gravarVinculos>[5][number][] = [];
  const materializar: { id: string; faixas: { de: string; ate: string }[] }[] = [];
  const recalcular: string[] = [];
  for (const d of gravar) {
    const p = d.plano;
    let id = d.agendaId;
    if (d.tipo === 'NOVA') {
      const n = codigo.get(d) ?? null;
      const s = await tx.schedule.create({
        data: {
          ...(n !== null ? { code: n } : {}),
          unitId: p.unidadeId,
          professionalId: p.profissionalId,
          name: p.nome,
          cbo: d.a.cbo,
          bookingHorizonDays: HORIZONTE_PADRAO_DIAS,
          active: !p.encerrarAgenda,
          closedAt: p.encerrarAgenda ? agora : null,
          closedBy: p.encerrarAgenda ? quem.userId : null,
          closeReason: p.encerrarAgenda ? MOTIVO_INATIVA : null,
          createdBy: quem.userId,
          legacySource: sistema,
          legacyCode: d.a.codigo,
        },
        select: { id: true, code: true },
      });
      id = s.id;
      auditoria.push({ action: 'migracao.agenda.criar', entityType: 'Schedule', entityId: s.id, payload: { importacao, codigoLegado: d.a.codigo, codigo: s.code, versoes: p.novas.length, ativa: !p.encerrarAgenda } });
    } else {
      for (const e of p.encerrar) await tx.scheduleVersion.update({ where: { id: e.id }, data: { validTo: dataDb(e.vigenciaAte) } });
      if (p.descartar.length) await tx.scheduleVersion.updateMany({ where: { id: { in: p.descartar } }, data: { discardedAt: agora, discardedBy: quem.userId } });
      const dados: TenantPrisma.ScheduleUpdateInput = {};
      if (p.renomear) dados.name = p.nome;
      if (p.encerrarAgenda) Object.assign(dados, { active: false, closedAt: agora, closedBy: quem.userId, closeReason: MOTIVO_INATIVA });
      if (p.reabrir) Object.assign(dados, { active: true, closedAt: null, closedBy: null, closeReason: null });
      if (d.tipo === 'VINCULADA') Object.assign(dados, { legacySource: sistema, legacyCode: d.a.codigo });
      if (Object.keys(dados).length) await tx.schedule.update({ where: { id: id! }, data: dados });
      auditoria.push({ action: 'migracao.agenda.atualizar', entityType: 'Schedule', entityId: id!, payload: { importacao, codigoLegado: d.a.codigo, mudancas: p.mudancas, versoesNovas: p.novas.length, afetados: p.afetados } });
    }
    for (const [i, v] of p.novas.entries()) await gravarVersao(tx, id!, { numero: p.numero + i, vigenciaDe: v.vigenciaDe, vigenciaAte: v.vigenciaAte, turnos: comUnidades(v.turnos) }, quem.userId);
    if (p.passado.length) materializar.push({ id: id!, faixas: p.passado });
    if (p.desde || p.encerrarAgenda || p.reabrir || d.tipo === 'NOVA') recalcular.push(id!);
    vinculos.push({ codigo: d.a.codigo, alvo: id!, hash: d.a.hash, dados: { ...d.a.registro, cat: d.a.categorias }, origem: d.tipo === 'NOVA' ? 'CRIADO' : 'EXISTENTE' });
  }

  if (materializar.length) {
    const agendas = new Map((await ctx.vagas.carregarAgendas(tx, { id: { in: materializar.map((m) => m.id) } }, fuso)).map((a) => [a.id, a]));
    for (const m of materializar) await materializarPassado(tx, ctx.vagas, agendas.get(m.id)!, m.faixas, fuso, hoje);
  }
  if (recalcular.length) await ctx.vagas.recalcularDias(tx, { agendaIds: recalcular, de: hoje, ate: null, fuso, agora });

  await gravarVinculos(tx, ENTIDADE_AGENDAS, sistema, importacao, agora, vinculos);
  const iguais = args.decisoes.filter((d): d is Extract<DecisaoAgenda, { tipo: 'IGUAL' }> => d.tipo === 'IGUAL');
  const tocar = iguais.filter((d) => d.vinculoId).map((d) => d.vinculoId);
  if (tocar.length) await tocarVinculos(tx, tocar, importacao, agora);
  // A agenda igual cujo vínculo mudou (o legado mudou só o que não muda a agenda): o vínculo guarda o arquivo de agora.
  const regravar = iguais.filter((d) => !d.vinculoId).map((d) => ({ codigo: d.a.codigo, alvo: d.agendaId, hash: d.a.hash, dados: { ...d.a.registro, cat: d.a.categorias }, origem: 'EXISTENTE' as const }));
  if (regravar.length) await gravarVinculos(tx, ENTIDADE_AGENDAS, sistema, importacao, agora, regravar);

  // O código do profissional no legado: o vínculo PROFISSIONAL (os relatórios do legado mostram este código).
  const profissionais = new Map<string, string>();
  for (const d of gravar) if (d.a.codigoProfissional) profissionais.set(d.a.codigoProfissional, d.plano.profissionalId);
  if (profissionais.size)
    await gravarVinculos(
      tx,
      ENTIDADE_PROFISSIONAL,
      sistema,
      importacao,
      agora,
      [...profissionais].map(([c, alvo]) => ({ codigo: c, alvo, hash: hashDe({ alvo }), dados: {}, origem: 'EXISTENTE' as const })),
    );
  await acertarSequencia(tx, 'schedules');
  return { auditoria };
}

// ─── Conferência ──────────────────────────────────────────────────────────────

async function destinoDasAgendas(db: Db, ids: string[]): Promise<Map<string, CategoriasDaLinha>> {
  const rows = await db.schedule.findMany({ where: { id: { in: ids } }, select: { id: true, active: true, unit: { select: { id: true, name: true } } } });
  return new Map(rows.map((s) => [s.id, { UNIDADE: { chave: s.unit.id, rotulo: s.unit.name }, SITUACAO: s.active ? SITUACAO.ATIVA : SITUACAO.INATIVA }]));
}

export const AGENDAS: ImplementacaoDaEntidade<DecisaoAgenda, AgendaLida, DuplicadaDoArquivo> = {
  rotulosDosCampos: ROTULOS,
  motivosDoBanco: { recusas: RECUSAS_DO_BANCO, avisos: AVISOS_DO_BANCO },
  preparar: async (db, sistema) => ({ tipos: await lerTiposDeVaga(db), unidades: await lerMapaDeUnidades(db, sistema) }) satisfies DadosDasAgendas,
  classificador: (ctx) => new ClassificadorDeAgendas(ctx),
  resolverLote: (db, sistema, lote, _r, ctx) => resolverAgendas(db, sistema, lote, ctx),
  contarDecisoes: contarAgendas,
  gravarLote: (tx, a) => gravarAgendas(tx, a),
  conferencia: (db, a) =>
    conferenciaDosVinculos(db, {
      ...a,
      entidade: ENTIDADE_AGENDAS,
      dimensoes: [
        { chave: 'UNIDADE', rotulo: 'Unidade realizadora' },
        { chave: 'SITUACAO', rotulo: 'Situação', ordem: ['ATIVA', 'INATIVA', 'INVALIDA'] },
      ],
      destino: destinoDasAgendas,
      rotulos: { origem: 'Agendas no arquivo', destino: 'Agendas no OmniSaúde ligadas ao arquivo' },
    }),
};
