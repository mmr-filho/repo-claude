import {
  COLUNAS_AGENDAMENTOS,
  conferirEncaixe,
  diaDaSemana,
  instanteLocal,
  minutosDoHorario,
  NAO_INFORMADO,
  SITUACOES_AGENDAMENTO,
  SITUACOES_ATIVAS,
  SITUACOES_QUE_OCUPAM,
  usoDosTurnos,
  versaoVigente,
  type AgendamentoDoDia,
  type AvisoMigracao,
  type DiaGerado,
  type ExtraMigracao,
  type ListaDaPrevia,
  type MotivoAviso,
  type MotivoRecusa,
  type RecusaMigracao,
  type SituacaoAgendamento,
  type TurnoDaGrade,
  type VersaoDaGrade,
} from '@omnisaude/shared';
import type { TenantPrisma } from '@omnisaude/database';
import { registrarEventos, type NovoEvento } from '../agenda/eventos';
import { chaveDoDia, type AgendaCarregada, type FechamentosCarregados, type VagasService } from '../agenda/vagas.service';
import {
  acertarSequencia,
  categoriaDaUnidade,
  categoriaDoMes,
  chaveDeCriacao,
  codigoDaLinha,
  codigoNumerico,
  codigosEmUso,
  comDetalhe,
  criarUnidadesExternas,
  DeParaDoArquivo,
  deParaDoTipo,
  gravarVinculos,
  hashDe,
  lerCpf,
  lerData,
  lerDataHora,
  lerHora,
  lerInteiro,
  lerSimNao,
  lerTexto,
  lerTiposDeVaga,
  lerUnidadesDasAgendas,
  lerVinculos,
  marcarCodigoNaUnidade,
  MAX_TEXTO,
  nomeProvisorio,
  recusaDaLinha,
  refDeUnidade,
  tocarVinculos,
  UnidadesDoLegado,
  valorCurto,
  type AvisoDaLinha,
  type DefinicaoDePara,
  type PendenciaDaLinha,
  type RefDeUnidade,
  type TipoDeVaga,
  type UnidadeLida,
  type UnidadeResumida,
} from './agenda-legado';
import { contarAvisos, ENTIDADE_AGENDAS, LISTA_UNIDADES_EXTERNAS, MAX_RECUSAS_DO_BANCO } from './agendas';
import { conferenciaDosVinculos, tabelaAgendamentosPorMes, tabelaCotasPorMes } from './conferencia-agenda';
import type { ContextoDaEntidade, ImplementacaoDaEntidade, ItemDeAuditoria } from './entidades';
import type { QuemImporta } from './pessoas';
import { ENTIDADE_PESSOAS, uuidv7 } from './pessoas-banco';
import type { Acumulador, CategoriasDaLinha, DuplicadaDoArquivo, LinhaClassificada } from './processamento';

/**
 * Importação dos agendamentos do legado (docs/AGENDA.md, seção 12): um por linha, do passado e de hoje em diante, com a
 * agenda (pelo vínculo da importação de agendas), a pessoa (pelo vínculo da importação de pessoas, seguindo a
 * unificação), o tipo de vaga e a situação pelo de-para da prévia, a unidade solicitante (a que não existe entra como
 * externa), quem marcou, a data de digitação, o cancelamento, a remarcação e o prontuário.
 *
 * - Passado (antes de hoje): sem trava nem conferência da vaga (o que aconteceu, aconteceu). A posição é a seguinte à
 *   maior ocupada no mesmo horário, na ordem do arquivo; o encaixe é vaga extra, com quem importa como autorizador. A
 *   linha do dia é a que já existe (das cotas do dia ou da grade importada); sem ela, a da grade de então ou, sem vaga
 *   na grade, uma linha com 0 vagas (origem LEGADO).
 * - De hoje em diante: pela trava da marcação (a pessoa, os agendamentos que mudam, as linhas dos dias em ordem), sem
 *   recusar por grade ou cota (a pessoa já foi avisada no legado): o que cai fora da grade, num horário fechado, acima
 *   das vagas ou da cota entra e vai para as pendências com o motivo (a lista "Com conflito" e os avisos). A pessoa com
 *   óbito registrado não recebe agendamento ativo.
 * - Canal IMPORTACAO, evento IMPORTADO (com a linha e a importação), created_at = a data de digitação, o código do legado
 *   em legacy_code (e o número dele em code, se livre), a situação original e o usuário que marcou em legacy_data, o
 *   prontuário em patient_records. A remarcação é ligada no fim da aplicação (finalizar), pelo código de origem no mesmo
 *   arquivo ou importado antes.
 * - Reimportar: a mesma linha não muda nada (hash); a situação que mudou no legado atualiza o agendamento (com o evento
 *   IMPORTADO e `data.mudou`) e, em legacy_data, a situação de lá e, fora do cancelado, a data e o motivo do
 *   cancelamento da linha (os do REMARCADO); a linha que mudou sem mudar a situação (a falta remarcada depois) também
 *   leva a data e o motivo para legacy_data, se o agendamento não está cancelado; o resto que mudou fica como estava,
 *   com o aviso MUDOU_SEM_EFEITO; nada se apaga. O que o OmniSaúde gravou depois da última importação vale: o
 *   agendamento que mudou aqui (um evento de outro canal depois do último da importação, ou o atendimento ligado) fica
 *   como está, com o aviso MUDOU_NO_OMNISAUDE; e a situação que faria o agendamento voltar a ocupar um horário de hoje
 *   em diante sem vaga não se aplica (aviso VOLTA_SEM_VAGA).
 */

type Db = TenantPrisma.TransactionClient;

export const ENTIDADE_AGENDAMENTOS = 'AGENDAMENTOS';
export const MOTIVO_ENCAIXE = 'Encaixe importado do sistema anterior';
export const MOTIVO_CANCELAMENTO = 'Cancelado no sistema anterior';
export const MOTIVO_REMARCACAO = 'Remarcado no sistema anterior';
/** O instante (timestamp em UTC) no formato do toISOString, como a API grava nos eventos. */
const ISO_UTC = 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
const ROTULOS: Record<string, string> = Object.fromEntries(COLUNAS_AGENDAMENTOS.map((c) => [c.campo, c.rotulo]));
const MAX_PRONTUARIO = 30;
const MAX_FICHA = 500;
const MINUTO = 60_000;

const SEM_AGENDA = { chave: 'SEM_AGENDA', rotulo: 'Agenda não importada' };
const SEM_SITUACAO = { chave: NAO_INFORMADO, rotulo: 'Não informada' };
const SITUACAO_SEM_DE_PARA = { chave: 'SEM_DE_PARA', rotulo: 'Sem de-para' };
const ORDEM_SITUACOES = [...Object.keys(SITUACOES_AGENDAMENTO), SITUACAO_SEM_DE_PARA.chave, NAO_INFORMADO];

const ocupa = (s: SituacaoAgendamento) => SITUACOES_QUE_OCUPAM.includes(s);
const ativa = (s: SituacaoAgendamento) => SITUACOES_ATIVAS.includes(s);
const dataBr = (d: string) => d.split('-').reverse().join('/');
const dataDb = (d: string) => new Date(`${d}T00:00:00.000Z`);
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const categoriaDaSituacao = (s: SituacaoAgendamento) => ({ chave: s, rotulo: SITUACOES_AGENDAMENTO[s] });

// ─── De-para ──────────────────────────────────────────────────────────────────

/** Os nomes inequívocos das situações do legado (a chave do valor: sem acento, maiúsculas). */
const SITUACAO_POR_NOME: Record<string, SituacaoAgendamento> = {
  AGENDADO: 'AGENDADO',
  AGENDADA: 'AGENDADO',
  MARCADO: 'AGENDADO',
  MARCADA: 'AGENDADO',
  CONFIRMADO: 'CONFIRMADO',
  CONFIRMADA: 'CONFIRMADO',
  ATENDIDO: 'ATENDIDO',
  ATENDIDA: 'ATENDIDO',
  REALIZADO: 'ATENDIDO',
  REALIZADA: 'ATENDIDO',
  EXECUTADO: 'ATENDIDO',
  EXECUTADA: 'ATENDIDO',
  COMPARECEU: 'ATENDIDO',
  CHEGOU: 'ATENDIDO',
  FALTOU: 'FALTOU',
  FALTA: 'FALTOU',
  FALTOSO: 'FALTOU',
  FALTOSA: 'FALTOU',
  AUSENTE: 'FALTOU',
  'NAO COMPARECEU': 'FALTOU',
  CANCELADO: 'CANCELADO',
  CANCELADA: 'CANCELADO',
  REMARCADO: 'REMARCADO',
  REMARCADA: 'REMARCADO',
  REAGENDADO: 'REMARCADO',
  REAGENDADA: 'REMARCADO',
};

/** A situação: os nomes inequívocos sozinhos; os outros (os códigos numéricos do legado) se escolhem na prévia. */
export const DE_PARA_SITUACAO: DefinicaoDePara = {
  campo: 'situacao',
  rotulo: 'Situação',
  opcoes: (Object.keys(SITUACOES_AGENDAMENTO) as SituacaoAgendamento[]).map((s) => ({ codigo: s, rotulo: s === 'ATENDIDO' ? 'Chegou (atendido)' : SITUACOES_AGENDAMENTO[s] })),
  automatico: (chave) => SITUACAO_POR_NOME[chave] ?? null,
};

// ─── A passada pelo arquivo ───────────────────────────────────────────────────

/** O agendamento aceito pela passada. */
export interface AgendamentoLido {
  linha: number;
  ordem: number;
  codigo: string;
  agenda: string;
  paciente: string;
  data: string;
  horaInicio: string;
  horaFim: string | null;
  ficha: number | null;
  tipo: string;
  situacao: SituacaoAgendamento;
  /** O texto da situação no arquivo (fica em legacy_data). */
  situacaoOriginal: string;
  encaixe: boolean;
  observacao: string | null;
  prontuario: string | null;
  solicitante: RefDeUnidade | null;
  digitacao: { data: string; hora: string | null } | null;
  usuario: { cpf: string | null; nome: string | null } | null;
  canceladoEm: { data: string; hora: string | null } | null;
  motivoCancelamento: string | null;
  remarcadoDe: string | null;
  avisos: AvisoDaLinha[];
  hash: string;
  /** O começo do hash sem a situação, o cancelamento e o prontuário: mudou, o legado mudou outra coisa além deles. */
  hashResto: string;
  categorias: CategoriasDaLinha;
}

