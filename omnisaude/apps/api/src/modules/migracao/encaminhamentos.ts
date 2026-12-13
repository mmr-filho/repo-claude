import {
  chaveDoValor,
  COLUNAS_ENCAMINHAMENTOS,
  instanteLocal,
  LIMITES_TEXTO,
  localDateString,
  NAO_INFORMADO,
  normalizarCid,
  PRIORIDADES,
  protocoloEncaminhamento,
  SITUACOES_ENCAMINHAMENTO,
  type AvisoMigracao,
  type ListaDaPrevia,
  type MotivoRecusa,
  type PrioridadeRegulacao,
  type RecusaMigracao,
  type SituacaoEncaminhamento,
  type ViaEncaminhamento,
} from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import {
  categoriaDaUnidade,
  categoriaDoMes,
  codigoDaLinha,
  comDetalhe,
  DeParaDoArquivo,
  gravarVinculos,
  hashDe,
  lerCpf,
  lerDataHora,
  lerMapaDeUnidades,
  lerTexto,
  lerVinculos,
  marcarCodigoNaUnidade,
  MAX_TEXTO,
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
  type UnidadeLida,
} from './agenda-legado';
import { pessoasFinais } from './agendamentos';
import { contarAvisos, MAX_RECUSAS_DO_BANCO } from './agendas';
import { ENTIDADE_ATENDIMENTOS } from './atendimentos';
import { conferenciaDosVinculos } from './conferencia-agenda';
import { tabelasDosEncaminhamentos } from './conferencia-atendimento';
import type { ContextoDaEntidade, ImplementacaoDaEntidade, ItemDeAuditoria } from './entidades';
import type { Categoria, QuemImporta } from './pessoas';
import { ENTIDADE_PESSOAS, uuidv7 } from './pessoas-banco';
import type { Acumulador, CategoriasDaLinha, DuplicadaDoArquivo, LinhaClassificada } from './processamento';

/**
 * Importação do histórico dos encaminhamentos do legado (docs/ATENDIMENTO.md, seção 10): um por linha, com a pessoa
 * (pelo vínculo da importação de pessoas, seguindo a unificação), o atendimento de origem (pelo vínculo da importação de
 * atendimentos, opcional), a unidade (pelo código do legado gravado nela ou pelo CNES), quem encaminhou (pelo CPF dos
 * usuários; sem ele, o profissional do atendimento), o destino, a prioridade e a situação pelo de-para da prévia.
 *
 * - Grava referrals com o protocolo novo ENC-AAAA-NNNNNN (o ano da data do encaminhamento e o próximo código da
 *   sequência), o código do legado em legacy_code, a situação original e o que não tem lugar em legacy_data, e o evento
 *   IMPORTADO (com a importação e a linha). O destino, o nome e o CBO dele ficam como eram na importação, e a via é a do
 *   arquivo (vazia, a do destino no catálogo).
 * - A situação vem do de-para ou, sem ela no arquivo, da data mais adiantada do acompanhamento (contrarreferência,
 *   realização, cancelamento, marcação) ou pendente; o pendente é "guia emitida" no externo e "aguardando vaga" no
 *   interno, e o interno não tem contrarreferência (fica realizado, com a data guardada). O interno importado agendado
 *   não liga agendamento (o legado não diz qual): a data marcada fica em legacy_data.
 * - Reimportar: a mesma linha não muda nada (hash); o que mudou no legado é recalculado e gravado, com o evento
 *   IMPORTADO e `data.mudou` (o protocolo não muda); o encaminhamento que o OmniSaúde acompanhou depois da última
 *   importação (um evento que não é da importação nem a guia impressa, ou o agendamento ligado aqui) fica como está, com
 *   o aviso MUDOU_NO_OMNISAUDE; nada se apaga.
 * - Travas da aplicação (docs/ATENDIMENTO.md, seção 5.8): as pessoas (FOR SHARE), os atendimentos de origem (FOR SHARE)
 *   e os encaminhamentos que já existem (FOR NO KEY UPDATE), em ordem de id, relidos depois das travas.
 *
 * Ponto de extensão: um campo do legado que faltar entra nas colunas (COLUNAS_ENCAMINHAMENTOS em @omnisaude/shared), na
 * leitura da linha (classificar) e, sem lugar no encaminhamento, em legacy_data.
 */

type Db = TenantPrisma.TransactionClient;

export const ENTIDADE_ENCAMINHAMENTOS = 'ENCAMINHAMENTOS';
export const MOTIVO_NAO_INFORMADO = 'Não informado no sistema anterior';
export const MOTIVO_CANCELAMENTO_ENCAMINHAMENTO = 'Cancelado no sistema anterior';
const ROTULOS: Record<string, string> = Object.fromEntries(COLUNAS_ENCAMINHAMENTOS.map((c) => [c.campo, c.rotulo]));

/** A situação do arquivo (o de-para): o pendente e a contrarreferência dependem da via. */
type SituacaoDoArquivo = 'PENDENTE' | 'AGENDADO' | 'REALIZADO' | 'CONTRARREFERENCIA' | 'CANCELADO';

const OPCOES_SITUACAO: Record<SituacaoDoArquivo, string> = {
  PENDENTE: 'Pendente (guia emitida ou aguardando vaga)',
  AGENDADO: 'Agendado (marcado no destino)',
  REALIZADO: 'Realizado',
  CONTRARREFERENCIA: 'Contrarreferência recebida',
  CANCELADO: 'Cancelado',
};

const SITUACAO_POR_NOME: Record<string, SituacaoDoArquivo> = {
  PENDENTE: 'PENDENTE',
  EMITIDO: 'PENDENTE',
  EMITIDA: 'PENDENTE',
  'GUIA EMITIDA': 'PENDENTE',
  AGUARDANDO: 'PENDENTE',
  'AGUARDANDO VAGA': 'PENDENTE',
  SOLICITADO: 'PENDENTE',
  SOLICITADA: 'PENDENTE',
  ENCAMINHADO: 'PENDENTE',
  ENCAMINHADA: 'PENDENTE',
  AGENDADO: 'AGENDADO',
  AGENDADA: 'AGENDADO',
  MARCADO: 'AGENDADO',
  MARCADA: 'AGENDADO',
  REALIZADO: 'REALIZADO',
  REALIZADA: 'REALIZADO',
  ATENDIDO: 'REALIZADO',
  ATENDIDA: 'REALIZADO',
  EXECUTADO: 'REALIZADO',
  EXECUTADA: 'REALIZADO',
  CONTRARREFERENCIA: 'CONTRARREFERENCIA',
  'CONTRA REFERENCIA': 'CONTRARREFERENCIA',
  'CONTRA-REFERENCIA': 'CONTRARREFERENCIA',
  'CONTRARREFERENCIA RECEBIDA': 'CONTRARREFERENCIA',
  CONTRARREFERENCIADO: 'CONTRARREFERENCIA',
  CANCELADO: 'CANCELADO',
  CANCELADA: 'CANCELADO',
};

