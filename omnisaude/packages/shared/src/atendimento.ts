/**
 * Atendimento (Fase 1, entrega 3: Gerar Atendimentos, o Atendimento e os Encaminhamentos). Regras puras, usadas pela
 * API e pelas telas (a mesma conta nos dois lados): os rótulos, a situação do atendimento e o "realizado", a situação do
 * registro do acadêmico, o que cada papel pode fazer com o atendimento, o cancelamento e a chegada desfeita, o registro
 * com data passada e a competência do lançamento, a chegada com atendimento aberto e o tipo pela agenda, a chegada em
 * lote e o fechamento do dia, o preceptor da mesma profissão, os procedimentos e a crítica que bloqueia, a busca do CID
 * e da SIGTAP sem acento, os documentos impressos e a receita de cada item, o catálogo de destinos e o encaminhamento
 * (validação, protocolo, situação e acompanhamento do externo).
 *
 * O desenho completo (modelo, rotas, telas e decisões) está em docs/ATENDIMENTO.md; os contratos das rotas, em
 * atendimento-api.ts.
 */
import { DIAS_PARA_DESFAZER_FALTA, SITUACOES_ATIVAS, dataValida, diasEntre, minutosDoHorario, type ErroDeCampo, type SituacaoAgendamento } from './agenda';
import { localDateString } from './dates';
import { ESPECIALIDADE_POR_CODIGO, PRIORIDADES, type PrioridadeRegulacao } from './regulacao';
import type { Permission, Role } from './roles';

// ─── Atendimento: rótulos e situação ──────────────────────────────────────────

/** Situação do atendimento (enum EncounterStatus). */
export const SITUACOES_ATENDIMENTO = {
  ABERTO: 'Aguardando',
  TRIADO: 'Classificado',
  EM_ATENDIMENTO: 'Em atendimento',
  ENCERRADO: 'Encerrado',
  CANCELADO: 'Cancelado',
  EVADIU: 'Evasão',
} as const;
export type SituacaoAtendimento = keyof typeof SITUACOES_ATENDIMENTO;
/** O atendimento em curso: recebe registro, prescrição, pedido de exame e encaminhamento; o fechamento do dia o lista. */
export const SITUACOES_ABERTAS: readonly SituacaoAtendimento[] = ['ABERTO', 'TRIADO', 'EM_ATENDIMENTO'];

/** Tipo do atendimento (enum EncounterKind). */
export const TIPOS_ATENDIMENTO = { AMBULATORIAL: 'Ambulatorial', URGENCIA: 'Urgência', INTERNACAO: 'Internação', DOMICILIAR: 'Domiciliar', ODONTOLOGICO: 'Odontológico' } as const;
export type TipoAtendimento = keyof typeof TIPOS_ATENDIMENTO;

/** Desfecho do encerramento (enum EncounterOutcome). A evasão grava a situação EVADIU, que nunca é realizada. */
export const DESFECHOS_ATENDIMENTO = { ALTA: 'Alta', INTERNACAO: 'Internação', ENCAMINHAMENTO: 'Encaminhamento', TRANSFERENCIA: 'Transferência', OBITO: 'Óbito', EVASAO: 'Evasão' } as const;
export type DesfechoAtendimento = keyof typeof DESFECHOS_ATENDIMENTO;

/**
 * A situação que as telas e os relatórios mostram: a do banco, com o encerrado separado em realizado, aguardando o
 * preceptor (encerrado com registro do acadêmico ainda não validado) e encerrado sem registro (não realizado: o
 * encerramento pela internação ou alta sem registro, o importado sem execução).
 */
export const SITUACOES_EXIBIDAS_ATENDIMENTO = {
  ABERTO: 'Aguardando',
  TRIADO: 'Classificado',
  EM_ATENDIMENTO: 'Em atendimento',
  REALIZADO: 'Realizado',
  AGUARDANDO_PRECEPTOR: 'Aguardando o preceptor',
  ENCERRADO_SEM_REGISTRO: 'Encerrado sem registro',
  CANCELADO: 'Cancelado',
  EVADIU: 'Evasão',
} as const;
export type SituacaoExibidaAtendimento = keyof typeof SITUACOES_EXIBIDAS_ATENDIMENTO;

// ─── Registro clínico, acadêmico e preceptor ──────────────────────────────────

/** Tipo do registro clínico (enum NoteKind). */
export type TipoRegistro = 'SOAP' | 'EVOLUCAO' | 'ODONTOGRAMA' | 'LAUDO_INTERNACAO' | 'ATESTADO' | 'SUMARIO_ALTA';
/** O atestado é documento: sozinho, não faz o atendimento realizado (omni_realizado_em, migração 0038). */
export const REGISTROS_QUE_NAO_REALIZAM: readonly TipoRegistro[] = ['ATESTADO'];

/**
 * Situação do registro clínico. O do profissional vai de rascunho a assinado. O do acadêmico: rascunho; enviado ao
 * preceptor (submitted_at depois da última devolução); devolvido com comentário (returned_at depois do último envio),
 * que o acadêmico corrige e envia de novo; validado (o preceptor conferiu, pode ter editado, e assinou: validated_by).
 * Na validação o registro passa a ser do preceptor (author_id, role e cbo dele) e quem escreveu fica em academic_id.
 */
export const SITUACOES_REGISTRO = {
  RASCUNHO: 'Rascunho',
  AGUARDANDO_PRECEPTOR: 'Aguardando o preceptor',
  DEVOLVIDO: 'Devolvido para correção',
  ASSINADO: 'Assinado',
  VALIDADO: 'Validado pelo preceptor',
} as const;
export type SituacaoRegistro = keyof typeof SITUACOES_REGISTRO;

/** O registro clínico como as regras o veem (clinical_notes). */
export interface RegistroDoAtendimento {
  tipo: TipoRegistro;
  status: 'RASCUNHO' | 'ASSINADO';
  /**
   * O autor (author_id): quem escreve e assina. No registro do acadêmico, é o acadêmico até a validação e o preceptor
   * depois dela (é ele quem responde pelo ato e quem o e-SUS APS, a RNDS, a assinatura com certificado, a produção e
   * os indicadores leem como o profissional do registro).
   */
  autorId?: string;
  /** O acadêmico que escreveu o registro (clinical_notes.academic_id); null no registro do profissional. */
  academicoId?: string | null;
  /** Último envio ao preceptor (submitted_at). */
  enviadoEm?: Date | string | null;
  /** Última devolução (returned_at). */
  devolvidoEm?: Date | string | null;
  /** O preceptor que validou e assinou (validated_by). */
  validadoPor?: string | null;
}

const instante = (v: Date | string | null | undefined): number | null => (v == null ? null : new Date(v).getTime());

export function situacaoDoRegistro(r: Pick<RegistroDoAtendimento, 'status' | 'enviadoEm' | 'devolvidoEm' | 'validadoPor'>): SituacaoRegistro {
  if (r.status === 'ASSINADO') return r.validadoPor ? 'VALIDADO' : 'ASSINADO';
  const enviado = instante(r.enviadoEm);
  const devolvido = instante(r.devolvidoEm);
  if (enviado !== null && (devolvido === null || enviado > devolvido)) return 'AGUARDANDO_PRECEPTOR';
  return devolvido !== null ? 'DEVOLVIDO' : 'RASCUNHO';
}

/** O registro do acadêmico já enviado ao preceptor e ainda não validado (aguardando ou devolvido). */
export function registroComPreceptor(r: Pick<RegistroDoAtendimento, 'status' | 'enviadoEm' | 'devolvidoEm' | 'validadoPor'>): boolean {
  const s = situacaoDoRegistro(r);
  return s === 'AGUARDANDO_PRECEPTOR' || s === 'DEVOLVIDO';
}

/**
 * Realizado: encerrado, com ao menos um registro do atendimento assinado (o atestado sozinho não conta) e nenhum
 * registro do acadêmico com o preceptor (enviado e ainda não validado: aguardando ou devolvido). O rascunho que ninguém
 * enviou não conta: o encerramento novo o recusa (conferirEncerramento), mas o de antes da migração 0038, a internação
 * e a alta podem ter deixado um ao lado do registro assinado. É a regra do banco (omni_realizado_em, mantida pelos
 * gatilhos da 0038 em todo caminho); a tela usa esta para dizer o que vai acontecer. A evasão (EVADIU) e o cancelado
 * nunca são realizados.
 */
export function atendimentoRealizado(a: { situacao: SituacaoAtendimento; registros: readonly Pick<RegistroDoAtendimento, 'tipo' | 'status' | 'enviadoEm' | 'devolvidoEm' | 'validadoPor'>[] }): boolean {
  return a.situacao === 'ENCERRADO' && a.registros.some((r) => r.status === 'ASSINADO' && !REGISTROS_QUE_NAO_REALIZAM.includes(r.tipo)) && !a.registros.some(registroComPreceptor);
}

export function situacaoExibidaDoAtendimento(a: { situacao: SituacaoAtendimento; registros: readonly RegistroDoAtendimento[] }): SituacaoExibidaAtendimento {
  if (a.situacao !== 'ENCERRADO') return a.situacao;
  if (atendimentoRealizado(a)) return 'REALIZADO';
  return a.registros.some(registroComPreceptor) ? 'AGUARDANDO_PRECEPTOR' : 'ENCERRADO_SEM_REGISTRO';
}

export const RECUSAS_ENCERRAMENTO = {
  RASCUNHOS_PENDENTES: 'Assine ou descarte os registros em rascunho antes de encerrar (o do acadêmico vai ao preceptor)',
  SEM_REGISTRO: 'Não há registro clínico assinado nem enviado ao preceptor neste atendimento',
  /** De quem não encerra a internação (encerraInternacao): a recepção, a gestão, a enfermagem e o acadêmico. */
  INTERNACAO_ATIVA: 'O paciente está internado: o atendimento se encerra pela alta do leito, em Leitos',
} as const;
export type RecusaEncerramento = keyof typeof RECUSAS_ENCERRAMENTO;

/**
 * O encerramento pelo profissional, pelo acadêmico ou no fechamento do dia: nenhum rascunho que ninguém enviou (o do
 * acadêmico enviado ao preceptor, aguardando ou devolvido, não impede) e, fora da evasão, ao menos um registro do
 * atendimento assinado ou enviado ao preceptor. Encerrado com registro do acadêmico ainda não validado, o atendimento
 * fica aguardando o preceptor e vira realizado na validação do último.
 */