interface DadosDosAgendamentos {
  tipos: TipoDeVaga[];
  /** A unidade realizadora de cada agenda importada (as categorias da conferência). */
  unidadesDasAgendas: Map<string, UnidadeResumida>;
}

class ClassificadorDeAgendamentos {
  private readonly porCodigo = new Map<string, { linha: number; hash: string }>();
  private readonly valores: DeParaDoArquivo;
  private readonly dados: DadosDosAgendamentos;

  constructor(private readonly ctx: ContextoDaEntidade) {
    this.dados = ctx.dados as DadosDosAgendamentos;
    this.valores = new DeParaDoArquivo([deParaDoTipo('tipo', 'Tipo de vaga', this.dados.tipos), DE_PARA_SITUACAO], ctx.dePara);
  }

  classificar(linha: number, ordem: number, v: Record<string, string>): LinhaClassificada<AgendamentoLido, DuplicadaDoArquivo> {
    const t = (c: string) => (v[c] ?? '').trim();
    const planilha = this.ctx.planilha;
    const cod = codigoDaLinha(v.codigo_agendamento);
    const data = t('data') ? lerData(t('data'), planilha) : null;
    // Cada valor com de-para passa uma vez pelo de-para (que conta as linhas de cada valor para a prévia).
    const situacaoTexto = t('situacao');
    const situacao = situacaoTexto ? (this.valores.resolver('situacao', situacaoTexto) as SituacaoAgendamento | null) : null;
    const tipoTexto = t('tipo');
    const tipo = this.valores.resolver('tipo', tipoTexto);
    const codigoAgenda = lerTexto(v.codigo_agenda, 40);
    const categorias: CategoriasDaLinha = {
      MES: categoriaDoMes(data),
      SITUACAO: !situacaoTexto ? SEM_SITUACAO : situacao ? categoriaDaSituacao(situacao) : SITUACAO_SEM_DE_PARA,
      UNIDADE: categoriaDaUnidade(codigoAgenda.valor ? this.dados.unidadesDasAgendas.get(codigoAgenda.valor) : null, SEM_AGENDA),
    };
    if (cod.motivo) return { tipo: 'RECUSADA', linha, ordem, codigo: cod.codigo, recusas: [recusaDaLinha(linha, cod.codigo, { motivo: cod.motivo, campo: 'codigo_agendamento' })], categorias };

    const erros: PendenciaDaLinha<MotivoRecusa>[] = [];
    const avisos: AvisoDaLinha[] = [];
    const erro = (motivo: MotivoRecusa, campo: string, valor?: string | null, mensagem?: string) => erros.push({ motivo, campo, ...(valor ? { valor: valorCurto(valor) } : {}), ...(mensagem ? { mensagem } : {}) });

    // A agenda e a pessoa (pelos códigos do legado das importações anteriores).
    if (!codigoAgenda.valor) erro('CAMPO_OBRIGATORIO', 'codigo_agenda');
    else if (codigoAgenda.cortado) erro('VALOR_INVALIDO', 'codigo_agenda', t('codigo_agenda'));
    const codigoPaciente = lerTexto(v.codigo_paciente, 40);
    if (!codigoPaciente.valor) erro('CAMPO_OBRIGATORIO', 'codigo_paciente');
    else if (codigoPaciente.cortado) erro('VALOR_INVALIDO', 'codigo_paciente', t('codigo_paciente'));

    // A data e o horário.
    if (!t('data')) erro('CAMPO_OBRIGATORIO', 'data');
    else if (!data) erro('DATA_INVALIDA', 'data', t('data'));
    const horaInicio = t('hora_inicio') ? lerHora(t('hora_inicio'), planilha) : null;
    if (!t('hora_inicio')) erro('CAMPO_OBRIGATORIO', 'hora_inicio');
    else if (!horaInicio) erro('HORARIO_INVALIDO', 'hora_inicio', t('hora_inicio'));
    let horaFim: string | null = null;
    if (t('hora_fim')) {
      horaFim = lerHora(t('hora_fim'), planilha, true);
      if (!horaFim) erro('HORARIO_INVALIDO', 'hora_fim', t('hora_fim'));
      else if (horaInicio && minutosDoHorario(horaFim)! <= minutosDoHorario(horaInicio)!) erro('HORARIO_INVALIDO', 'hora_fim', t('hora_fim'), comDetalhe('HORARIO_INVALIDO', 'a hora final tem de ser depois da inicial'));
    }
    let ficha: number | null = null;
    if (t('ficha')) {
      ficha = lerInteiro(t('ficha'));
      if (ficha === null || ficha < 1 || ficha > MAX_FICHA) erro('VALOR_INVALIDO', 'ficha', t('ficha'));
    }

    // O tipo e a situação (de-para).
    if (tipo === null) erro('VALOR_SEM_DE_PARA', 'tipo', tipoTexto || '(vazio)');
    if (!situacaoTexto) erro('CAMPO_OBRIGATORIO', 'situacao');
    else if (!situacao) erro('VALOR_SEM_DE_PARA', 'situacao', situacaoTexto);
    else if ((situacao === 'ATENDIDO' || situacao === 'FALTOU') && data && data > this.ctx.hoje) erro('SITUACAO_FUTURA_INVALIDA', 'situacao', situacaoTexto);
    const encaixe = lerSimNao(t('encaixe'));
    if (encaixe === null) erro('VALOR_INVALIDO', 'encaixe', t('encaixe'));

    // O texto livre, o prontuário e a solicitante.
    const observacao = lerTexto(v.observacao, MAX_TEXTO);
    if (observacao.cortado) avisos.push({ motivo: 'TEXTO_CORTADO', campo: 'observacao' });
    const prontuarioTexto = lerTexto(v.prontuario, 200).valor;
    let prontuario: string | null = null;
    if (prontuarioTexto) {
      if (prontuarioTexto.length > MAX_PRONTUARIO) avisos.push({ motivo: 'PRONTUARIO_INVALIDO', campo: 'prontuario', valor: valorCurto(prontuarioTexto) });
      else prontuario = prontuarioTexto;
    }
    const solicitante = refDeUnidade(t('solicitante'), v.solicitante_cnes, v.solicitante_nome);

    // A digitação e quem marcou. A coluna da digitação que não veio no arquivo vira um aviso geral da prévia.
    let digitacao: { data: string; hora: string | null } | null = null;
    if ('data_digitacao' in v) {
      digitacao = t('data_digitacao') ? lerDataHora(t('data_digitacao'), planilha) : null;
      if (!digitacao) avisos.push({ motivo: 'DIGITACAO_DESCONHECIDA', campo: 'data_digitacao', ...(t('data_digitacao') ? { valor: valorCurto(t('data_digitacao')) } : {}) });
    }
    const usuarioCpf = t('usuario_cpf') ? lerCpf(t('usuario_cpf')) : null;
    const usuarioNome = lerTexto(v.usuario_nome, 150).valor;

    // O cancelamento e a remarcação.
    let canceladoEm: { data: string; hora: string | null } | null = null;
    if (t('cancelado_em')) {
      canceladoEm = lerDataHora(t('cancelado_em'), planilha);
      if (!canceladoEm) erro('DATA_INVALIDA', 'cancelado_em', t('cancelado_em'));
    }
    const motivo = lerTexto(v.motivo_cancelamento, MAX_TEXTO);
    if (motivo.cortado) avisos.push({ motivo: 'TEXTO_CORTADO', campo: 'motivo_cancelamento' });
    const origem = lerTexto(v.remarcado_de, 40);
    if (origem.cortado) erro('VALOR_INVALIDO', 'remarcado_de', t('remarcado_de'));

    if (erros.length) return { tipo: 'RECUSADA', linha, ordem, codigo: cod.codigo, recusas: erros.map((e) => recusaDaLinha(linha, cod.codigo, e)), categorias };

    const codigo = cod.codigo!;
    const resto = {
      codigo,
      agenda: codigoAgenda.valor,
      paciente: codigoPaciente.valor,
      data,
      inicio: horaInicio,
      fim: horaFim,
      ficha,
      tipo,
      encaixe,
      observacao: observacao.valor,
      solicitante: solicitante ? [solicitante.chave, solicitante.nome] : null,
      digitacao,
      usuario: usuarioCpf || usuarioNome ? [usuarioCpf, usuarioNome] : null,
      remarcadoDe: origem.valor,
    };
    const hash = hashDe({ ...resto, situacao, canceladoEm, motivoCancelamento: motivo.valor, prontuario });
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
        agenda: codigoAgenda.valor!,
        paciente: codigoPaciente.valor!,
        data: data!,
        horaInicio: horaInicio!,
        horaFim,
        ficha,
        tipo: tipo!,
        situacao: situacao!,
        situacaoOriginal: valorCurto(situacaoTexto),
        encaixe: encaixe!,
        observacao: observacao.valor,
        prontuario,
        solicitante,
        digitacao,
        usuario: usuarioCpf || usuarioNome ? { cpf: usuarioCpf, nome: usuarioNome } : null,
        canceladoEm,
        motivoCancelamento: motivo.valor,
        remarcadoDe: origem.valor && origem.valor !== codigo ? origem.valor : null,
        avisos,
        hash,
        hashResto: hashDe(resto).slice(0, 16),
        categorias,
      },
    };
  }

  dePara() {
    return this.valores.resumo();
  }
}

// ─── O horário, a posição e o conflito ───────────────────────────────────────

/** O instante e a ficha do agendamento na agenda: na ordem de chegada, a posição de 1 minuto da ficha no turno. */
interface Colocacao {
  inicio: Date;
  fim: Date;
  ficha: number | null;
  /** A ficha passa das fichas do turno (a posição não existe na grade). */
  alemDasFichas: boolean;
}

function turnoDoHorario(versao: VersaoDaGrade | null, data: string, hora: string): TurnoDaGrade | null {
  if (!versao) return null;
  const dia = diaDaSemana(data);
  const m = minutosDoHorario(hora)!;
  return versao.turnos.find((t) => t.diaSemana === dia && minutosDoHorario(t.inicio)! <= m && m < minutosDoHorario(t.fim)!) ?? null;
}

/**
 * Onde o agendamento fica na agenda. Na ordem de chegada (o turno do horário tem fichas), a ficha do arquivo ou, sem
 * ela, a do horário (as fichas do legado também são posições de 1 minuto a partir do início do turno). Na hora marcada,
 * o horário do arquivo; o fim é a hora final do arquivo ou a duração do horário na grade (sem a grade, a de outro turno
 * da agenda; sem nenhuma, 1 minuto). O encaixe fica no horário do arquivo, sem ficha.
 */