/** A situação: os nomes inequívocos sozinhos; os outros se escolhem na prévia. */
export const DE_PARA_SITUACAO_ENCAMINHAMENTO: DefinicaoDePara = {
  campo: 'situacao',
  rotulo: 'Situação do encaminhamento',
  opcoes: (Object.keys(OPCOES_SITUACAO) as SituacaoDoArquivo[]).map((s) => ({ codigo: s, rotulo: OPCOES_SITUACAO[s] })),
  automatico: (chave) => SITUACAO_POR_NOME[chave] ?? null,
};

const PRIORIDADE_POR_NOME: Record<string, PrioridadeRegulacao> = {
  VERMELHA: 'VERMELHA',
  VERMELHO: 'VERMELHA',
  EMERGENCIA: 'VERMELHA',
  AMARELA: 'AMARELA',
  AMARELO: 'AMARELA',
  URGENCIA: 'AMARELA',
  URGENTE: 'AMARELA',
  VERDE: 'VERDE',
  PRIORIDADE: 'VERDE',
  PRIORITARIO: 'VERDE',
  PRIORITARIA: 'VERDE',
  AZUL: 'AZUL',
  ELETIVO: 'AZUL',
  ELETIVA: 'AZUL',
  ROTINA: 'AZUL',
  NORMAL: 'AZUL',
};
const ROTULO_PRIORIDADE: Record<PrioridadeRegulacao, string> = { VERMELHA: 'vermelha', AMARELA: 'amarela', VERDE: 'verde', AZUL: 'azul' };

/** A prioridade: a cor ou o nome (emergência, urgência, prioridade, eletivo); vazio (ou sem a coluna), eletivo. */
export const DE_PARA_PRIORIDADE: DefinicaoDePara = {
  campo: 'prioridade',
  rotulo: 'Prioridade',
  opcoes: (Object.keys(PRIORIDADES) as PrioridadeRegulacao[]).map((p) => ({ codigo: p, rotulo: `${PRIORIDADES[p].label} (${ROTULO_PRIORIDADE[p]})` })),
  automatico: (chave) => PRIORIDADE_POR_NOME[chave] ?? null,
  padraoDoVazio: 'AZUL',
};

/** Um destino do catálogo (as opções do de-para do destino). */
interface DestinoDoCatalogo {
  id: string;
  codigo: string;
  nome: string;
  via: ViaEncaminhamento;
  cbo: string | null;
  ativo: boolean;
}

/** O destino: as opções são os destinos do catálogo (também os inativos, para o histórico); o código ou o nome igual é reconhecido sozinho. */
function deParaDoDestino(destinos: readonly DestinoDoCatalogo[]): DefinicaoDePara {
  const porChave = new Map<string, string>();
  for (const d of destinos) for (const k of [d.codigo, d.codigo.replace(/_/g, ' '), d.nome]) porChave.set(chaveDoValor(k), d.codigo);
  return {
    campo: 'destino',
    rotulo: 'Destino',
    opcoes: destinos.map((d) => ({ codigo: d.codigo, rotulo: d.ativo ? d.nome : `${d.nome} (inativo)` })),
    automatico: (k) => porChave.get(k) ?? null,
  };
}

/** A via: interno ou externo (também I ou E); vazio (ou sem a coluna), a do destino no catálogo. Null: inválida. */
function lerVia(texto: string, doDestino: ViaEncaminhamento | undefined): ViaEncaminhamento | null {
  const s = semAcento(texto);
  if (!s) return doDestino ?? 'EXTERNO';
  if (s === 'E' || s === 'EXTERNO' || s === 'EXTERNA') return 'EXTERNO';
  if (s === 'I' || s === 'INTERNO' || s === 'INTERNA') return 'INTERNO';
  return null;
}

/** A situação gravada: a do arquivo na via (o pendente e a contrarreferência do interno). */
function situacaoNaVia(s: SituacaoDoArquivo, via: ViaEncaminhamento): SituacaoEncaminhamento {
  if (s === 'PENDENTE') return via === 'EXTERNO' ? 'EMITIDO' : 'AGUARDANDO_VAGA';
  if (s === 'CONTRARREFERENCIA' && via === 'INTERNO') return 'REALIZADO';
  return s;
}

const SEM_SITUACAO: Categoria = { chave: NAO_INFORMADO, rotulo: 'Não informada' };
const SEM_DE_PARA: Categoria = { chave: 'SEM_DE_PARA', rotulo: 'Sem de-para' };
const SEM_UNIDADE: Categoria = { chave: 'SEM_UNIDADE', rotulo: 'Unidade não encontrada' };
const ORDEM_SITUACOES = [...Object.keys(SITUACOES_ENCAMINHAMENTO), SEM_DE_PARA.chave, NAO_INFORMADO];
const categoriaDaSituacao = (s: SituacaoEncaminhamento): Categoria => ({ chave: s, rotulo: SITUACOES_ENCAMINHAMENTO[s] });
const dataBr = (d: string) => d.split('-').reverse().join('/');

// ─── A passada pelo arquivo ───────────────────────────────────────────────────

/** Data com a hora (null: só a data, 00:00 no instante). */
interface DataLida {
  data: string;
  hora: string | null;
}

/** O encaminhamento aceito pela passada. */
export interface EncaminhamentoLido {
  linha: number;
  ordem: number;
  codigo: string;
  paciente: string;
  data: DataLida;
  /** O atendimento de origem (o código do legado); undefined: a coluna não veio (o que já existe fica com o que tinha). */
  atendimento: string | null | undefined;
  destino: string;
  via: ViaEncaminhamento;
  prioridade: PrioridadeRegulacao;
  motivo: string;
  cid: string | null;
  unidade: RefDeUnidade;
  solicitante: { cpf: string | null; nome: string | null };
  situacao: SituacaoEncaminhamento;
  situacaoOriginal: string | null;
  marcadaEm: DataLida | null;
  realizadaEm: DataLida | null;
  contrarreferenciaEm: DataLida | null;
  canceladaEm: DataLida | null;
  motivoCancelamento: string | null;
  avisos: AvisoDaLinha[];
  hash: string;
  categorias: CategoriasDaLinha;
}

interface DadosDosEncaminhamentos {
  destinos: DestinoDoCatalogo[];
  unidades: MapaDeUnidades;
}

class ClassificadorDeEncaminhamentos {
  private readonly porCodigo = new Map<string, { linha: number; hash: string }>();
  private readonly valores: DeParaDoArquivo;
  private readonly dados: DadosDosEncaminhamentos;
  private readonly destinoPorCodigo: Map<string, DestinoDoCatalogo>;

