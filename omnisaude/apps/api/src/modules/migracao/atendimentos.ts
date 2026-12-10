import {
  chaveDoValor,
  COLUNAS_ATENDIMENTOS,
  instanteLocal,
  localDateString,
  NAO_INFORMADO,
  normalizarCid,
  SITUACOES_AGENDAMENTO,
  SITUACOES_EXIBIDAS_ATENDIMENTO,
  TIPOS_ATENDIMENTO,
  type AvisoMigracao,
  type ListaDaPrevia,
  type MotivoRecusa,
  type RecusaMigracao,
  type SituacaoAgendamento,
  type TipoAtendimento,
} from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import { registrarEventos, type NovoEvento } from '../agenda/eventos';
import {
  acertarSequencia,
  categoriaDaUnidade,
  categoriaDoMes,
  codigoDaLinha,
  codigoNumerico,
  codigosEmUso,
  comDetalhe,
  DeParaDoArquivo,
  digitos,
  gravarVinculos,
  hashDe,
  lerCpf,
  lerDataHora,
  lerHora,
  lerMapaDeUnidades,
  lerTexto,
  lerVinculos,
  marcarCodigoNaUnidade,
  recusaDaLinha,
  refDeUnidade,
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
import { ENTIDADE_AGENDAMENTOS, pessoasFinais } from './agendamentos';
import { contarAvisos, MAX_RECUSAS_DO_BANCO } from './agendas';
import { conferenciaDosVinculos } from './conferencia-agenda';
import { tabelasDosAtendimentos } from './conferencia-atendimento';
import type { ContextoDaEntidade, ImplementacaoDaEntidade, ItemDeAuditoria } from './entidades';
import type { Categoria, QuemImporta } from './pessoas';
import { ENTIDADE_PESSOAS, uuidv7 } from './pessoas-banco';
import type { Acumulador, CategoriasDaLinha, DuplicadaDoArquivo, LinhaClassificada } from './processamento';

/**
 * Importação do histórico dos atendimentos do legado (docs/ATENDIMENTO.md, seção 10): um por linha, com a pessoa (pelo
 * vínculo da importação de pessoas, seguindo a unificação), o profissional (pelo CPF dos usuários), a unidade (pelo
 * código do legado gravado nela ou pelo CNES), o agendamento de que veio (pelo vínculo da importação de agendamentos), a
 * situação e o tipo pelo de-para da prévia.
 *
 * - Grava encounters encerrados (realizado ou sem registro), em evasão ou cancelados, com legacy_source, legacy_code e
 *   legacy_data (a situação original, o CBO, o código do agendamento), created_at = o início, code = o código do legado
 *   quando é número e está livre (a sequência é acertada antes e depois de cada lote, como a agenda) e realized_at pela
 *   situação (o banco não recalcula o importado). Sem registro clínico, sem produção e sem mensagem para a pessoa (a
 *   pesquisa de satisfação sai só do encerramento feito no OmniSaúde).
 * - A ligação com o agendamento importado (um atendimento por agendamento, encounters.appointment_id único): o
 *   atendimento não cancelado liga o agendamento já atendido, ou o agendado ou confirmado até hoje, que passa a atendido
 *   (com o evento IMPORTADO); o agendamento que já tem outro atendimento, ou que está com falta, cancelado, remarcado ou
 *   numa data futura, fica sem a ligação (aviso). O cancelado (e o de quem não compareceu) só guarda o agendamento em
 *   former_appointment_id: o agendamento fica como o legado o deixou.
 * - Reimportar: a mesma linha não muda nada (hash), menos a que ficou sem a ligação com o agendamento, que tenta de novo;
 *   o que mudou no legado é recalculado e gravado (a situação, as datas, o profissional, a unidade, a ligação: a ligação
 *   desfeita devolve o agendamento que a importação tinha marcado como atendido); o atendimento que o OmniSaúde mudou
 *   depois da última importação (registro, prescrição, exame, triagem, encaminhamento, internação, produção ou outra
 *   situação) fica como está, com o aviso MUDOU_NO_OMNISAUDE; nada se apaga.
 * - Travas da aplicação, na ordem do atendimento (docs/ATENDIMENTO.md, seção 5.8): as pessoas (FOR SHARE: o importado
 *   nunca fica aberto, e a unificação espera), os agendamentos ligados e soltos (FOR NO KEY UPDATE, em ordem de id) e os
 *   atendimentos que já existem (FOR NO KEY UPDATE), relidos depois das travas.
 *
 * Ponto de extensão: um campo do legado que faltar entra nas colunas (COLUNAS_ATENDIMENTOS em @omnisaude/shared), na
 * leitura da linha (classificar) e, sem lugar no atendimento, em legacy_data.
 */

type Db = TenantPrisma.TransactionClient;

export const ENTIDADE_ATENDIMENTOS = 'ATENDIMENTOS';
export const MOTIVO_CANCELAMENTO_ATENDIMENTO = 'Cancelado no sistema anterior';
export const MOTIVO_NAO_COMPARECEU = 'Não compareceu (sistema anterior)';
const ROTULOS: Record<string, string> = Object.fromEntries(COLUNAS_ATENDIMENTOS.map((c) => [c.campo, c.rotulo]));

/** A situação do atendimento importado (o de-para): o banco guarda ENCERRADO (com ou sem o realizado), EVADIU ou CANCELADO. */
export type SituacaoImportada = 'REALIZADO' | 'ENCERRADO_SEM_REGISTRO' | 'EVADIU' | 'NAO_COMPARECEU' | 'CANCELADO';

const OPCOES_SITUACAO: Record<SituacaoImportada, string> = {
  REALIZADO: 'Atendido (encerrado e realizado)',
  ENCERRADO_SEM_REGISTRO: 'Encerrado sem registro (não conta como realizado)',
  EVADIU: 'Evasão (a pessoa saiu antes do fim)',
  NAO_COMPARECEU: 'Não compareceu (entra cancelado e o agendamento fica como está)',
  CANCELADO: 'Cancelado',
};
/** Os rótulos curtos (a conferência e as listas da prévia). */
export const ROTULO_SITUACAO_IMPORTADA: Record<SituacaoImportada, string> = {
  REALIZADO: SITUACOES_EXIBIDAS_ATENDIMENTO.REALIZADO,
  ENCERRADO_SEM_REGISTRO: SITUACOES_EXIBIDAS_ATENDIMENTO.ENCERRADO_SEM_REGISTRO,
  EVADIU: SITUACOES_EXIBIDAS_ATENDIMENTO.EVADIU,
  NAO_COMPARECEU: 'Não compareceu',
  CANCELADO: SITUACOES_EXIBIDAS_ATENDIMENTO.CANCELADO,
};
const cancelada = (s: SituacaoImportada) => s === 'CANCELADO' || s === 'NAO_COMPARECEU';

const SEM_SITUACAO: Categoria = { chave: NAO_INFORMADO, rotulo: 'Não informada' };
const SITUACAO_SEM_DE_PARA: Categoria = { chave: 'SEM_DE_PARA', rotulo: 'Sem de-para' };
const ORDEM_SITUACOES = [...Object.keys(OPCOES_SITUACAO), SITUACAO_SEM_DE_PARA.chave, NAO_INFORMADO];
const SEM_PROFISSIONAL: Categoria = { chave: NAO_INFORMADO, rotulo: 'Não informado' };
const PROFISSIONAL_DESCONHECIDO: Categoria = { chave: 'SEM_PROFISSIONAL', rotulo: 'Profissional não encontrado' };
const SEM_UNIDADE: Categoria = { chave: 'SEM_UNIDADE', rotulo: 'Unidade não encontrada' };

const dataBr = (d: string) => d.split('-').reverse().join('/');
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const categoriaDaSituacao = (s: SituacaoImportada): Categoria => ({ chave: s, rotulo: ROTULO_SITUACAO_IMPORTADA[s] });

// ─── De-para ──────────────────────────────────────────────────────────────────

/** Os nomes inequívocos das situações do legado (a chave do valor: sem acento, maiúsculas); o resto é encerrado sem registro. */
const SITUACAO_POR_NOME: Record<string, SituacaoImportada> = {
  ATENDIDO: 'REALIZADO',
  ATENDIDA: 'REALIZADO',
  REALIZADO: 'REALIZADO',
  REALIZADA: 'REALIZADO',
  EXECUTADO: 'REALIZADO',
  EXECUTADA: 'REALIZADO',
  CANCELADO: 'CANCELADO',
  CANCELADA: 'CANCELADO',
  EVADIU: 'EVADIU',
  EVADIDO: 'EVADIU',
  EVADIDA: 'EVADIU',
  EVASAO: 'EVADIU',
  FALTOU: 'NAO_COMPARECEU',
  FALTA: 'NAO_COMPARECEU',
  FALTOSO: 'NAO_COMPARECEU',
  FALTOSA: 'NAO_COMPARECEU',
  AUSENTE: 'NAO_COMPARECEU',
  'NAO COMPARECEU': 'NAO_COMPARECEU',
  'NAO COMPARECIDO': 'NAO_COMPARECEU',
};

/**
 * A situação (docs/ATENDIMENTO.md, seção 10): "Atendido" é encerrado e realizado; "Cancelado", cancelado; a evasão e a
 * falta têm as suas; o resto entra encerrado sem registro (reconhecido sozinho, a prévia mostra e deixa trocar).
 */
export const DE_PARA_SITUACAO_ATENDIMENTO: DefinicaoDePara = {
  campo: 'situacao',
  rotulo: 'Situação do atendimento',
  opcoes: (Object.keys(OPCOES_SITUACAO) as SituacaoImportada[]).map((s) => ({ codigo: s, rotulo: OPCOES_SITUACAO[s] })),
  automatico: (chave) => SITUACAO_POR_NOME[chave] ?? 'ENCERRADO_SEM_REGISTRO',
};

const TIPO_POR_NOME: Record<string, TipoAtendimento> = {
  AMBULATORIO: 'AMBULATORIAL',
  CONSULTA: 'AMBULATORIAL',
  'CONSULTA AMBULATORIAL': 'AMBULATORIAL',
  ELETIVO: 'AMBULATORIAL',
  EMERGENCIA: 'URGENCIA',
  'URGENCIA E EMERGENCIA': 'URGENCIA',
  'PRONTO ATENDIMENTO': 'URGENCIA',
  'PRONTO SOCORRO': 'URGENCIA',
  INTERNADO: 'INTERNACAO',
  DOMICILIO: 'DOMICILIAR',
  'VISITA DOMICILIAR': 'DOMICILIAR',
  'ATENDIMENTO DOMICILIAR': 'DOMICILIAR',
  ODONTO: 'ODONTOLOGICO',
  ODONTOLOGIA: 'ODONTOLOGICO',
  'SAUDE BUCAL': 'ODONTOLOGICO',
};
for (const [codigo, rotulo] of Object.entries(TIPOS_ATENDIMENTO) as [TipoAtendimento, string][]) {
  TIPO_POR_NOME[chaveDoValor(codigo)] = codigo;
  TIPO_POR_NOME[chaveDoValor(rotulo)] = codigo;
}

/** O tipo: os nomes do OmniSaúde e os sinônimos sozinhos; vazio (ou sem a coluna), ambulatorial. */
export const DE_PARA_TIPO_ATENDIMENTO: DefinicaoDePara = {
  campo: 'tipo',
  rotulo: 'Tipo do atendimento',
  opcoes: (Object.keys(TIPOS_ATENDIMENTO) as TipoAtendimento[]).map((t) => ({ codigo: t, rotulo: TIPOS_ATENDIMENTO[t] })),
  automatico: (chave) => TIPO_POR_NOME[chave] ?? null,
  padraoDoVazio: 'AMBULATORIAL',
};

// ─── A passada pelo arquivo ───────────────────────────────────────────────────

/** Data e hora locais (AAAA-MM-DD e HH:MM). */
interface DataHora {
  data: string;
  hora: string;
}

/** O atendimento aceito pela passada. */
export interface AtendimentoLido {
  linha: number;
  ordem: number;
  codigo: string;
  paciente: string;
  unidade: RefDeUnidade;
  cpf: string;
  nomeProfissional: string | null;
  cbo: string | null;
  inicio: DataHora;
  /** Sem a hora no arquivo: o início ficou às 00:00 do dia. */
  horaDesconhecida: boolean;
  fim: DataHora | null;
  situacao: SituacaoImportada;
  /** O texto da situação no arquivo (fica em legacy_data). */
  situacaoOriginal: string;
  tipo: TipoAtendimento;
  cid: string | null;
  agendamento: string | null;
  /** A coluna do agendamento não veio no arquivo: o atendimento que já existe fica com o agendamento que tinha. */
  semColunaDoAgendamento: boolean;
  avisos: AvisoDaLinha[];
  hash: string;
  categorias: CategoriasDaLinha;
}

interface DadosDosAtendimentos {
  /** CPF → o usuário (a categoria do profissional na conferência). */
  profissionais: Map<string, Categoria>;
  unidades: MapaDeUnidades;
}

class ClassificadorDeAtendimentos {
  private readonly porCodigo = new Map<string, { linha: number; hash: string }>();
  private readonly valores: DeParaDoArquivo;
  private readonly dados: DadosDosAtendimentos;

  constructor(private readonly ctx: ContextoDaEntidade) {
    this.dados = ctx.dados as DadosDosAtendimentos;
    this.valores = new DeParaDoArquivo([DE_PARA_SITUACAO_ATENDIMENTO, DE_PARA_TIPO_ATENDIMENTO], ctx.dePara);
  }

  classificar(linha: number, ordem: number, v: Record<string, string>): LinhaClassificada<AtendimentoLido, DuplicadaDoArquivo> {
    const t = (c: string) => (v[c] ?? '').trim();
    const { planilha, hoje } = this.ctx;
    const cod = codigoDaLinha(v.codigo_atendimento);
    const inicioLido = t('inicio') ? lerDataHora(t('inicio'), planilha) : null;
    // Cada valor com de-para passa uma vez pelo de-para (que conta as linhas de cada valor para a prévia). O tipo sem a
    // coluna no arquivo é ambulatorial, sem de-para.
    const situacaoTexto = t('situacao');
    const situacao = situacaoTexto ? (this.valores.resolver('situacao', situacaoTexto) as SituacaoImportada | null) : null;
    const tipoTexto = t('tipo');
    const tipo = 'tipo' in v ? (this.valores.resolver('tipo', tipoTexto) as TipoAtendimento | null) : 'AMBULATORIAL';
    const unidade = refDeUnidade(t('unidade'), v.unidade_cnes);
    const cpf = t('cpf_profissional') ? lerCpf(t('cpf_profissional')) : null;
    const categorias: CategoriasDaLinha = {
      MES: categoriaDoMes(inicioLido?.data ?? null),
      PROFISSIONAL: cpf ? (this.dados.profissionais.get(cpf) ?? PROFISSIONAL_DESCONHECIDO) : SEM_PROFISSIONAL,
      SITUACAO: !situacaoTexto ? SEM_SITUACAO : situacao ? categoriaDaSituacao(situacao) : SITUACAO_SEM_DE_PARA,
      UNIDADE: categoriaDaUnidade(unidadeDoMapa(this.dados.unidades, unidade), SEM_UNIDADE),
    };
    if (cod.motivo) return { tipo: 'RECUSADA', linha, ordem, codigo: cod.codigo, recusas: [recusaDaLinha(linha, cod.codigo, { motivo: cod.motivo, campo: 'codigo_atendimento' })], categorias };

    const erros: PendenciaDaLinha<MotivoRecusa>[] = [];
    const avisos: AvisoDaLinha[] = [];
    const erro = (motivo: MotivoRecusa, campo: string, valor?: string | null, mensagem?: string) => erros.push({ motivo, campo, ...(valor ? { valor: valorCurto(valor) } : {}), ...(mensagem ? { mensagem } : {}) });

    // A pessoa (pelo código do legado da importação de pessoas).
    const codigoPaciente = lerTexto(v.codigo_paciente, 40);
    if (!codigoPaciente.valor) erro('CAMPO_OBRIGATORIO', 'codigo_paciente');
    else if (codigoPaciente.cortado) erro('VALOR_INVALIDO', 'codigo_paciente', t('codigo_paciente'));

    // O início (a data, com a hora dela ou da coluna da hora) e o fim (a data e a hora, ou só a hora no dia do início).
    let inicio: DataHora | null = null;
    let horaDesconhecida = false;
    if (!t('inicio')) erro('CAMPO_OBRIGATORIO', 'inicio');
    else if (!inicioLido) erro('DATA_INVALIDA', 'inicio', t('inicio'));
    else if (inicioLido.data > hoje) erro('DATA_FUTURA', 'inicio', t('inicio'));
    else if (inicioLido.hora) inicio = { data: inicioLido.data, hora: inicioLido.hora };
    else if (t('hora_inicio')) {
      const hora = lerHora(t('hora_inicio'), planilha);
      if (!hora) erro('HORARIO_INVALIDO', 'hora_inicio', t('hora_inicio'));
      else inicio = { data: inicioLido.data, hora };
    } else {
      inicio = { data: inicioLido.data, hora: '00:00' };
      horaDesconhecida = true;
      avisos.push({ motivo: 'HORA_DESCONHECIDA', campo: 'inicio', valor: dataBr(inicioLido.data) });
    }
    let fim: DataHora | null = null;
    if (t('fim')) {
      const soHora = lerHora(t('fim'), planilha);
      const lido = soHora ? null : lerDataHora(t('fim'), planilha);
      if (!soHora && !lido) erro('DATA_INVALIDA', 'fim', t('fim'));
      else if (inicio) {
        // A data sem a hora: no dia do início, vale o início; num dia depois, 00:00 dele.
        const f = soHora ? { data: inicio.data, hora: soHora } : lido!.hora ? { data: lido!.data, hora: lido!.hora } : lido!.data === inicio.data ? null : { data: lido!.data, hora: '00:00' };
        if (f && f.data > hoje) erro('DATA_FUTURA', 'fim', t('fim'));
        else if (f && `${f.data} ${f.hora}` < `${inicio.data} ${inicio.hora}`) erro('HORARIO_INVALIDO', 'fim', t('fim'), comDetalhe('HORARIO_INVALIDO', 'o fim é antes do início'));
        else fim = f;
      }
    }

    // A situação e o tipo (de-para).
    if (!situacaoTexto) erro('CAMPO_OBRIGATORIO', 'situacao');
    else if (!situacao) erro('VALOR_SEM_DE_PARA', 'situacao', situacaoTexto);
    if (tipo === null) erro('VALOR_SEM_DE_PARA', 'tipo', tipoTexto || '(vazio)');

    // A unidade e o profissional.
    if (!unidade) erro('CAMPO_OBRIGATORIO', 'unidade');
    if (!t('cpf_profissional')) erro('CAMPO_OBRIGATORIO', 'cpf_profissional');
    else if (!cpf) erro('CPF_INVALIDO', 'cpf_profissional');
    const nomeProfissional = lerTexto(v.nome_profissional, 150).valor;
    let cbo: string | null = null;
    if (t('cbo')) {
      const d = digitos(t('cbo'));
      if (d && d.length === 6) cbo = d;
      else avisos.push({ motivo: 'CBO_IGNORADO', campo: 'cbo', valor: valorCurto(t('cbo')) });
    }

    // O CID e o agendamento.
    let cid: string | null = null;
    if (t('cid')) {
      cid = normalizarCid(t('cid'));
      if (!cid) avisos.push({ motivo: 'CID_INVALIDO', campo: 'cid', valor: valorCurto(t('cid')) });
    }
    const agendamento = lerTexto(v.codigo_agendamento, 40);
    if (agendamento.cortado) erro('VALOR_INVALIDO', 'codigo_agendamento', t('codigo_agendamento'));

    if (erros.length) return { tipo: 'RECUSADA', linha, ordem, codigo: cod.codigo, recusas: erros.map((e) => recusaDaLinha(linha, cod.codigo, e)), categorias };

    const codigo = cod.codigo!;
    // O nome do profissional não entra no hash: só diz quem cadastrar (o que vale é o cadastro do usuário).
    const hash = hashDe({
      codigo,
      paciente: codigoPaciente.valor,
      unidade: [unidade!.codigo, unidade!.cnes],
      cpf,
      cbo,
      inicio,
      horaDesconhecida,
      fim,
      situacao,
      situacaoOriginal: valorCurto(situacaoTexto),
      tipo,
      cid,
      agendamento: agendamento.valor,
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
        unidade: unidade!,
        cpf: cpf!,
        nomeProfissional,
        cbo,
        inicio: inicio!,
        horaDesconhecida,
        fim,
        situacao: situacao!,
        situacaoOriginal: valorCurto(situacaoTexto),
        tipo: tipo!,
        cid,
        agendamento: agendamento.valor,
        semColunaDoAgendamento: !('codigo_agendamento' in v),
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

const SELECT_ATENDIMENTO = {
  id: true,
  code: true,
  patientId: true,
  unitId: true,
  responsibleId: true,
  kind: true,
  status: true,
  startedAt: true,
  endedAt: true,
  realizedAt: true,
  mainCid: true,
  appointmentId: true,
  formerAppointmentId: true,
  legacyData: true,
} as const;

interface AtendimentoDoBanco {
  id: string;
  code: number;
  patientId: string;
  unitId: string;
  responsibleId: string | null;
  kind: string;
  status: string;
  startedAt: Date;
  endedAt: Date | null;
  realizedAt: Date | null;
  mainCid: string | null;
  appointmentId: string | null;
  formerAppointmentId: string | null;
  legacyData: unknown;
}

/** O agendamento que a linha liga (ou que o atendimento solta). */
interface AgendamentoDaLigacao {
  id: string;
  code: number;
  patientId: string;
  status: SituacaoAgendamento;
  date: Date;
}

/** A situação do atendimento no banco, como o de-para a escreve (o cancelado de quem não compareceu pelo legacy_data). */
export function situacaoDoAtendimento(e: { status: string; realizedAt: Date | null; legacyData: unknown }): SituacaoImportada | null {
  if (e.status === 'ENCERRADO') return e.realizedAt ? 'REALIZADO' : 'ENCERRADO_SEM_REGISTRO';
  if (e.status === 'EVADIU') return 'EVADIU';
  if (e.status === 'CANCELADO') return (e.legacyData as { importadoComo?: string } | null)?.importadoComo === 'NAO_COMPARECEU' ? 'NAO_COMPARECEU' : 'CANCELADO';
  return null;
}

/** O que o vínculo guarda além das categorias: a situação gravada, o agendamento ligado e a situação dele antes de atendido. */
interface DadosDoVinculo {
  s?: SituacaoImportada | null;
  lig?: string | null;
  de?: SituacaoAgendamento | null;
  cat?: CategoriasDaLinha;
}

/**
 * Os atendimentos em que o OmniSaúde gravou algo depois da importação: registro clínico, prescrição, pedido de exame,
 * triagem, internação, produção ou encaminhamento feito aqui. A reimportação não passa por cima deles.
 */
async function comRegistroNoOmniSaude(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT e.id::text AS id FROM encounters e
     WHERE e.id = ANY(${ids}::uuid[])
       AND (EXISTS (SELECT 1 FROM clinical_notes n WHERE n.encounter_id = e.id)
         OR EXISTS (SELECT 1 FROM prescriptions p WHERE p.encounter_id = e.id)
         OR EXISTS (SELECT 1 FROM exam_requests x WHERE x.encounter_id = e.id)
         OR EXISTS (SELECT 1 FROM triages t WHERE t.encounter_id = e.id)
         OR EXISTS (SELECT 1 FROM admissions i WHERE i.encounter_id = e.id)
         OR EXISTS (SELECT 1 FROM production_records r WHERE r.encounter_id = e.id)
         OR EXISTS (SELECT 1 FROM referrals f WHERE f.encounter_id = e.id AND f.legacy_source IS NULL))`;
  return new Set(rows.map((r) => r.id));
}

/** O atendimento como fica gravado (o novo e o que muda). */
interface PlanoDoAtendimento {
  id: string;
  unidadeId: string;
  pacienteId: string;
  profissionalId: string;
  profissional: string;
  tipo: TipoAtendimento;
  situacao: SituacaoImportada;
  inicio: Date;
  fim: Date | null;
  realizadoEm: Date | null;
  canceladoEm: Date | null;
  motivoCancelamento: string | null;
  cid: string | null;
  agendamentoId: string | null;
  agendamentoAnteriorId: string | null;
  /** A situação do agendamento ligado antes de a importação o marcar como atendido (o vínculo guarda). */
  situacaoAntes: SituacaoAgendamento | null;
  legado: Record<string, unknown>;
}

/** A situação do agendamento que muda com a ligação: passa a atendido, ou volta à de antes quando a ligação se desfaz. */
interface MudancaDoAgendamento {
  id: string;
  codigo: number;
  de: SituacaoAgendamento;
  para: SituacaoAgendamento;
  /** A chegada (o início do atendimento) do que passa a atendido. */
  chegada: Date | null;
}

type DecisaoAtendimento =
  | { tipo: 'RECUSADA'; a: AtendimentoLido; recusa: RecusaMigracao }
  | { tipo: 'IGUAL'; a: AtendimentoLido; atendimentoId: string; vinculoId: string | null; dados: DadosDoVinculo; avisos: AvisoDaLinha[] }
  | {
      tipo: 'NOVO' | 'ALTERADO' | 'VINCULADO';
      a: AtendimentoLido;
      plano: PlanoDoAtendimento;
      /** O código no OmniSaúde do que já existia. */
      codigo: number | null;
      /** O que muda no que já existia (a lista da prévia e a trilha). */
      mudancas: string[];
      /** O atendimento que já existia solta o agendamento ligado antes (gravado antes das ligações novas). */
      soltar: boolean;
      ligacaoNova: boolean;
      semLigacao: boolean;
      agendamentos: MudancaDoAgendamento[];
      avisos: AvisoDaLinha[];
      /** A unidade achada pelo CNES: o código do legado fica gravado nela (as próximas linhas a acham por ele). */
      marcarCodigo: { unidade: UnidadeLida; codigo: string } | null;
    };

type Gravada = Extract<DecisaoAtendimento, { tipo: 'NOVO' | 'ALTERADO' | 'VINCULADO' }>;

/** A ligação com os agendamentos na prévia, entre os lotes (nada é gravado nela): o dono e a situação de cada agendamento. */
interface LigacoesDaPassada {
  donos: Map<string, string | null>;
  situacoes: Map<string, SituacaoAgendamento>;
}

function ligacoesDaPrevia(ctx: ContextoDaEntidade): LigacoesDaPassada {
  let l = ctx.estado.get('ligacoes') as LigacoesDaPassada | undefined;
  if (!l) ctx.estado.set('ligacoes', (l = { donos: new Map(), situacoes: new Map() }));
  return l;
}

const SITUACOES_QUE_PASSAM_A_ATENDIDO: readonly SituacaoAgendamento[] = ['AGENDADO', 'CONFIRMADO'];

async function resolverAtendimentos(db: Db, sistema: string, lote: AtendimentoLido[], ctx: ContextoDaEntidade): Promise<DecisaoAtendimento[]> {
  if (!lote.length) return [];
  const { hoje, fuso } = ctx;
  const aplicacao = ctx.modo === 'APLICACAO';
  const codigos = lote.map((a) => a.codigo);

  // As pessoas e os atendimentos que já existem (pelo vínculo ou pelo código do legado).
  const [vinculosPessoa, vinculos, porCodigoLegado] = await Promise.all([
    lerVinculos(
      db,
      ENTIDADE_PESSOAS,
      sistema,
      lote.map((a) => a.paciente),
    ),
    lerVinculos(db, ENTIDADE_ATENDIMENTOS, sistema, codigos),
    db.encounter.findMany({ where: { legacySource: sistema, legacyCode: { in: codigos } }, select: { id: true, legacyCode: true } }),
  ]);
  const idDoExistente = new Map<string, string>();
  for (const r of porCodigoLegado) idDoExistente.set(r.legacyCode!, r.id);
  for (const v of vinculos.values()) idDoExistente.set(v.codigo, v.alvo);
  const pessoas = await pessoasFinais(
    db,
    [...vinculosPessoa.values()].map((v) => v.alvo),
  );
  const idsExistentes = [...new Set(idDoExistente.values())].sort();
  // O agendamento de cada linha: o do arquivo ou, sem a coluna no arquivo, o que o atendimento que já existe guardou (o
  // arquivo sem a coluna não desfaz a ligação).
  const lidosAntes = idsExistentes.length ? await db.encounter.findMany({ where: { id: { in: idsExistentes } }, select: { id: true, appointmentId: true, legacyData: true } }) : [];
  const guardado = new Map(lidosAntes.map((e) => [e.id, (e.legacyData as { agendamento?: string } | null)?.agendamento ?? null]));
  const codigoDoAgendamento = (a: AtendimentoLido) => (a.semColunaDoAgendamento ? (guardado.get(idDoExistente.get(a.codigo) ?? '') ?? null) : a.agendamento);
  const vinculosAgendamento = await lerVinculos(
    db,
    ENTIDADE_AGENDAMENTOS,
    sistema,
    lote.flatMap((a) => {
      const c = codigoDoAgendamento(a);
      return c ? [c] : [];
    }),
  );

  // Na aplicação, as travas na ordem do atendimento: as pessoas (relendo a unificação), os agendamentos (os que a linha
  // liga e os ligados antes aos atendimentos que já existem) e os atendimentos que já existem.
  const idsPessoas = [...new Set([...pessoas.values()].map((p) => p.id))].sort();
  if (aplicacao && idsPessoas.length) {
    const travadas = await db.$queryRaw<{ id: string; merged_into_id: string | null }[]>`
      SELECT id::text AS id, merged_into_id::text AS merged_into_id FROM patients WHERE id = ANY(${idsPessoas}::uuid[]) ORDER BY id FOR SHARE`;
    const agora = new Map(travadas.map((p) => [p.id, p]));
    // Unificada entre a leitura e a trava: a linha fica de fora desta vez (a reimportação a acha).
    for (const [origem, p] of pessoas) if (!agora.get(p.id) || agora.get(p.id)!.merged_into_id) pessoas.delete(origem);
  }
  const idsAgendamentos = [...new Set([...[...vinculosAgendamento.values()].map((v) => v.alvo), ...lidosAntes.flatMap((e) => (e.appointmentId ? [e.appointmentId] : []))])].sort();
  if (aplicacao && idsAgendamentos.length) await db.$queryRaw`SELECT id FROM appointments WHERE id = ANY(${idsAgendamentos}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
  if (aplicacao && idsExistentes.length) await db.$queryRaw`SELECT id FROM encounters WHERE id = ANY(${idsExistentes}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
  const existentes = new Map(((await db.encounter.findMany({ where: { id: { in: idsExistentes } }, select: SELECT_ATENDIMENTO })) as AtendimentoDoBanco[]).map((e) => [e.id, e]));
  const comRegistro = await comRegistroNoOmniSaude(db, idsExistentes);
  // O agendamento ligado que mudou entre a leitura e a trava (não acontece com o importado, que não reabre): a trava dele.
  const faltam = [...new Set([...existentes.values()].flatMap((e) => (e.appointmentId && !idsAgendamentos.includes(e.appointmentId) ? [e.appointmentId] : [])))].sort();
  if (aplicacao && faltam.length) await db.$queryRaw`SELECT id FROM appointments WHERE id = ANY(${faltam}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
  const todosAgendamentos = [...idsAgendamentos, ...faltam];
  const [agendamentosLidos, donosLidos] = todosAgendamentos.length
    ? await Promise.all([
        db.appointment.findMany({ where: { id: { in: todosAgendamentos } }, select: { id: true, code: true, patientId: true, status: true, date: true } }),
        db.encounter.findMany({ where: { appointmentId: { in: todosAgendamentos } }, select: { id: true, appointmentId: true } }),
      ])
    : [[], []];
  const agendamentos = new Map((agendamentosLidos as AgendamentoDaLigacao[]).map((x) => [x.id, x]));
  const donoNoBanco = new Map(donosLidos.map((e) => [e.appointmentId!, e.id]));

  // Os profissionais (pelo CPF) e as unidades (pelo código do legado ou pelo CNES).
  const usuarios = await db.user.findMany({ where: { cpf: { in: [...new Set(lote.map((a) => a.cpf))] } }, select: { id: true, cpf: true, name: true, socialName: true } });
  const usuarioPorCpf = new Map(usuarios.map((u) => [u.cpf, { id: u.id, nome: u.socialName ?? u.name }]));
  const unidades = await UnidadesDoLegado.carregar(
    db,
    sistema,
    lote.map((a) => a.unidade),
  );

  // A ligação de cada agendamento: o atendimento dono e a situação, com o que este lote (e, na prévia, os anteriores) mudou.
  const ligacoes: LigacoesDaPassada = aplicacao ? { donos: new Map(), situacoes: new Map() } : ligacoesDaPrevia(ctx);
  const donoDe = (id: string) => (ligacoes.donos.has(id) ? ligacoes.donos.get(id)! : (donoNoBanco.get(id) ?? null));
  const situacaoDe = (ag: AgendamentoDaLigacao) => ligacoes.situacoes.get(ag.id) ?? ag.status;
  const instante = (x: DataHora) => instanteLocal(x.data, x.hora, fuso);

  const out: DecisaoAtendimento[] = [];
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
    const prof = usuarioPorCpf.get(a.cpf);
    if (!prof) {
      recusar('PROFISSIONAL_NAO_ENCONTRADO', 'cpf_profissional', a.nomeProfissional);
      continue;
    }
    const codigoAg = codigoDoAgendamento(a);
    let agendamento: AgendamentoDaLigacao | null = null;
    if (codigoAg) {
      const v = vinculosAgendamento.get(codigoAg);
      agendamento = v ? (agendamentos.get(v.alvo) ?? null) : null;
      if (!agendamento) {
        recusar('AGENDAMENTO_NAO_IMPORTADO', 'codigo_agendamento', codigoAg);
        continue;
      }
      if (agendamento.patientId !== pessoa.id) {
        recusar('AGENDAMENTO_DE_OUTRA_PESSOA', 'codigo_agendamento', codigoAg);
        continue;
      }
    }
    const vinculo = vinculos.get(a.codigo);
    const idExistente = idDoExistente.get(a.codigo);
    const existente = idExistente ? existentes.get(idExistente) : undefined;
    const avisos = [...a.avisos];
    const dadosDoVinculo = (vinculo?.dados ?? {}) as DadosDoVinculo;

    if (existente) {
      // A importação não troca a pessoa do atendimento (a unificação já a seguiu até o cadastro que ficou).
      if (existente.patientId !== pessoa.id) {
        recusar('REGISTRO_DE_OUTRA_PESSOA', 'codigo_paciente', a.paciente);
        continue;
      }
      // A linha igual à da última importação não muda nada, menos a que ficou sem a ligação com o agendamento (outro
      // atendimento o tinha): essa é refeita, e liga o agendamento que ficou livre.
      const semALigacaoQueQuer = !!codigoAg && !cancelada(a.situacao) && !dadosDoVinculo.lig;
      if (vinculo && vinculo.alvo === existente.id && vinculo.hash === a.hash && !semALigacaoQueQuer) {
        out.push({ tipo: 'IGUAL', a, atendimentoId: existente.id, vinculoId: vinculo.id, dados: dadosDoVinculo, avisos });
        continue;
      }
      // O OmniSaúde gravou algo depois da última importação (ou a situação não é mais a importada): o que foi feito aqui vale.
      const situacaoAqui = situacaoDoAtendimento(existente);
      if (comRegistro.has(existente.id) || (vinculo && dadosDoVinculo.s !== situacaoAqui)) {
        const rotulo = situacaoAqui ? ROTULO_SITUACAO_IMPORTADA[situacaoAqui] : SITUACOES_EXIBIDAS_ATENDIMENTO[existente.status as keyof typeof SITUACOES_EXIBIDAS_ATENDIMENTO];
        avisos.push({ motivo: 'MUDOU_NO_OMNISAUDE', campo: 'situacao', valor: valorCurto(`${rotulo ?? existente.status} no OmniSaúde${comRegistro.has(existente.id) ? ', com registro' : ''}`) });
        const dados: DadosDoVinculo = vinculo ? dadosDoVinculo : { s: situacaoAqui, lig: existente.appointmentId, de: null };
        out.push({ tipo: 'IGUAL', a, atendimentoId: existente.id, vinculoId: null, dados, avisos });
        continue;
      }
    }

    // O plano: o novo, ou tudo recalculado no que mudou no legado.
    const id = existente?.id ?? (aplicacao ? uuidv7() : `previa:${a.codigo}`);
    const ligadoAntes = existente?.appointmentId ?? null;
    // A situação do agendamento ligado antes de a importação o marcar como atendido (só se a ligação ainda é a dela).
    const antesDaLigacao = vinculo && dadosDoVinculo.lig && dadosDoVinculo.lig === ligadoAntes ? (dadosDoVinculo.de ?? null) : null;
    const mudancasDoAgendamento: MudancaDoAgendamento[] = [];
    let agendamentoId: string | null = null;
    let agendamentoAnteriorId: string | null = null;
    let situacaoAntes: SituacaoAgendamento | null = null;
    let semLigacao = false;
    const inicio = instante(a.inicio);
    if (agendamento) {
      if (cancelada(a.situacao)) agendamentoAnteriorId = agendamento.id;
      else {
        const dono = donoDe(agendamento.id);
        const situacaoAg = situacaoDe(agendamento);
        if (dono && dono !== id) {
          avisos.push({ motivo: 'AGENDAMENTO_COM_OUTRO_ATENDIMENTO', campo: 'codigo_agendamento', valor: valorCurto(codigoAg!) });
          semLigacao = true;
        } else if (dono === id) {
          agendamentoId = agendamento.id;
          situacaoAntes = antesDaLigacao;
        } else if (situacaoAg === 'ATENDIDO') agendamentoId = agendamento.id;
        else if (SITUACOES_QUE_PASSAM_A_ATENDIDO.includes(situacaoAg) && dataTexto(agendamento.date) <= hoje) {
          agendamentoId = agendamento.id;
          situacaoAntes = situacaoAg;
          mudancasDoAgendamento.push({ id: agendamento.id, codigo: agendamento.code, de: situacaoAg, para: 'ATENDIDO', chegada: inicio });
        } else {
          avisos.push({ motivo: 'AGENDAMENTO_EM_OUTRA_SITUACAO', campo: 'codigo_agendamento', valor: valorCurto(`${codigoAg}: ${SITUACOES_AGENDAMENTO[situacaoAg]} em ${dataBr(dataTexto(agendamento.date))}`) });
          semLigacao = true;
        }
      }
    }
    // A ligação de antes que se desfaz: o agendamento que a importação marcou como atendido volta à situação de antes.
    const soltar = !!ligadoAntes && ligadoAntes !== agendamentoId;
    if (soltar) {
      if (donoDe(ligadoAntes!) === id) ligacoes.donos.set(ligadoAntes!, null);
      const antes = agendamentos.get(ligadoAntes!);
      if (antes && antesDaLigacao && situacaoDe(antes) === 'ATENDIDO') {
        mudancasDoAgendamento.unshift({ id: antes.id, codigo: antes.code, de: 'ATENDIDO', para: antesDaLigacao, chegada: null });
        ligacoes.situacoes.set(antes.id, antesDaLigacao);
      }
    }
    if (agendamentoId) {
      ligacoes.donos.set(agendamentoId, id);
      if (mudancasDoAgendamento.some((m) => m.id === agendamentoId && m.para === 'ATENDIDO')) ligacoes.situacoes.set(agendamentoId, 'ATENDIDO');
    }

    const fim = a.fim ? instante(a.fim) : null;
    const plano: PlanoDoAtendimento = {
      id,
      unidadeId: unidade.id,
      pacienteId: pessoa.id,
      profissionalId: prof.id,
      profissional: prof.nome,
      tipo: a.tipo,
      situacao: a.situacao,
      inicio,
      fim: cancelada(a.situacao) ? null : (fim ?? inicio),
      realizadoEm: a.situacao === 'REALIZADO' ? (fim ?? inicio) : null,
      canceladoEm: cancelada(a.situacao) ? (fim ?? inicio) : null,
      motivoCancelamento: a.situacao === 'NAO_COMPARECEU' ? MOTIVO_NAO_COMPARECEU : a.situacao === 'CANCELADO' ? MOTIVO_CANCELAMENTO_ATENDIMENTO : null,
      cid: a.cid,
      agendamentoId,
      agendamentoAnteriorId,
      situacaoAntes,
      legado: {
        situacao: a.situacaoOriginal,
        importadoComo: a.situacao,
        ...(a.cbo ? { cbo: a.cbo } : {}),
        ...(codigoAg ? { agendamento: codigoAg } : {}),
        ...(a.horaDesconhecida ? { horaDesconhecida: true } : {}),
      },
    };
    const marcarCodigo = a.unidade.codigo && !unidade.codigoLegado && a.unidade.codigo !== unidade.cnes ? { unidade, codigo: a.unidade.codigo } : null;
    const mudancas = existente ? oQueMuda(existente, plano) : [];
    // O legado mudou só o que não muda o atendimento (o de-para deu o mesmo, o texto da situação): o vínculo guarda o de agora.
    if (existente && vinculo && !mudancas.length) {
      out.push({ tipo: 'IGUAL', a, atendimentoId: existente.id, vinculoId: null, dados: { s: plano.situacao, lig: agendamentoId, de: situacaoAntes }, avisos });
      continue;
    }
    out.push({
      tipo: !existente ? 'NOVO' : vinculo ? 'ALTERADO' : 'VINCULADO',
      a,
      plano,
      codigo: existente?.code ?? null,
      mudancas,
      soltar,
      ligacaoNova: !!agendamentoId && agendamentoId !== ligadoAntes,
      semLigacao,
      agendamentos: mudancasDoAgendamento,
      avisos,
      marcarCodigo,
    });
  }
  return out;
}

const tempo = (d: Date | null) => d?.getTime() ?? null;

/** O que muda no atendimento que já existia (os nomes para a lista da prévia e a trilha). */
function oQueMuda(e: AtendimentoDoBanco, p: PlanoDoAtendimento): string[] {
  const m: string[] = [];
  if (situacaoDoAtendimento(e) !== p.situacao) m.push('situação');
  if (tempo(e.startedAt) !== tempo(p.inicio)) m.push('início');
  if (tempo(e.endedAt) !== tempo(p.fim) || tempo(e.realizedAt) !== tempo(p.realizadoEm)) m.push('fim');
  if (e.unitId !== p.unidadeId) m.push('unidade');
  if (e.responsibleId !== p.profissionalId) m.push('profissional');
  if (e.kind !== p.tipo) m.push('tipo');
  if ((e.mainCid ?? null) !== p.cid) m.push('CID');
  if (e.appointmentId !== p.agendamentoId || (e.formerAppointmentId ?? null) !== p.agendamentoAnteriorId) m.push('agendamento');
  if (hashDe(e.legacyData ?? {}) !== hashDe(p.legado)) m.push('dados do sistema anterior');
  return m;
}

// ─── Contagem e listas da prévia ──────────────────────────────────────────────

const LISTA_NOVOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'atendimentosNovos',
  rotulo: 'Atendimentos novos',
  descricao: 'Os atendimentos que a importação cria (amostra).',
  colunas: ['Código no sistema anterior', 'Início', 'Profissional', 'Situação', 'Agendamento'],
};
const LISTA_ALTERADOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'atendimentosAlterados',
  rotulo: 'Atendimentos que mudam',
  descricao: 'Atendimentos já importados que mudaram no sistema anterior: o que mudou é atualizado.',
  colunas: ['Código no sistema anterior', 'Código no OmniSaúde', 'O que muda'],
};
const LISTA_AGENDAMENTOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'agendamentosAtendidos',
  rotulo: 'Agendamentos que mudam de situação',
  descricao:
    'Agendados ou confirmados até hoje que a ligação com o atendimento marca como atendidos e, na ligação desfeita, os que voltam à situação de antes (com o evento "Importado" no histórico do agendamento).',
  colunas: ['Código do agendamento no OmniSaúde', 'Situação no OmniSaúde', 'Passa a', 'Atendimento no sistema anterior'],
};

const AVISOS_DO_BANCO: ReadonlySet<string> = new Set(['AGENDAMENTO_COM_OUTRO_ATENDIMENTO', 'AGENDAMENTO_EM_OUTRA_SITUACAO', 'MUDOU_NO_OMNISAUDE']);
const RECUSAS_DO_BANCO: ReadonlySet<string> = new Set([
  'PESSOA_NAO_IMPORTADA',
  'UNIDADE_NAO_ENCONTRADA',
  'PROFISSIONAL_NAO_ENCONTRADO',
  'AGENDAMENTO_NAO_IMPORTADO',
  'AGENDAMENTO_DE_OUTRA_PESSOA',
  'REGISTRO_DE_OUTRA_PESSOA',
]);

const dataHoraBr = (x: DataHora) => `${dataBr(x.data)} ${x.hora}`;

function contarAtendimentos(acc: Acumulador, decisoes: DecisaoAtendimento[], _referencia: string, recusasDoBanco?: RecusaMigracao[], avisosDoBanco?: AvisoMigracao[]) {
  const avisosDaLinha = (d: { a: AtendimentoLido; avisos: AvisoDaLinha[] }) => d.avisos.map((aviso) => ({ linha: d.a.linha, aviso }));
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
    acc.extra(p.situacao === 'REALIZADO' ? 'realizados' : cancelada(p.situacao) ? 'cancelados' : 'semRegistro');
    if (d.ligacaoNova) acc.extra('agendamentosLigados');
    if (d.semLigacao) acc.extra('semLigacao');
    acc.extra('agendamentosAtendidos', d.agendamentos.filter((m) => m.para === 'ATENDIDO').length);
    if (d.tipo === 'NOVO')
      acc.naLista(LISTA_NOVOS, {
        linha: d.a.linha,
        codigo: d.a.codigo,
        valores: [
          d.a.codigo,
          dataHoraBr(d.a.inicio),
          p.profissional,
          ROTULO_SITUACAO_IMPORTADA[p.situacao],
          !d.a.agendamento ? 'Sem agenda' : p.agendamentoId ? d.a.agendamento : p.agendamentoAnteriorId ? `${d.a.agendamento} (só guardado)` : `${d.a.agendamento} (sem a ligação)`,
        ],
      });
    else if (d.mudancas.length) acc.naLista(LISTA_ALTERADOS, { linha: d.a.linha, codigo: d.a.codigo, valores: [d.a.codigo, d.codigo, d.mudancas.join(', ')] });
    for (const m of d.agendamentos) acc.naLista(LISTA_AGENDAMENTOS, { linha: d.a.linha, codigo: d.a.codigo, valores: [m.codigo, SITUACOES_AGENDAMENTO[m.de], SITUACOES_AGENDAMENTO[m.para], d.a.codigo] });
    contarAvisos(acc, d.a.codigo, avisosDaLinha(d), AVISOS_DO_BANCO, avisosDoBanco);
  }
}

/** Os avisos gerais da prévia: a coluna do agendamento ou do fim que não veio. */
function avisosDaPrevia(_c: unknown, mapeamento: Record<string, number | null>): string[] {
  const avisos: string[] = [];
  if (mapeamento.codigo_agendamento == null)
    avisos.push(
      'O código do agendamento não veio no arquivo: os atendimentos novos entram sem a ligação com os agendamentos importados (o AG09 os conta como "Sem Agenda" e o AG07 não os conta como executados); os já importados ficam com a ligação que têm.',
    );
  if (mapeamento.fim == null) avisos.push('O fim do atendimento não veio no arquivo: o encerramento (e o realizado) ficam com a data e a hora do início.');
  return avisos;
}

// ─── Gravação ─────────────────────────────────────────────────────────────────

const STATUS_DO_BANCO: Record<SituacaoImportada, 'ENCERRADO' | 'EVADIU' | 'CANCELADO'> = {
  REALIZADO: 'ENCERRADO',
  ENCERRADO_SEM_REGISTRO: 'ENCERRADO',
  EVADIU: 'EVADIU',
  NAO_COMPARECEU: 'CANCELADO',
  CANCELADO: 'CANCELADO',
};

/** As colunas do atendimento que a importação escreve (no novo e no que muda). */
function colunasDoPlano(p: PlanoDoAtendimento) {
  return {
    unitId: p.unidadeId,
    patientId: p.pacienteId,
    kind: p.tipo,
    status: STATUS_DO_BANCO[p.situacao],
    appointmentId: p.agendamentoId,
    formerAppointmentId: p.agendamentoAnteriorId,
    responsibleId: p.profissionalId,
    mainCid: p.cid,
    outcome: p.situacao === 'EVADIU' ? ('EVASAO' as const) : null,
    startedAt: p.inicio,
    endedAt: p.fim,
    createdAt: p.inicio,
    realizedAt: p.realizadoEm,
    cancelledAt: p.canceladoEm,
    cancelledBy: null,
    cancelReason: p.motivoCancelamento,
    legacyData: p.legado as TenantPrisma.InputJsonObject,
  };
}

async function gravarAtendimentos(tx: Db, args: { importacao: string; sistema: string; quem: QuemImporta; decisoes: DecisaoAtendimento[] }): Promise<{ auditoria: ItemDeAuditoria[] }> {
  const { importacao, sistema, quem } = args;
  const agora = quem.agora;
  const autor = { usuarioId: quem.userId, papel: quem.papel ?? null, unidadeId: quem.unidadeId ?? null };
  const gravadas = args.decisoes.filter((d): d is Gravada => d.tipo === 'NOVO' || d.tipo === 'ALTERADO' || d.tipo === 'VINCULADO');
  const novos = gravadas.filter((d) => d.tipo === 'NOVO');
  const mudados = gravadas.filter((d) => d.tipo !== 'NOVO');
  const iguais = args.decisoes.filter((d): d is Extract<DecisaoAtendimento, { tipo: 'IGUAL' }> => d.tipo === 'IGUAL');
  const auditoria: ItemDeAuditoria[] = [];

  for (const d of gravadas) if (d.marcarCodigo) await marcarCodigoNaUnidade(tx, sistema, d.marcarCodigo.unidade, d.marcarCodigo.codigo);

  // Primeiro as ligações que se desfazem (a ligação é única por agendamento), depois as situações dos agendamentos.
  const soltos = mudados.filter((d) => d.soltar).map((d) => d.plano.id);
  if (soltos.length) await tx.encounter.updateMany({ where: { id: { in: soltos } }, data: { appointmentId: null } });
  const eventos: NovoEvento[] = [];
  for (const d of gravadas)
    for (const m of d.agendamentos) {
      await tx.appointment.update({ where: { id: m.id }, data: m.para === 'ATENDIDO' ? { status: 'ATENDIDO', arrivedAt: m.chegada, arrivedBy: null } : { status: m.para, arrivedAt: null, arrivedBy: null } });
      eventos.push({
        agendamentoId: m.id,
        tipo: 'IMPORTADO',
        canal: 'IMPORTACAO',
        dados: { importacao, linha: d.a.linha, atendimento: d.a.codigo, mudou: { situacao: { de: m.de, para: m.para } } },
      });
    }

  // Os códigos do legado que viram o código do atendimento (número livre); a sequência fica depois deles antes de gravar.
  const usados = await codigosEmUso(
    tx,
    'encounters',
    novos.flatMap((d) => {
      const n = codigoNumerico(d.a.codigo);
      return n !== null ? [n] : [];
    }),
  );
  const noLote = new Set<number>();
  const codigoDe = new Map<string, number>();
  for (const d of novos) {
    const n = codigoNumerico(d.a.codigo);
    if (n === null || usados.has(n) || noLote.has(n)) continue;
    noLote.add(n);
    codigoDe.set(d.plano.id, n);
  }
  await acertarSequencia(tx, 'encounters', Math.max(0, ...noLote));
  if (novos.length)
    await tx.encounter.createMany({
      data: novos.map((d) => ({
        id: d.plano.id,
        ...(codigoDe.has(d.plano.id) ? { code: codigoDe.get(d.plano.id)! } : {}),
        ...colunasDoPlano(d.plano),
        createdBy: quem.userId,
        legacySource: sistema,
        legacyCode: d.a.codigo,
      })),
    });
  for (const d of mudados) await tx.encounter.update({ where: { id: d.plano.id }, data: { ...colunasDoPlano(d.plano), legacySource: sistema, legacyCode: d.a.codigo } });
  await registrarEventos(tx, autor, eventos);

  for (const d of gravadas)
    auditoria.push({
      action: d.tipo === 'NOVO' ? 'migracao.atendimento.criar' : d.tipo === 'ALTERADO' ? 'migracao.atendimento.atualizar' : 'migracao.atendimento.vincular',
      entityType: 'Encounter',
      entityId: d.plano.id,
      payload: {
        importacao,
        codigoLegado: d.a.codigo,
        situacao: d.plano.situacao,
        ...(d.plano.agendamentoId ? { agendamentoId: d.plano.agendamentoId } : {}),
        ...(d.mudancas.length ? { mudancas: d.mudancas } : {}),
        ...(d.agendamentos.length ? { agendamentos: d.agendamentos.map((m) => ({ id: m.id, de: m.de, para: m.para })) } : {}),
      },
    });

  // Os vínculos: a situação gravada, o agendamento ligado e a situação dele antes de atendido.
  const dados = (p: PlanoDoAtendimento, cat: CategoriasDaLinha): DadosDoVinculo => ({ s: p.situacao, lig: p.agendamentoId, de: p.situacaoAntes, cat });
  await gravarVinculos(tx, ENTIDADE_ATENDIMENTOS, sistema, importacao, agora, [
    ...gravadas.map((d) => ({ codigo: d.a.codigo, alvo: d.plano.id, hash: d.a.hash, dados: { ...dados(d.plano, d.a.categorias) }, origem: d.tipo === 'NOVO' ? ('CRIADO' as const) : ('EXISTENTE' as const) })),
    // O igual cujo arquivo mudou sem efeito: o vínculo guarda o arquivo de agora (a próxima importação igual não avisa de novo).
    ...iguais.filter((d) => !d.vinculoId).map((d) => ({ codigo: d.a.codigo, alvo: d.atendimentoId, hash: d.a.hash, dados: { ...d.dados, cat: d.a.categorias }, origem: 'EXISTENTE' as const })),
  ]);
  const tocar = iguais.flatMap((d) => (d.vinculoId ? [d.vinculoId] : []));
  if (tocar.length) await tocarVinculos(tx, tocar, importacao, agora);
  await acertarSequencia(tx, 'encounters');
  return { auditoria };
}

// ─── Conferência ──────────────────────────────────────────────────────────────

async function destinoDosAtendimentos(db: Db, ids: string[], fuso: string): Promise<Map<string, CategoriasDaLinha>> {
  const rows = await db.encounter.findMany({ where: { id: { in: ids } }, select: { id: true, startedAt: true, status: true, realizedAt: true, legacyData: true, unitId: true, responsibleId: true } });
  const [unidades, usuarios] = await Promise.all([
    db.unit.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.unitId))] } }, select: { id: true, name: true } }),
    db.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => (r.responsibleId ? [r.responsibleId] : [])))] } }, select: { id: true, name: true, socialName: true } }),
  ]);
  const nomeDaUnidade = new Map(unidades.map((u) => [u.id, u.name]));
  const nomeDoUsuario = new Map(usuarios.map((u) => [u.id, u.socialName ?? u.name]));
  return new Map(
    rows.map((r) => {
      const s = situacaoDoAtendimento(r);
      return [
        r.id,
        {
          MES: categoriaDoMes(localDateString(r.startedAt, fuso)),
          PROFISSIONAL: r.responsibleId ? { chave: r.responsibleId, rotulo: nomeDoUsuario.get(r.responsibleId) ?? r.responsibleId } : SEM_PROFISSIONAL,
          SITUACAO: s ? categoriaDaSituacao(s) : { chave: r.status, rotulo: SITUACOES_EXIBIDAS_ATENDIMENTO[r.status as keyof typeof SITUACOES_EXIBIDAS_ATENDIMENTO] ?? r.status },
          UNIDADE: { chave: r.unitId, rotulo: nomeDaUnidade.get(r.unitId) ?? r.unitId },
        },
      ];
    }),
  );
}