function colocar(agenda: AgendaCarregada, a: AgendamentoLido, fuso: string): Colocacao {
  const versao = versaoVigente(agenda.versoes, a.data);
  const turno = turnoDoHorario(versao, a.data, a.horaInicio);
  if (!a.encaixe && turno && turno.fichas != null) {
    const n = a.ficha ?? minutosDoHorario(a.horaInicio)! - minutosDoHorario(turno.inicio)! + 1;
    const inicio = new Date(instanteLocal(a.data, turno.inicio, fuso).getTime() + (n - 1) * MINUTO);
    return { inicio, fim: new Date(inicio.getTime() + MINUTO), ficha: n, alemDasFichas: n > turno.fichas };
  }
  const inicio = instanteLocal(a.data, a.horaInicio, fuso);
  const duracao = turno ? (turno.duracaoMin ?? 1) : (agenda.versoes.flatMap((v) => v.turnos).find((t) => t.duracaoMin)?.duracaoMin ?? 1);
  const fim = a.horaFim ? instanteLocal(a.data, a.horaFim, fuso) : new Date(inicio.getTime() + duracao * MINUTO);
  return { inicio, fim, ficha: null, alemDasFichas: false };
}

/** Os agendamentos que ocupam vaga nos dias do lote (do banco, mais os que o lote e a prévia já colocaram). */
class Ocupacao {
  private readonly dias = new Map<string, AgendamentoDoDia[]>();

  constructor(base: Map<string, AgendamentoDoDia[]>) {
    for (const [k, l] of base) this.dias.set(k, [...l]);
  }

  doDia(agendaId: string, data: string): AgendamentoDoDia[] {
    return this.dias.get(chaveDoDia(agendaId, data)) ?? [];
  }

  /** A posição seguinte à maior ocupada no horário (sem contar o encaixe e o próprio agendamento), como na 0036. */
  proximaPosicao(agendaId: string, data: string, inicio: Date, ignorar?: string): number {
    let maior = 0;
    for (const a of this.doDia(agendaId, data)) if (!a.encaixe && a.id !== ignorar && a.posicao !== null && a.inicio.getTime() === inicio.getTime()) maior = Math.max(maior, a.posicao);
    return maior + 1;
  }

  posicaoOcupada(agendaId: string, data: string, inicio: Date, posicao: number, ignorar: string): boolean {
    return this.doDia(agendaId, data).some((a) => !a.encaixe && a.id !== ignorar && a.posicao === posicao && a.inicio.getTime() === inicio.getTime());
  }

  colocar(agendaId: string, data: string, a: AgendamentoDoDia) {
    const k = chaveDoDia(agendaId, data);
    this.dias.set(k, [...(this.dias.get(k) ?? []).filter((x) => x.id !== a.id), a]);
  }

  tirar(agendaId: string, data: string, id: string) {
    const k = chaveDoDia(agendaId, data);
    const l = this.dias.get(k);
    if (l)
      this.dias.set(
        k,
        l.filter((x) => x.id !== id),
      );
  }
}

/**
 * O conflito do agendamento de hoje em diante com a vaga, como a marcação conferiria (sem recusar): fora da grade,
 * horário fechado, acima das vagas, a pessoa já marcada na agenda no dia, o tipo que o turno não aceita e a cota (do
 * tipo ou da solicitante) esgotada. Null: cabe na vaga.
 */
function conflitoNaVaga(dia: DiaGerado, doDia: readonly AgendamentoDoDia[], ag: AgendamentoDoDia, alemDasFichas: boolean, fuso: string): MotivoAviso | null {
  const vaga = dia.vagas.find((v) => v.inicio.getTime() === ag.inicio.getTime());
  if (!vaga) return alemDasFichas ? 'ACIMA_DAS_VAGAS' : 'FORA_DA_GRADE';
  if (vaga.fechamento) return 'VAGA_FECHADA';
  if ((ag.posicao ?? 0) > vaga.capacidade) return 'ACIMA_DAS_VAGAS';
  const outros = doDia.filter((x) => x.id !== ag.id);
  if (ativa(ag.situacao) && outros.some((x) => x.pacienteId === ag.pacienteId && ativa(x.situacao))) return 'PACIENTE_JA_MARCADO_NO_DIA';
  const turno = dia.versao!.turnos[vaga.turno]!;
  if (!turno.cotas.some((c) => c.tipo === ag.tipo)) return 'TIPO_NAO_ACEITO';
  const uso = usoDosTurnos(dia, outros, fuso).find((u) => u.turno === vaga.turno);
  if (!uso) return null;
  const doTipo = uso.porTipo.find((p) => p.tipo === ag.tipo);
  if (doTipo && doTipo.restantes !== null && doTipo.restantes <= 0) return 'COTA_ESGOTADA';
  // A solicitante com reserva usa a dela; sem reserva (ou com a reserva usada), só as vagas abertas.
  const reserva = uso.porSolicitante.find((r) => r.unidadeId === ag.solicitanteId);
  const temReserva = !!reserva && reserva.usadas < reserva.reservadas;
  if (!temReserva && uso.abertas.usadas >= uso.abertas.vagas) return 'COTA_ESGOTADA';
  return null;
}

/** O que a recusa do encaixe na marcação vira na importação (o encaixe do turno que já acabou hoje não conflita). */
const CONFLITO_DO_ENCAIXE: Record<string, MotivoAviso | null> = {
  ENCAIXE_FORA_DO_TURNO: 'FORA_DA_GRADE',
  ENCAIXE_FECHADO: 'VAGA_FECHADA',
  ENCAIXE_PASSADO: null,
  LIMITE_DE_ENCAIXES: 'LIMITE_DE_ENCAIXES',
  PACIENTE_JA_MARCADO_NO_DIA: 'PACIENTE_JA_MARCADO_NO_DIA',
};

/** O conflito do encaixe de hoje em diante, como a marcação do encaixe conferiria (sem recusar). Null: cabe. */
function conflitoNoEncaixe(dia: DiaGerado, doDia: readonly AgendamentoDoDia[], ag: AgendamentoDoDia, limitePorDia: number | null, fuso: string): MotivoAviso | null {
  const r = conferirEncaixe({ dia, agendamentos: doDia.filter((x) => x.id !== ag.id), inicio: ag.inicio, pacienteId: ag.pacienteId, limitePorDia, agora: new Date(0), fuso });
  return r.ok ? null : (CONFLITO_DO_ENCAIXE[r.recusa] ?? null);
}

// ─── O banco ──────────────────────────────────────────────────────────────────

interface AgendamentoDoBanco {
  id: string;
  code: number;
  scheduleId: string;
  date: Date;
  startsAt: Date;
  seat: number | null;
  ticket: number | null;
  kind: string;
  requestingUnitId: string;
  patientId: string;
  extra: boolean;
  status: SituacaoAgendamento;
  legacyCode: string | null;
}

const SELECT_AGENDAMENTO = {
  id: true,
  code: true,
  scheduleId: true,
  date: true,
  startsAt: true,
  seat: true,
  ticket: true,
  kind: true,
  requestingUnitId: true,
  patientId: true,
  extra: true,
  status: true,
  legacyCode: true,
} as const;

const doDiaDoBanco = (r: AgendamentoDoBanco): AgendamentoDoDia => ({
  id: r.id,
  inicio: r.startsAt,
  posicao: r.seat,
  ficha: r.ticket,
  tipo: r.kind,
  solicitanteId: r.requestingUnitId,
  pacienteId: r.patientId,
  encaixe: r.extra,
  situacao: r.status,
});

/** O que muda no agendamento que já existia (a situação que mudou no legado). */
interface Mudanca {
  de: SituacaoAgendamento;
  para: SituacaoAgendamento;
  /** A posição depois (a mesma, ou a menor livre quando volta a ocupar a vaga). */
  posicao: number | null;
  canceladoEm: Date | null;
  motivoCancelamento: string | null;
  /** Para legacy_data (o `||` troca só estas chaves): a situação de lá e, fora do cancelado, a data e o motivo. */
  legado: { situacao: string } & CancelamentoNoLegado;
}

/**
 * A data (ISO, em UTC) e o motivo do cancelamento da linha, guardados em legacy_data fora do cancelado (que tem as
 * colunas): são os do REMARCADO da origem (finalizarAgendamentos), na criação e na reimportação. A chave que a linha
 * não traz fica de fora (o `||` mantém o valor guardado).
 */
interface CancelamentoNoLegado {
  canceladoEm?: string;
  motivoCancelamento?: string;
}

interface Novo {
  id: string;
  agendaId: string;
  unidadeId: string;
  profissionalId: string;
  pacienteId: string;
  /** A unidade solicitante (ou `novo:` + a chave da externa a criar). */
  solicitanteId: string;
  inicio: Date;
  fim: Date;
  posicao: number | null;
  ficha: number | null;
  criadoPor: string | null;
  criadoEm: Date;
  canceladoEm: Date | null;
  legado: Record<string, unknown>;
}

/** O prontuário a gravar (a pessoa na unidade realizadora). */
interface Prontuario {
  pacienteId: string;
  unidadeId: string;
  numero: string;
}

type DecisaoAgendamento =
  | { tipo: 'RECUSADA'; a: AgendamentoLido; recusa: RecusaMigracao }
  | {
      tipo: 'IGUAL';
      a: AgendamentoLido;
      agendamentoId: string;
      vinculoId: string | null;
      avisos: AvisoDaLinha[];
      prontuario: Prontuario | null;
      /** No igual sem vínculo (a linha mudou sem mudar o agendamento): a data e o motivo da linha, para legacy_data. */
      legado?: CancelamentoNoLegado;
    }
  | {
      tipo: 'NOVO';
      a: AgendamentoLido;
      novo: Novo;
      futuro: boolean;
      conflito: MotivoAviso | null;
      avisos: AvisoDaLinha[];
      novasUnidades: RefDeUnidade[];
      unidadesCriadas: RefDeUnidade[];
      /** A solicitante achada pelo CNES: o código do legado fica gravado nela (as próximas linhas a acham por ele). */
      marcarCodigo: { unidade: UnidadeLida; codigo: string } | null;
      prontuario: Prontuario | null;
    }
  | {
      tipo: 'ALTERADO' | 'VINCULADO';
      a: AgendamentoLido;
      agendamentoId: string;
      codigo: number;
      mudanca: Mudanca | null;
      futuro: boolean;
      avisos: AvisoDaLinha[];
      prontuario: Prontuario | null;
    };