  constructor(private readonly ctx: ContextoDaEntidade) {
    this.dados = ctx.dados as DadosDosEncaminhamentos;
    this.destinoPorCodigo = new Map(this.dados.destinos.map((d) => [d.codigo, d]));
    this.valores = new DeParaDoArquivo([deParaDoDestino(this.dados.destinos), DE_PARA_PRIORIDADE, DE_PARA_SITUACAO_ENCAMINHAMENTO], ctx.dePara);
  }

  classificar(linha: number, ordem: number, v: Record<string, string>): LinhaClassificada<EncaminhamentoLido, DuplicadaDoArquivo> {
    const t = (c: string) => (v[c] ?? '').trim();
    const { planilha, hoje } = this.ctx;
    const cod = codigoDaLinha(v.codigo_encaminhamento);
    const data = t('data') ? lerDataHora(t('data'), planilha) : null;
    // Cada valor com de-para passa uma vez pelo de-para (que conta as linhas de cada valor para a prévia).
    const destinoTexto = t('destino');
    const destino = destinoTexto ? this.valores.resolver('destino', destinoTexto) : null;
    const prioridade = 'prioridade' in v ? (this.valores.resolver('prioridade', t('prioridade')) as PrioridadeRegulacao | null) : 'AZUL';
    const situacaoTexto = t('situacao');
    const situacaoDoArquivo = situacaoTexto ? (this.valores.resolver('situacao', situacaoTexto) as SituacaoDoArquivo | null) : null;
    const doCatalogo = destino ? this.destinoPorCodigo.get(destino) : undefined;
    const via = lerVia(t('via'), doCatalogo?.via);
    const unidade = refDeUnidade(t('unidade'), v.unidade_cnes);

    // As datas do acompanhamento (a situação sem a coluna vem delas).
    const erros: PendenciaDaLinha<MotivoRecusa>[] = [];
    const avisos: AvisoDaLinha[] = [];
    const erro = (motivo: MotivoRecusa, campo: string, valor?: string | null, mensagem?: string) => erros.push({ motivo, campo, ...(valor ? { valor: valorCurto(valor) } : {}), ...(mensagem ? { mensagem } : {}) });
    const acompanhamento = (campo: string, podeSerFutura: boolean): DataLida | null => {
      if (!t(campo)) return null;
      const d = lerDataHora(t(campo), planilha);
      if (!d) erro('DATA_INVALIDA', campo, t(campo));
      else if (!podeSerFutura && d.data > hoje) erro('DATA_FUTURA', campo, t(campo));
      else if (data && d.data < data.data) erro('DATA_INVALIDA', campo, t(campo), comDetalhe('DATA_INVALIDA', 'antes da data do encaminhamento'));
      else return d;
      return null;
    };
    const marcadaEm = acompanhamento('data_marcada', true);
    const realizadaEm = acompanhamento('data_realizacao', false);
    const contrarreferenciaEm = acompanhamento('data_contrarreferencia', false);
    const canceladaEm = acompanhamento('data_cancelamento', false);
    const situacaoLida: SituacaoDoArquivo | null = situacaoTexto
      ? situacaoDoArquivo
      : contrarreferenciaEm
        ? 'CONTRARREFERENCIA'
        : realizadaEm
          ? 'REALIZADO'
          : canceladaEm
            ? 'CANCELADO'
            : marcadaEm
              ? 'AGENDADO'
              : 'PENDENTE';
    const situacao = situacaoLida && via ? situacaoNaVia(situacaoLida, via) : null;
    const categorias: CategoriasDaLinha = {
      MES: categoriaDoMes(data?.data ?? null),
      DESTINO: !destinoTexto ? { chave: NAO_INFORMADO, rotulo: 'Não informado' } : doCatalogo ? { chave: doCatalogo.id, rotulo: doCatalogo.nome } : SEM_DE_PARA,
      SITUACAO: situacao ? categoriaDaSituacao(situacao) : situacaoTexto && !situacaoDoArquivo ? SEM_DE_PARA : SEM_SITUACAO,
      UNIDADE: categoriaDaUnidade(unidadeDoMapa(this.dados.unidades, unidade), SEM_UNIDADE),
    };
    if (cod.motivo) return { tipo: 'RECUSADA', linha, ordem, codigo: cod.codigo, recusas: [recusaDaLinha(linha, cod.codigo, { motivo: cod.motivo, campo: 'codigo_encaminhamento' })], categorias };

    // A data, a pessoa e o atendimento de origem.
    if (!t('data')) erro('CAMPO_OBRIGATORIO', 'data');
    else if (!data) erro('DATA_INVALIDA', 'data', t('data'));
    else if (data.data > hoje) erro('DATA_FUTURA', 'data', t('data'));
    const codigoPaciente = lerTexto(v.codigo_paciente, 40);
    if (!codigoPaciente.valor) erro('CAMPO_OBRIGATORIO', 'codigo_paciente');
    else if (codigoPaciente.cortado) erro('VALOR_INVALIDO', 'codigo_paciente', t('codigo_paciente'));
    const atendimento = lerTexto(v.codigo_atendimento, 40);
    if (atendimento.cortado) erro('VALOR_INVALIDO', 'codigo_atendimento', t('codigo_atendimento'));

    // O destino, a via, a prioridade e a situação (de-para).
    if (!destinoTexto) erro('CAMPO_OBRIGATORIO', 'destino');
    else if (!doCatalogo)
      erro('VALOR_SEM_DE_PARA', 'destino', destinoTexto, comDetalhe('VALOR_SEM_DE_PARA', `"${valorCurto(destinoTexto)}" (cadastre o destino no catálogo dos encaminhamentos ou escolha um no de-para)`));
    if (!via) erro('VALOR_INVALIDO', 'via', t('via'));
    if (prioridade === null) erro('VALOR_SEM_DE_PARA', 'prioridade', t('prioridade'));
    if (situacaoTexto && !situacaoDoArquivo) erro('VALOR_SEM_DE_PARA', 'situacao', situacaoTexto);

    // O motivo, o CID, a unidade e quem encaminhou.
    const motivo = lerTexto(v.motivo, LIMITES_TEXTO.justificativaMax);
    if (motivo.cortado) avisos.push({ motivo: 'TEXTO_CORTADO', campo: 'motivo' });
    let cid: string | null = null;
    if (t('cid')) {
      cid = normalizarCid(t('cid'));
      if (!cid) avisos.push({ motivo: 'CID_INVALIDO', campo: 'cid', valor: valorCurto(t('cid')) });
    }
    if (!unidade) erro('CAMPO_OBRIGATORIO', 'unidade');
    const cpf = t('cpf_solicitante') ? lerCpf(t('cpf_solicitante')) : null;
    if (t('cpf_solicitante') && !cpf) erro('CPF_INVALIDO', 'cpf_solicitante');
    const nomeSolicitante = lerTexto(v.nome_solicitante, 150).valor;
    const motivoCancelamento = lerTexto(v.motivo_cancelamento, MAX_TEXTO);
    if (motivoCancelamento.cortado) avisos.push({ motivo: 'TEXTO_CORTADO', campo: 'motivo_cancelamento' });

    if (erros.length) return { tipo: 'RECUSADA', linha, ordem, codigo: cod.codigo, recusas: erros.map((e) => recusaDaLinha(linha, cod.codigo, e)), categorias };

    const codigo = cod.codigo!;
    const semColunaDoAtendimento = !('codigo_atendimento' in v);
    const hash = hashDe({
      codigo,
      paciente: codigoPaciente.valor,
      data,
      atendimento: semColunaDoAtendimento ? undefined : atendimento.valor,
      destino,
      via,
      prioridade,
      motivo: motivo.valor,
      cid,
      unidade: [unidade!.codigo, unidade!.cnes],
      solicitante: [cpf, nomeSolicitante],
      situacao,
      situacaoOriginal: situacaoTexto ? valorCurto(situacaoTexto) : null,
      marcadaEm,
      realizadaEm,
      contrarreferenciaEm,
      canceladaEm,
      motivoCancelamento: motivoCancelamento.valor,
    });
    const primeira = this.porCodigo.get(codigo);
    if (primeira)
      return {
        tipo: 'DUPLICADA',
        duplicada: { linha, ordem, codigo, criterio: 'CODIGO', linhaOriginal: primeira.linha, codigoOriginal: codigo, dadosDiferentes: primeira.hash !== hash.slice(0, 16), categorias },
        avisos,
      };
    this.porCodigo.set(codigo, { linha, hash: hash.slice(0, 16) });
    return {
      tipo: 'VALIDA',
      valida: {
        linha,
        ordem,
        codigo,
        paciente: codigoPaciente.valor!,
        data: data!,
        atendimento: semColunaDoAtendimento ? undefined : atendimento.valor,
        destino: destino!,
        via: via!,
        prioridade: prioridade!,
        motivo: motivo.valor ?? MOTIVO_NAO_INFORMADO,
        cid,
        unidade: unidade!,
        solicitante: { cpf, nome: nomeSolicitante },
        situacao: situacao!,
        situacaoOriginal: situacaoTexto ? valorCurto(situacaoTexto) : null,
        marcadaEm,
        realizadaEm,
        contrarreferenciaEm,
        canceladaEm,
        motivoCancelamento: motivoCancelamento.valor,
        avisos,
        hash,
        categorias,
      },
    };
  }