export function conferirEncerramento(a: { registros: readonly RegistroDoAtendimento[]; desfecho: DesfechoAtendimento }): { ok: true; realizado: boolean } | { ok: false; recusa: RecusaEncerramento; mensagem: string } {
  if (a.registros.some((r) => situacaoDoRegistro(r) === 'RASCUNHO')) return { ok: false, recusa: 'RASCUNHOS_PENDENTES', mensagem: RECUSAS_ENCERRAMENTO.RASCUNHOS_PENDENTES };
  const comRegistro = a.registros.some((r) => !REGISTROS_QUE_NAO_REALIZAM.includes(r.tipo) && (r.status === 'ASSINADO' || registroComPreceptor(r)));
  if (!comRegistro && a.desfecho !== 'EVASAO') return { ok: false, recusa: 'SEM_REGISTRO', mensagem: RECUSAS_ENCERRAMENTO.SEM_REGISTRO };
  return { ok: true, realizado: a.desfecho !== 'EVASAO' && atendimentoRealizado({ situacao: 'ENCERRADO', registros: a.registros }) };
}

// ─── Quem faz o quê ───────────────────────────────────────────────────────────

/** Papéis que atendem (registram, encerram, pedem exame, encaminham e podem ser preceptores). */
export const PAPEIS_CLINICOS = ['MEDICO', 'ENFERMAGEM', 'MULTIPROFISSIONAL'] as const satisfies readonly Role[];
export type PapelClinico = (typeof PAPEIS_CLINICOS)[number];
export const papelClinico = (papel: Role): papel is PapelClinico => (PAPEIS_CLINICOS as readonly Role[]).includes(papel);

/**
 * O atestado de afastamento é do médico e da equipe multiprofissional (o cirurgião-dentista, o psicólogo; o conselho
 * de cada um diz o alcance). A enfermagem imprime o comprovante de comparecimento; o acadêmico não emite documento.
 */
export function podeEmitirAtestado(papel: Role): boolean {
  return papel === 'MEDICO' || papel === 'MULTIPROFISSIONAL';
}

/** Quem age: o usuário da sessão, o papel e as permissões dele na unidade da sessão. */
export interface AtorDoAtendimento {
  usuarioId: string;
  papel: Role;
  permissoes: readonly Permission[];
  /** A lotação na unidade da sessão é de preceptor habilitado (user_assignments.preceptor). */
  preceptor?: boolean;
}

/** O atendimento como as ações o veem (o que a API lê para decidir e devolve para a tela mostrar os botões). */
export interface AtendimentoParaAcoes {
  situacao: SituacaoAtendimento;
  tipo: TipoAtendimento;
  /** O profissional responsável; com acadêmico, o preceptor. */
  responsavelId: string | null;
  academicoId: string | null;
  criadoPor: string;
  /** O agendamento da chegada (a data dele, no fuso da instituição). */
  agendamento: { id: string; data: string } | null;
  registros: readonly RegistroDoAtendimento[];
  temPrescricao: boolean;
  /** Pedido de exame coletado ou com resultado (o pedido só solicitado é cancelado junto com o atendimento). */
  temExameColetado: boolean;
  /** Encaminhamento que não está cancelado. */
  temEncaminhamentoAtivo: boolean;
  temInternacao: boolean;
  /** Produção já exportada no BPA (production_records.export_id). */
  temProducaoExportada: boolean;
  /**
   * Produção individualizada (BPA-I) ainda não exportada: um procedimento feito na pessoa (o exame do pé diabético, por
   * exemplo). A consolidada da classificação de risco (BPA-C) não impede: o ato aconteceu e fica.
   */
  temProducaoIndividual: boolean;
  /**
   * O agendamento da chegada é de uma solicitação da regulação própria que ela já deu como realizada (regulation_requests
   * REALIZADA ligada a ele: a regulação conclui quando o agendamento fica ATENDIDO, e a RNDS já foi avisada).
   */
  regulacaoRealizada: boolean;
}

export const RECUSAS_CANCELAMENTO = {
  NAO_ABERTO: 'Só se cancela o atendimento aberto (o encerrado tem registro; a evasão fica como está)',
  REGISTRO_ASSINADO: 'Há registro clínico assinado ou enviado ao preceptor: o atendimento aconteceu (encerre-o)',
  RASCUNHO_DE_OUTRO: 'Há registro em rascunho de outro profissional: quem escreveu assina ou descarta antes',
  PRESCRICAO: 'Há prescrição neste atendimento',
  EXAME_COLETADO: 'Há exame coletado ou com resultado neste atendimento',
  ENCAMINHAMENTO: 'Há encaminhamento neste atendimento: cancele-o antes',
  INTERNACAO: 'O atendimento virou internação',
  PRODUCAO_EXPORTADA: 'A produção deste atendimento já foi exportada no BPA',
  PRODUCAO_INDIVIDUAL: 'Há procedimento lançado para a pessoa neste atendimento: encerre-o',
  REGULACAO_REALIZADA: 'A regulação já deu este agendamento como realizado: a correção é com a regulação',
  PRAZO: `A chegada só se desfaz até ${DIAS_PARA_DESFAZER_FALTA} dias depois do agendamento`,
} as const;
export type RecusaCancelamento = keyof typeof RECUSAS_CANCELAMENTO;

/**
 * Por que o atendimento não pode ser cancelado (aberto por engano) por quem pede (usuarioId), ou null. Cancela-se o que
 * não aconteceu: nada assinado nem enviado ao preceptor (o atestado também conta), sem prescrição, exame coletado,
 * encaminhamento ativo, internação nem procedimento lançado para a pessoa. O rascunho de outro profissional também
 * impede (o texto clínico não se apaga por quem não o escreveu: a recepção que fecha o dia não descarta a evolução que o
 * médico esqueceu); os rascunhos de quem cancela são descartados junto. Os pedidos de exame só solicitados passam a
 * cancelados e a classificação de risco fica (o ato aconteceu), com a produção consolidada dela. O do agendamento desfaz
 * a chegada (o agendamento volta à situação de antes, com a vaga): não vale quando a regulação já deu o agendamento como
 * realizado e só vale até DIAS_PARA_DESFAZER_FALTA dias depois do dia dele (depois disso o histórico da agenda, AG07 e
 * AG09, não muda mais).
 */
export function recusaDoCancelamento(a: AtendimentoParaAcoes, hoje: string, usuarioId: string): RecusaCancelamento | null {
  if (!SITUACOES_ABERTAS.includes(a.situacao)) return 'NAO_ABERTO';
  if (a.registros.some((r) => r.status === 'ASSINADO' || registroComPreceptor(r))) return 'REGISTRO_ASSINADO';
  if (a.registros.some((r) => situacaoDoRegistro(r) === 'RASCUNHO' && r.autorId !== usuarioId)) return 'RASCUNHO_DE_OUTRO';
  if (a.temPrescricao) return 'PRESCRICAO';
  if (a.temExameColetado) return 'EXAME_COLETADO';
  if (a.temEncaminhamentoAtivo) return 'ENCAMINHAMENTO';
  if (a.temInternacao) return 'INTERNACAO';
  if (a.temProducaoExportada) return 'PRODUCAO_EXPORTADA';
  if (a.temProducaoIndividual) return 'PRODUCAO_INDIVIDUAL';
  if (a.agendamento && a.regulacaoRealizada) return 'REGULACAO_REALIZADA';
  if (a.agendamento && diasEntre(a.agendamento.data, hoje) > DIAS_PARA_DESFAZER_FALTA) return 'PRAZO';
  return null;
}

/**
 * A situação a que o agendamento volta quando a chegada se desfaz: confirmado, se tinha sido confirmado; senão
 * agendado. A vaga continua dele (o agendamento é o mesmo); o evento CHEGADA_ANULADA leva o motivo.
 */
export function situacaoAntesDaChegada(confirmadoEm: Date | string | null | undefined): 'AGENDADO' | 'CONFIRMADO' {
  return confirmadoEm ? 'CONFIRMADO' : 'AGENDADO';
}

/**
 * O desfecho de quem encerra sem prontuario.encerrar (a enfermagem no atendimento dela, o acadêmico no que conduz e
 * quem fecha o dia): alta e encaminhamento quando há registro assinado, e a evasão. Internação, transferência e óbito
 * são do médico e da equipe multiprofissional (o óbito aciona a vigilância; a internação e a transferência são decisão
 * médica), como na consulta de enfermagem.
 */
export const DESFECHOS_ADMINISTRATIVOS: readonly DesfechoAtendimento[] = ['ALTA', 'ENCAMINHAMENTO', 'EVASAO'];

export interface AcoesDoAtendimento {
  /** Começar o atendimento como responsável (o profissional). */
  assumir: boolean;
  /** Começar como acadêmico, escolhendo o preceptor. */
  assumirComoAcademico: boolean;
  /** Escrever e editar os próprios registros (e os procedimentos deles). */
  registrar: boolean;
  enviarAoPreceptor: boolean;
  encerrar: boolean;
  evasao: boolean;
  cancelar: boolean;
  desfazerChegada: boolean;
  prescrever: boolean;
  solicitarExame: boolean;
  encaminhar: boolean;
  atestado: boolean;
  comprovante: boolean;
  trocarPreceptor: boolean;
  /** Por que o encerramento, a evasão ou o cancelamento não está disponível (para a dica do botão). */
  motivos: { encerrar?: string; evasao?: string; cancelar?: string };
}

const tem = (ator: AtorDoAtendimento, ...p: Permission[]) => p.some((x) => ator.permissoes.includes(x));

/** O atendimento virou internação: o tipo INTERNACAO (a internação muda o tipo, beds.admit) ou a internação ligada. */
export function virouInternacao(a: Pick<AtendimentoParaAcoes, 'tipo' | 'temInternacao'>): boolean {
  return a.tipo === 'INTERNACAO' || a.temInternacao;
}

/**
 * Quem encerra (ou marca a evasão de) um atendimento que virou internação: só quem tem prontuario.encerrar (o médico e a
 * equipe multiprofissional; o óbito aciona a vigilância). A internação se encerra pela alta do leito (Leitos), que
 * libera o leito, encerra a internação e as prescrições e manda o sumário de alta: quem só fecha o dia (a recepção e a
 * gestão), a enfermagem e o acadêmico não a encerram pelo atendimento (RECUSAS_ENCERRAMENTO.INTERNACAO_ATIVA).
 */