/** A pessoa do vínculo, seguindo a unificação até o cadastro que ficou (só o que a importação usa). */
export interface PessoaFinal {
  id: string;
  falecidaEm: Date | null;
}

/** As pessoas dos vínculos (os ids), seguindo a unificação (até 20 saltos): id do vínculo → o cadastro que ficou. */
export async function pessoasFinais(db: Db, ids: readonly string[]): Promise<Map<string, PessoaFinal>> {
  const final = new Map<string, PessoaFinal>();
  let pendentes = new Map<string, string[]>([...new Set(ids)].map((id) => [id, [id]]));
  for (let salto = 0; salto < 20 && pendentes.size; salto++) {
    const rows = await db.patient.findMany({ where: { id: { in: [...pendentes.keys()] } }, select: { id: true, mergedIntoId: true, deceasedAt: true } });
    const proximos = new Map<string, string[]>();
    for (const r of rows) {
      const origens = pendentes.get(r.id)!;
      if (!r.mergedIntoId) for (const o of origens) final.set(o, { id: r.id, falecidaEm: r.deceasedAt });
      else proximos.set(r.mergedIntoId, [...(proximos.get(r.mergedIntoId) ?? []), ...origens]);
    }
    pendentes = proximos;
  }
  return final;
}

/**
 * Os agendamentos que o OmniSaúde mudou depois da última importação: com um evento de outro canal (a confirmação, o
 * cancelamento, a falta, a chegada, a remarcação, o remanejamento, o óbito) depois do último evento da importação, ou
 * com o atendimento ligado. A reimportação não passa por cima deles (aviso MUDOU_NO_OMNISAUDE).
 */