  dePara() {
    return this.valores.resumo();
  }
}

// ─── O banco ──────────────────────────────────────────────────────────────────

const SELECT_ENCAMINHAMENTO = {
  id: true,
  protocol: true,
  patientId: true,
  encounterId: true,
  unitId: true,
  destinationId: true,
  route: true,
  requesterId: true,
  priority: true,
  reason: true,
  cid: true,
  status: true,
  externalScheduledAt: true,
  performedAt: true,
  counterReferralAt: true,
  cancelledAt: true,
  cancelReason: true,
  createdAt: true,
  legacyData: true,
} as const;

type EncaminhamentoDoBanco = TenantPrisma.ReferralGetPayload<{ select: typeof SELECT_ENCAMINHAMENTO }>;

/**
 * Os encaminhamentos que o OmniSaúde acompanhou depois da última importação: com um evento que não é da importação nem a
 * guia impressa depois do último evento da importação, ou com o agendamento ligado aqui. A reimportação não passa por
 * cima deles (aviso MUDOU_NO_OMNISAUDE).
 */
async function acompanhadosNoOmniSaude(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT r.id::text AS id FROM referrals r
     WHERE r.id = ANY(${ids}::uuid[])
       AND (r.appointment_id IS NOT NULL
         OR EXISTS (SELECT 1 FROM referral_events v
                     WHERE v.referral_id = r.id AND v.kind NOT IN ('IMPORTADO', 'GUIA_IMPRESSA')
                       AND v.at > COALESCE((SELECT max(i.at) FROM referral_events i WHERE i.referral_id = r.id AND i.kind = 'IMPORTADO'), '-infinity'::timestamp)))`;
  return new Set(rows.map((r) => r.id));
}

/** O encaminhamento como fica gravado (o novo e o que muda). */
interface PlanoDoEncaminhamento {
  id: string;
  pacienteId: string;
  atendimentoId: string | null;
  unidadeId: string;
  destino: DestinoDoCatalogo;
  via: ViaEncaminhamento;
  solicitanteId: string | null;
  solicitanteCbo: string | null;
  prioridade: PrioridadeRegulacao;
  motivo: string;
  cid: string | null;
  situacao: SituacaoEncaminhamento;
  marcadoEm: Date | null;
  realizadoEm: Date | null;
  contrarreferenciaEm: Date | null;
  canceladoEm: Date | null;
  motivoCancelamento: string | null;
  criadoEm: Date;
  legado: Record<string, unknown>;
}

type DecisaoEncaminhamento =
  | { tipo: 'RECUSADA'; a: EncaminhamentoLido; recusa: RecusaMigracao }
  | { tipo: 'IGUAL'; a: EncaminhamentoLido; encaminhamentoId: string; vinculoId: string | null; situacao: SituacaoEncaminhamento; avisos: AvisoDaLinha[] }
  | {
      tipo: 'NOVO' | 'ALTERADO' | 'VINCULADO';
      a: EncaminhamentoLido;
      plano: PlanoDoEncaminhamento;
      /** A situação de antes (o que já existia). */
      de: SituacaoEncaminhamento | null;
      protocolo: string | null;
      mudancas: string[];
      atendimentoNovo: boolean;
      avisos: AvisoDaLinha[];
      marcarCodigo: { unidade: UnidadeLida; codigo: string } | null;
    };

type Gravada = Extract<DecisaoEncaminhamento, { tipo: 'NOVO' | 'ALTERADO' | 'VINCULADO' }>;

async function resolverEncaminhamentos(db: Db, sistema: string, lote: EncaminhamentoLido[], ctx: ContextoDaEntidade): Promise<DecisaoEncaminhamento[]> {
  if (!lote.length) return [];
  const { fuso } = ctx;
  const aplicacao = ctx.modo === 'APLICACAO';
  const codigos = lote.map((a) => a.codigo);

  // As pessoas, os atendimentos de origem e os encaminhamentos que já existem (pelo vínculo ou pelo código do legado).
  const [vinculosPessoa, vinculosAtendimento, vinculos, porCodigoLegado] = await Promise.all([
    lerVinculos(
      db,
      ENTIDADE_PESSOAS,
      sistema,
      lote.map((a) => a.paciente),
    ),
    lerVinculos(
      db,
      ENTIDADE_ATENDIMENTOS,
      sistema,
      lote.flatMap((a) => (a.atendimento ? [a.atendimento] : [])),
    ),
    lerVinculos(db, ENTIDADE_ENCAMINHAMENTOS, sistema, codigos),
    db.referral.findMany({ where: { legacySource: sistema, legacyCode: { in: codigos } }, select: { id: true, legacyCode: true } }),
  ]);
  const idDoExistente = new Map<string, string>();
  for (const r of porCodigoLegado) idDoExistente.set(r.legacyCode!, r.id);
  for (const v of vinculos.values()) idDoExistente.set(v.codigo, v.alvo);
  const pessoas = await pessoasFinais(
    db,
    [...vinculosPessoa.values()].map((v) => v.alvo),
  );
  const idsExistentes = [...new Set(idDoExistente.values())].sort();
  const idsAtendimentos = [...new Set([...vinculosAtendimento.values()].map((v) => v.alvo))].sort();

  // Na aplicação, as travas na ordem do encaminhamento: as pessoas, os atendimentos de origem e os encaminhamentos.
  const idsPessoas = [...new Set([...pessoas.values()].map((p) => p.id))].sort();
  if (aplicacao && idsPessoas.length) {
    const travadas = await db.$queryRaw<{ id: string; merged_into_id: string | null }[]>`
      SELECT id::text AS id, merged_into_id::text AS merged_into_id FROM patients WHERE id = ANY(${idsPessoas}::uuid[]) ORDER BY id FOR SHARE`;
    const agora = new Map(travadas.map((p) => [p.id, p]));
    for (const [origem, p] of pessoas) if (!agora.get(p.id) || agora.get(p.id)!.merged_into_id) pessoas.delete(origem);
  }
  if (aplicacao && idsAtendimentos.length) await db.$queryRaw`SELECT id FROM encounters WHERE id = ANY(${idsAtendimentos}::uuid[]) ORDER BY id FOR SHARE`;
  if (aplicacao && idsExistentes.length) await db.$queryRaw`SELECT id FROM referrals WHERE id = ANY(${idsExistentes}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
  const [existentesLidos, atendimentosLidos, acompanhados] = await Promise.all([
    idsExistentes.length ? db.referral.findMany({ where: { id: { in: idsExistentes } }, select: SELECT_ENCAMINHAMENTO }) : Promise.resolve([] as EncaminhamentoDoBanco[]),
    idsAtendimentos.length ? db.encounter.findMany({ where: { id: { in: idsAtendimentos } }, select: { id: true, patientId: true, responsibleId: true, legacyData: true } }) : Promise.resolve([]),
    acompanhadosNoOmniSaude(db, idsExistentes),
  ]);
  const existentes = new Map(existentesLidos.map((r) => [r.id, r]));
  const atendimentos = new Map(atendimentosLidos.map((e) => [e.id, e]));

  // O catálogo de destinos, quem encaminhou (pelo CPF) e as unidades (pelo código do legado ou pelo CNES).
  const [destinos, usuarios, unidades] = await Promise.all([
    db.referralDestination.findMany({ where: { code: { in: [...new Set(lote.map((a) => a.destino))] } }, select: { id: true, code: true, name: true, route: true, cbo: true, active: true } }),
    db.user.findMany({ where: { cpf: { in: [...new Set(lote.flatMap((a) => (a.solicitante.cpf ? [a.solicitante.cpf] : [])))] } }, select: { id: true, cpf: true } }),
    UnidadesDoLegado.carregar(
      db,
      sistema,
      lote.map((a) => a.unidade),
    ),
  ]);
  const destinoPorCodigo = new Map(destinos.map((d) => [d.code, { id: d.id, codigo: d.code, nome: d.name, via: d.route as ViaEncaminhamento, cbo: d.cbo, ativo: d.active }]));
  const usuarioPorCpf = new Map(usuarios.map((u) => [u.cpf, u.id]));
  const instante = (x: DataLida) => instanteLocal(x.data, x.hora ?? '00:00', fuso);

  const out: DecisaoEncaminhamento[] = [];
  for (const a of lote) {
    const recusar = (motivo: MotivoRecusa, campo: string, valor?: string | null) => out.push({ tipo: 'RECUSADA', a, recusa: recusaDaLinha(a.linha, a.codigo, { motivo, campo, valor: valor ? valorCurto(valor) : null }) });
    const vPessoa = vinculosPessoa.get(a.paciente);
    const pessoa = vPessoa ? pessoas.get(vPessoa.alvo) : undefined;
    if (!pessoa) {
      recusar('PESSOA_NAO_IMPORTADA', 'codigo_paciente', a.paciente);
      continue;
    }
    const unidade = unidades.achar(a.unidade);
    if (!unidade || unidade.externa) {
      recusar('UNIDADE_NAO_ENCONTRADA', 'unidade', a.unidade.codigo ?? a.unidade.cnes);
      continue;
    }
    const destino = destinoPorCodigo.get(a.destino);
    if (!destino) {
      recusar('VALOR_SEM_DE_PARA', 'destino', a.destino);
      continue;
    }
    const idExistente = idDoExistente.get(a.codigo);
    const existente = idExistente ? existentes.get(idExistente) : undefined;
    // O atendimento de origem: o do arquivo ou, sem a coluna, o que o encaminhamento que já existe tem.
    let atendimento: { id: string; responsibleId: string | null; legacyData: unknown } | null = null;
    if (a.atendimento) {
      const v = vinculosAtendimento.get(a.atendimento);
      const e = v ? atendimentos.get(v.alvo) : undefined;
      if (!e) {
        recusar('ATENDIMENTO_NAO_IMPORTADO', 'codigo_atendimento', a.atendimento);
        continue;
      }
      if (e.patientId !== pessoa.id) {
        recusar('ATENDIMENTO_DE_OUTRA_PESSOA', 'codigo_atendimento', a.atendimento);
        continue;
      }
      atendimento = e;
    }
    const atendimentoId = a.atendimento === undefined ? (existente?.encounterId ?? null) : (atendimento?.id ?? null);
    const vinculo = vinculos.get(a.codigo);
    const avisos = [...a.avisos];

    if (existente) {
      if (existente.patientId !== pessoa.id) {
        recusar('REGISTRO_DE_OUTRA_PESSOA', 'codigo_paciente', a.paciente);
        continue;
      }
      const situacaoAqui = existente.status as SituacaoEncaminhamento;
      if (vinculo && vinculo.alvo === existente.id && vinculo.hash === a.hash) {
        out.push({ tipo: 'IGUAL', a, encaminhamentoId: existente.id, vinculoId: vinculo.id, situacao: situacaoAqui, avisos });
        continue;
      }
      if (acompanhados.has(existente.id)) {
        avisos.push({ motivo: 'MUDOU_NO_OMNISAUDE', campo: 'situacao', valor: valorCurto(`${SITUACOES_ENCAMINHAMENTO[situacaoAqui] ?? situacaoAqui} no OmniSaúde (${existente.protocol})`) });
        out.push({ tipo: 'IGUAL', a, encaminhamentoId: existente.id, vinculoId: null, situacao: situacaoAqui, avisos });
        continue;
      }
    }

    // Quem encaminhou: pelo CPF; sem o CPF, o profissional do atendimento de origem.
    let solicitanteId: string | null = null;
    if (a.solicitante.cpf) {
      solicitanteId = usuarioPorCpf.get(a.solicitante.cpf) ?? null;
      if (!solicitanteId) avisos.push({ motivo: 'SOLICITANTE_NAO_ENCONTRADO', campo: 'cpf_solicitante', ...(a.solicitante.nome ? { valor: valorCurto(a.solicitante.nome) } : {}) });
    } else if (atendimento?.responsibleId) solicitanteId = atendimento.responsibleId;
    const cboDoAtendimento = (atendimento?.legacyData as { cbo?: string } | null)?.cbo ?? null;
    const externo = a.via === 'EXTERNO';
    const cancelado = a.situacao === 'CANCELADO';
    const iso = (x: DataLida | null) => (x ? instante(x).toISOString() : null);
    const plano: PlanoDoEncaminhamento = {
      id: existente?.id ?? (aplicacao ? uuidv7() : `previa:${a.codigo}`),
      pacienteId: pessoa.id,
      atendimentoId,
      unidadeId: unidade.id,
      destino,
      via: a.via,
      solicitanteId,
      solicitanteCbo: solicitanteId && atendimento && solicitanteId === atendimento.responsibleId && cboDoAtendimento ? cboDoAtendimento : null,
      prioridade: a.prioridade,
      motivo: a.motivo,
      cid: a.cid,
      situacao: a.situacao,
      marcadoEm: externo && a.marcadaEm ? instante(a.marcadaEm) : null,
      realizadoEm: a.realizadaEm ? instante(a.realizadaEm) : null,
      contrarreferenciaEm: externo && a.contrarreferenciaEm ? instante(a.contrarreferenciaEm) : null,
      canceladoEm: cancelado ? instante(a.canceladaEm ?? a.data) : null,
      motivoCancelamento: cancelado ? (a.motivoCancelamento ?? MOTIVO_CANCELAMENTO_ENCAMINHAMENTO) : null,
      criadoEm: instante(a.data),
      legado: {
        ...(a.situacaoOriginal ? { situacao: a.situacaoOriginal } : {}),
        ...(a.atendimento === undefined ? {} : a.atendimento ? { atendimento: a.atendimento } : {}),
        ...(a.solicitante.cpf && !solicitanteId ? { solicitante: { cpf: a.solicitante.cpf, nome: a.solicitante.nome } } : {}),
        ...(!a.solicitante.cpf && a.solicitante.nome ? { solicitante: { nome: a.solicitante.nome } } : {}),
        // O que não tem coluna na via (o interno não guarda a marcação fora nem a contrarreferência) e o cancelamento de quem não está cancelado.
        ...(!externo && a.marcadaEm ? { marcadaEm: iso(a.marcadaEm) } : {}),
        ...(!externo && a.contrarreferenciaEm ? { contrarreferenciaEm: iso(a.contrarreferenciaEm) } : {}),
        ...(!cancelado && a.canceladaEm ? { canceladaEm: iso(a.canceladaEm) } : {}),
        ...(!cancelado && a.motivoCancelamento ? { motivoCancelamento: a.motivoCancelamento } : {}),
        ...(a.motivo === MOTIVO_NAO_INFORMADO ? { semMotivo: true } : {}),
      },
    };
    const marcarCodigo = a.unidade.codigo && !unidade.codigoLegado && a.unidade.codigo !== unidade.cnes ? { unidade, codigo: a.unidade.codigo } : null;
    const mudancas = existente ? oQueMuda(existente, plano) : [];
    if (existente && vinculo && !mudancas.length) {
      out.push({ tipo: 'IGUAL', a, encaminhamentoId: existente.id, vinculoId: null, situacao: existente.status as SituacaoEncaminhamento, avisos });
      continue;
    }
    out.push({
      tipo: !existente ? 'NOVO' : vinculo ? 'ALTERADO' : 'VINCULADO',
      a,
      plano,
      de: existente ? (existente.status as SituacaoEncaminhamento) : null,
      protocolo: existente?.protocol ?? null,
      mudancas,
      atendimentoNovo: !!atendimentoId && atendimentoId !== (existente?.encounterId ?? null),
      avisos,
      marcarCodigo,
    });
  }
  return out;
}

const tempo = (d: Date | null) => d?.getTime() ?? null;

/** O que muda no encaminhamento que já existia (os nomes para a lista da prévia e o evento). */
function oQueMuda(e: EncaminhamentoDoBanco, p: PlanoDoEncaminhamento): string[] {
  const m: string[] = [];
  if (e.status !== p.situacao) m.push('situação');
  if (tempo(e.createdAt) !== tempo(p.criadoEm)) m.push('data');
  if (e.destinationId !== p.destino.id || e.route !== p.via) m.push('destino');
  if (e.priority !== p.prioridade) m.push('prioridade');
  if (e.reason !== p.motivo || (e.cid ?? null) !== p.cid) m.push('motivo');
  if (e.unitId !== p.unidadeId) m.push('unidade');
  if ((e.encounterId ?? null) !== p.atendimentoId) m.push('atendimento');
  if ((e.requesterId ?? null) !== p.solicitanteId) m.push('quem encaminhou');
  if (tempo(e.externalScheduledAt) !== tempo(p.marcadoEm) || tempo(e.performedAt) !== tempo(p.realizadoEm) || tempo(e.counterReferralAt) !== tempo(p.contrarreferenciaEm)) m.push('acompanhamento');
  if (tempo(e.cancelledAt) !== tempo(p.canceladoEm) || (e.cancelReason ?? null) !== p.motivoCancelamento) m.push('cancelamento');
  if (hashDe(e.legacyData ?? {}) !== hashDe(p.legado)) m.push('dados do sistema anterior');
  return m;
}

// ─── Contagem e listas da prévia ──────────────────────────────────────────────

const LISTA_NOVOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'encaminhamentosNovos',
  rotulo: 'Encaminhamentos novos',
  descricao: 'Os encaminhamentos que a importação cria (amostra): cada um ganha o protocolo do OmniSaúde na aplicação.',
  colunas: ['Código no sistema anterior', 'Data', 'Destino', 'Via', 'Prioridade', 'Situação'],
};
const LISTA_ALTERADOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'encaminhamentosAlterados',
  rotulo: 'Encaminhamentos que mudam',
  descricao: 'Encaminhamentos já importados que mudaram no sistema anterior: o que mudou é atualizado (o protocolo continua o mesmo).',
  colunas: ['Código no sistema anterior', 'Protocolo', 'O que muda'],
};