export function encerraInternacao(ator: Pick<AtorDoAtendimento, 'papel' | 'permissoes'>): boolean {
  return ator.papel !== 'ACADEMICO' && ator.permissoes.includes('prontuario.encerrar');
}

/**
 * O que o ator pode fazer com o atendimento agora. A API confere a mesma conta (403 PROIBIDO ou 409/422 com o código da
 * recusa) e a tela mostra só os botões que valem. Regras:
 * - o acadêmico só mexe no atendimento que ele conduz (academicoId), registra e envia ao preceptor, encerra (o registro
 *   enviado fica aguardando o preceptor), não prescreve, não pede exame, não encaminha e não emite documento;
 * - prontuario.encerrar encerra qualquer atendimento da unidade; prontuario.encerrar_proprio (a enfermagem), só aquele
 *   de que é o responsável; atendimento.gerar (quem fecha o dia) encerra; os dois últimos e o acadêmico, só com
 *   DESFECHOS_ADMINISTRATIVOS (desfechoPermitido), e nunca o que virou internação (encerraInternacao: ela se encerra
 *   pela alta do leito);
 * - assumir (o profissional) não vale no atendimento que um acadêmico conduz: o preceptor muda pela troca;
 * - o cancelamento e a chegada desfeita (atendimento.cancelar): a recepção e a gestão em qualquer atendimento da
 *   unidade; o profissional só no que abriu ou de que é o responsável; ninguém apaga o rascunho de outro
 *   (recusaDoCancelamento);
 * - o atestado é do médico e da equipe multiprofissional (podeEmitirAtestado).
 */
export function acoesDoAtendimento(a: AtendimentoParaAcoes, ator: AtorDoAtendimento, hoje: string): AcoesDoAtendimento {
  const aberto = SITUACOES_ABERTAS.includes(a.situacao);
  const academico = ator.papel === 'ACADEMICO';
  const meu = a.academicoId === ator.usuarioId;
  const proprios = a.registros.filter((r) => r.autorId === ator.usuarioId);
  const devolvidoMeu = proprios.some((r) => situacaoDoRegistro(r) === 'DEVOLVIDO');
  const registrar = tem(ator, 'prontuario.evoluir') && (academico ? meu && (aberto || (a.situacao === 'ENCERRADO' && devolvidoMeu)) : aberto);
  const quemEncerra = academico
    ? meu && tem(ator, 'prontuario.encerrar', 'prontuario.encerrar_proprio')
    : tem(ator, 'prontuario.encerrar', 'atendimento.gerar') || (tem(ator, 'prontuario.encerrar_proprio') && a.responsavelId === ator.usuarioId);
  // A internação de quem não a encerra: sem encerrar nem evasão, com o motivo nos dois (a alta é pelo leito).
  const internacaoDeOutro = aberto && quemEncerra && virouInternacao(a) && !encerraInternacao(ator);
  const encerramento = conferirEncerramento({ registros: a.registros, desfecho: 'ALTA' });
  const recusa = recusaDoCancelamento(a, hoje, ator.usuarioId);
  const quemCancela = tem(ator, 'atendimento.cancelar') && (papelClinico(ator.papel) ? a.criadoPor === ator.usuarioId || a.responsavelId === ator.usuarioId : true);
  const naoCancelado = a.situacao !== 'CANCELADO';
  const rascunho = a.registros.some((r) => situacaoDoRegistro(r) === 'RASCUNHO');
  return {
    assumir: !academico && tem(ator, 'prontuario.evoluir') && (a.situacao === 'ABERTO' || a.situacao === 'TRIADO') && a.academicoId === null,
    assumirComoAcademico: academico && tem(ator, 'prontuario.evoluir') && (a.situacao === 'ABERTO' || a.situacao === 'TRIADO') && (a.academicoId === null || meu),
    registrar,
    enviarAoPreceptor: academico && meu && proprios.some((r) => situacaoDoRegistro(r) === 'RASCUNHO' || situacaoDoRegistro(r) === 'DEVOLVIDO'),
    encerrar: aberto && quemEncerra && !internacaoDeOutro && encerramento.ok,
    evasao: aberto && quemEncerra && !internacaoDeOutro && !rascunho,
    cancelar: quemCancela && recusa === null,
    desfazerChegada: quemCancela && recusa === null && a.agendamento !== null,
    prescrever: aberto && !academico && tem(ator, 'prescricao.emitir'),
    solicitarExame: aberto && !academico && tem(ator, 'exame.solicitar'),
    encaminhar: aberto && !academico && tem(ator, 'encaminhamento.registrar'),
    atestado: naoCancelado && !academico && podeEmitirAtestado(ator.papel) && tem(ator, 'prontuario.encerrar'),
    comprovante: naoCancelado && !academico && tem(ator, 'fila.emitir', 'prontuario.evoluir'),
    trocarPreceptor: a.academicoId !== null && naoCancelado && a.registros.some((r) => r.status === 'RASCUNHO') && ((academico && meu) || tem(ator, 'cadastros.profissionais')),
    motivos: {
      ...(internacaoDeOutro
        ? { encerrar: RECUSAS_ENCERRAMENTO.INTERNACAO_ATIVA, evasao: RECUSAS_ENCERRAMENTO.INTERNACAO_ATIVA }
        : {
            ...(aberto && quemEncerra && !encerramento.ok ? { encerrar: encerramento.mensagem } : {}),
            ...(aberto && quemEncerra && rascunho ? { evasao: RECUSAS_ENCERRAMENTO.RASCUNHOS_PENDENTES } : {}),
          }),
      ...(quemCancela && recusa ? { cancelar: RECUSAS_CANCELAMENTO[recusa] } : {}),
    },
  };
}

/**
 * O desfecho vale para quem encerra: quem tem prontuario.encerrar (o médico e a equipe multiprofissional) dá qualquer
 * um; a enfermagem (prontuario.encerrar_proprio), o acadêmico e quem só fecha o dia (atendimento.gerar), os
 * administrativos (internação, transferência e óbito ficam com o médico, o preceptor ou o multiprofissional).
 */
export function desfechoPermitido(ator: Pick<AtorDoAtendimento, 'papel' | 'permissoes'>, desfecho: DesfechoAtendimento): boolean {
  if (ator.papel !== 'ACADEMICO' && ator.permissoes.includes('prontuario.encerrar')) return true;
  return (ator.permissoes.includes('prontuario.encerrar_proprio') || ator.permissoes.includes('atendimento.gerar')) && DESFECHOS_ADMINISTRATIVOS.includes(desfecho);
}

/**
 * O CID principal do encerramento é diagnóstico (e, quando notificável, abre a notificação compulsória em nome de quem
 * encerra): só quem tem prontuario.encerrar (o médico e a equipe multiprofissional) o informa. A enfermagem, o acadêmico
 * (o diagnóstico dele vale com a validação do preceptor, que notifica) e quem só fecha o dia (a recepção e a gestão)
 * encerram sem ele: o CID fica nos registros assinados.
 */
export function podeInformarCidPrincipal(ator: Pick<AtorDoAtendimento, 'papel' | 'permissoes'>): boolean {
  return ator.papel !== 'ACADEMICO' && ator.permissoes.includes('prontuario.encerrar');
}

/** A recusa do CID principal de quem não o informa (POST /clinical/encounters/:id/close, 403 PROIBIDO). */
export const MSG_CID_PRINCIPAL_DO_PROFISSIONAL = 'O CID principal é do médico ou da equipe multiprofissional: encerre sem ele (o diagnóstico fica no registro clínico).';

/**
 * O preceptor confere, edita, devolve e valida (assina) o registro enviado: só o responsável pelo atendimento (o
 * preceptor que o acadêmico escolheu, ou o da troca), habilitado na unidade e com prontuario.validar; nunca o próprio
 * autor.
 */
export function podeValidarRegistro(ator: AtorDoAtendimento, atendimento: Pick<AtendimentoParaAcoes, 'responsavelId' | 'situacao'>, registro: RegistroDoAtendimento): boolean {
  return (
    ator.preceptor === true &&
    tem(ator, 'prontuario.validar') &&
    atendimento.situacao !== 'CANCELADO' &&
    atendimento.responsavelId === ator.usuarioId &&
    registro.autorId !== ator.usuarioId &&
    situacaoDoRegistro(registro) === 'AGUARDANDO_PRECEPTOR'
  );
}

/**
 * O que o acadêmico vê (a lista, o painel e o atendimento): o que ele conduz e, para assumir, os aguardando (ABERTO,
 * TRIADO) sem acadêmico da profissão dele, pelo CBO da agenda do agendamento (o avulso, sem agenda, também). Nada mais
 * da unidade: os outros atendimentos, de outras profissões e os já assumidos ficam fora (LGPD, art. 6º, III).
 */
export function visivelAoAcademico(a: Pick<AtendimentoParaAcoes, 'situacao' | 'academicoId'> & { cboDaAgenda: string | null }, academico: { usuarioId: string; cbo: string }): boolean {
  if (a.academicoId === academico.usuarioId) return true;
  if (a.academicoId !== null || (a.situacao !== 'ABERTO' && a.situacao !== 'TRIADO')) return false;
  const profissao = profissaoDoCbo(academico.cbo);
  return profissao !== null && (a.cboDaAgenda === null || profissaoDoCbo(a.cboDaAgenda) === profissao);
}

// ─── Preceptor da mesma profissão ─────────────────────────────────────────────

/** Profissão do curso do acadêmico e do preceptor, pela família do CBO. */
export const PROFISSOES = {
  MEDICINA: 'Medicina',
  ENFERMAGEM: 'Enfermagem',
  ODONTOLOGIA: 'Odontologia',
  PSICOLOGIA: 'Psicologia',
  FISIOTERAPIA: 'Fisioterapia',
  NUTRICAO: 'Nutrição',
  FARMACIA: 'Farmácia',
  FONOAUDIOLOGIA: 'Fonoaudiologia',
  TERAPIA_OCUPACIONAL: 'Terapia ocupacional',
  SERVICO_SOCIAL: 'Serviço social',
  EDUCACAO_FISICA: 'Educação física',
  BIOMEDICINA: 'Biomedicina',
} as const;
export type Profissao = keyof typeof PROFISSOES;