async function mudaramNoOmniSaude(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT a.id::text AS id FROM appointments a
     WHERE a.id = ANY(${ids}::uuid[])
       AND (EXISTS (SELECT 1 FROM encounters e WHERE e.appointment_id = a.id)
         OR EXISTS (SELECT 1 FROM appointment_events v
                     WHERE v.appointment_id = a.id AND v.channel <> 'IMPORTACAO'
                       AND v.at > COALESCE((SELECT max(i.at) FROM appointment_events i WHERE i.appointment_id = a.id AND i.channel = 'IMPORTACAO'), '-infinity'::timestamp)))`;
  return new Set(rows.map((r) => r.id));
}

/** O que a prévia simula entre os lotes (nada é gravado nela): a ocupação dos dias de hoje em diante e os prontuários. */
interface SimulacaoDaPrevia {
  colocados: Map<string, AgendamentoDoDia[]>;
  tirados: Set<string>;
  prontuarios: Map<string, string>;
  pessoasComProntuario: Set<string>;
}

function simulacao(ctx: ContextoDaEntidade): SimulacaoDaPrevia {
  let s = ctx.estado.get('simulacao') as SimulacaoDaPrevia | undefined;
  if (!s) ctx.estado.set('simulacao', (s = { colocados: new Map(), tirados: new Set(), prontuarios: new Map(), pessoasComProntuario: new Set() }));
  return s;
}

/** As remarcações da passada (a prévia conta as ligadas no fim) e os códigos aceitos. */
interface RemarcacoesDaPrevia {
  aceitos: Set<string>;
  origens: { codigo: string; origem: string }[];
}

function remarcacoesDaPrevia(ctx: ContextoDaEntidade): RemarcacoesDaPrevia {
  let r = ctx.estado.get('remarcacoes') as RemarcacoesDaPrevia | undefined;
  if (!r) ctx.estado.set('remarcacoes', (r = { aceitos: new Set(), origens: [] }));
  return r;
}

async function resolverAgendamentos(db: Db, sistema: string, lote: AgendamentoLido[], ctx: ContextoDaEntidade): Promise<DecisaoAgendamento[]> {
  if (!lote.length) return [];
  const { hoje, fuso } = ctx;
  const aplicacao = ctx.modo === 'APLICACAO';
  const codigos = lote.map((a) => a.codigo);

  // As agendas, as pessoas e os agendamentos que já existem (pelo vínculo ou pelo código do legado).
  const [vinculosAgenda, vinculosPessoa, vinculos, porCodigoLegado] = await Promise.all([
    lerVinculos(
      db,
      ENTIDADE_AGENDAS,
      sistema,
      lote.map((a) => a.agenda),
    ),
    lerVinculos(
      db,
      ENTIDADE_PESSOAS,
      sistema,
      lote.map((a) => a.paciente),
    ),
    lerVinculos(db, ENTIDADE_AGENDAMENTOS, sistema, codigos),
    db.appointment.findMany({ where: { legacySource: sistema, legacyCode: { in: codigos } }, select: { id: true, legacyCode: true } }),
  ]);
  const idDoExistente = new Map<string, string>();
  for (const r of porCodigoLegado) idDoExistente.set(r.legacyCode!, r.id);
  for (const v of vinculos.values()) idDoExistente.set(v.codigo, v.alvo);
  const pessoas = await pessoasFinais(
    db,
    [...vinculosPessoa.values()].map((v) => v.alvo),
  );
  const idsExistentes = [...new Set(idDoExistente.values())].sort();

  // Na aplicação, as travas na ordem da marcação: as pessoas (FOR SHARE, relendo o óbito e a unificação), os
  // agendamentos que mudam e, depois, as linhas dos dias de hoje em diante (em ordem crescente de agenda e data).
  const idsPessoas = [...new Set([...pessoas.values()].map((p) => p.id))].sort();
  if (aplicacao && idsPessoas.length) {
    const travadas = await db.$queryRaw<{ id: string; deceased_at: Date | null; merged_into_id: string | null }[]>`
      SELECT id::text AS id, deceased_at, merged_into_id::text AS merged_into_id FROM patients WHERE id = ANY(${idsPessoas}::uuid[]) ORDER BY id FOR SHARE`;
    const agora = new Map(travadas.map((p) => [p.id, p]));
    for (const [origem, p] of pessoas) {
      const x = agora.get(p.id);
      // Unificada entre a leitura e a trava: a linha fica de fora desta vez (a reimportação a acha).
      if (!x || x.merged_into_id) pessoas.delete(origem);
      else p.falecidaEm = x.deceased_at;
    }
  }
  if (aplicacao && idsExistentes.length) await db.$queryRaw`SELECT id FROM appointments WHERE id = ANY(${idsExistentes}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
  const existentes = new Map(((await db.appointment.findMany({ where: { id: { in: idsExistentes } }, select: SELECT_AGENDAMENTO })) as AgendamentoDoBanco[]).map((r) => [r.id, r]));
  const mudaramAqui = await mudaramNoOmniSaude(db, idsExistentes);

  const idsAgendas = [...new Set([...[...vinculosAgenda.values()].map((v) => v.alvo), ...[...existentes.values()].map((e) => e.scheduleId)])];
  const agendas = new Map((await ctx.vagas.carregarAgendas(db, { id: { in: idsAgendas } }, fuso)).map((a) => [a.id, a]));

  // Os dias do lote: os de hoje em diante passam pela trava (garantidos antes, como na marcação).
  const dias = new Map<string, { agendaId: string; data: string }>();
  const lembrarDia = (agendaId: string, data: string) => dias.set(chaveDoDia(agendaId, data), { agendaId, data });
  for (const a of lote) {
    const v = vinculosAgenda.get(a.agenda);
    if (v) lembrarDia(v.alvo, a.data);
  }
  for (const e of existentes.values()) lembrarDia(e.scheduleId, dataTexto(e.date));
  const futuros = [...dias.values()].filter((d) => d.data >= hoje && agendas.has(d.agendaId));
  if (aplicacao && futuros.length) {
    const porAgenda = new Map<string, string[]>();
    for (const d of futuros) porAgenda.set(d.agendaId, [...(porAgenda.get(d.agendaId) ?? []), d.data]);
    for (const [agendaId, datas] of [...porAgenda].sort(([x], [y]) => x.localeCompare(y))) await ctx.vagas.garantirDias(db, agendas.get(agendaId)!, datas, fuso);
    await ctx.vagas.travarDias(db, futuros);
    // A grade relida depois da trava (docs/AGENDA.md, seção 4, passo 4): a versão nova ou o encerramento que gravou
    // enquanto a importação esperava os dias vale aqui.
    for (const a of await ctx.vagas.carregarAgendas(db, { id: { in: idsAgendas } }, fuso)) agendas.set(a.id, a);
  }
  let fech: FechamentosCarregados = { feriados: [], bloqueios: [] };
  if (futuros.length) {
    const datas = futuros.map((d) => d.data).sort();
    fech = await ctx.vagas.carregarFechamentos(db, [...new Set(futuros.map((d) => agendas.get(d.agendaId)!.unidadeId))], datas[0]!, datas.at(-1)!, fuso);
  }
  const diasGerados = new Map<string, DiaGerado>();
  const diaGerado = (agenda: AgendaCarregada, data: string) => {
    const k = chaveDoDia(agenda.id, data);
    let d = diasGerados.get(k);
    if (!d) diasGerados.set(k, (d = ctx.vagas.diaDaAgenda(agenda, data, fuso, fech)));
    return d;
  };

  // A ocupação dos dias, lida depois da trava; na prévia, com o que os lotes anteriores colocaram e tiraram.
  const lidos = (await db.appointment.findMany({
    where: { scheduleId: { in: [...new Set([...dias.values()].map((d) => d.agendaId))] }, date: { in: [...new Set([...dias.values()].map((d) => dataDb(d.data)))] }, status: { in: [...SITUACOES_QUE_OCUPAM] } },
    select: SELECT_AGENDAMENTO,
  })) as AgendamentoDoBanco[];
  const base = new Map<string, AgendamentoDoDia[]>();
  const sim = aplicacao ? null : simulacao(ctx);
  for (const r of lidos) {
    if (sim?.tirados.has(r.id)) continue;
    const k = chaveDoDia(r.scheduleId, dataTexto(r.date));
    if (dias.has(k)) base.set(k, [...(base.get(k) ?? []), doDiaDoBanco(r)]);
  }
  if (sim)
    for (const k of dias.keys())
      for (const x of sim.colocados.get(k) ?? []) {
        const l = (base.get(k) ?? []).filter((y) => y.id !== x.id);
        base.set(k, [...l, x]);
      }
  const ocupacao = new Ocupacao(base);

  // Quem marcou (pelo CPF dos usuários), as solicitantes e os prontuários.
  const cpfs = [...new Set(lote.flatMap((a) => (a.usuario?.cpf ? [a.usuario.cpf] : [])))];
  const usuarios = cpfs.length ? await db.user.findMany({ where: { cpf: { in: cpfs } }, select: { id: true, cpf: true } }) : [];
  const usuarioPorCpf = new Map(usuarios.map((u) => [u.cpf!, u.id]));
  const unidades = await UnidadesDoLegado.carregar(
    db,
    sistema,
    lote.map((a) => a.solicitante),
  );
  const jaCriadas = (ctx.estado.get('unidadesNovas') as Set<string> | undefined) ?? new Set<string>();
  ctx.estado.set('unidadesNovas', jaCriadas);
  const comProntuario = lote.filter((a) => a.prontuario);
  const unidadesDosProntuarios = [...new Set(comProntuario.flatMap((a) => (vinculosAgenda.get(a.agenda) ? [agendas.get(vinculosAgenda.get(a.agenda)!.alvo)?.unidadeId ?? ''] : [])))].filter(Boolean);
  const prontuariosDoBanco = comProntuario.length
    ? await db.patientRecord.findMany({
        where: { unitId: { in: unidadesDosProntuarios }, OR: [{ number: { in: comProntuario.map((a) => a.prontuario!) } }, { patientId: { in: idsPessoas } }] },
        select: { patientId: true, unitId: true, number: true },
      })
    : [];
  const donoDoNumero = new Map<string, string>(sim ? sim.prontuarios : []);
  const pessoaNaUnidade = new Set<string>(sim ? sim.pessoasComProntuario : []);
  for (const r of prontuariosDoBanco) {
    donoDoNumero.set(`${r.unitId}|${r.number}`, r.patientId);
    pessoaNaUnidade.add(`${r.patientId}|${r.unitId}`);
  }
  /** O prontuário da linha: gravar (o número livre, a pessoa sem outro na unidade), o aviso do número de outra pessoa, ou nada. */
  const prontuarioDaLinha = (a: AgendamentoLido, pacienteId: string, unidadeId: string, avisos: AvisoDaLinha[]): Prontuario | null => {
    if (!a.prontuario) return null;
    const dono = donoDoNumero.get(`${unidadeId}|${a.prontuario}`);
    if (dono && dono !== pacienteId) {
      avisos.push({ motivo: 'PRONTUARIO_DE_OUTRA_PESSOA', campo: 'prontuario', valor: valorCurto(a.prontuario) });
      return null;
    }
    if (dono || pessoaNaUnidade.has(`${pacienteId}|${unidadeId}`)) return null;
    donoDoNumero.set(`${unidadeId}|${a.prontuario}`, pacienteId);
    pessoaNaUnidade.add(`${pacienteId}|${unidadeId}`);
    sim?.prontuarios.set(`${unidadeId}|${a.prontuario}`, pacienteId);
    sim?.pessoasComProntuario.add(`${pacienteId}|${unidadeId}`);
    return { pacienteId, unidadeId, numero: a.prontuario };
  };
  const instante = (x: { data: string; hora: string | null } | null) => (x ? instanteLocal(x.data, x.hora ?? '00:00', fuso) : null);
  const cancelamentoNoLegado = (a: AgendamentoLido, padrao: Date): CancelamentoNoLegado => ({
    ...(a.canceladoEm ? { canceladoEm: (instante(a.canceladoEm) ?? padrao).toISOString() } : {}),
    ...(a.motivoCancelamento ? { motivoCancelamento: a.motivoCancelamento } : {}),
  });
  const conflitoDoDia = (agenda: AgendaCarregada, data: string, ag: AgendamentoDoDia, alemDasFichas: boolean) =>
    ag.encaixe
      ? conflitoNoEncaixe(diaGerado(agenda, data), ocupacao.doDia(agenda.id, data), ag, agenda.encaixesPorDia, fuso)
      : conflitoNaVaga(diaGerado(agenda, data), ocupacao.doDia(agenda.id, data), ag, alemDasFichas, fuso);
  const avisoDoConflito = (motivo: MotivoAviso, a: AgendamentoLido): AvisoDaLinha => ({
    motivo,
    campo: motivo === 'TIPO_NAO_ACEITO' || motivo === 'COTA_ESGOTADA' ? 'tipo' : motivo === 'LIMITE_DE_ENCAIXES' ? 'encaixe' : 'hora_inicio',
    valor: `${dataBr(a.data)} ${a.horaInicio}`,
  });
  const remarcacoes = aplicacao ? null : remarcacoesDaPrevia(ctx);

  const out: DecisaoAgendamento[] = [];
  for (const a of lote) {
    const recusar = (motivo: MotivoRecusa, campo: string, valor?: string | null) => out.push({ tipo: 'RECUSADA', a, recusa: recusaDaLinha(a.linha, a.codigo, { motivo, campo, valor: valor ? valorCurto(valor) : null }) });
    const vAgenda = vinculosAgenda.get(a.agenda);
    const agenda = vAgenda ? agendas.get(vAgenda.alvo) : undefined;
    if (!agenda) {
      recusar('AGENDA_NAO_IMPORTADA', 'codigo_agenda', a.agenda);
      continue;
    }
    const vPessoa = vinculosPessoa.get(a.paciente);
    const pessoa = vPessoa ? pessoas.get(vPessoa.alvo) : undefined;
    if (!pessoa) {
      recusar('PESSOA_NAO_IMPORTADA', 'codigo_paciente', a.paciente);
      continue;
    }
    const vinculo = vinculos.get(a.codigo);
    const idExistente = idDoExistente.get(a.codigo);
    const existente = idExistente ? existentes.get(idExistente) : undefined;
    const avisos = [...a.avisos];

    if (existente) {
      const dataExistente = dataTexto(existente.date);
      const futuro = dataExistente >= hoje;
      if (vinculo && vinculo.alvo === existente.id && vinculo.hash === a.hash) {
        out.push({ tipo: 'IGUAL', a, agendamentoId: existente.id, vinculoId: vinculo.id, avisos, prontuario: prontuarioDaLinha(a, existente.patientId, agenda.unidadeId, avisos) });
        remarcacoes?.aceitos.add(a.codigo);
        if (a.remarcadoDe) remarcacoes?.origens.push({ codigo: a.codigo, origem: a.remarcadoDe });
        continue;
      }
      // A situação que mudou no legado desde a última importação (sem o vínculo, a do agendamento) muda o agendamento,
      // menos quando o OmniSaúde mudou o agendamento depois da última importação: o que foi feito aqui vale.
      const legadoMudou = vinculo ? (vinculo.dados as { s?: string }).s !== a.situacao : true;
      let para = legadoMudou && existente.status !== a.situacao ? a.situacao : null;
      if (vinculo && (vinculo.dados as { hr?: string }).hr !== a.hashResto) avisos.push({ motivo: 'MUDOU_SEM_EFEITO', campo: null });
      if (para && mudaramAqui.has(existente.id)) {
        avisos.push({ motivo: 'MUDOU_NO_OMNISAUDE', campo: 'situacao', valor: `${SITUACOES_AGENDAMENTO[existente.status]} no OmniSaúde` });
        para = null;
      }
      if (para && futuro && ativa(para) && pessoa.falecidaEm) {
        recusar('PESSOA_FALECIDA', 'codigo_paciente');
        continue;
      }
      let mudanca: Mudanca | null = null;
      if (para) {
        const situacao = para;
        let posicao = existente.seat;
        const passaAOcupar = !existente.extra && ocupa(situacao) && !ocupa(existente.status);
        if (passaAOcupar && (posicao === null || ocupacao.posicaoOcupada(existente.scheduleId, dataExistente, existente.startsAt, posicao, existente.id)))
          posicao = ocupacao.proximaPosicao(existente.scheduleId, dataExistente, existente.startsAt, existente.id);
        const depois: AgendamentoDoDia = { ...doDiaDoBanco(existente), situacao, posicao };
        // Volta a ocupar a vaga (ou o encaixe volta a valer) de hoje em diante: confere como a marcação e, sem vaga
        // (outra pessoa já ocupa, a grade ou a cota mudou, o horário fechou), a situação não muda.
        const volta = existente.extra ? ativa(situacao) && !ativa(existente.status) : passaAOcupar;
        const agendaDoExistente = agendas.get(existente.scheduleId);
        const semVaga = volta && futuro && agendaDoExistente ? conflitoDoDia(agendaDoExistente, dataExistente, depois, false) : null;
        if (semVaga) avisos.push({ motivo: 'VOLTA_SEM_VAGA', campo: 'situacao', valor: `${dataBr(dataExistente)} ${a.horaInicio}: ${ROTULO_CONFLITO[semVaga] ?? semVaga}` });
        else {
          if (ocupa(situacao)) ocupacao.colocar(existente.scheduleId, dataExistente, depois);
          else ocupacao.tirar(existente.scheduleId, dataExistente, existente.id);
          if (sim && futuro) {
            if (ocupa(situacao)) simularColocado(sim, existente.scheduleId, dataExistente, depois);
            else {
              sim.tirados.add(existente.id);
              simularTirado(sim, existente.scheduleId, dataExistente, existente.id);
            }
          }
          const cancelado = situacao === 'CANCELADO';
          mudanca = {
            de: existente.status,
            para: situacao,
            posicao,
            canceladoEm: cancelado ? (instante(a.canceladoEm) ?? instante(a.digitacao) ?? ctx.agora) : null,
            motivoCancelamento: cancelado ? (a.motivoCancelamento ?? MOTIVO_CANCELAMENTO) : null,
            legado: { situacao: a.situacaoOriginal, ...(cancelado ? {} : cancelamentoNoLegado(a, instante(a.digitacao) ?? ctx.agora)) },
          };
        }
      }
      remarcacoes?.aceitos.add(a.codigo);
      if (a.remarcadoDe) remarcacoes?.origens.push({ codigo: a.codigo, origem: a.remarcadoDe });
      const prontuario = prontuarioDaLinha(a, existente.patientId, agenda.unidadeId, avisos);
      // O igual sem vínculo (a linha mudou: a data, o motivo ou o resto, ou a mudança não entrou) leva a data e o
      // motivo da linha para legacy_data: a falta remarcada no legado entre duas importações sai com eles no REMARCADO.
      if (vinculo && !mudanca) out.push({ tipo: 'IGUAL', a, agendamentoId: existente.id, vinculoId: null, avisos, prontuario, legado: cancelamentoNoLegado(a, instante(a.digitacao) ?? ctx.agora) });
      else out.push({ tipo: vinculo ? 'ALTERADO' : 'VINCULADO', a, agendamentoId: existente.id, codigo: existente.code, mudanca, futuro, avisos, prontuario });
      continue;
    }

    // Novo.
    const futuro = a.data >= hoje;
    if (futuro && ativa(a.situacao) && pessoa.falecidaEm) {
      recusar('PESSOA_FALECIDA', 'codigo_paciente');
      continue;
    }
    const lugar = colocar(agenda, a, fuso);
    let solicitanteId = agenda.unidadeId;
    const novasUnidades: RefDeUnidade[] = [];
    const unidadesCriadas: RefDeUnidade[] = [];
    let marcarCodigo: { unidade: UnidadeLida; codigo: string } | null = null;
    if (a.solicitante) {
      const u = unidades.achar(a.solicitante);
      if (u) {
        solicitanteId = u.id;
        if (a.solicitante.codigo && !u.codigoLegado && a.solicitante.codigo !== u.cnes) marcarCodigo = { unidade: u, codigo: a.solicitante.codigo };
      } else {
        const k = chaveDeCriacao(a.solicitante);
        solicitanteId = `novo:${k}`;
        novasUnidades.push(a.solicitante);
        if (!jaCriadas.has(k)) {
          jaCriadas.add(k);
          unidadesCriadas.push(a.solicitante);
          avisos.push({ motivo: 'UNIDADE_SOLICITANTE_CRIADA', campo: 'solicitante', valor: valorCurto(a.solicitante.codigo ?? a.solicitante.cnes ?? '') });
        }
      }
    }
    const id = aplicacao ? uuidv7() : `previa:${a.codigo}`;
    const posicao = a.encaixe ? null : ocupa(a.situacao) ? ocupacao.proximaPosicao(agenda.id, a.data, lugar.inicio) : 1;
    const ag: AgendamentoDoDia = {
      id,
      inicio: lugar.inicio,
      posicao,
      ficha: a.encaixe ? null : lugar.ficha,
      tipo: a.tipo,
      solicitanteId,
      pacienteId: pessoa.id,
      encaixe: a.encaixe,
      situacao: a.situacao,
    };
    let conflito: MotivoAviso | null = null;
    if (futuro && (a.encaixe ? ativa(a.situacao) : ocupa(a.situacao))) {
      conflito = conflitoDoDia(agenda, a.data, ag, lugar.alemDasFichas);
      if (conflito) avisos.push(avisoDoConflito(conflito, a));
    }
    if (ocupa(a.situacao)) {
      ocupacao.colocar(agenda.id, a.data, ag);
      if (sim && futuro) simularColocado(sim, agenda.id, a.data, ag);
    }
    const criadoEm = instante(a.digitacao) ?? ctx.agora;
    const cancelado = a.situacao === 'CANCELADO';
    remarcacoes?.aceitos.add(a.codigo);
    if (a.remarcadoDe) remarcacoes?.origens.push({ codigo: a.codigo, origem: a.remarcadoDe });
    out.push({
      tipo: 'NOVO',
      a,
      futuro,
      conflito,
      avisos,
      novasUnidades,
      unidadesCriadas,
      marcarCodigo,
      prontuario: prontuarioDaLinha(a, pessoa.id, agenda.unidadeId, avisos),
      novo: {
        id,
        agendaId: agenda.id,
        unidadeId: agenda.unidadeId,
        profissionalId: agenda.profissionalId,
        pacienteId: pessoa.id,
        solicitanteId,
        inicio: lugar.inicio,
        fim: lugar.fim,
        posicao,
        ficha: ag.ficha,
        criadoPor: a.usuario?.cpf ? (usuarioPorCpf.get(a.usuario.cpf) ?? null) : null,
        criadoEm,
        canceladoEm: cancelado ? (instante(a.canceladoEm) ?? criadoEm) : null,
        legado: {
          situacao: a.situacaoOriginal,
          ...(a.usuario ? { usuario: { nome: a.usuario.nome, cpf: a.usuario.cpf } } : {}),
          ...(a.remarcadoDe ? { remarcadoDe: a.remarcadoDe } : {}),
          ...(!a.digitacao ? { digitacaoDesconhecida: true } : {}),
          // Fora do cancelado (que tem as colunas), a data e o motivo da linha (o da remarcação, no AG08) ficam aqui.
          ...(cancelado ? {} : cancelamentoNoLegado(a, criadoEm)),
        },
      },
    });
  }
  return out;
}

function simularColocado(sim: SimulacaoDaPrevia, agendaId: string, data: string, a: AgendamentoDoDia) {
  const k = chaveDoDia(agendaId, data);
  sim.colocados.set(k, [...(sim.colocados.get(k) ?? []).filter((x) => x.id !== a.id), a]);
  sim.tirados.delete(a.id);
}

function simularTirado(sim: SimulacaoDaPrevia, agendaId: string, data: string, id: string) {
  const k = chaveDoDia(agendaId, data);
  const l = sim.colocados.get(k);
  if (l)
    sim.colocados.set(
      k,
      l.filter((x) => x.id !== id),
    );
}

// ─── Contagem e listas da prévia ──────────────────────────────────────────────

const LISTA_NOVOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'agendamentosNovos',
  rotulo: 'Agendamentos novos',
  descricao: 'Os agendamentos que a importação cria (amostra).',
  colunas: ['Código no sistema anterior', 'Agenda no sistema anterior', 'Data', 'Hora', 'Situação', 'Quando'],
};
const LISTA_ALTERADOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'agendamentosAlterados',
  rotulo: 'Situação que muda',
  descricao: 'Agendamentos já importados cuja situação mudou no sistema anterior: a situação é atualizada (o resto fica como está).',
  colunas: ['Código no sistema anterior', 'Código no OmniSaúde', 'Situação no OmniSaúde', 'Situação no arquivo'],
};
const LISTA_CONFLITOS: Omit<ListaDaPrevia, 'itens' | 'total'> = {
  chave: 'conflitos',
  rotulo: 'Com conflito',
  descricao: 'Agendamentos de hoje em diante que não cabem na vaga como a marcação conferiria: entram assim mesmo e ficam nas pendências para a gestão resolver (aparecem nos afetados da agenda).',
  colunas: ['Código no sistema anterior', 'Agenda no sistema anterior', 'Data', 'Hora', 'Conflito'],
};