const AVISOS_DO_BANCO: ReadonlySet<string> = new Set(['SOLICITANTE_NAO_ENCONTRADO', 'MUDOU_NO_OMNISAUDE']);
const RECUSAS_DO_BANCO: ReadonlySet<string> = new Set(['PESSOA_NAO_IMPORTADA', 'UNIDADE_NAO_ENCONTRADA', 'ATENDIMENTO_NAO_IMPORTADO', 'ATENDIMENTO_DE_OUTRA_PESSOA', 'REGISTRO_DE_OUTRA_PESSOA']);
const VIA_CURTA: Record<ViaEncaminhamento, string> = { INTERNO: 'Interno', EXTERNO: 'Externo' };
const PARA_ACOMPANHAR: readonly SituacaoEncaminhamento[] = ['EMITIDO', 'AGUARDANDO_VAGA', 'AGENDADO'];

function contarEncaminhamentos(acc: Acumulador, decisoes: DecisaoEncaminhamento[], _referencia: string, recusasDoBanco?: RecusaMigracao[], avisosDoBanco?: AvisoMigracao[]) {
  const avisosDaLinha = (d: { a: EncaminhamentoLido; avisos: AvisoDaLinha[] }) => d.avisos.map((aviso) => ({ linha: d.a.linha, aviso }));
  for (const d of decisoes) {
    if (d.tipo === 'RECUSADA') {
      acc.recusada([d.recusa], d.a.categorias);
      if (recusasDoBanco && recusasDoBanco.length < MAX_RECUSAS_DO_BANCO) recusasDoBanco.push(d.recusa);
      continue;
    }
    if (d.tipo === 'IGUAL') {
      acc.contar('iguais');
      contarAvisos(acc, d.a.codigo, avisosDaLinha(d), AVISOS_DO_BANCO, avisosDoBanco);
      continue;
    }
    const p = d.plano;
    acc.contar(d.tipo === 'NOVO' ? 'novos' : d.tipo === 'ALTERADO' ? 'alterados' : 'vinculados');
    if (d.atendimentoNovo) acc.extra('atendimentosLigados');
    if (PARA_ACOMPANHAR.includes(p.situacao)) acc.extra('paraAcompanhar');
    if (p.situacao === 'CANCELADO') acc.extra('cancelados');
    if (d.tipo === 'NOVO')
      acc.naLista(LISTA_NOVOS, {
        linha: d.a.linha,
        codigo: d.a.codigo,
        valores: [d.a.codigo, dataBr(d.a.data.data), p.destino.nome, VIA_CURTA[p.via], PRIORIDADES[p.prioridade].label, SITUACOES_ENCAMINHAMENTO[p.situacao]],
      });
    else if (d.mudancas.length) acc.naLista(LISTA_ALTERADOS, { linha: d.a.linha, codigo: d.a.codigo, valores: [d.a.codigo, d.protocolo, d.mudancas.join(', ')] });
    contarAvisos(acc, d.a.codigo, avisosDaLinha(d), AVISOS_DO_BANCO, avisosDoBanco);
  }
}