export const ATENDIMENTOS: ImplementacaoDaEntidade<DecisaoAtendimento, AtendimentoLido, DuplicadaDoArquivo> = {
  rotulosDosCampos: ROTULOS,
  motivosDoBanco: { recusas: RECUSAS_DO_BANCO, avisos: AVISOS_DO_BANCO },
  preparar: async (db, sistema) => {
    const usuarios = await db.user.findMany({ select: { id: true, cpf: true, name: true, socialName: true } });
    return {
      profissionais: new Map(usuarios.map((u) => [u.cpf, { chave: u.id, rotulo: u.socialName ?? u.name }])),
      unidades: await lerMapaDeUnidades(db, sistema),
    } satisfies DadosDosAtendimentos;
  },
  classificador: (ctx) => new ClassificadorDeAtendimentos(ctx),
  resolverLote: (db, sistema, lote, _r, ctx) => resolverAtendimentos(db, sistema, lote, ctx),
  contarDecisoes: contarAtendimentos,
  avisosDaPrevia,
  gravarLote: (tx, a) => gravarAtendimentos(tx, a),
  conferencia: async (db, a) =>
    conferenciaDosVinculos(db, {
      ...a,
      entidade: ENTIDADE_ATENDIMENTOS,
      dimensoes: [
        { chave: 'MES', rotulo: 'Mês', ordem: 'CHAVE' },
        { chave: 'PROFISSIONAL', rotulo: 'Profissional' },
        { chave: 'SITUACAO', rotulo: 'Situação', ordem: ORDEM_SITUACOES },
        { chave: 'UNIDADE', rotulo: 'Unidade' },
      ],
      destino: (d, ids) => destinoDosAtendimentos(d, ids, a.fuso),
      rotulos: { origem: 'Atendimentos no arquivo', destino: 'Atendimentos no OmniSaúde ligados ao arquivo' },
      tabelas: await tabelasDosAtendimentos(db, { importacao: a.importacao, sistema: a.sistema, fuso: a.fuso }),
    }),
};