export const AVISOS_DO_BANCO: ReadonlySet<string> = new Set([
  'UNIDADE_SOLICITANTE_CRIADA',
  'FORA_DA_GRADE',
  'VAGA_FECHADA',
  'ACIMA_DAS_VAGAS',
  'TIPO_NAO_ACEITO',
  'COTA_ESGOTADA',
  'PACIENTE_JA_MARCADO_NO_DIA',
  'LIMITE_DE_ENCAIXES',
  'MUDOU_SEM_EFEITO',
  'MUDOU_NO_OMNISAUDE',
  'VOLTA_SEM_VAGA',
  'PRONTUARIO_DE_OUTRA_PESSOA',
]);
const RECUSAS_DO_BANCO: ReadonlySet<string> = new Set(['AGENDA_NAO_IMPORTADA', 'PESSOA_NAO_IMPORTADA', 'PESSOA_FALECIDA']);

const ROTULO_CONFLITO: Partial<Record<MotivoAviso, string>> = {
  FORA_DA_GRADE: 'Fora da grade',
  VAGA_FECHADA: 'Horário fechado',
  ACIMA_DAS_VAGAS: 'Acima das vagas',
  TIPO_NAO_ACEITO: 'Tipo não aceito no turno',
  COTA_ESGOTADA: 'Cota esgotada',
  PACIENTE_JA_MARCADO_NO_DIA: 'Pessoa já marcada no dia',
  LIMITE_DE_ENCAIXES: 'Acima do limite de encaixes do dia',
};

function contarAgendamentos(acc: Acumulador, decisoes: DecisaoAgendamento[], _referencia: string, recusasDoBanco?: RecusaMigracao[], avisosDoBanco?: AvisoMigracao[]) {
  const avisosDaLinha = (d: { a: AgendamentoLido; avisos: AvisoDaLinha[] }) => d.avisos.map((aviso) => ({ linha: d.a.linha, aviso }));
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
    if (d.tipo === 'NOVO') {
      acc.contar('novos');
      acc.extra(d.futuro ? 'futuros' : 'passados');
      if (d.a.encaixe) acc.extra('encaixes');
      acc.extra('unidadesNovas', d.unidadesCriadas.length);
      acc.naLista(LISTA_NOVOS, {
        linha: d.a.linha,
        codigo: d.a.codigo,
        valores: [
          d.a.codigo,
          d.a.agenda,
          dataBr(d.a.data),
          d.novo.ficha !== null ? `${d.a.horaInicio} (ficha ${d.novo.ficha})` : d.a.horaInicio,
          SITUACOES_AGENDAMENTO[d.a.situacao],
          d.futuro ? 'Hoje em diante' : 'Passado',
        ],
      });
      for (const ref of d.unidadesCriadas) acc.naLista(LISTA_UNIDADES_EXTERNAS, { linha: d.a.linha, codigo: ref.codigo, valores: [ref.codigo, ref.cnes, ref.nome ?? nomeProvisorio(ref)] });
    } else {
      acc.contar(d.tipo === 'ALTERADO' ? 'alterados' : 'vinculados');
      if (d.mudanca) {
        acc.extra(d.futuro ? 'futuros' : 'passados');
        acc.naLista(LISTA_ALTERADOS, { linha: d.a.linha, codigo: d.a.codigo, valores: [d.a.codigo, d.codigo, SITUACOES_AGENDAMENTO[d.mudanca.de], SITUACOES_AGENDAMENTO[d.mudanca.para]] });
      }
    }
    if (d.tipo === 'NOVO' && d.conflito) {
      acc.extra('conflitos');
      acc.naLista(LISTA_CONFLITOS, { linha: d.a.linha, codigo: d.a.codigo, valores: [d.a.codigo, d.a.agenda, dataBr(d.a.data), d.a.horaInicio, ROTULO_CONFLITO[d.conflito] ?? d.conflito] });
    }
    contarAvisos(acc, d.a.codigo, avisosDaLinha(d), AVISOS_DO_BANCO, avisosDoBanco);
  }
}