/** Os avisos gerais da prévia: a situação, a via ou o atendimento de origem que não vieram. */
function avisosDaPrevia(_c: unknown, mapeamento: Record<string, number | null>): string[] {
  const avisos: string[] = [];
  if (mapeamento.situacao == null)
    avisos.push('A situação não veio no arquivo: cada encaminhamento entra na situação da data mais adiantada do acompanhamento (contrarreferência, realização, cancelamento, marcação) ou, sem nenhuma, pendente.');
  if (mapeamento.via == null)
    avisos.push('A via não veio no arquivo: cada encaminhamento entra na via do destino no catálogo (interno: a agenda de outra especialidade da instituição; externo: a guia para a regulação do município).');
  if (mapeamento.codigo_atendimento == null) avisos.push('O código do atendimento não veio no arquivo: os encaminhamentos novos entram sem o atendimento de origem (os já importados ficam com o que têm).');
  return avisos;
}

// ─── Gravação ─────────────────────────────────────────────────────────────────

/** As colunas do encaminhamento que a importação escreve (no novo e no que muda). */
function colunasDoPlano(p: PlanoDoEncaminhamento, agora: Date) {
  return {
    patientId: p.pacienteId,
    encounterId: p.atendimentoId,
    unitId: p.unidadeId,
    destinationId: p.destino.id,
    destinationName: p.destino.nome,
    route: p.via,
    cbo: p.destino.cbo,
    requesterId: p.solicitanteId,
    requesterCbo: p.solicitanteCbo,
    priority: p.prioridade,
    reason: p.motivo,
    cid: p.cid,
    status: p.situacao,
    externalScheduledAt: p.marcadoEm,
    performedAt: p.realizadoEm,
    counterReferralAt: p.contrarreferenciaEm,
    cancelledAt: p.canceladoEm,
    cancelledBy: null,
    cancelReason: p.motivoCancelamento,
    createdAt: p.criadoEm,
    updatedAt: agora,
    legacyData: p.legado as TenantPrisma.InputJsonObject,
  };
}