/** Famílias do CBO 2002 de cada profissão (médicos: 2251, 2252, 2253 e a antiga 2231). */
const FAMILIAS_DA_PROFISSAO: Record<Profissao, readonly string[]> = {
  MEDICINA: ['2251', '2252', '2253', '2231'],
  ENFERMAGEM: ['2235'],
  ODONTOLOGIA: ['2232'],
  PSICOLOGIA: ['2515'],
  FISIOTERAPIA: ['2236'],
  NUTRICAO: ['2237'],
  FARMACIA: ['2234'],
  FONOAUDIOLOGIA: ['2238'],
  TERAPIA_OCUPACIONAL: ['2239'],
  SERVICO_SOCIAL: ['2516'],
  EDUCACAO_FISICA: ['2241'],
  BIOMEDICINA: ['2212'],
};

/** A profissão de nível superior do CBO, ou null (técnico, auxiliar, administrativo, CBO desconhecido). */
export function profissaoDoCbo(cbo: string): Profissao | null {
  const familia = cbo.slice(0, 4);
  for (const [p, familias] of Object.entries(FAMILIAS_DA_PROFISSAO) as [Profissao, readonly string[]][]) if (familias.includes(familia)) return p;
  return null;
}

/** A lotação como a preceptoria a vê (user_assignments na unidade da sessão). */
export interface LotacaoParaPreceptoria {
  usuarioId: string;
  papel: Role;
  cbo: string;
  ativa: boolean;
  preceptor: boolean;
}

/**
 * Pode ser o preceptor do acadêmico: lotação ativa na mesma unidade, de papel clínico, habilitada como preceptor, da
 * mesma profissão (pela família do CBO: a lotação do acadêmico leva o CBO da profissão do curso) e outra pessoa.
 */
export function preceptorElegivel(preceptor: LotacaoParaPreceptoria, academico: { usuarioId: string; cbo: string }): boolean {
  const profissao = profissaoDoCbo(preceptor.cbo);
  return preceptor.ativa && preceptor.preceptor && papelClinico(preceptor.papel) && preceptor.usuarioId !== academico.usuarioId && profissao !== null && profissao === profissaoDoCbo(academico.cbo);
}

/**
 * O preceptor que a tela sugere ao acadêmico: o profissional da agenda do atendimento, se for elegível; senão o
 * preceptor padrão da lotação do acadêmico (default_preceptor_id), se for elegível; senão nenhum (o acadêmico escolhe).
 */
export function preceptorSugerido(args: { elegiveis: readonly Pick<LotacaoParaPreceptoria, 'usuarioId'>[]; profissionalDaAgenda: string | null; preceptorPadrao: string | null }): string | null {
  const ok = (id: string | null) => id !== null && args.elegiveis.some((e) => e.usuarioId === id);
  if (ok(args.profissionalDaAgenda)) return args.profissionalDaAgenda;
  return ok(args.preceptorPadrao) ? args.preceptorPadrao : null;
}

// ─── Textos: motivo, comentário e justificativa ───────────────────────────────

export const LIMITES_TEXTO = { motivoMin: 3, motivoMax: 500, comentarioMin: 3, comentarioMax: 2000, justificativaMin: 10, justificativaMax: 2000 } as const;

function texto(valor: string | null | undefined, campo: string, min: number, max: number, vazio: string, erros: ErroDeCampo[]): void {
  const t = (valor ?? '').trim();
  if (t.length < min) erros.push({ campo, mensagem: t ? `Escreva ao menos ${min} caracteres` : vazio });
  else if (t.length > max) erros.push({ campo, mensagem: `Até ${max} caracteres` });
}

/** O motivo do cancelamento, da chegada desfeita, do registro com data passada e da troca de preceptor. */
export function validarMotivo(motivo: string | null | undefined, campo = 'motivo'): ErroDeCampo[] {
  const erros: ErroDeCampo[] = [];
  texto(motivo, campo, LIMITES_TEXTO.motivoMin, LIMITES_TEXTO.motivoMax, 'Informe o motivo', erros);
  return erros;
}

/** O comentário da devolução ao acadêmico (o que corrigir). */
export function validarComentarioDevolucao(comentario: string | null | undefined): ErroDeCampo[] {
  const erros: ErroDeCampo[] = [];
  texto(comentario, 'comentario', LIMITES_TEXTO.comentarioMin, LIMITES_TEXTO.comentarioMax, 'Diga ao acadêmico o que corrigir', erros);
  return erros;
}

// ─── Registro com data passada ────────────────────────────────────────────────

/**
 * Até quantos dias atrás o profissional registra o atendimento feito no papel (o mesmo prazo de desfazer a falta: o
 * agendamento daquele dia, ligado ao registro, deixa de ser falta, e o histórico da agenda se firma depois do prazo).
 */
export const DIAS_DATA_PASSADA = DIAS_PARA_DESFAZER_FALTA;

/** POST /atendimento/data-passada: o atendimento de um dia que passou, com o motivo. */
export interface EntradaDataPassada {
  pacienteId: string;
  data: string;
  /** "HH:MM" no fuso da instituição; obrigatório sem agendamento (com ele, vale o horário do agendamento). */
  horario?: string | null;
  /** O agendamento daquele dia da pessoa na unidade (agendado, confirmado ou faltou sem remarcação ativa). */
  agendamentoId?: string | null;
  tipo?: 'AMBULATORIAL' | 'ODONTOLOGICO' | 'DOMICILIAR';
  motivo: string;
}

export function validarDataPassada(e: Pick<EntradaDataPassada, 'data' | 'horario' | 'agendamentoId' | 'motivo'>, hoje: string): ErroDeCampo[] {
  const erros: ErroDeCampo[] = [];
  if (!e.data || !dataValida(e.data)) erros.push({ campo: 'data', mensagem: 'Informe a data do atendimento' });
  else if (e.data >= hoje) erros.push({ campo: 'data', mensagem: 'Para hoje, registre o atendimento normalmente' });
  else if (diasEntre(e.data, hoje) > DIAS_DATA_PASSADA) erros.push({ campo: 'data', mensagem: `Só até ${DIAS_DATA_PASSADA} dias atrás` });
  if (!e.agendamentoId) {
    const min = e.horario ? minutosDoHorario(e.horario) : null;
    if (min === null || min >= 24 * 60) erros.push({ campo: 'horario', mensagem: 'Informe o horário do atendimento (HH:MM)' });
  }
  erros.push(...validarMotivo(e.motivo));
  return erros;
}

/** A competência seguinte ("AAAAMM"). */
export function proximaCompetencia(c: string): string {
  const ano = Number(c.slice(0, 4));
  const mes = Number(c.slice(4, 6));
  return mes === 12 ? `${ano + 1}01` : `${ano}${String(mes + 1).padStart(2, '0')}`;
}

/**
 * A competência do lançamento da produção: a do dia do atendimento, se ainda não foi exportada (BPA da unidade e do
 * instrumento); senão a próxima ainda aberta (a produção atrasada vai na competência seguinte, com a data verdadeira do
 * atendimento). `fechadas`: as competências já exportadas da unidade naquele instrumento.
 */
export function competenciaDoLancamento(competenciaDoAtendimento: string, fechadas: readonly string[]): string {
  let c = competenciaDoAtendimento;
  for (let i = 0; i < 240 && fechadas.includes(c); i++) c = proximaCompetencia(c);
  return c;
}

// ─── Chegada: atendimento aberto e tipo pela agenda ───────────────────────────

/** O tipo do atendimento que a chegada abre, pela agenda: odontológico na de saúde bucal (2232, 3224); senão ambulatorial. */
export function tipoDoAtendimentoDaAgenda(cbo: string): 'AMBULATORIAL' | 'ODONTOLOGICO' {
  return cbo.startsWith('2232') || cbo.startsWith('3224') ? 'ODONTOLOGICO' : 'AMBULATORIAL';
}

/** Atendimento aberto da pessoa na unidade da chegada. */
export interface AtendimentoAbertoDaPessoa {
  id: string;
  codigo: number;
  situacao: SituacaoAtendimento;
  tipo: TipoAtendimento;
  /** Data local do início. */
  data: string;
  responsavelId: string | null;
  /** O agendamento a que está ligado e a data dele. */
  agendamento: { id: string; data: string } | null;
}

export type DecisaoDaChegada = { acao: 'ABRIR' } | { acao: 'LIGAR'; atendimentoId: string } | { acao: 'RECUSAR'; atendimento: AtendimentoAbertoDaPessoa };

/**
 * A chegada de um agendamento com a pessoa já em atendimento aberto na unidade:
 * - o aberto ligado a outro agendamento do mesmo dia não conta (duas consultas no dia, um atendimento cada);
 * - o avulso de hoje, sem agendamento, do mesmo tipo da agenda, fora da urgência, sem responsável ou com o profissional
 *   da agenda, é ligado ao agendamento (não abre outro: a mesma ida da pessoa);
 * - qualquer outro aberto (de outro dia, de urgência, de outro profissional, internação) recusa a chegada (409
 *   ATENDIMENTO_ABERTO, como o acolhimento da recepção): encerre, cancele ou marque a evasão antes;
 * - sem aberto, abre o atendimento.
 */
export function decidirChegada(args: { abertos: readonly AtendimentoAbertoDaPessoa[]; hoje: string; tipoDaAgenda: TipoAtendimento; profissionalDaAgenda: string }): DecisaoDaChegada {
  const contam = args.abertos.filter((a) => !(a.agendamento && a.agendamento.data === args.hoje));
  if (!contam.length) return { acao: 'ABRIR' };
  const ligavel = contam.find(
    (a) => a.agendamento === null && a.data === args.hoje && a.tipo !== 'URGENCIA' && a.tipo === args.tipoDaAgenda && (a.responsavelId === null || a.responsavelId === args.profissionalDaAgenda),
  );
  if (ligavel) return { acao: 'LIGAR', atendimentoId: ligavel.id };
  return { acao: 'RECUSAR', atendimento: contam[0]! };
}

// ─── Gerar Atendimentos: o dia, a chegada em lote e o fechamento ──────────────

export const LIMITE_CHEGADAS_POR_LOTE = 200;