/** Os avisos gerais da prévia: a coluna da digitação ou de quem marcou que não veio. */
function avisosDaPrevia(_c: unknown, mapeamento: Record<string, number | null>): string[] {
  const avisos: string[] = [];
  if (mapeamento.data_digitacao == null) avisos.push('A data de digitação não veio no arquivo: os agendamentos ficam com a data da importação como data de digitação (o AG02 mostra essa data).');
  if (mapeamento.usuario_cpf == null && mapeamento.usuario_nome == null) avisos.push('Quem marcou não veio no arquivo: os agendamentos entram sem o usuário que marcou (canal Importação).');
  return avisos;
}

// ─── Gravação ─────────────────────────────────────────────────────────────────

/**
 * As linhas dos dias que passaram dos agendamentos novos que ainda não existem: pela grade importada (a agenda como
 * estava, com os feriados e bloqueios cadastrados) ou, no dia sem vaga na grade, com 0 vagas (origem LEGADO).
 */
async function garantirDiasDoPassado(tx: Db, vagas: VagasService, agenda: AgendaCarregada, datas: readonly string[], fuso: string): Promise<void> {
  const unicas = [...new Set(datas)].sort();
  if (!unicas.length) return;
  const existentes = new Set((await tx.scheduleDay.findMany({ where: { scheduleId: agenda.id, date: { in: unicas.map(dataDb) } }, select: { date: true } })).map((d) => dataTexto(d.date)));
  const faltam = unicas.filter((d) => !existentes.has(d));
  if (!faltam.length) return;
  const comoEstava: AgendaCarregada = { ...agenda, profissionalAtivo: true, encerradaAPartirDe: null };
  const fech = await vagas.carregarFechamentos(tx, [agenda.unidadeId], faltam[0]!, faltam.at(-1)!, fuso);
  const comVaga = faltam.filter((d) => vagas.diaDaAgenda(comoEstava, d, fuso, fech).capacidade > 0);
  if (comVaga.length) await vagas.garantirDias(tx, comoEstava, comVaga, fuso, fech);
  const semVaga = faltam.filter((d) => !comVaga.includes(d));
  if (semVaga.length)
    await tx.$executeRaw`
      INSERT INTO schedule_days (id, schedule_id, date, version_id, capacity, blocked, offered, closed_reason, source)
      SELECT gen_random_uuid(), ${agenda.id}::uuid, d, NULL, 0, 0, 0, NULL, 'LEGADO' FROM unnest(${semVaga}::date[]) AS d
      ON CONFLICT (schedule_id, date) DO NOTHING`;
}

async function gravarAgendamentos(tx: Db, args: { importacao: string; sistema: string; quem: QuemImporta; decisoes: DecisaoAgendamento[]; ctx: ContextoDaEntidade }): Promise<{ auditoria: ItemDeAuditoria[] }> {
  const { importacao, sistema, quem, ctx } = args;
  const agora = quem.agora;
  const autor = { usuarioId: quem.userId, papel: quem.papel ?? null, unidadeId: quem.unidadeId ?? null };
  const novos = args.decisoes.filter((d): d is Extract<DecisaoAgendamento, { tipo: 'NOVO' }> => d.tipo === 'NOVO');
  const mudados = args.decisoes.filter((d): d is Extract<DecisaoAgendamento, { tipo: 'ALTERADO' | 'VINCULADO' }> => d.tipo === 'ALTERADO' || d.tipo === 'VINCULADO');
  const iguais = args.decisoes.filter((d): d is Extract<DecisaoAgendamento, { tipo: 'IGUAL' }> => d.tipo === 'IGUAL');
  const auditoria: ItemDeAuditoria[] = [];

  // As unidades solicitantes externas e as linhas dos dias que passaram.
  const criar = new Map<string, RefDeUnidade>();
  for (const d of novos) for (const ref of d.novasUnidades) criar.set(chaveDeCriacao(ref), ref);
  const externas = await criarUnidadesExternas(tx, { sistema, importacao, refs: criar, ibge: ctx.ibgeDaInstituicao, agora });
  auditoria.push(...externas.auditoria);
  for (const d of novos) if (d.marcarCodigo) await marcarCodigoNaUnidade(tx, sistema, d.marcarCodigo.unidade, d.marcarCodigo.codigo);
  const passados = new Map<string, string[]>();
  for (const d of novos) if (!d.futuro) passados.set(d.novo.agendaId, [...(passados.get(d.novo.agendaId) ?? []), d.a.data]);
  if (passados.size) {
    const agendas = new Map((await ctx.vagas.carregarAgendas(tx, { id: { in: [...passados.keys()] } }, ctx.fuso)).map((a) => [a.id, a]));
    for (const [agendaId, datas] of [...passados].sort(([x], [y]) => x.localeCompare(y))) await garantirDiasDoPassado(tx, ctx.vagas, agendas.get(agendaId)!, datas, ctx.fuso);
  }

  // Os códigos do legado que viram o código do agendamento (número livre); a sequência fica depois deles antes de gravar.
  const pedidos = novos.flatMap((d) => {
    const n = codigoNumerico(d.a.codigo);
    return n !== null ? [n] : [];
  });
  const usados = await codigosEmUso(tx, 'appointments', pedidos);
  const noLote = new Set<number>();
  const codigoDe = new Map<string, number>();
  for (const d of novos) {
    const n = codigoNumerico(d.a.codigo);
    if (n === null || usados.has(n) || noLote.has(n)) continue;
    noLote.add(n);
    codigoDe.set(d.novo.id, n);
  }
  await acertarSequencia(tx, 'appointments', Math.max(0, ...noLote));

  // Primeiro o que sai da vaga, depois os novos, depois o que volta a ocupar: a posição de um não esbarra na do outro.
  const atualizar = async (d: Extract<DecisaoAgendamento, { tipo: 'ALTERADO' | 'VINCULADO' }>) => {
    const m = d.mudanca;
    const dados: TenantPrisma.AppointmentUpdateInput = {};
    if (m) {
      dados.status = m.para;
      dados.seat = m.posicao;
      if (m.para === 'CANCELADO') Object.assign(dados, { cancelledAt: m.canceladoEm, cancelledBy: null, cancelChannel: 'IMPORTACAO', cancelReason: m.motivoCancelamento });
      else if (m.de === 'CANCELADO') Object.assign(dados, { cancelledAt: null, cancelledBy: null, cancelChannel: null, cancelReason: null });
      if (m.para === 'CONFIRMADO') dados.confirmationChannel = 'IMPORTACAO';
    }
    if (d.tipo === 'VINCULADO') Object.assign(dados, { legacySource: sistema, legacyCode: d.a.codigo });
    if (Object.keys(dados).length) await tx.appointment.update({ where: { id: d.agendamentoId }, data: dados });
    // A situação de lá e, fora do cancelado, a data e o motivo da linha (o `||` troca só as chaves que vieram).
    if (m) await tx.$executeRaw`UPDATE appointments SET legacy_data = COALESCE(legacy_data, '{}'::jsonb) || ${JSON.stringify(m.legado)}::jsonb WHERE id = ${d.agendamentoId}::uuid`;
  };
  const saem = mudados.filter((d) => !d.mudanca || !ocupa(d.mudanca.para));
  const entram = mudados.filter((d) => d.mudanca && ocupa(d.mudanca.para));
  for (const d of saem) await atualizar(d);
  if (novos.length)
    await tx.appointment.createMany({
      data: novos.map((d) => {
        const n = d.novo;
        const a = d.a;
        const cancelado = a.situacao === 'CANCELADO';
        return {
          id: n.id,
          ...(codigoDe.has(n.id) ? { code: codigoDe.get(n.id)! } : {}),
          scheduleId: n.agendaId,
          unitId: n.unidadeId,
          requestingUnitId: externas.ids.get(n.solicitanteId) ?? n.solicitanteId,
          patientId: n.pacienteId,
          professionalId: n.profissionalId,
          date: dataDb(a.data),
          startsAt: n.inicio,
          endsAt: n.fim,
          seat: n.posicao,
          ticket: n.ficha,
          kind: a.tipo,
          status: a.situacao,
          channel: 'IMPORTACAO',
          extra: a.encaixe,
          extraAuthorizedBy: a.encaixe ? quem.userId : null,
          extraReason: a.encaixe ? MOTIVO_ENCAIXE : null,
          confirmationChannel: a.situacao === 'CONFIRMADO' ? 'IMPORTACAO' : null,
          cancelledAt: n.canceladoEm,
          cancelChannel: cancelado ? 'IMPORTACAO' : null,
          cancelReason: cancelado ? (a.motivoCancelamento ?? MOTIVO_CANCELAMENTO) : null,
          notes: a.observacao,
          createdBy: n.criadoPor,
          createdAt: n.criadoEm,
          legacySource: sistema,
          legacyCode: a.codigo,
          legacyData: n.legado as TenantPrisma.InputJsonObject,
        };
      }),
    });
  for (const d of entram) await atualizar(d);
  // O igual sem vínculo com a data ou o motivo na linha: os dois vão para legacy_data, fora do agendamento cancelado.
  const legados = iguais.filter((d) => !d.vinculoId && d.legado && Object.keys(d.legado).length);
  if (legados.length)
    await tx.$executeRaw`
      UPDATE appointments ap SET legacy_data = COALESCE(ap.legacy_data, '{}'::jsonb) || x.dados::jsonb
        FROM unnest(${legados.map((d) => d.agendamentoId)}::uuid[], ${legados.map((d) => JSON.stringify(d.legado))}::text[]) AS x(id, dados)
       WHERE ap.id = x.id AND ap.status <> 'CANCELADO'`;

  // O histórico (o evento IMPORTADO, com a linha) e a trilha.
  const eventos: NovoEvento[] = [
    ...novos.map((d) => ({
      agendamentoId: d.novo.id,
      tipo: 'IMPORTADO' as const,
      canal: 'IMPORTACAO' as const,
      dados: {
        importacao,
        linha: d.a.linha,
        codigoLegado: d.a.codigo,
        situacao: d.a.situacao,
        inicio: d.novo.inicio.toISOString(),
        posicao: d.novo.posicao,
        ficha: d.novo.ficha,
        encaixe: d.a.encaixe,
        ...(d.a.remarcadoDe ? { remarcadoDe: d.a.remarcadoDe } : {}),
        ...(d.conflito ? { conflito: d.conflito } : {}),
      },
    })),
    ...mudados.flatMap((d) =>
      d.mudanca
        ? [
            {
              agendamentoId: d.agendamentoId,
              tipo: 'IMPORTADO' as const,
              canal: 'IMPORTACAO' as const,
              dados: {
                importacao,
                linha: d.a.linha,
                codigoLegado: d.a.codigo,
                mudou: { situacao: { de: d.mudanca.de, para: d.mudanca.para } },
                posicao: d.mudanca.posicao,
              },
            },
          ]
        : [],
    ),
  ];
  await registrarEventos(tx, autor, eventos);
  for (const d of novos)
    auditoria.push({
      action: 'migracao.agendamento.criar',
      entityType: 'Appointment',
      entityId: d.novo.id,
      payload: { importacao, codigoLegado: d.a.codigo, agendaId: d.novo.agendaId, data: d.a.data, situacao: d.a.situacao },
    });
  for (const d of mudados)
    auditoria.push({
      action: d.mudanca ? 'migracao.agendamento.atualizar' : 'migracao.agendamento.vincular',
      entityType: 'Appointment',
      entityId: d.agendamentoId,
      payload: { importacao, codigoLegado: d.a.codigo, ...(d.mudanca ? { de: d.mudanca.de, para: d.mudanca.para } : {}) },
    });

  // Os prontuários (a pessoa na unidade realizadora) e os vínculos.
  const prontuarios = [...novos, ...mudados, ...iguais].flatMap((d) => (d.prontuario ? [d.prontuario] : []));
  if (prontuarios.length)
    await tx.patientRecord.createMany({
      data: prontuarios.map((p) => ({ id: uuidv7(), patientId: p.pacienteId, unitId: p.unidadeId, number: p.numero, source: sistema, createdBy: quem.userId })),
      skipDuplicates: true,
    });
  const dadosDoVinculo = (a: AgendamentoLido) => ({ s: a.situacao, hr: a.hashResto, cat: a.categorias });
  await gravarVinculos(tx, ENTIDADE_AGENDAMENTOS, sistema, importacao, agora, [
    ...novos.map((d) => ({ codigo: d.a.codigo, alvo: d.novo.id, hash: d.a.hash, dados: dadosDoVinculo(d.a), origem: 'CRIADO' as const })),
    ...mudados.map((d) => ({ codigo: d.a.codigo, alvo: d.agendamentoId, hash: d.a.hash, dados: dadosDoVinculo(d.a), origem: 'EXISTENTE' as const })),
    // O igual cujo arquivo mudou sem efeito: o vínculo guarda o arquivo de agora (a próxima importação igual não avisa de novo).
    ...iguais.filter((d) => !d.vinculoId).map((d) => ({ codigo: d.a.codigo, alvo: d.agendamentoId, hash: d.a.hash, dados: dadosDoVinculo(d.a), origem: 'EXISTENTE' as const })),
  ]);
  const tocar = iguais.flatMap((d) => (d.vinculoId ? [d.vinculoId] : []));
  if (tocar.length) await tocarVinculos(tx, tocar, importacao, agora);
  await acertarSequencia(tx, 'appointments');
  return { auditoria };
}