async function gravarEncaminhamentos(tx: Db, args: { importacao: string; sistema: string; quem: QuemImporta; decisoes: DecisaoEncaminhamento[]; ctx: ContextoDaEntidade }): Promise<{ auditoria: ItemDeAuditoria[] }> {
  const { importacao, sistema, quem } = args;
  const agora = quem.agora;
  const gravadas = args.decisoes.filter((d): d is Gravada => d.tipo === 'NOVO' || d.tipo === 'ALTERADO' || d.tipo === 'VINCULADO');
  const novos = gravadas.filter((d) => d.tipo === 'NOVO');
  const mudados = gravadas.filter((d) => d.tipo !== 'NOVO');
  const iguais = args.decisoes.filter((d): d is Extract<DecisaoEncaminhamento, { tipo: 'IGUAL' }> => d.tipo === 'IGUAL');
  const auditoria: ItemDeAuditoria[] = [];

  for (const d of gravadas) if (d.marcarCodigo) await marcarCodigoNaUnidade(tx, sistema, d.marcarCodigo.unidade, d.marcarCodigo.codigo);

  // O código e o protocolo dos novos (o ano da data do encaminhamento, no fuso da instituição).
  const codigos = novos.length ? await tx.$queryRaw<{ codigo: number }[]>`SELECT nextval('referrals_code_seq')::int AS codigo FROM generate_series(1, ${novos.length}::int)` : [];
  const protocolo = new Map<string, { codigo: number; protocolo: string }>();
  novos.forEach((d, i) => {
    const codigo = codigos[i]!.codigo;
    protocolo.set(d.plano.id, { codigo, protocolo: protocoloEncaminhamento(Number(d.a.data.data.slice(0, 4)), codigo) });
  });
  if (novos.length)
    await tx.referral.createMany({
      data: novos.map((d) => ({
        id: d.plano.id,
        code: protocolo.get(d.plano.id)!.codigo,
        protocol: protocolo.get(d.plano.id)!.protocolo,
        ...colunasDoPlano(d.plano, agora),
        criteria: [],
        protocolIssues: [],
        createdBy: quem.userId,
        legacySource: sistema,
        legacyCode: d.a.codigo,
      })),
    });
  for (const d of mudados) await tx.referral.update({ where: { id: d.plano.id }, data: { ...colunasDoPlano(d.plano, agora), legacySource: sistema, legacyCode: d.a.codigo } });

  // O histórico (o evento IMPORTADO, com a importação e a linha) e a trilha.
  if (gravadas.length)
    await tx.referralEvent.createMany({
      data: gravadas.map((d) => ({
        id: uuidv7(),
        referralId: d.plano.id,
        kind: 'IMPORTADO',
        userId: quem.userId,
        role: quem.papel ?? null,
        unitId: quem.unidadeId ?? null,
        fromStatus: d.de,
        toStatus: d.plano.situacao,
        data: {
          importacao,
          linha: d.a.linha,
          codigoLegado: d.a.codigo,
          ...(d.tipo !== 'NOVO' && d.mudancas.length ? { mudou: d.mudancas } : {}),
        },
      })),
    });
  for (const d of gravadas)
    auditoria.push({
      action: d.tipo === 'NOVO' ? 'migracao.encaminhamento.criar' : d.tipo === 'ALTERADO' ? 'migracao.encaminhamento.atualizar' : 'migracao.encaminhamento.vincular',
      entityType: 'Referral',
      entityId: d.plano.id,
      payload: {
        importacao,
        codigoLegado: d.a.codigo,
        protocolo: protocolo.get(d.plano.id)?.protocolo ?? d.protocolo,
        situacao: d.plano.situacao,
        ...(d.de && d.de !== d.plano.situacao ? { de: d.de } : {}),
        ...(d.mudancas.length ? { mudancas: d.mudancas } : {}),
      },
    });

  // Os vínculos: a situação gravada e as categorias da linha.
  await gravarVinculos(tx, ENTIDADE_ENCAMINHAMENTOS, sistema, importacao, agora, [
    ...gravadas.map((d) => ({ codigo: d.a.codigo, alvo: d.plano.id, hash: d.a.hash, dados: { s: d.plano.situacao, cat: d.a.categorias }, origem: d.tipo === 'NOVO' ? ('CRIADO' as const) : ('EXISTENTE' as const) })),
    // O igual cujo arquivo mudou sem efeito: o vínculo guarda o arquivo de agora (a próxima importação igual não avisa de novo).
    ...iguais.filter((d) => !d.vinculoId).map((d) => ({ codigo: d.a.codigo, alvo: d.encaminhamentoId, hash: d.a.hash, dados: { s: d.situacao, cat: d.a.categorias }, origem: 'EXISTENTE' as const })),
  ]);
  const tocar = iguais.flatMap((d) => (d.vinculoId ? [d.vinculoId] : []));
  if (tocar.length) await tocarVinculos(tx, tocar, importacao, agora);
  return { auditoria };
}