/** A linha do dia na tela Gerar Atendimentos: a situação do agendamento e, depois da chegada, a do atendimento. */
export const SITUACOES_NO_DIA = {
  AGENDADO: 'Agendado',
  CONFIRMADO: 'Confirmado',
  CHEGOU: 'Chegou',
  EM_ATENDIMENTO: 'Em atendimento',
  REALIZADO: 'Realizado',
  AGUARDANDO_PRECEPTOR: 'Aguardando o preceptor',
  ENCERRADO_SEM_REGISTRO: 'Encerrado sem registro',
  EVASAO: 'Evasão',
  FALTOU: 'Faltou',
  CANCELADO: 'Cancelado',
  REMARCADO: 'Remarcado',
} as const;
export type SituacaoNoDia = keyof typeof SITUACOES_NO_DIA;

export function situacaoNoDia(agendamento: SituacaoAgendamento, atendimento: SituacaoExibidaAtendimento | null): SituacaoNoDia {
  if (agendamento !== 'ATENDIDO') return agendamento;
  switch (atendimento) {
    case 'EM_ATENDIMENTO':
    case 'REALIZADO':
    case 'AGUARDANDO_PRECEPTOR':
    case 'ENCERRADO_SEM_REGISTRO':
      return atendimento;
    case 'EVADIU':
      return 'EVASAO';
    case 'CANCELADO':
      return 'CANCELADO';
    default:
      return 'CHEGOU';
  }
}

/** Filtros rápidos da tela Gerar Atendimentos. */
export const FILTROS_DO_DIA = {
  TODOS: { rotulo: 'Todos', situacoes: [] as readonly SituacaoNoDia[] },
  A_CHEGAR: { rotulo: 'A chegar', situacoes: ['AGENDADO', 'CONFIRMADO'] as readonly SituacaoNoDia[] },
  PRESENTES: { rotulo: 'Presentes', situacoes: ['CHEGOU', 'EM_ATENDIMENTO'] as readonly SituacaoNoDia[] },
  CONCLUIDOS: { rotulo: 'Concluídos', situacoes: ['REALIZADO', 'AGUARDANDO_PRECEPTOR', 'ENCERRADO_SEM_REGISTRO', 'EVASAO'] as readonly SituacaoNoDia[] },
  FALTAS: { rotulo: 'Faltas', situacoes: ['FALTOU'] as readonly SituacaoNoDia[] },
  CANCELADOS: { rotulo: 'Cancelados', situacoes: ['CANCELADO', 'REMARCADO'] as readonly SituacaoNoDia[] },
} as const;
export type FiltroDoDia = keyof typeof FILTROS_DO_DIA;

export function passaNoFiltroDoDia(situacao: SituacaoNoDia, filtro: FiltroDoDia): boolean {
  const s = FILTROS_DO_DIA[filtro].situacoes;
  return s.length === 0 || s.includes(situacao);
}

/** A chegada se registra no dia, do agendado ou confirmado (a regra de acoesDoAgendamento). */
export function chegadaPermitida(a: { situacao: SituacaoAgendamento; data: string }, hoje: string): boolean {
  return SITUACOES_ATIVAS.includes(a.situacao) && a.data === hoje;
}

/**
 * A chegada depois do fechamento: a falta lançada hoje volta e a chegada abre o atendimento (só no próprio dia). Como
 * desfazer a falta na agenda: sem atendimento, sem remarcação ativa e fora do agendamento da regulação que a
 * solicitação não acompanha mais (foraDaSolicitacao: a falta já devolveu a solicitação à regulação, que agenda de novo).
 */
export function chegadaTardiaPermitida(a: { situacao: SituacaoAgendamento; data: string; temAtendimento: boolean; remarcacaoAtiva: boolean; foraDaSolicitacao: boolean }, hoje: string): boolean {
  return a.situacao === 'FALTOU' && a.data === hoje && !a.temAtendimento && !a.remarcacaoAtiva && !a.foraDaSolicitacao;
}

/** O lote de chegadas: sem repetir, ao menos um e até LIMITE_CHEGADAS_POR_LOTE. */
export function conferirLoteDeChegadas(ids: readonly string[]): { ids: string[]; erro: string | null } {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return { ids: unicos, erro: 'Escolha ao menos um agendado' };
  if (unicos.length > LIMITE_CHEGADAS_POR_LOTE) return { ids: unicos, erro: `Até ${LIMITE_CHEGADAS_POR_LOTE} chegadas por vez` };
  return { ids: unicos, erro: null };
}

/** O resultado de cada item do lote (cada chegada na sua transação: uma recusa não desfaz as outras). */
export const RESULTADOS_CHEGADA = { REGISTRADA: 'Chegada registrada', JA_REGISTRADA: 'Já tinha chegado', RECUSADA: 'Não registrada' } as const;
export type ResultadoDaChegada = keyof typeof RESULTADOS_CHEGADA;

/** O que fazer com cada atendimento aberto no fechamento do dia. */
export const ACOES_FECHAMENTO = {
  ENCERRAR: 'Encerrar',
  CANCELAR: 'Cancelar (aberto por engano)',
  EVASAO: 'Evasão (saiu sem terminar)',
  MANTER: 'Deixar aberto',
} as const;
export type AcaoFechamento = keyof typeof ACOES_FECHAMENTO;

/**
 * As ações do fechamento que valem para o atendimento aberto (a partir das ações de quem fecha o dia, que a lista dos
 * atendimentos devolve), a sugerida e por que as outras não valem. Cada ação é a rota dela (o encerramento, a evasão e
 * o cancelamento do atendimento), chamada da tela na hora; o fechamento do dia só lança as faltas e grava o resumo.
 */
export function acoesDoFechamento(acoes: Pick<AcoesDoAtendimento, 'encerrar' | 'evasao' | 'cancelar' | 'motivos'>): {
  permitidas: AcaoFechamento[];
  sugerida: AcaoFechamento;
  motivos: Partial<Record<AcaoFechamento, string>>;
} {
  const permitidas: AcaoFechamento[] = [];
  const motivos: Partial<Record<AcaoFechamento, string>> = {};
  if (acoes.encerrar) permitidas.push('ENCERRAR');
  else motivos.ENCERRAR = acoes.motivos.encerrar ?? 'Sem permissão para encerrar este atendimento';
  if (acoes.cancelar) permitidas.push('CANCELAR');
  else motivos.CANCELAR = acoes.motivos.cancelar ?? 'Sem permissão para cancelar este atendimento';
  if (acoes.evasao) permitidas.push('EVASAO');
  else motivos.EVASAO = acoes.motivos.evasao ?? 'Sem permissão para marcar a evasão neste atendimento';
  permitidas.push('MANTER');
  return { permitidas, sugerida: acoes.encerrar ? 'ENCERRAR' : 'MANTER', motivos };
}

/** POST /atendimento/dia/fechamento: o dia que se fecha (lança as faltas que faltam e grava o resumo; repetir não duplica). */
export interface EntradaFechamento {
  data: string;
}

export function validarFechamento(e: EntradaFechamento, hoje: string): ErroDeCampo[] {
  if (!e.data || !dataValida(e.data)) return [{ campo: 'data', mensagem: 'Informe o dia' }];
  if (e.data > hoje) return [{ campo: 'data', mensagem: 'O dia ainda não chegou' }];
  if (diasEntre(e.data, hoje) > DIAS_PARA_DESFAZER_FALTA) return [{ campo: 'data', mensagem: `Só os últimos ${DIAS_PARA_DESFAZER_FALTA} dias` }];
  return [];
}

/**
 * O resumo gravado no fechamento do dia (day_closings.summary) e devolvido à tela: a fotografia do dia lida depois das
 * faltas lançadas (dois fechamentos simultâneos gravam a mesma; a baixa trava os agendamentos e o segundo não lança de
 * novo). Só faltasLancadas é da execução; o resto é o estado do dia.
 */
export interface ResumoFechamento {
  agendados: number;
  chegadas: number;
  /** Os agendamentos do dia em falta depois desta execução (os desta, os de antes e os lançados à mão). */
  faltas: number;
  /** As faltas que esta execução lançou (0 quando o dia já estava fechado). */
  faltasLancadas: number;
  realizados: number;
  aguardandoPreceptor: number;
  encerradosSemRegistro: number;
  cancelados: number;
  evasoes: number;
  deixadosAbertos: number;
  /** Atendimentos abertos de dias anteriores que continuam abertos. */
  pendentesAnteriores: number;
}

// ─── Procedimentos e crítica ──────────────────────────────────────────────────

/** Origem do lançamento de produção (production_records.origin). */
export const ORIGENS_PRODUCAO = {
  SISTEMA: 'Lançada por um módulo',
  REGISTRO: 'Do registro clínico',
  FATURAMENTO: 'Digitada no faturamento',
  IMPORTACAO: 'Do sistema anterior',
} as const;
export type OrigemProducao = keyof typeof ORIGENS_PRODUCAO;

/** Procedimento informado no registro clínico (clinical_notes.data.procedimentos). */
export interface ProcedimentoInformado {
  /** Código SIGTAP (10 dígitos). */
  codigo: string;
  quantidade: number;
  /** CID do procedimento (sem ponto); sem ele, vale o principal do registro. */
  cid?: string | null;
}

export const LIMITES_PROCEDIMENTOS = { itensMax: 20, quantidadeMax: 999 } as const;