/**
 * Depois do último lote, as remarcações: cada agendamento desta importação com o código de origem fica ligado ao
 * agendamento de origem (do mesmo arquivo ou importado antes), se ainda não estiver; nunca a si mesmo nem ao que já
 * aponta para ele. A origem remarcada (ou a falta remarcada) que ainda não tem o evento REMARCADO ganha o dela, como a
 * remarcação da equipe e a 0036 (o AG08): canal IMPORTACAO, quem digitou o novo, o motivo e a data da linha de origem
 * (o padrão: "Remarcado no sistema anterior" e a digitação do novo), de, para e o novo horário. Na prévia, só conta (as
 * origens no arquivo aceitas e as já importadas).
 */
async function finalizarAgendamentos(tx: Db, a: { importacao: string; sistema: string; ctx: ContextoDaEntidade }): Promise<{ auditoria: ItemDeAuditoria[]; extras: Partial<Record<ExtraMigracao, number>> }> {
  if (a.ctx.modo === 'PREVIA') {
    const r = remarcacoesDaPrevia(a.ctx);
    const fora = [...new Set(r.origens.filter((o) => !r.aceitos.has(o.origem)).map((o) => o.origem))];
    const noBanco = new Set<string>();
    for (let i = 0; i < fora.length; i += 1000) for (const v of (await lerVinculos(tx, ENTIDADE_AGENDAMENTOS, a.sistema, fora.slice(i, i + 1000))).keys()) noBanco.add(v);
    const ligadas = r.origens.filter((o) => r.aceitos.has(o.origem) || noBanco.has(o.origem)).length;
    return { auditoria: [], extras: { remarcacoesLigadas: ligadas, remarcacoesSemOrigem: r.origens.length - ligadas } };
  }
  const pares = await tx.$queryRaw<{ nova: string; origem: string }[]>`
    UPDATE appointments ap SET rescheduled_from_id = o.target_id, updated_at = now()
      FROM legacy_links l, legacy_links o, appointments orig
     WHERE l.entity = 'AGENDAMENTOS' AND l.source = ${a.sistema} AND l.last_import_id = ${a.importacao}::uuid AND ap.id = l.target_id
       AND ap.rescheduled_from_id IS NULL AND ap.legacy_data ? 'remarcadoDe'
       AND o.entity = 'AGENDAMENTOS' AND o.source = l.source AND o.legacy_code = ap.legacy_data->>'remarcadoDe'
       AND orig.id = o.target_id AND orig.id <> ap.id AND orig.rescheduled_from_id IS DISTINCT FROM ap.id
    RETURNING ap.id::text AS nova, orig.id::text AS origem`;
  const ligadas = pares.length;
  const eventos = ligadas
    ? await tx.$executeRaw`
    INSERT INTO appointment_events (id, appointment_id, kind, at, user_id, channel, reason, data)
    SELECT gen_random_uuid(), orig.id, 'REMARCADO',
           COALESCE((orig.legacy_data->>'canceladoEm')::timestamptz AT TIME ZONE 'UTC', n.created_at), n.created_by, 'IMPORTACAO',
           COALESCE(nullif(btrim(orig.legacy_data->>'motivoCancelamento'), ''), ${MOTIVO_REMARCACAO}),
           jsonb_build_object('importacao', ${a.importacao}::text, 'de', to_char(orig.starts_at, ${ISO_UTC}), 'para', n.id,
                              'novoInicio', to_char(n.starts_at, ${ISO_UTC}), 'novaAgendaId', n.schedule_id)
      FROM appointments n JOIN appointments orig ON orig.id = n.rescheduled_from_id
     WHERE n.id = ANY(${pares.map((p) => p.nova)}::uuid[]) AND orig.status IN ('REMARCADO', 'FALTOU')
       AND NOT EXISTS (SELECT 1 FROM appointment_events e WHERE e.appointment_id = orig.id AND e.kind = 'REMARCADO')`
    : 0;
  const [c] = await tx.$queryRaw<{ ligadas: number; sem: number }[]>`
    SELECT count(*) FILTER (WHERE ap.rescheduled_from_id IS NOT NULL)::int AS ligadas, count(*) FILTER (WHERE ap.rescheduled_from_id IS NULL)::int AS sem
      FROM legacy_links l JOIN appointments ap ON ap.id = l.target_id
     WHERE l.entity = 'AGENDAMENTOS' AND l.source = ${a.sistema} AND l.last_import_id = ${a.importacao}::uuid AND ap.legacy_data ? 'remarcadoDe'`;
  return {
    auditoria: ligadas ? [{ action: 'migracao.agendamento.ligar_remarcacoes', entityType: 'LegacyImport', entityId: a.importacao, payload: { ligadas, eventosRemarcado: eventos } }] : [],
    extras: { remarcacoesLigadas: c?.ligadas ?? 0, remarcacoesSemOrigem: c?.sem ?? 0 },
  };
}

// ─── Conferência ──────────────────────────────────────────────────────────────

async function destinoDosAgendamentos(db: Db, ids: string[]): Promise<Map<string, CategoriasDaLinha>> {
  const rows = await db.appointment.findMany({ where: { id: { in: ids } }, select: { id: true, date: true, status: true, unitId: true } });
  const unidades = new Map((await db.unit.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.unitId))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return new Map(
    rows.map((r) => [r.id, { MES: categoriaDoMes(dataTexto(r.date)), SITUACAO: categoriaDaSituacao(r.status as SituacaoAgendamento), UNIDADE: { chave: r.unitId, rotulo: unidades.get(r.unitId) ?? r.unitId } }]),
  );
}

export const AGENDAMENTOS: ImplementacaoDaEntidade<DecisaoAgendamento, AgendamentoLido, DuplicadaDoArquivo> = {
  rotulosDosCampos: ROTULOS,
  motivosDoBanco: { recusas: RECUSAS_DO_BANCO, avisos: AVISOS_DO_BANCO },
  preparar: async (db, sistema) => ({ tipos: await lerTiposDeVaga(db), unidadesDasAgendas: await lerUnidadesDasAgendas(db, sistema) }) satisfies DadosDosAgendamentos,
  classificador: (ctx) => new ClassificadorDeAgendamentos(ctx),
  resolverLote: (db, sistema, lote, _r, ctx) => resolverAgendamentos(db, sistema, lote, ctx),
  contarDecisoes: contarAgendamentos,
  avisosDaPrevia,
  gravarLote: (tx, a) => gravarAgendamentos(tx, a),
  finalizar: (tx, a) => finalizarAgendamentos(tx, a),
  conferencia: async (db, a) => {
    const [porMes, cotas] = await Promise.all([
      tabelaAgendamentosPorMes(db, { importacao: a.importacao, sistema: a.sistema }),
      tabelaCotasPorMes(db, { entidade: 'AGENDAMENTOS', importacao: a.importacao, sistema: a.sistema }),
    ]);
    return conferenciaDosVinculos(db, {
      ...a,
      entidade: ENTIDADE_AGENDAMENTOS,
      dimensoes: [
        { chave: 'MES', rotulo: 'Mês', ordem: 'CHAVE' },
        { chave: 'SITUACAO', rotulo: 'Situação', ordem: ORDEM_SITUACOES },
        { chave: 'UNIDADE', rotulo: 'Unidade realizadora' },
      ],
      destino: destinoDosAgendamentos,
      rotulos: { origem: 'Agendamentos no arquivo', destino: 'Agendamentos no OmniSaúde ligados ao arquivo' },
      tabelas: [porMes, ...(cotas ? [cotas] : [])],
    });
  },
};