// ─── Conferência ──────────────────────────────────────────────────────────────

async function destinoDosEncaminhamentos(db: Db, ids: string[], fuso: string): Promise<Map<string, CategoriasDaLinha>> {
  const rows = await db.referral.findMany({ where: { id: { in: ids } }, select: { id: true, createdAt: true, status: true, unitId: true, destinationId: true, destination: { select: { name: true } } } });
  const unidades = new Map((await db.unit.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.unitId))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return new Map(
    rows.map((r) => [
      r.id,
      {
        MES: categoriaDoMes(localDateString(r.createdAt, fuso)),
        DESTINO: { chave: r.destinationId, rotulo: r.destination.name },
        SITUACAO: categoriaDaSituacao(r.status as SituacaoEncaminhamento),
        UNIDADE: { chave: r.unitId, rotulo: unidades.get(r.unitId) ?? r.unitId },
      },
    ]),
  );
}

export const ENCAMINHAMENTOS: ImplementacaoDaEntidade<DecisaoEncaminhamento, EncaminhamentoLido, DuplicadaDoArquivo> = {
  rotulosDosCampos: ROTULOS,
  motivosDoBanco: { recusas: RECUSAS_DO_BANCO, avisos: AVISOS_DO_BANCO },
  preparar: async (db, sistema) => {
    const destinos = await db.referralDestination.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, code: true, name: true, route: true, cbo: true, active: true } });
    return {
      destinos: destinos.map((d) => ({ id: d.id, codigo: d.code, nome: d.name, via: d.route as ViaEncaminhamento, cbo: d.cbo, ativo: d.active })),
      unidades: await lerMapaDeUnidades(db, sistema),
    } satisfies DadosDosEncaminhamentos;
  },
  classificador: (ctx) => new ClassificadorDeEncaminhamentos(ctx),
  resolverLote: (db, sistema, lote, _r, ctx) => resolverEncaminhamentos(db, sistema, lote, ctx),
  contarDecisoes: contarEncaminhamentos,
  avisosDaPrevia,
  gravarLote: (tx, a) => gravarEncaminhamentos(tx, a),
  conferencia: async (db, a) =>
    conferenciaDosVinculos(db, {
      ...a,
      entidade: ENTIDADE_ENCAMINHAMENTOS,
      dimensoes: [
        { chave: 'MES', rotulo: 'Mês', ordem: 'CHAVE' },
        { chave: 'DESTINO', rotulo: 'Destino' },
        { chave: 'SITUACAO', rotulo: 'Situação', ordem: ORDEM_SITUACOES },
        { chave: 'UNIDADE', rotulo: 'Unidade' },
      ],
      destino: (d, ids) => destinoDosEncaminhamentos(d, ids, a.fuso),
      rotulos: { origem: 'Encaminhamentos no arquivo', destino: 'Encaminhamentos no OmniSaúde ligados ao arquivo' },
      tabelas: await tabelasDosEncaminhamentos(db, { importacao: a.importacao, sistema: a.sistema, fuso: a.fuso }),
    }),
};