export function validarProcedimentos(itens: readonly ProcedimentoInformado[]): ErroDeCampo[] {
  const erros: ErroDeCampo[] = [];
  if (itens.length > LIMITES_PROCEDIMENTOS.itensMax) erros.push({ campo: 'procedimentos', mensagem: `Até ${LIMITES_PROCEDIMENTOS.itensMax} procedimentos por registro` });
  const vistos = new Set<string>();
  itens.forEach((p, i) => {
    if (!/^\d{10}$/.test(p.codigo)) erros.push({ campo: `procedimentos.${i}.codigo`, mensagem: 'Escolha o procedimento na SIGTAP (10 dígitos)' });
    else if (vistos.has(p.codigo)) erros.push({ campo: `procedimentos.${i}.codigo`, mensagem: 'Procedimento repetido: some a quantidade' });
    vistos.add(p.codigo);
    if (!Number.isInteger(p.quantidade) || p.quantidade < 1 || p.quantidade > LIMITES_PROCEDIMENTOS.quantidadeMax)
      erros.push({ campo: `procedimentos.${i}.quantidade`, mensagem: `Quantidade de 1 a ${LIMITES_PROCEDIMENTOS.quantidadeMax}` });
    if (p.cid && !normalizarCid(p.cid)) erros.push({ campo: `procedimentos.${i}.cid`, mensagem: 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)' });
  });
  return erros;
}

/** As regras da crítica pré-glosa (billing/pre-glosa.ts), com o rótulo curto da tela. */
export const REGRAS_PRE_GLOSA = {
  PROCEDIMENTO_INEXISTENTE: 'Não está na SIGTAP carregada',
  CBO_INCOMPATIVEL: 'CBO incompatível',
  CID_OBRIGATORIO: 'Exige CID',
  CID_INCOMPATIVEL: 'CID incompatível',
  SEXO_INCOMPATIVEL: 'Sexo incompatível',
  IDADE_INCOMPATIVEL: 'Idade fora da faixa',
  QUANTIDADE_EXCEDIDA: 'Quantidade acima do permitido',
  INSTRUMENTO_INCOMPATIVEL: 'Não é de BPA',
  CNS_PACIENTE_AUSENTE: 'Pessoa sem CNS',
  CNS_PROFISSIONAL_AUSENTE: 'Profissional sem CNS',
} as const;
export type RegraPreGlosa = keyof typeof REGRAS_PRE_GLOSA;

/**
 * As que impedem assinar (ou validar) o registro com o procedimento: o código que não existe e o procedimento que não é
 * de BPA (AIH, APAC). As outras são aviso enquanto digita e ficam na crítica do faturamento, como hoje.
 */
export const REGRAS_QUE_BLOQUEIAM: readonly RegraPreGlosa[] = ['PROCEDIMENTO_INEXISTENTE', 'INSTRUMENTO_INCOMPATIVEL'];

/** O instrumento do lançamento: BPA individualizado quando a SIGTAP permite (identifica a pessoa); senão consolidado. */
export function instrumentoDoProcedimento(instrumentos: readonly string[]): 'BPA_I' | 'BPA_C' | null {
  if (!instrumentos.length || instrumentos.includes('BPA_I')) return 'BPA_I';
  return instrumentos.includes('BPA_C') ? 'BPA_C' : null;
}

/**
 * O que vai à produção na assinatura (ou validação) do registro: os procedimentos informados, menos a consulta que o
 * registro já lança sozinha (o mesmo código não sai duas vezes).
 */
export function procedimentosParaProducao(itens: readonly ProcedimentoInformado[], consultaAutomatica: string | null): ProcedimentoInformado[] {
  return itens.filter((p) => p.codigo !== consultaAutomatica);
}

/** Consultas que o registro assinado lança sozinho (SIGTAP, grupo 03.01). */
export const CONSULTAS_AUTOMATICAS = {
  /** Atendimento de urgência em atenção especializada (o médico, na unidade de urgência). */
  URGENCIA_MEDICO: '0301060061',
  /** Consulta médica em atenção especializada. */
  MEDICO: '0301010072',
  /** Consulta de profissional de nível superior na atenção especializada (exceto médico). */
  NIVEL_SUPERIOR: '0301010048',
} as const;

/**
 * A consulta que a assinatura (ou a validação do preceptor) do registro lança na unidade que não é de atenção básica,
 * pelo CBO de quem assina: o médico, a consulta médica (ou o atendimento de urgência); o profissional de nível superior,
 * a dele; o técnico e o auxiliar (CBO sem profissão de nível superior), nenhuma (o procedimento dele vai informado).
 */
export function consultaAutomatica(cbo: string, urgencia: boolean): string | null {
  const profissao = profissaoDoCbo(cbo);
  if (profissao === null) return null;
  if (profissao === 'MEDICINA') return urgencia ? CONSULTAS_AUTOMATICAS.URGENCIA_MEDICO : CONSULTAS_AUTOMATICAS.MEDICO;
  return CONSULTAS_AUTOMATICAS.NIVEL_SUPERIOR;
}

// ─── Busca sem acento: CID-10 e SIGTAP ────────────────────────────────────────

const DE = 'áàâãäåéèêëíìîïóòôõöúùûüçñýÿÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝ';
const PARA = 'aaaaaaeeeeiiiiooooouuuucnyyAAAAAAEEEEIIIIOOOOOUUUUCNY';
const SINAIS = /[̧̀́̂̃̈]/g;

/**
 * Chave de busca de um texto, a mesma de omni_chave_busca (migração 0038, colunas search_key da CID-10 e da SIGTAP): os
 * acentos do português e do espanhol trocados (e os sinais soltos tirados), maiúsculas, só letras, números e espaços
 * simples; null se nada sobrar.
 */
export function chaveDeBusca(textoOriginal: string | null | undefined): string | null {
  if (textoOriginal == null) return null;
  let s = textoOriginal.replace(SINAIS, '');
  s = [...s]
    .map((ch) => {
      const i = DE.indexOf(ch);
      return i >= 0 ? PARA[i]! : ch;
    })
    .join('');
  s = s
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s || null;
}

/** O CID sem ponto e em maiúsculas (A00, A000), ou null se não for um código da CID-10. */
export function normalizarCid(cid: string | null | undefined): string | null {
  const c = (cid ?? '')
    .replace(/^CID10:/i, '')
    .replace(/[.\s-]/g, '')
    .toUpperCase();
  return /^[A-Z]\d{2}\d?$/.test(c) ? c : null;
}

/** O CID para exibir: A00, A00.0. */
export function formatarCid(cid: string): string {
  return cid.length === 4 ? `${cid.slice(0, 3)}.${cid.slice(3)}` : cid;
}

/** A consulta de uma busca: por código (o começo dele) ou pelas palavras da descrição (todas), sem acento. */
export type ConsultaDeBusca = { tipo: 'CODIGO'; prefixo: string } | { tipo: 'TEXTO'; termos: string[] } | { tipo: 'VAZIA' };

/** Busca do CID (GET /atendimento/cid): "J18", "j18.9", "J" seguido de números vira código; o resto, palavras (ao menos 2 letras). */
export function consultaDoCid(q: string): ConsultaDeBusca {
  const t = q
    .trim()
    .replace(/[.\s-]/g, '')
    .toUpperCase();
  if (/^[A-Z]\d{1,3}$/.test(t)) return { tipo: 'CODIGO', prefixo: t };
  const chave = chaveDeBusca(q);
  return chave && chave.replace(/ /g, '').length >= 2 ? { tipo: 'TEXTO', termos: chave.split(' ') } : { tipo: 'VAZIA' };
}

/** Busca da SIGTAP (GET /atendimento/sigtap): dígitos (com ponto ou traço) viram o começo do código; o resto, palavras (ao menos 3 letras). */
export function consultaDaSigtap(q: string): ConsultaDeBusca {
  const digitos = q.replace(/[.\s-]/g, '');
  if (/^\d{2,10}$/.test(digitos)) return { tipo: 'CODIGO', prefixo: digitos };
  const chave = chaveDeBusca(q);
  return chave && chave.replace(/ /g, '').length >= 3 ? { tipo: 'TEXTO', termos: chave.split(' ') } : { tipo: 'VAZIA' };
}

// ─── Documentos impressos ─────────────────────────────────────────────────────

/** Documentos que o atendimento imprime (PDF do servidor, sem certificado digital, com linha de assinatura à mão). */
export const TIPOS_DOCUMENTO = {
  RECEITA: 'Receita',
  PEDIDO_EXAME: 'Pedido de exames',
  ATESTADO: 'Atestado',
  COMPROVANTE: 'Comprovante de comparecimento',
  GUIA_REFERENCIA: 'Guia de referência',
} as const;
export type TipoDocumento = keyof typeof TIPOS_DOCUMENTO;

/** Lista da Portaria SVS/MS 344/1998 do produto (enum ControlledList). */
export type ListaControlada = 'A1' | 'A2' | 'A3' | 'B1' | 'B2' | 'C1' | 'C2' | 'C3' | 'C4' | 'C5';

/**
 * Em que receita sai cada item: a comum; o receituário de controle especial em duas vias (listas C1 e C5); ou nenhum
 * (FORMULARIO_PROPRIO: A1 a A3 e B1, B2 pedem a notificação de receita; C2, C3 e C4, o formulário próprio do
 * programa): o item fica fora do PDF e a tela avisa.
 */
export const RECEITAS_DO_ITEM = {
  COMUM: 'Receita',
  CONTROLE_ESPECIAL: 'Receituário de controle especial',
  FORMULARIO_PROPRIO: 'Notificação de receita ou formulário próprio (fora do sistema)',
} as const;
export type ReceitaDoItem = keyof typeof RECEITAS_DO_ITEM;

export function receitaDoItem(lista: ListaControlada | null | undefined): ReceitaDoItem {
  if (!lista) return 'COMUM';
  return lista === 'C1' || lista === 'C5' ? 'CONTROLE_ESPECIAL' : 'FORMULARIO_PROPRIO';
}

/**
 * As vias de cada receita impressa (cada via repete o documento inteiro, com o rótulo no topo): as duas em duas vias.
 * A de controle especial, como no modelo da Portaria SVS/MS 344/1998; a comum, porque a farmácia retém uma via do
 * antimicrobiano (RDC Anvisa 471/2021) e o cadastro de produtos não marca todo antimicrobiano (o item pode ser texto
 * livre).
 */
export const VIAS_DA_RECEITA: Record<Exclude<ReceitaDoItem, 'FORMULARIO_PROPRIO'>, readonly string[]> = {
  COMUM: ['1ª via: farmácia', '2ª via: paciente'],
  CONTROLE_ESPECIAL: ['1ª via: retenção da farmácia', '2ª via: orientação ao paciente'],
};

/** Os itens da prescrição separados por receita (a ordem de cada grupo é a da prescrição). */
export function separarReceitas<T extends { lista: ListaControlada | null | undefined }>(itens: readonly T[]): Record<ReceitaDoItem, T[]> {
  const out: Record<ReceitaDoItem, T[]> = { COMUM: [], CONTROLE_ESPECIAL: [], FORMULARIO_PROPRIO: [] };
  for (const item of itens) out[receitaDoItem(item.lista)].push(item);
  return out;
}

/**
 * Quem imprime cada documento (além do atendimento da unidade da sessão): a receita, quem prescreve; o pedido de
 * exames, quem pede; o atestado, o médico e a equipe multiprofissional (podeEmitirAtestado); o comprovante, a recepção
 * e quem atende; a guia de referência, quem lê os encaminhamentos. O acadêmico não imprime.
 */
export function podeImprimir(tipo: TipoDocumento, ator: Pick<AtorDoAtendimento, 'papel' | 'permissoes'>): boolean {
  if (ator.papel === 'ACADEMICO') return false;
  const p = (x: Permission) => ator.permissoes.includes(x);
  switch (tipo) {
    case 'RECEITA':
      return p('prescricao.emitir');
    case 'PEDIDO_EXAME':
      return p('exame.solicitar');
    case 'ATESTADO':
      return p('prontuario.encerrar') && podeEmitirAtestado(ator.papel);
    case 'COMPROVANTE':
      return p('fila.emitir') || p('prontuario.evoluir');
    case 'GUIA_REFERENCIA':
      return p('encaminhamento.ler');
  }
}

/**
 * O fim de todo documento impresso (a última seção do PDF, antes do rodapé "sem assinatura digital" de renderDocument):
 * o espaço da assinatura à mão e do carimbo, com o nome, o conselho e o CBO de quem assina o documento (o profissional
 * do atendimento; com acadêmico, o preceptor).
 */
export function linhasDaAssinatura(p: { nome: string; conselho?: string | null; cbo: string }): string[] {
  return ['', '', '_______________________________________________', `${p.nome}${p.conselho ? ` · ${p.conselho}` : ''} · CBO ${p.cbo}`, 'Assinatura e carimbo'];
}

// ─── Encaminhamentos ──────────────────────────────────────────────────────────

export const TIPOS_DESTINO = { ESPECIALIDADE: 'Especialidade', SERVICO: 'Serviço' } as const;
export type TipoDestino = keyof typeof TIPOS_DESTINO;

/** Interno: marca direto na agenda da instituição. Externo: a guia de referência para a regulação do município. */
export const VIAS_ENCAMINHAMENTO = { INTERNO: 'Interno (agenda da instituição)', EXTERNO: 'Externo (guia de referência)' } as const;
export type ViaEncaminhamento = keyof typeof VIAS_ENCAMINHAMENTO;

/** Situação gravada do encaminhamento (referrals.status; CHECK referrals_situacao_da_via). */
export const SITUACOES_ENCAMINHAMENTO = {
  AGUARDANDO_VAGA: 'Aguardando vaga',
  EMITIDO: 'Guia emitida',
  AGENDADO: 'Agendado',
  REALIZADO: 'Realizado',
  CONTRARREFERENCIA: 'Contrarreferência recebida',
  CANCELADO: 'Cancelado',
} as const;
export type SituacaoEncaminhamento = keyof typeof SITUACOES_ENCAMINHAMENTO;

export const SITUACOES_DA_VIA: Record<ViaEncaminhamento, readonly SituacaoEncaminhamento[]> = {
  INTERNO: ['AGUARDANDO_VAGA', 'AGENDADO', 'REALIZADO', 'CANCELADO'],
  EXTERNO: ['EMITIDO', 'AGENDADO', 'REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO'],
};

/**
 * A situação que a tela mostra. O interno agendado segue o agendamento (lido na hora, no fim da cadeia das
 * remarcações): realizado quando o atendimento dele é realizado, não compareceu quando faltou, agendamento cancelado
 * quando desmarcado (marque de novo).
 */
export const SITUACOES_EXIBIDAS_ENCAMINHAMENTO = { ...SITUACOES_ENCAMINHAMENTO, NAO_COMPARECEU: 'Não compareceu', AGENDAMENTO_CANCELADO: 'Agendamento cancelado' } as const;
export type SituacaoExibidaEncaminhamento = keyof typeof SITUACOES_EXIBIDAS_ENCAMINHAMENTO;

export function situacaoExibidaDoEncaminhamento(e: { via: ViaEncaminhamento; situacao: SituacaoEncaminhamento }, agendamento: { situacao: SituacaoAgendamento; realizado: boolean } | null): SituacaoExibidaEncaminhamento {
  if (e.via !== 'INTERNO' || e.situacao !== 'AGENDADO' || !agendamento) return e.situacao;
  if (agendamento.situacao === 'ATENDIDO') return agendamento.realizado ? 'REALIZADO' : 'AGENDADO';
  if (agendamento.situacao === 'FALTOU') return 'NAO_COMPARECEU';
  if (agendamento.situacao === 'CANCELADO') return 'AGENDAMENTO_CANCELADO';
  return 'AGENDADO';
}

/** Eventos do histórico do encaminhamento (referral_events.kind). */
export const EVENTOS_ENCAMINHAMENTO = {
  CRIADO: 'Encaminhado',
  AGENDADO: 'Agendado',
  GUIA_IMPRESSA: 'Guia impressa',
  MARCADO_FORA: 'Marcado na regulação do município',
  DESMARCADO_FORA: 'Desmarcado pela regulação',
  REALIZADO: 'Realizado',
  CONTRARREFERENCIA: 'Contrarreferência recebida',
  CANCELADO: 'Cancelado',
  OBSERVACAO: 'Observação',
  IMPORTADO: 'Importado do sistema anterior',
} as const;
export type EventoEncaminhamento = keyof typeof EVENTOS_ENCAMINHAMENTO;

/** Protocolo legível do encaminhamento: ENC-AAAA-NNNNNN (o ano local da emissão e o código, que não recomeça). */
export function protocoloEncaminhamento(ano: number, codigo: number): string {
  return `ENC-${ano}-${String(codigo).padStart(6, '0')}`;
}

export function protocoloEncaminhamentoValido(protocolo: string): boolean {
  return /^ENC-\d{4}-\d{6,}$/.test(protocolo);
}

/** Código do destino a partir do nome ("Psicologia clínica" → "PSICOLOGIA_CLINICA"), como o do tipo de vaga. */
export function codigoDoDestino(nome: string): string {
  const base = (chaveDeBusca(nome) ?? '').replace(/ /g, '_').slice(0, 30).replace(/_+$/g, '');
  return /^[A-Z]/.test(base) ? base : `D_${base}`.slice(0, 30);
}

/** O destino do catálogo como o formulário envia (POST e PATCH /encaminhamentos/destinos). */
export interface EntradaDestino {
  codigo: string;
  nome: string;
  tipo: TipoDestino;
  via: ViaEncaminhamento;
  /** CBO da especialidade ou do serviço: obrigatório no interno (as agendas com este CBO). */
  cbo?: string | null;
  /** Unidade das agendas do interno; sem ela, a de quem encaminha. */
  unidadeId?: string | null;
  /** Tipo de vaga em que o interno marca (slot_types.code). */
  tipoVaga?: string | null;
  /** Protocolo de encaminhamento (ESPECIALIDADES): critérios e exames mostrados na tela. */
  protocolo?: string | null;
  orientacoes?: string | null;
  ordem?: number;
}

/** O destino válido (a mesma conta dos CHECK referral_destinations_*), com a mensagem de cada campo. */
export function validarDestino(d: EntradaDestino): ErroDeCampo[] {
  const erros: ErroDeCampo[] = [];
  if (!/^[A-Z][A-Z0-9_]{1,29}$/.test(d.codigo ?? '')) erros.push({ campo: 'codigo', mensagem: 'Código em maiúsculas, sem acento nem espaço (até 30)' });
  const nome = (d.nome ?? '').trim();
  if (!nome) erros.push({ campo: 'nome', mensagem: 'Informe o nome do destino' });
  else if (nome.length > 80) erros.push({ campo: 'nome', mensagem: 'Até 80 caracteres' });
  if (d.cbo && !/^\d{6}$/.test(d.cbo)) erros.push({ campo: 'cbo', mensagem: 'CBO de 6 dígitos' });
  if (d.via === 'INTERNO') {
    if (!d.cbo) erros.push({ campo: 'cbo', mensagem: 'O interno precisa do CBO das agendas em que marca' });
    if (!d.tipoVaga) erros.push({ campo: 'tipoVaga', mensagem: 'Escolha o tipo de vaga em que o encaminhamento marca' });
  } else {
    if (d.unidadeId) erros.push({ campo: 'unidadeId', mensagem: 'O externo não marca em agenda: sem unidade' });
    if (d.tipoVaga) erros.push({ campo: 'tipoVaga', mensagem: 'O externo não marca em agenda: sem tipo de vaga' });
  }
  if (d.protocolo && !ESPECIALIDADE_POR_CODIGO[d.protocolo]) erros.push({ campo: 'protocolo', mensagem: 'Protocolo de encaminhamento desconhecido' });
  if (d.ordem !== undefined && (!Number.isInteger(d.ordem) || d.ordem < 0 || d.ordem > 9999)) erros.push({ campo: 'ordem', mensagem: 'Ordem de 0 a 9999' });
  return erros;
}

/** POST /encaminhamentos: o encaminhamento feito no atendimento. */
export interface EntradaEncaminhamento {
  atendimentoId: string;
  destinoId: string;
  motivo: string;
  prioridade: PrioridadeRegulacao;
  cid?: string | null;
  /** Critérios do protocolo marcados (ids de CriterioEncaminhamento). */
  criterios?: readonly string[];
  /** Interno: o horário escolhido; sem ele, o próximo livre do destino (proximaVaga) ou aguardando vaga. */
  vaga?: { agendaId: string; inicio: string } | null;
  /** Interno sem horário escolhido: marca no próximo horário livre do destino; falso deixa aguardando vaga. */
  proximaVaga?: boolean;
  observacao?: string | null;
}

/** O encaminhamento válido: destino ativo, a justificativa clínica, a prioridade e o CID, se houver. */
export function validarEncaminhamento(e: Pick<EntradaEncaminhamento, 'destinoId' | 'motivo' | 'prioridade' | 'cid'>, destino: { ativo: boolean } | null): ErroDeCampo[] {
  const erros: ErroDeCampo[] = [];
  if (!e.destinoId || !destino) erros.push({ campo: 'destinoId', mensagem: 'Escolha o destino' });
  else if (!destino.ativo) erros.push({ campo: 'destinoId', mensagem: 'Destino desativado no catálogo' });
  texto(e.motivo, 'motivo', LIMITES_TEXTO.justificativaMin, LIMITES_TEXTO.justificativaMax, 'Escreva o motivo do encaminhamento (a justificativa clínica)', erros);
  if (!PRIORIDADES[e.prioridade]) erros.push({ campo: 'prioridade', mensagem: 'Escolha a prioridade' });
  if (e.cid && !normalizarCid(e.cid)) erros.push({ campo: 'cid', mensagem: 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)' });
  return erros;
}

/** O que a equipe registra no acompanhamento do externo (POST /encaminhamentos/:id/acompanhamento). */
export const ACOES_ACOMPANHAMENTO = {
  MARCADO_FORA: 'Marcado na regulação do município',
  DESMARCADO_FORA: 'Desmarcado pela regulação',
  REALIZADO: 'Realizado',
  CONTRARREFERENCIA: 'Contrarreferência recebida',
  OBSERVACAO: 'Observação',
} as const;
export type AcaoAcompanhamento = keyof typeof ACOES_ACOMPANHAMENTO;

/**
 * A situação do externo depois de cada registro do acompanhamento, ou null se não vale: emitido → marcado fora
 * (agendado) → realizado → contrarreferência; a desmarcação volta a emitido; a contrarreferência pode vir sem a
 * marcação registrada (realiza junto); a observação não muda a situação e vale em qualquer uma.
 */
export function situacaoDepoisDoAcompanhamento(situacao: SituacaoEncaminhamento, acao: AcaoAcompanhamento): SituacaoEncaminhamento | null {
  if (acao === 'OBSERVACAO') return situacao;
  const vale: Record<Exclude<AcaoAcompanhamento, 'OBSERVACAO'>, readonly SituacaoEncaminhamento[]> = {
    MARCADO_FORA: ['EMITIDO', 'AGENDADO'],
    DESMARCADO_FORA: ['AGENDADO'],
    REALIZADO: ['EMITIDO', 'AGENDADO'],
    CONTRARREFERENCIA: ['EMITIDO', 'AGENDADO', 'REALIZADO'],
  };
  if (!vale[acao].includes(situacao)) return null;
  return { MARCADO_FORA: 'AGENDADO', DESMARCADO_FORA: 'EMITIDO', REALIZADO: 'REALIZADO', CONTRARREFERENCIA: 'CONTRARREFERENCIA' }[acao] as SituacaoEncaminhamento;
}

export interface EntradaAcompanhamento {
  acao: AcaoAcompanhamento;
  /** Marcado fora: a data e hora marcada (ISO); realizado e contrarreferência: quando foi realizado (ISO). */
  em?: string | null;
  /** Marcado fora: o local (o serviço de destino). */
  local?: string | null;
  /** Marcado fora: o código na regulação do município (SISREG ou central própria). */
  codigoExterno?: string | null;
  /** Contrarreferência: o que o serviço de destino devolveu; observação e desmarcação: o texto. */
  texto?: string | null;
}

/**
 * A emissão do encaminhamento, como o acompanhamento a compara (PENDENCIAS-204): o registro (created_at) e o início do
 * atendimento de origem, e vale o mais antigo dos dois. O atendimento com data passada é registrado depois do dia em
 * que aconteceu, e o encaminhamento feito nele também; o aberto de um dia anterior ("Aberto desde") também começou
 * antes do registro do encaminhamento, e aí a distância não tem limite de dias. Sem atendimento (o importado do
 * legado), só o registro.
 */
export interface EmissaoDoEncaminhamento {
  criadoEm: Date | string;
  inicioDoAtendimento: Date | string | null;
  /** O fuso da instituição: a comparação é pelo dia. */
  fuso: string;
}

/** O dia da emissão (AAAA-MM-DD, no fuso da instituição): o mais antigo entre o registro e o início do atendimento. */
export function diaDaEmissao(e: EmissaoDoEncaminhamento): string | null {
  const dias = [e.criadoEm, e.inicioDoAtendimento]
    .map((v) => (v === null ? null : new Date(v)))
    .filter((d): d is Date => d !== null && !Number.isNaN(d.getTime()))
    .map((d) => localDateString(d, e.fuso))
    .sort();
  return dias[0] ?? null;
}

/**
 * O dia (AAAA-MM-DD, no fuso) da data informada no acompanhamento, ou null se ela não vale: inválida, ou com o dia fora
 * dos anos que a tela aceita (dataValida: 1900 a 2200). A regra da emissão compara o texto do dia, que pede o ano com 4
 * dígitos: o do ano 26 sairia "26-12-05", depois de "2026-12-08". O ano antes de Cristo sai do Intl com o número da era
 * (positivo: -2026 vira "2027"), por isso o ano do instante é conferido antes.
 */
function diaInformado(em: Date, fuso: string): string | null {
  if (Number.isNaN(em.getTime()) || em.getUTCFullYear() < 1) return null;
  const dia = localDateString(em, fuso);
  return dataValida(dia) ? dia : null;
}

/**
 * O registro do acompanhamento válido: a ação vale na situação; a data marcada é obrigatória; a data informada existe,
 * com o dia nos anos que a tela aceita (diaInformado); a realização não é no futuro; e a realização (também a informada
 * com a contrarreferência) e a data marcada não são de antes do dia da emissão (diaDaEmissao, pelo dia: no mesmo dia,
 * uma hora anterior à da emissão passa). Quando esse dia vem do início do atendimento de origem, a mensagem diz isso: o
 * detalhe e a guia mostram o registro como "Emitido em". Confere só a data enviada, nunca a gravada antes: o
 * encaminhamento antigo com a realização antes da emissão continua aceitando a observação e a contrarreferência sem
 * data.
 */
export function validarAcompanhamento(e: EntradaAcompanhamento, situacao: SituacaoEncaminhamento, agora: Date, emissao: EmissaoDoEncaminhamento): ErroDeCampo[] {
  const erros: ErroDeCampo[] = [];
  if (situacaoDepoisDoAcompanhamento(situacao, e.acao) === null) erros.push({ campo: 'acao', mensagem: `Não vale com o encaminhamento ${SITUACOES_ENCAMINHAMENTO[situacao].toLowerCase()}` });
  const em = e.em ? new Date(e.em) : null;
  const dia = em ? diaInformado(em, emissao.fuso) : null;
  if (e.em && !dia) erros.push({ campo: 'em', mensagem: 'Data e hora inválidas' });
  if (e.acao === 'MARCADO_FORA' && !e.em) erros.push({ campo: 'em', mensagem: 'Informe a data e a hora marcadas' });
  if ((e.acao === 'REALIZADO' || e.acao === 'CONTRARREFERENCIA') && em && dia && em.getTime() > agora.getTime()) erros.push({ campo: 'em', mensagem: 'A realização não pode ser no futuro' });
  const emitido = diaDaEmissao(emissao);
  if ((e.acao === 'MARCADO_FORA' || e.acao === 'REALIZADO' || e.acao === 'CONTRARREFERENCIA') && dia && emitido && dia < emitido) {
    const oQue = e.acao === 'MARCADO_FORA' ? 'A data marcada' : 'A realização';
    const antesDe = emitido === diaDaEmissao({ ...emissao, inicioDoAtendimento: null }) ? 'da emissão do encaminhamento' : 'do início do atendimento de origem';
    erros.push({ campo: 'em', mensagem: `${oQue} não pode ser antes ${antesDe} (${emitido.split('-').reverse().join('/')})` });
  }
  if (e.acao === 'CONTRARREFERENCIA' || e.acao === 'OBSERVACAO' || e.acao === 'DESMARCADO_FORA') texto(e.texto, 'texto', LIMITES_TEXTO.motivoMin, LIMITES_TEXTO.comentarioMax, 'Escreva o texto', erros);
  if (e.codigoExterno && e.codigoExterno.trim().length > 40) erros.push({ campo: 'codigoExterno', mensagem: 'Até 40 caracteres' });
  return erros;
}

export interface AcoesDoEncaminhamento {
  /** Interno aguardando vaga, que faltou ou foi desmarcado: marcar (de novo) na agenda (a pessoa falecida, não). */
  agendar: boolean;
  imprimirGuia: boolean;
  /** Os registros do acompanhamento que valem agora (externo). */
  acompanhar: AcaoAcompanhamento[];
  cancelar: boolean;
}

/**
 * O que a equipe pode fazer com o encaminhamento: agendar o interno (encaminhamento.registrar ou agenda.marcar), imprimir
 * a guia do externo (encaminhamento.ler), registrar o acompanhamento do externo (encaminhamento.acompanhar) e cancelar o
 * que não foi realizado (quem registra ou acompanha; o interno agendado desmarca o agendamento junto). A pessoa falecida
 * não é agendada (o óbito cancela os agendamentos dela, e a marcação recusa): o encaminhamento só se cancela.
 */
export function acoesDoEncaminhamento(
  e: { via: ViaEncaminhamento; situacao: SituacaoEncaminhamento },
  exibida: SituacaoExibidaEncaminhamento,
  permissoes: readonly Permission[],
  pessoa: { falecida: boolean },
): AcoesDoEncaminhamento {
  const p = (...x: Permission[]) => x.some((y) => permissoes.includes(y));
  const aberto = !['REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO'].includes(e.situacao) && exibida !== 'REALIZADO';
  return {
    agendar: e.via === 'INTERNO' && !pessoa.falecida && p('encaminhamento.registrar', 'agenda.marcar') && (e.situacao === 'AGUARDANDO_VAGA' || exibida === 'NAO_COMPARECEU' || exibida === 'AGENDAMENTO_CANCELADO'),
    imprimirGuia: e.via === 'EXTERNO' && e.situacao !== 'CANCELADO' && p('encaminhamento.ler'),
    acompanhar:
      e.via === 'EXTERNO' && p('encaminhamento.acompanhar')
        ? (Object.keys(ACOES_ACOMPANHAMENTO) as AcaoAcompanhamento[]).filter((a) => e.situacao !== 'CANCELADO' || a === 'OBSERVACAO').filter((a) => situacaoDepoisDoAcompanhamento(e.situacao, a) !== null)
        : [],
    cancelar: aberto && p('encaminhamento.registrar', 'encaminhamento.acompanhar'),
  };
}

/** Tamanho da página da lista de encaminhamentos (sem o corte de 500 linhas da regulação). */
export const PAGINA_ENCAMINHAMENTOS = { padrao: 50, maximo: 200 } as const;
/** O período da busca: até um ano por consulta (o índice por data atende; a exportação é dos relatórios). */
export const PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS = 366;
