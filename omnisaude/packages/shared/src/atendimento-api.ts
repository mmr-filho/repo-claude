/**
 * Contrato da API do atendimento e dos encaminhamentos (Fase 1, entrega 3): as rotas, os corpos, as respostas e os
 * códigos de erro. O desenho completo (modelo, regras, telas, a divisão dos arquivos entre as etapas e as decisões) está
 * em docs/ATENDIMENTO.md; as regras puras, em ./atendimento.
 *
 * Convenções (as da agenda): datas civis "AAAA-MM-DD" no fuso da instituição; instantes em ISO 8601; horários "HH:MM".
 * Toda rota age na unidade da sessão: o atendimento, o registro, o agendamento e o encaminhamento de outra unidade
 * respondem 404 NAO_ENCONTRADO (o encaminhamento interno também é visto pela unidade de destino, na lista RECEBIDOS). Os
 * erros de formato e de regra de campo respondem 400 VALIDACAO com `details: { path, message }[]` (detalhesDaGrade).
 *
 * Acadêmico (LGPD, art. 6º, III): a API recusa o papel ACADEMICO em toda rota sem o decorador @PermiteAcademico (403
 * PROIBIDO); nas que o têm, ele só lê e mexe no atendimento que conduz (encounters.academic_id) e, na lista e no painel,
 * vê também os aguardando da profissão dele (visivelAoAcademico), para assumir. Sem busca de pessoas, linha do tempo nem
 * prontuário fora do atendimento; no tempo real (/rt), não entra nas salas da unidade nem do tenant.
 *
 * Dados pessoais: as listas trazem a pessoa como PacienteRef (sem CPF nem telefones); o histórico (`dados`) e a trilha
 * de auditoria guardam ids, datas, códigos e contagens, nunca nome, CPF, CNS, telefone ou texto clínico.
 */
import type { CanalAgendamento, SituacaoAgendamento } from './agenda';
import type { AgendaRef, DetalheAgendamento, PacienteRef, ProfissionalRef, ResultadoChegada, UnidadeAgendaRef, UsuarioRef, VagaLivre } from './agenda-api';
import { DIAS_PARA_DESFAZER_FALTA } from './agenda';
import {
  DIAS_DATA_PASSADA,
  LIMITE_CHEGADAS_POR_LOTE,
  PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS,
  RECUSAS_CANCELAMENTO,
  RECUSAS_ENCERRAMENTO,
  type AcoesDoAtendimento,
  type AcoesDoEncaminhamento,
  type DesfechoAtendimento,
  type EntradaAcompanhamento,
  type EntradaDataPassada,
  type EntradaDestino,
  type EntradaEncaminhamento,
  type EntradaFechamento,
  type FiltroDoDia,
  type ProcedimentoInformado,
  type Profissao,
  type RegraPreGlosa,
  type ResultadoDaChegada,
  type ResumoFechamento,
  type SituacaoAtendimento,
  type SituacaoEncaminhamento,
  type SituacaoExibidaAtendimento,
  type SituacaoExibidaEncaminhamento,
  type SituacaoNoDia,
  type SituacaoRegistro,
  type TipoAtendimento,
  type TipoDestino,
  type TipoDocumento,
  type TipoRegistro,
  type ViaEncaminhamento,
  type EventoEncaminhamento,
} from './atendimento';
import type { PrioridadeRegulacao } from './regulacao';
import type { Permission, Role } from './roles';

// ─── Referências ──────────────────────────────────────────────────────────────

/** O atendimento nas listas e nos resultados. */
export interface AtendimentoRef {
  id: string;
  /** encounters.code: o "Código do Atendimento" (AG09). */
  codigo: number;
  tipo: TipoAtendimento;
  situacao: SituacaoAtendimento;
  /** situacaoExibidaDoAtendimento: o encerrado separado em realizado, aguardando o preceptor e sem registro. */
  exibida: SituacaoExibidaAtendimento;
  /** Quando aconteceu (started_at); no registro com data passada, o dia e a hora informados. */
  inicio: string;
}

/** O agendamento de onde veio a chegada (encounters.appointment_id). */
export interface AgendamentoDoAtendimento {
  id: string;
  codigo: number;
  data: string;
  inicio: string;
  /** "07:00" ou "07:00, ficha 5" (horarioParaPaciente). */
  rotulo: string;
  agenda: AgendaRef;
  profissional: ProfissionalRef;
  tipo: { codigo: string; rotulo: string };
  situacao: SituacaoAgendamento;
  canal: CanalAgendamento;
}

// ─── Atendimento: painel e lista (etapa API-ATENDIMENTO) ──────────────────────

/** Uma linha da crítica pré-glosa de um procedimento (evaluateRecord de billing/pre-glosa.ts). */
export interface CriticaDoProcedimento {
  regra: RegraPreGlosa;
  mensagem: string;
  /** REGRAS_QUE_BLOQUEIAM: impede assinar ou validar o registro com o procedimento. */
  bloqueia: boolean;
}

/** O procedimento informado no registro, com o nome na SIGTAP, o instrumento e a crítica de agora. */
export interface ProcedimentoDoRegistro extends ProcedimentoInformado {
  nome: string | null;
  /** instrumentoDoProcedimento: BPA individualizado quando a SIGTAP permite; null quando não é de BPA. */
  instrumento: 'BPA_I' | 'BPA_C' | null;
  critica: CriticaDoProcedimento[];
  /** Já virou produção (o registro foi assinado ou validado). */
  lancado: boolean;
}

/** O registro clínico no painel (sem o texto: o texto vem de GET /clinical/encounters/:id). */
export interface RegistroResumo {
  id: string;
  tipo: TipoRegistro;
  /** situacaoDoRegistro. */
  situacao: SituacaoRegistro;
  /** O autor: quem assina (no registro do acadêmico, o acadêmico até a validação e o preceptor depois dela). */
  autor: UsuarioRef;
  papel: Role | string;
  cbo: string;
  /** O acadêmico que escreveu (clinical_notes.academic_id): "Registrado por <acadêmico>; validado por <preceptor>". */
  academico: UsuarioRef | null;
  criadoEm: string;
  assinadoEm: string | null;
  enviadoEm: string | null;
  devolvidoEm: string | null;
  devolvidoPor: UsuarioRef | null;
  comentarioDevolucao: string | null;
  validadoPor: UsuarioRef | null;
  /** clinical_notes.data.procedimentos com a crítica. */
  procedimentos: ProcedimentoDoRegistro[];
}

/** Uma troca de preceptor no painel (a marca "Preceptor trocado"): quando, quem trocou, de quem para quem e o motivo. */
export interface TrocaDePreceptor {
  em: string;
  /** Quem trocou (o acadêmico que conduz ou a gestão). */
  por: UsuarioRef | null;
  /** O preceptor de antes; null quando não havia. */
  de: UsuarioRef | null;
  para: UsuarioRef | null;
  motivo: string;
}

/**
 * GET /atendimento/encounters/:id: o que a entrega 3 acrescenta ao atendimento (o texto dos registros, a triagem, a
 * prescrição e os exames continuam em GET /clinical/encounters/:id). Audita prontuario.visualizar como hoje.
 */
export interface PainelAtendimento extends AtendimentoRef {
  paciente: PacienteRef;
  unidade: UnidadeAgendaRef;
  /** Quando foi registrado no sistema (created_at); difere de `inicio` no registro com data passada. */
  registradoEm: string;
  encerradoEm: string | null;
  encerradoPor: UsuarioRef | null;
  desfecho: DesfechoAtendimento | null;
  /** realized_at (mantido pelo banco); null se não realizado. */
  realizadoEm: string | null;
  /** O profissional responsável; com acadêmico, o preceptor (quem assina e em nome de quem vai o BPA-I). */
  responsavel: UsuarioRef | null;
  academico: UsuarioRef | null;
  agendamento: AgendamentoDoAtendimento | null;
  /** O agendamento cuja chegada foi desfeita (former_appointment_id): o atendimento cancelado guarda de onde veio. */
  chegadaDesfeitaDe: { id: string; codigo: number } | null;
  /** Registro com data passada: o motivo e quem registrou (a marca "registrado depois"). */
  dataPassada: { motivo: string; registradoPor: UsuarioRef | null } | null;
  cancelamento: { em: string; por: UsuarioRef | null; motivo: string } | null;
  /**
   * As trocas de preceptor (encounter_events PRECEPTOR_TROCADO, desde a migração 0042), da mais antiga para a mais nova;
   * sem troca, []. As de antes da 0042 não aparecem: o motivo não era gravado (a trilha guarda quem trocou e quando).
   */
  trocasDePreceptor: TrocaDePreceptor[];
  /** Atendimento importado do sistema anterior. */
  legado: { sistema: string; codigo: string } | null;
  registros: RegistroResumo[];
  /** acoesDoAtendimento para a sessão (a API confere a mesma conta em cada rota). */
  acoes: AcoesDoAtendimento;
  /** Quantos encaminhamentos ativos (a lista vem de GET /encaminhamentos?atendimentoId=). */
  encaminhamentosAtivos: number;
}

/** GET /atendimento/lista (query). Sem data nem período: hoje. */
export interface FiltroAtendimentos {
  data?: string;
  /** Período de até 31 dias. */
  de?: string;
  ate?: string;
  /** Lista separada por vírgula na query. */
  situacao?: SituacaoExibidaAtendimento[];
  /** Os abertos do dia e os de dias anteriores que continuam abertos (o fechamento do dia usa). */
  abertos?: boolean;
  /**
   * Sem os que viraram internação (o fechamento do dia usa: a internação se encerra pela alta do leito, em Leitos, e não
   * entra na prévia nem no resumo do dia).
   */
  semInternacao?: boolean;
  responsavelId?: string;
  academicoId?: string;
  agendaId?: string;
  pacienteId?: string;
  /** Só os registrados com data passada. */
  dataPassada?: boolean;
  /**
   * Nome, CNS ou código do atendimento (o CPF só acha, não volta). Para o acadêmico, só nome ou código; a lista dele
   * traz só o que visivelAoAcademico deixa, com a pessoa sem CNS, prontuário nem código do legado.
   */
  texto?: string;
  pagina?: number;
  /** Padrão 50, máximo 200. */
  porPagina?: number;
}

export interface ItemAtendimento extends AtendimentoRef {
  paciente: PacienteRef;
  responsavel: UsuarioRef | null;
  academico: UsuarioRef | null;
  agendamento: AgendamentoDoAtendimento | null;
  /** Cor da classificação de risco, se houve. */
  classificacao: string | null;
  registradoDepois: boolean;
  /** Aberto de um dia anterior ao filtro (pendente). */
  abertoDesde: string | null;
  acoes: AcoesDoAtendimento;
}

export interface ListaAtendimentos {
  itens: ItemAtendimento[];
  total: number;
  pagina: number;
  porPagina: number;
  porSituacao: Record<SituacaoExibidaAtendimento, number>;
}

// ─── Cancelamento e chegada desfeita (API-ATENDIMENTO) ────────────────────────

/** POST /atendimento/encounters/:id/cancelar: o atendimento aberto por engano (recusaDoCancelamento). */
export interface CancelarAtendimento {
  motivo: string;
}

/** POST /atendimento/agendamentos/:id/desfazer-chegada: a mesma conta, a partir do agendamento. */
export interface DesfazerChegada {
  motivo: string;
}

export interface ResultadoCancelamentoAtendimento {
  atendimento: AtendimentoRef;
  /** O agendamento de volta à situação de antes da chegada (situacaoAntesDaChegada), com a vaga; null sem agendamento. */
  agendamento: DetalheAgendamento | null;
  /**
   * A chegada tinha ligado um atendimento avulso que já existia (decidirChegada LIGAR): só a ligação se desfaz e o
   * atendimento continua aberto, como antes.
   */
  atendimentoMantido: boolean;
  /** Os rascunhos de quem cancelou, descartados junto (o de outro profissional recusa: CANCELAMENTO_RASCUNHO_DE_OUTRO). */
  rascunhosDescartados: number;
  examesCancelados: number;
}

// ─── Procedimentos, SIGTAP e CID-10 (API-ATENDIMENTO) ─────────────────────────

/** PATCH /atendimento/notes/:id/procedimentos: os procedimentos do registro em rascunho (o autor). */
export interface AlterarProcedimentos {
  procedimentos: ProcedimentoInformado[];
}

export interface ProcedimentosDoRegistro {
  registroId: string;
  procedimentos: ProcedimentoDoRegistro[];
  /** Algum item tem crítica que bloqueia: a assinatura (ou a validação) responde 422 PROCEDIMENTO_BLOQUEADO. */
  bloqueado: boolean;
}

/** POST /atendimento/procedimentos/critica: a crítica enquanto digita, sem gravar. */
export interface PedidoCritica {
  atendimentoId: string;
  procedimentos: ProcedimentoInformado[];
  /** CID principal do registro (vale para o item sem CID). */
  cid?: string | null;
}

export interface RespostaCritica {
  itens: ProcedimentoDoRegistro[];
  bloqueado: boolean;
}

/** GET /atendimento/sigtap (query): busca sem acento por nome ou código (consultaDaSigtap), sem faturamento.ler. */
export interface FiltroSigtap {
  q: string;
  /** Padrão: o CBO da sessão (marca a compatibilidade). */
  cbo?: string;
  /** Padrão 20, máximo 50. */
  limite?: number;
}

export interface ItemSigtap {
  codigo: string;
  nome: string;
  instrumentos: string[];
  instrumento: 'BPA_I' | 'BPA_C' | null;
  /** O CBO consta da SIGTAP para o procedimento (null quando a SIGTAP não restringe). */
  compativelComCbo: boolean | null;
  exigeCid: boolean;
  sexo: 'M' | 'F' | null;
  quantidadeMaxima: number | null;
}

export interface RespostaSigtap {
  itens: ItemSigtap[];
  /** Sem a SIGTAP carregada, a busca volta vazia e a tela avisa. */
  tabelaCarregada: boolean;
  competencia: string | null;
}

/** GET /atendimento/cid (query): busca sem acento por código ("J18", "j18.9") ou palavras (consultaDoCid). */
export interface FiltroCid {
  q: string;
  /** Sexo da pessoa: tira os códigos restritos ao outro sexo. */
  sexo?: 'M' | 'F';
  /** Padrão 20, máximo 50. */
  limite?: number;
}

export interface ItemCid {
  /** Sem ponto (J189). */
  codigo: string;
  /** Com ponto (J18.9): formatarCid. */
  exibicao: string;
  descricao: string;
  categoria: boolean;
  sexo: 'M' | 'F' | null;
}

export interface RespostaCid {
  itens: ItemCid[];
  /** Sem a tabela carregada, a tela aceita o código digitado (normalizarCid) e avisa. */
  tabelaCarregada: boolean;
}

/** GET /atendimento/cid/situacao: a tabela carregada (as contagens e a última carga, da trilha cid10.carregar). */
export interface SituacaoTabelaCid {
  carregada: boolean;
  categorias: number;
  subcategorias: number;
  carregadaEm: string | null;
  carregadaPor: UsuarioRef | null;
  arquivo: string | null;
  sha256: string | null;
}

/**
 * POST /atendimento/cid/carga: o arquivo oficial do DATASUS (CID10CSV.ZIP, com CID-10-CATEGORIAS.CSV e
 * CID-10-SUBCATEGORIAS.CSV, em ISO-8859-1 e separado por ";"), em zip cru (application/zip, até 10 MB) ou em JSON
 * { fileBase64 }. Substitui a tabela numa transação (upsert e remoção do que saiu); repetir o mesmo arquivo não muda nada.
 */
export interface ResultadoCargaCid {
  categorias: number;
  subcategorias: number;
  novas: number;
  alteradas: number;
  removidas: number;
  sha256: string;
}

// ─── Documentos impressos (API-ATENDIMENTO; a guia de referência é da API-FLUXOS) ─

/** O documento que o atendimento pode imprimir agora. */
export interface DocumentoDisponivel {
  tipo: TipoDocumento;
  rotulo: string;
  /** A prescrição (RECEITA), o registro do atestado (ATESTADO) ou o encaminhamento (GUIA_REFERENCIA). */
  referenciaId: string | null;
  descricao: string;
  /** podeImprimir para a sessão e o documento existe. */
  disponivel: boolean;
  motivo: string | null;
  /** RECEITA: os itens que não saem no PDF (notificação de receita ou formulário próprio: receitaDoItem). */
  itensFora?: string[];
  /** RECEITA: as vias de cada receita (VIAS_DA_RECEITA; a comum e a de controle especial em duas vias cada). */
  vias?: number;
  /**
   * O mesmo documento assinado com o certificado ICP-Brasil (signed_documents.id), se houver: a tela oferece o PDF
   * assinado (GET /signatures/:id/pdf, como hoje) ao lado da impressão para assinar à mão.
   */
  assinaturaDigitalId?: string | null;
}

export interface DocumentoImpresso {
  tipo: TipoDocumento;
  referenciaId: string | null;
  em: string;
  por: UsuarioRef;
  sha256: string;
}

/** GET /atendimento/encounters/:id/documentos. */
export interface DocumentosDoAtendimento {
  disponiveis: DocumentoDisponivel[];
  /** As impressões já feitas (da trilha documento.imprimir). */
  impressos: DocumentoImpresso[];
}

/**
 * POST /atendimento/encounters/:id/documentos: o PDF (application/pdf, inline, com o cabeçalho X-Documento-Sha256),
 * gerado no servidor com renderDocument (signatures/pdf.ts, sem mudança): cabeçalho da unidade, a pessoa, o
 * profissional (com acadêmico, o preceptor), o conteúdo, linhasDaAssinatura e o rodapé "documento sem assinatura
 * digital" com quem imprimiu. Audita documento.imprimir { tipo, atendimentoId, referenciaId, vias, sha256 }.
 */
export type PedidoDocumento =
  | { tipo: 'RECEITA'; prescricaoId: string }
  /** Sem a lista: todos os pedidos de exame do atendimento que não estão cancelados. */
  | { tipo: 'PEDIDO_EXAME'; exameIds?: string[] }
  /** O atestado emitido (POST /clinical/encounters/:id/certificate cria o registro ATESTADO assinado, como hoje). */
  | { tipo: 'ATESTADO'; registroId: string }
  /** Da chegada (ou do início) até o encerramento (ou agora). */
  | { tipo: 'COMPROVANTE'; acompanhante?: string | null };

// ─── Registro com data passada (API-ATENDIMENTO) ──────────────────────────────

/** POST /atendimento/data-passada (EntradaDataPassada): abre o atendimento daquele dia, em nome de quem registra. */
export type RegistrarDataPassada = EntradaDataPassada;

/** GET /atendimento/data-passada/agendamentos?pacienteId&data: os agendamentos da pessoa naquele dia, na unidade. */
export interface AgendamentoParaDataPassada extends AgendamentoDoAtendimento {
  /** Agendado, confirmado ou faltou (a falta se desfaz no registro), sem atendimento e sem remarcação ativa. */
  elegivel: boolean;
  motivo: string | null;
}

// ─── Acadêmico e preceptor (API-ATENDIMENTO) ──────────────────────────────────

export interface PreceptorOpcao {
  id: string;
  nome: string;
  cbo: string;
  profissao: Profissao;
  conselho: string | null;
  /** O profissional da agenda do atendimento. */
  daAgenda: boolean;
  /** O preceptor padrão da lotação do acadêmico. */
  padrao: boolean;
}

/** GET /atendimento/preceptores?atendimentoId: os elegíveis (preceptorElegivel) e o sugerido (preceptorSugerido). */
export interface OpcoesDePreceptor {
  elegiveis: PreceptorOpcao[];
  sugerido: string | null;
}

/**
 * POST /atendimento/encounters/:id/academico: o acadêmico assume o atendimento que aguarda (ABERTO ou TRIADO): passa
 * a EM_ATENDIMENTO, academic_id = ele, responsible_id = o preceptor escolhido. Audita atendimento.academico.
 */
export interface AssumirComoAcademico {
  preceptorId: string;
}

/** POST /atendimento/encounters/:id/preceptor: troca o preceptor enquanto há registro do acadêmico não validado. */
export interface TrocarPreceptor {
  preceptorId: string;
  motivo: string;
}

export interface ItemFilaPreceptoria {
  registro: RegistroResumo;
  atendimento: AtendimentoRef;
  paciente: PacienteRef;
  academico: UsuarioRef;
  agendamento: AgendamentoDoAtendimento | null;
  /** Desde quando espera o preceptor (o último envio) ou o acadêmico (a última devolução). */
  desde: string;
}

/** GET /atendimento/preceptoria/fila: os registros enviados ao preceptor da sessão, na unidade da sessão. */
export interface FilaPreceptoria {
  /**
   * A lotação da sessão é de preceptor habilitado (user_assignments.preceptor). Sem ela, as listas vêm vazias e a tela
   * diz que a gestão habilita em Administração > Preceptoria.
   */
  preceptorHabilitado: boolean;
  /** Aguardando a conferência, o mais antigo primeiro. */
  aguardando: ItemFilaPreceptoria[];
  /** Devolvidos, esperando a correção do acadêmico. */
  devolvidos: ItemFilaPreceptoria[];
}

/** POST /atendimento/notes/:id/devolver: o que o acadêmico deve corrigir (validarComentarioDevolucao). */
export interface DevolverRegistro {
  comentario: string;
}

/**
 * POST /atendimento/notes/:id/validar: o preceptor confere, pode editar (os mesmos campos de PATCH /clinical/notes/:id
 * e os procedimentos) e assina: o registro passa a ser dele (author_id, role e o CBO da lotação dele na unidade), com
 * status ASSINADO, signed_at e validated_by = o preceptor; academic_id guarda quem escreveu. A produção sai em nome do
 * preceptor, com note_id e origem REGISTRO. Audita prontuario.validar { registroId, atendimentoId, editou }.
 */
export interface ValidarRegistro {
  subjective?: string;
  objective?: string;
  assessment?: string;
  plan?: string;
  codes?: { system: 'CID10' | 'CIAP2'; code: string }[];
  procedimentos?: ProcedimentoInformado[];
}

/** A lotação na tela de preceptoria (Administração). */
export interface LotacaoPreceptoria {
  id: string;
  usuario: UsuarioRef;
  papel: Role;
  cbo: string;
  profissao: Profissao | null;
  ativa: boolean;
  preceptor: boolean;
  /** Na lotação do acadêmico. */
  preceptorPadrao: UsuarioRef | null;
}

/** PATCH /atendimento/preceptoria/lotacoes/:id (CHECK user_assignments_preceptor_padrao). */
export interface AlterarPreceptoria {
  /** Habilita (ou não) a lotação como preceptor: só de papel clínico. */
  preceptor?: boolean;
  /** Só na lotação do acadêmico; um preceptor elegível. */
  preceptorPadraoId?: string | null;
}

// ─── Gerar Atendimentos: o dia, a chegada em lote e o fechamento (API-FLUXOS) ─

/** GET /atendimento/dia (query). Sem data: hoje. */
export interface FiltroDia {
  data?: string;
  agendaId?: string;
  profissionalId?: string;
}

export interface LinhaDoDia {
  agendamento: {
    id: string;
    codigo: number;
    inicio: string;
    rotulo: string;
    ficha: number | null;
    encaixe: boolean;
    agenda: AgendaRef;
    profissional: ProfissionalRef;
    tipo: { codigo: string; rotulo: string };
    paciente: PacienteRef;
    situacao: SituacaoAgendamento;
    confirmadoEm: string | null;
    chegadaEm: string | null;
  };
  atendimento: AtendimentoRef | null;
  /** situacaoNoDia. */
  situacao: SituacaoNoDia;
  acoes: {
    /** chegadaPermitida (agenda.marcar ou atendimento.gerar). */
    chegada: boolean;
    /** chegadaTardiaPermitida (a falta lançada hoje). */
    chegadaTardia: boolean;
    /** Atendimento aberto e atendimento.cancelar: a rota de desfazer confere o resto (recusaDoCancelamento). */
    desfazerChegada: boolean;
  };
}

export interface FechamentoDoDia {
  data: string;
  primeiroEm: string;
  primeiroPor: UsuarioRef | null;
  ultimoEm: string;
  ultimoPor: UsuarioRef | null;
  vezes: number;
  resumo: ResumoFechamento;
}

export interface DiaDeAtendimentos {
  data: string;
  linhas: LinhaDoDia[];
  /** Contagem de cada filtro rápido (FILTROS_DO_DIA). */
  porFiltro: Record<FiltroDoDia, number>;
  /** As agendas do dia na unidade (para o filtro). */
  agendas: (AgendaRef & { profissional: ProfissionalRef })[];
  fechamento: FechamentoDoDia | null;
}

/** POST /atendimento/dia/chegadas: cada chegada na sua transação (a chegada da agenda, com a trava e a regra dela). */
export interface ChegadaEmLote {
  /** Até LIMITE_CHEGADAS_POR_LOTE, sem repetir (conferirLoteDeChegadas). */
  agendamentoIds: string[];
}

export interface ItemChegadaEmLote {
  agendamentoId: string;
  resultado: ResultadoDaChegada;
  atendimento: AtendimentoRef | null;
  /**
   * Na recusa: o código e a mensagem do erro da chegada (CHEGADA_FORA_DO_DIA, SITUACAO_NAO_PERMITE, ATENDIMENTO_ABERTO,
   * PACIENTE_FALECIDO, PACIENTE_UNIFICADO, OPERACAO_SIMULTANEA). Em ATENDIMENTO_ABERTO, `atendimento` é o aberto que
   * impede (a tela leva a ele para encerrar, cancelar ou marcar a evasão).
   */
  erro: { codigo: string; mensagem: string } | null;
}

export interface ResultadoChegadaEmLote {
  itens: ItemChegadaEmLote[];
  registradas: number;
  jaRegistradas: number;
  recusadas: number;
}

/**
 * POST /atendimento/agendamentos/:id/chegada-tardia (etapa API-ATENDIMENTO, porque muda a chegada da agenda): depois do
 * fechamento, a falta lançada hoje se desfaz (evento FALTA_DESFEITA com o motivo) e a chegada abre o atendimento, na
 * mesma transação e com a mesma regra da chegada (decidirChegada); só no próprio dia (chegadaTardiaPermitida).
 */
export interface ChegadaTardia {
  motivo: string;
}

/** A resposta da chegada tardia: a mesma da chegada da agenda. */
export type ResultadoChegadaTardia = ResultadoChegada;

/**
 * GET /atendimento/dia/fechamento?data: a prévia do fechamento. Os atendimentos abertos (com as ações de cada um) vêm
 * de GET /atendimento/lista?abertos=true&data=, e cada ação é a rota dela (encerrar, evasão, cancelar).
 */
export interface PreviaFechamento {
  data: string;
  /** Agendados e confirmados sem chegada, com o horário passado: viram falta (a baixa de faltas da agenda). */
  faltasALancar: number;
  /** Agendados sem chegada cujo horário ainda não passou (hoje): ficam como estão. */
  aindaNoHorario: number;
  abertosDoDia: number;
  pendentesAnteriores: number;
  fechamento: FechamentoDoDia | null;
}

/** POST /atendimento/dia/fechamento (EntradaFechamento): lança as faltas que faltam e grava o resumo; idempotente. */
export type FecharDia = EntradaFechamento;

export interface ResultadoFechamento {
  fechamento: FechamentoDoDia;
  faltasLancadas: number;
}

// ─── Catálogo de destinos (API-FLUXOS) ────────────────────────────────────────

export interface DestinoDto {
  id: string;
  codigo: string;
  nome: string;
  tipo: TipoDestino;
  via: ViaEncaminhamento;
  cbo: string | null;
  cboRotulo: string | null;
  /** Interno: a unidade das agendas (null: a de quem encaminha). */
  unidade: UnidadeAgendaRef | null;
  tipoVaga: { codigo: string; rotulo: string } | null;
  protocolo: { codigo: string; nome: string } | null;
  orientacoes: string | null;
  ativo: boolean;
  ordem: number;
  /** Interno: quantas agendas ativas atendem o destino na unidade (0: o encaminhamento fica aguardando vaga). */
  agendasAtivas: number | null;
}

/** GET /encaminhamentos/destinos (query). Sem filtro: os ativos, na ordem do catálogo. */
export interface FiltroDestinos {
  ativos?: boolean;
  via?: ViaEncaminhamento;
  texto?: string;
}

/** POST /encaminhamentos/destinos (validarDestino). */
export type NovoDestino = EntradaDestino;

/** PATCH /encaminhamentos/destinos/:id: o código não muda; desativar é `ativo: false` (o histórico fica). */
export type AlterarDestino = Partial<Omit<EntradaDestino, 'codigo'>> & { ativo?: boolean };

/** GET /encaminhamentos/destinos/:id/vagas (query): os próximos horários livres do destino interno. */
export interface FiltroVagasDoDestino {
  pacienteId?: string;
  aPartirDe?: string;
  /** Padrão 10, máximo 50. */
  limite?: number;
}

export interface VagasDoDestino {
  destino: DestinoDto;
  vagas: VagaLivre[];
}

// ─── Encaminhamentos (API-FLUXOS) ─────────────────────────────────────────────

export interface ItemEncaminhamento {
  id: string;
  codigo: number;
  /** ENC-AAAA-NNNNNN (protocoloEncaminhamento). */
  protocolo: string;
  criadoEm: string;
  paciente: PacienteRef;
  atendimento: AtendimentoRef | null;
  unidade: UnidadeAgendaRef;
  destino: { id: string; nome: string; tipo: TipoDestino };
  via: ViaEncaminhamento;
  cbo: string | null;
  prioridade: PrioridadeRegulacao;
  situacao: SituacaoEncaminhamento;
  /** situacaoExibidaDoEncaminhamento (o interno agendado segue o agendamento). */
  exibida: SituacaoExibidaEncaminhamento;
  solicitante: UsuarioRef | null;
  /** Interno: o agendamento (o fim da cadeia das remarcações). */
  agendamento: AgendamentoDoAtendimento | null;
  /** Externo marcado na regulação do município. */
  marcadoFora: { em: string; local: string | null; codigoExterno: string | null } | null;
  legado: { sistema: string; codigo: string } | null;
  /** acoesDoEncaminhamento para a sessão. */
  acoes: AcoesDoEncaminhamento;
}

export interface EventoDoEncaminhamento {
  id: string;
  tipo: EventoEncaminhamento;
  rotulo: string;
  em: string;
  usuario: UsuarioRef | null;
  papel: string | null;
  unidade: UnidadeAgendaRef | null;
  de: SituacaoEncaminhamento | null;
  para: SituacaoEncaminhamento | null;
  observacao: string | null;
  /** Só ids, datas e códigos (o agendamento, a marcação fora, o sha256 da guia). */
  dados: Record<string, unknown>;
}

export interface DetalheEncaminhamento extends ItemEncaminhamento {
  motivo: string;
  cid: string | null;
  /** Os critérios do protocolo marcados, com a descrição. */
  criterios: { codigo: string; descricao: string }[];
  /** Os exames do protocolo que faltavam na emissão (protocol_issues). */
  pendenciasDoProtocolo: string[];
  realizadoEm: string | null;
  contrarreferencia: { em: string; texto: string } | null;
  cancelamento: { em: string; por: UsuarioRef | null; motivo: string } | null;
  orientacoes: string | null;
  eventos: EventoDoEncaminhamento[];
}

/** POST /encaminhamentos (validarEncaminhamento): o encaminhamento do atendimento aberto. */
export type NovoEncaminhamento = EntradaEncaminhamento;

export interface ResultadoEncaminhamento {
  encaminhamento: DetalheEncaminhamento;
  /** Interno marcado: o agendamento novo (canal ENCAMINHADO, solicitante a unidade de quem encaminha). */
  agendamento: DetalheAgendamento | null;
  /** Ex.: "Sem horário livre: o encaminhamento ficou aguardando vaga". */
  aviso: string | null;
}

/** GET /encaminhamentos (query). Sem período: os últimos 30 dias; com pessoa, protocolo ou atendimento, sem período. */
export interface FiltroEncaminhamentos {
  pacienteId?: string;
  atendimentoId?: string;
  /** Protocolo (ENC-2026-000123 ou só o número), nome ou CNS da pessoa (o CPF só acha). */
  texto?: string;
  /** Período da emissão, até PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS. */
  de?: string;
  ate?: string;
  destinoId?: string;
  via?: ViaEncaminhamento;
  situacao?: SituacaoExibidaEncaminhamento[];
  prioridade?: PrioridadeRegulacao;
  /** ENVIADOS (padrão): os da unidade da sessão; RECEBIDOS: os internos marcados nas agendas da unidade da sessão. */
  lado?: 'ENVIADOS' | 'RECEBIDOS';
  pagina?: number;
  /** PAGINA_ENCAMINHAMENTOS: padrão 50, máximo 200 (sem o corte de 500 linhas). */
  porPagina?: number;
}

export interface ListaEncaminhamentos {
  itens: ItemEncaminhamento[];
  total: number;
  pagina: number;
  porPagina: number;
  porSituacao: Record<SituacaoExibidaEncaminhamento, number>;
}

/** POST /encaminhamentos/:id/agendar: o interno aguardando vaga, que faltou ou foi desmarcado (marca de novo). */
export interface AgendarEncaminhamento {
  vaga?: { agendaId: string; inicio: string } | null;
  /** Sem vaga escolhida: o próximo horário livre (sem nenhum, 422 SEM_VAGA_NO_DESTINO). */
  proximaVaga?: boolean;
}

/** POST /encaminhamentos/:id/acompanhamento (validarAcompanhamento): o externo. */
export type RegistrarAcompanhamento = EntradaAcompanhamento;

/** POST /encaminhamentos/:id/cancelar: o interno agendado desmarca o agendamento junto (canal ENCAMINHADO). */
export interface CancelarEncaminhamento {
  motivo: string;
}

// ─── Rotas, permissões e erros ────────────────────────────────────────────────

export type EtapaAtendimento = 'API-ATENDIMENTO' | 'API-FLUXOS';

export interface RotaAtendimento {
  metodo: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Caminho depois de /api. */
  caminho: string;
  /** Basta uma (RequirePermission). */
  permissoes: readonly Permission[];
  /** A rota aceita o papel ACADEMICO (@PermiteAcademico), só no atendimento que ele conduz. */
  academico: boolean;
  /** A etapa que implementa a rota (os arquivos de cada uma estão em docs/ATENDIMENTO.md). */
  etapa: EtapaAtendimento;
  /** Tipo do corpo (POST/PATCH) ou da query (GET), deste arquivo ou de ./atendimento. */
  entrada: string | null;
  /** Tipo da resposta; "PDF" é application/pdf. */
  resposta: string;
  /** 201 nas que criam; 200 nas outras. */
  status: 200 | 201;
  descricao: string;
}

const rota = (
  etapa: EtapaAtendimento,
  metodo: RotaAtendimento['metodo'],
  caminho: string,
  permissoes: readonly Permission[],
  entrada: string | null,
  resposta: string,
  status: 200 | 201,
  descricao: string,
  academico = false,
): RotaAtendimento => ({ etapa, metodo, caminho, permissoes, academico, entrada, resposta, status, descricao });

const A = 'API-ATENDIMENTO' as const;
const F = 'API-FLUXOS' as const;
const CLINICO: readonly Permission[] = ['prontuario.ler', 'prontuario.evoluir'];

/**
 * O catálogo das rotas novas: as duas etapas implementam exatamente estas (o teste de cada uma confere os
 * controladores). As rotas que já existem e mudam estão em ROTAS_ALTERADAS.
 */
export const ROTAS_ATENDIMENTO: readonly RotaAtendimento[] = [
  rota(A, 'GET', '/atendimento/lista', [...CLINICO, 'atendimento.gerar'], 'FiltroAtendimentos', 'ListaAtendimentos', 200, 'Atendimentos do dia, abertos e pendentes', true),
  rota(A, 'GET', '/atendimento/encounters/:id', CLINICO, null, 'PainelAtendimento', 200, 'Situação, realizado, acadêmico, agendamento e ações', true),
  rota(A, 'POST', '/atendimento/encounters/:id/cancelar', ['atendimento.cancelar'], 'CancelarAtendimento', 'ResultadoCancelamentoAtendimento', 200, 'Cancela o atendimento aberto por engano'),
  rota(A, 'POST', '/atendimento/agendamentos/:id/desfazer-chegada', ['atendimento.cancelar'], 'DesfazerChegada', 'ResultadoCancelamentoAtendimento', 200, 'Desfaz a chegada do agendamento'),
  rota(A, 'POST', '/atendimento/agendamentos/:id/chegada-tardia', ['atendimento.gerar', 'agenda.marcar'], 'ChegadaTardia', 'ResultadoChegadaTardia', 200, 'Desfaz a falta de hoje e registra a chegada'),
  rota(A, 'PATCH', '/atendimento/notes/:id/procedimentos', ['prontuario.evoluir'], 'AlterarProcedimentos', 'ProcedimentosDoRegistro', 200, 'Procedimentos do registro em rascunho', true),
  rota(A, 'POST', '/atendimento/procedimentos/critica', ['prontuario.evoluir', 'prontuario.validar'], 'PedidoCritica', 'RespostaCritica', 200, 'Crítica pré-glosa enquanto digita', true),
  rota(A, 'GET', '/atendimento/sigtap', ['prontuario.evoluir', 'prontuario.validar'], 'FiltroSigtap', 'RespostaSigtap', 200, 'Busca da SIGTAP por nome ou código', true),
  rota(A, 'GET', '/atendimento/cid', [...CLINICO, 'encaminhamento.registrar', 'faturamento.criticar'], 'FiltroCid', 'RespostaCid', 200, 'Busca da CID-10 por nome ou código', true),
  rota(A, 'GET', '/atendimento/cid/situacao', ['parametros.gerir'], null, 'SituacaoTabelaCid', 200, 'A tabela CID-10 carregada'),
  rota(A, 'POST', '/atendimento/cid/carga', ['parametros.gerir'], 'zip do DATASUS ou { fileBase64 }', 'ResultadoCargaCid', 200, 'Carga da CID-10 oficial do DATASUS'),
  rota(A, 'GET', '/atendimento/encounters/:id/documentos', [...CLINICO, 'fila.emitir'], null, 'DocumentosDoAtendimento', 200, 'Documentos que o atendimento imprime'),
  rota(
    A,
    'POST',
    '/atendimento/encounters/:id/documentos',
    ['prescricao.emitir', 'exame.solicitar', 'prontuario.encerrar', 'prontuario.evoluir', 'fila.emitir'],
    'PedidoDocumento',
    'PDF',
    200,
    'Receita, pedido de exames, atestado ou comprovante (PDF sem certificado)',
  ),
  rota(A, 'GET', '/atendimento/data-passada/agendamentos', ['atendimento.data_passada'], '{ pacienteId: string; data: string }', 'AgendamentoParaDataPassada[]', 200, 'Agendamentos da pessoa no dia passado'),
  rota(A, 'POST', '/atendimento/data-passada', ['atendimento.data_passada'], 'RegistrarDataPassada', 'PainelAtendimento', 201, 'Abre o atendimento de um dia que passou'),
  rota(A, 'GET', '/atendimento/preceptores', ['prontuario.evoluir', 'cadastros.profissionais'], '{ atendimentoId: string }', 'OpcoesDePreceptor', 200, 'Preceptores elegíveis e o sugerido', true),
  rota(A, 'POST', '/atendimento/encounters/:id/academico', ['prontuario.evoluir'], 'AssumirComoAcademico', 'PainelAtendimento', 200, 'O acadêmico assume o atendimento', true),
  rota(A, 'POST', '/atendimento/encounters/:id/preceptor', ['prontuario.evoluir', 'cadastros.profissionais'], 'TrocarPreceptor', 'PainelAtendimento', 200, 'Troca o preceptor', true),
  rota(A, 'POST', '/atendimento/notes/:id/enviar', ['prontuario.evoluir'], null, 'RegistroResumo', 200, 'O acadêmico envia o registro ao preceptor', true),
  rota(A, 'GET', '/atendimento/preceptoria/fila', ['prontuario.validar'], null, 'FilaPreceptoria', 200, 'Registros enviados ao preceptor da sessão'),
  rota(A, 'POST', '/atendimento/notes/:id/devolver', ['prontuario.validar'], 'DevolverRegistro', 'RegistroResumo', 200, 'Devolve ao acadêmico com comentário'),
  rota(A, 'POST', '/atendimento/notes/:id/validar', ['prontuario.validar'], 'ValidarRegistro', 'RegistroResumo', 200, 'Confere, edita e assina o registro do acadêmico'),
  rota(A, 'GET', '/atendimento/preceptoria/lotacoes', ['cadastros.profissionais'], null, 'LotacaoPreceptoria[]', 200, 'Lotações da unidade: preceptores e acadêmicos'),
  rota(A, 'PATCH', '/atendimento/preceptoria/lotacoes/:id', ['cadastros.profissionais'], 'AlterarPreceptoria', 'LotacaoPreceptoria', 200, 'Habilita preceptor e o preceptor padrão'),

  rota(F, 'GET', '/atendimento/dia', ['atendimento.gerar'], 'FiltroDia', 'DiaDeAtendimentos', 200, 'Os agendados do dia com a situação de cada um'),
  rota(F, 'POST', '/atendimento/dia/chegadas', ['atendimento.gerar'], 'ChegadaEmLote', 'ResultadoChegadaEmLote', 200, 'Chegada em lote (cada uma na sua transação)'),
  rota(F, 'GET', '/atendimento/dia/fechamento', ['atendimento.gerar'], '{ data?: string }', 'PreviaFechamento', 200, 'Prévia do fechamento do dia'),
  rota(F, 'POST', '/atendimento/dia/fechamento', ['atendimento.gerar'], 'FecharDia', 'ResultadoFechamento', 200, 'Lança as faltas e grava o fechamento (idempotente)'),
  rota(F, 'GET', '/encaminhamentos/destinos', ['encaminhamento.ler', 'encaminhamento.registrar', 'encaminhamento.destinos'], 'FiltroDestinos', 'DestinoDto[]', 200, 'Catálogo de destinos'),
  rota(F, 'POST', '/encaminhamentos/destinos', ['encaminhamento.destinos'], 'NovoDestino', 'DestinoDto', 201, 'Cadastra destino'),
  rota(F, 'PATCH', '/encaminhamentos/destinos/:id', ['encaminhamento.destinos'], 'AlterarDestino', 'DestinoDto', 200, 'Altera, desativa ou reativa destino'),
  rota(F, 'GET', '/encaminhamentos/destinos/:id/vagas', ['encaminhamento.registrar', 'agenda.marcar'], 'FiltroVagasDoDestino', 'VagasDoDestino', 200, 'Próximos horários livres do destino interno'),
  rota(F, 'GET', '/encaminhamentos', ['encaminhamento.ler', 'encaminhamento.registrar'], 'FiltroEncaminhamentos', 'ListaEncaminhamentos', 200, 'Lista e busca (paginada)'),
  rota(F, 'POST', '/encaminhamentos', ['encaminhamento.registrar'], 'NovoEncaminhamento', 'ResultadoEncaminhamento', 201, 'Encaminha: interno marca na agenda; externo sai com a guia'),
  rota(F, 'GET', '/encaminhamentos/:id', ['encaminhamento.ler', 'encaminhamento.registrar'], null, 'DetalheEncaminhamento', 200, 'O encaminhamento com o histórico'),
  rota(F, 'POST', '/encaminhamentos/:id/agendar', ['encaminhamento.registrar', 'agenda.marcar'], 'AgendarEncaminhamento', 'ResultadoEncaminhamento', 200, 'Marca o interno na agenda'),
  rota(F, 'POST', '/encaminhamentos/:id/acompanhamento', ['encaminhamento.acompanhar'], 'RegistrarAcompanhamento', 'DetalheEncaminhamento', 200, 'Marcação fora, realização, contrarreferência'),
  rota(F, 'POST', '/encaminhamentos/:id/cancelar', ['encaminhamento.registrar', 'encaminhamento.acompanhar'], 'CancelarEncaminhamento', 'DetalheEncaminhamento', 200, 'Cancela (o interno desmarca junto)'),
  rota(F, 'POST', '/encaminhamentos/:id/guia', ['encaminhamento.ler', 'encaminhamento.registrar'], null, 'PDF', 200, 'Guia de referência (PDF sem certificado)'),
];

/** As rotas que já existem e mudam nesta entrega (a etapa dona da mudança, as permissões novas e o que muda). */
export const ROTAS_ALTERADAS: readonly (Omit<RotaAtendimento, 'entrada' | 'resposta' | 'status'> & { mudanca: string })[] = [
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/agenda/agendamentos/:id/chegada',
    permissoes: ['agenda.marcar'],
    academico: false,
    descricao: 'Registra a chegada e abre o atendimento',
    mudanca: 'decidirChegada (o avulso de hoje é ligado; outro aberto recusa 409 ATENDIMENTO_ABERTO) e o tipo pela agenda (tipoDoAtendimentoDaAgenda)',
  },
  {
    etapa: A,
    metodo: 'GET',
    caminho: '/clinical/encounters/:id',
    permissoes: CLINICO,
    academico: true,
    descricao: 'O atendimento com os registros',
    mudanca:
      'na unidade da sessão (404 fora dela); aceita prontuario.evoluir (o acadêmico lê só o que conduz: o aguardando ele vê no painel, sem o conteúdo clínico); a pessoa só com os campos da tela (id, name, socialName, cpf, cns, birthDate, sex, age, allergies e as conditions ativas; para o acadêmico, cpf e cns null), não mais a ficha inteira; devolve code, realizedAt, academicId, cancelReason, lateEntryReason e, nos registros, academicId',
  },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/clinical/encounters/:id/start',
    permissoes: ['prontuario.evoluir'],
    academico: false,
    descricao: 'Assume o atendimento',
    mudanca:
      'recusa o acadêmico (usa /atendimento/encounters/:id/academico), o atendimento que um acadêmico conduz (409 ATENDIMENTO_COM_ACADEMICO: o preceptor muda pela troca) e o que não está aberto (422 ATENDIMENTO_ENCERRADO, também a evasão, que hoje reabria)',
  },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/clinical/encounters/:id/notes',
    permissoes: ['prontuario.evoluir'],
    academico: true,
    descricao: 'Novo registro',
    mudanca: 'só no atendimento aberto (422 ATENDIMENTO_ENCERRADO, também na evasão); o acadêmico só no que conduz; data.procedimentos validado (validarProcedimentos)',
  },
  {
    etapa: A,
    metodo: 'PATCH',
    caminho: '/clinical/notes/:id',
    permissoes: ['prontuario.evoluir'],
    academico: true,
    descricao: 'Altera o rascunho',
    mudanca: 'recusa o registro aguardando o preceptor (409 REGISTRO_COM_PRECEPTOR); o devolvido volta a ser editável, mesmo com o atendimento encerrado',
  },
  {
    etapa: A,
    metodo: 'DELETE',
    caminho: '/clinical/notes/:id',
    permissoes: ['prontuario.evoluir'],
    academico: true,
    descricao: 'Descarta o rascunho',
    mudanca: 'recusa o registro que já foi ao preceptor (409 REGISTRO_JA_ENVIADO)',
  },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/clinical/notes/:id/sign',
    permissoes: ['prontuario.evoluir'],
    academico: false,
    descricao: 'Assina o registro',
    mudanca: 'recusa o acadêmico (403 ACADEMICO_NAO_ASSINA); crítica que bloqueia (422 PROCEDIMENTO_BLOQUEADO); produção dos procedimentos (note_id, REGISTRO) e consultaAutomatica pelo CBO',
  },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/clinical/encounters/:id/close',
    permissoes: ['prontuario.encerrar', 'prontuario.encerrar_proprio', 'atendimento.gerar'],
    academico: true,
    descricao: 'Encerra o atendimento',
    mudanca:
      'conferirEncerramento (o registro enviado ao preceptor não impede), quem encerra (acoesDoAtendimento), desfechoPermitido, ended_by; recusa o cancelado e a evasão; o CID principal só de quem o informa (podeInformarCidPrincipal; os outros, 403 PROIBIDO antes de gravar), conferido e sem ponto',
  },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/clinical/encounters/:id/certificate',
    permissoes: ['prontuario.encerrar'],
    academico: false,
    descricao: 'Emite o atestado',
    mudanca: 'só podeEmitirAtestado (médico e multiprofissional); o PDF sai por POST /atendimento/encounters/:id/documentos',
  },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/clinical/encounters/:id/prescriptions',
    permissoes: ['prescricao.emitir'],
    academico: false,
    descricao: 'Prescreve',
    mudanca:
      'na unidade da sessão; trava o atendimento (FOR NO KEY UPDATE) e relê: só no aberto (422 ATENDIMENTO_ENCERRADO; hoje a evasão aceita), para a prescrição não entrar no atendimento que o cancelamento está cancelando',
  },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/clinical/encounters/:id/exams',
    permissoes: ['exame.solicitar'],
    academico: false,
    descricao: 'Pede exames',
    mudanca: 'na unidade da sessão; trava o atendimento (FOR NO KEY UPDATE) e relê: só no aberto (422 ATENDIMENTO_ENCERRADO; hoje o pedido entra até no encerrado e no cancelado)',
  },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/clinical/encounters/:id/protocol-exams',
    permissoes: ['exame.solicitar'],
    academico: false,
    descricao: 'Pede os exames do protocolo',
    mudanca: 'as mesmas de POST /clinical/encounters/:id/exams (chama o mesmo pedido)',
  },
  { etapa: A, metodo: 'GET', caminho: '/pops', permissoes: ['pop.consultar'], academico: true, descricao: 'POPs', mudanca: 'aceita o acadêmico (@PermiteAcademico)' },
  { etapa: A, metodo: 'GET', caminho: '/pops/:id', permissoes: ['pop.consultar'], academico: true, descricao: 'Um POP', mudanca: 'aceita o acadêmico (@PermiteAcademico)' },
  {
    etapa: A,
    metodo: 'POST',
    caminho: '/reception/check-in',
    permissoes: ['fila.emitir'],
    academico: false,
    descricao: 'Acolhimento: abre o atendimento',
    mudanca:
      'trava a pessoa antes de conferir os abertos; com agendamento, decide a chegada (decidirChegada: liga o avulso de hoje ou recusa 409 ATENDIMENTO_ABERTO); sem agendamento, o aberto na unidade recusa (409 ATENDIMENTO_ABERTO), conferido depois da trava',
  },
  {
    etapa: F,
    metodo: 'POST',
    caminho: '/patients/:id/merge',
    permissoes: ['paciente.unificar'],
    academico: false,
    descricao: 'Unifica o cadastro duplicado',
    mudanca: 'leva os encaminhamentos (referrals) do duplicado para o cadastro que fica (moved.referrals)',
  },
];

/**
 * As rotas da sessão (@Authenticated, sem permissão) que aceitam o acadêmico (@PermiteAcademico): as que o shell, Minha
 * conta e Validar documento (no menu de todos) chamam. A validação do PDF só confere a assinatura de um documento que a
 * pessoa já tem. As outras rotas da sessão (o certificado digital e a assinatura com ele) o recusam, como toda rota sem
 * o decorador; Minha conta não mostra o certificado ao acadêmico.
 */
export const ROTAS_DA_SESSAO_DO_ACADEMICO: readonly { metodo: 'GET' | 'POST'; caminho: string }[] = [
  { metodo: 'GET', caminho: '/auth/me' },
  { metodo: 'POST', caminho: '/auth/password' },
  { metodo: 'POST', caminho: '/auth/mfa/setup' },
  { metodo: 'POST', caminho: '/auth/mfa/enable' },
  { metodo: 'GET', caminho: '/directory' },
  { metodo: 'GET', caminho: '/accessibility/config' },
  { metodo: 'POST', caminho: '/signatures/validate' },
];

/** Erros próprios desta entrega (além de VALIDACAO 400, NAO_ENCONTRADO 404, PROIBIDO 403 e OPERACAO_SIMULTANEA 409). */
export const ERROS_ATENDIMENTO = {
  ATENDIMENTO_ABERTO: { status: 409, mensagem: 'A pessoa já tem atendimento aberto nesta unidade: encerre, cancele ou marque a evasão antes' },
  ATENDIMENTO_ENCERRADO: { status: 422, mensagem: 'Atendimento encerrado, cancelado ou com evasão' },
  ...Object.fromEntries(Object.entries(RECUSAS_ENCERRAMENTO).map(([codigo, mensagem]) => [codigo, { status: 422, mensagem }])),
  ...Object.fromEntries(Object.entries(RECUSAS_CANCELAMENTO).map(([codigo, mensagem]) => [`CANCELAMENTO_${codigo}`, { status: 422, mensagem }])),
  DESFECHO_NAO_PERMITIDO: { status: 403, mensagem: 'Internação, transferência e óbito são desfechos do médico ou da equipe multiprofissional' },
  ACADEMICO_NAO_ASSINA: { status: 403, mensagem: 'O registro do acadêmico vai ao preceptor, que confere e assina' },
  ACADEMICO_FORA_DO_ATENDIMENTO: { status: 403, mensagem: 'O acadêmico só vê e registra no atendimento que conduz' },
  ATENDIMENTO_COM_ACADEMICO: { status: 409, mensagem: 'Um acadêmico já conduz este atendimento (o preceptor muda pela troca de preceptor)' },
  PRECEPTOR_INELEGIVEL: { status: 422, mensagem: 'Escolha um preceptor habilitado da mesma profissão, lotado nesta unidade' },
  REGISTRO_COM_PRECEPTOR: { status: 409, mensagem: 'O registro está com o preceptor: espere a devolução para alterar' },
  REGISTRO_NAO_ENVIADO: { status: 409, mensagem: 'O registro não está aguardando o preceptor' },
  REGISTRO_JA_ENVIADO: { status: 409, mensagem: 'O registro enviado ao preceptor não se apaga' },
  PROCEDIMENTO_BLOQUEADO: { status: 422, mensagem: 'Há procedimento que não está na SIGTAP ou não é de BPA: corrija antes de assinar' },
  PRAZO_DATA_PASSADA: { status: 422, mensagem: `Registro com data passada só até ${DIAS_DATA_PASSADA} dias atrás` },
  AGENDAMENTO_INELEGIVEL: { status: 409, mensagem: 'Este agendamento já tem atendimento, foi remarcado ou cancelado' },
  DOCUMENTO_INDISPONIVEL: { status: 422, mensagem: 'Este documento não existe neste atendimento ou não é seu de imprimir' },
  TABELA_CID_VAZIA: { status: 422, mensagem: 'A tabela CID-10 não foi carregada: peça à gestão a carga do arquivo do DATASUS' },
  CARGA_CID_INVALIDA: { status: 422, mensagem: 'O arquivo não é a CID-10 do DATASUS (CID10CSV: categorias e subcategorias)' },
  LOTE_GRANDE: { status: 422, mensagem: `Até ${LIMITE_CHEGADAS_POR_LOTE} chegadas por vez` },
  DIA_FUTURO: { status: 422, mensagem: 'O dia ainda não chegou' },
  FECHAMENTO_FORA_DO_PRAZO: { status: 422, mensagem: `O dia só se fecha até ${DIAS_PARA_DESFAZER_FALTA} dias depois` },
  CHEGADA_TARDIA_NAO_PERMITIDA: { status: 422, mensagem: 'A chegada tardia vale só no dia e para a falta sem atendimento nem remarcação' },
  DESTINO_DUPLICADO: { status: 409, mensagem: 'Já existe destino com este código' },
  DESTINO_INATIVO: { status: 422, mensagem: 'Destino desativado no catálogo' },
  DESTINO_SEM_AGENDA: { status: 422, mensagem: 'Nenhuma agenda ativa atende este destino (CBO e tipo de vaga): marque pela agenda ou deixe aguardando vaga' },
  SEM_VAGA_NO_DESTINO: { status: 422, mensagem: 'Sem horário livre nas agendas do destino' },
  ENCAMINHAMENTO_SITUACAO: { status: 409, mensagem: 'A situação do encaminhamento não permite esta ação' },
  ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO: { status: 422, mensagem: 'Encaminhe no atendimento aberto' },
  PERIODO_LONGO: { status: 422, mensagem: `Período de até ${PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS} dias` },
} as Record<CodigoErroAtendimento, { status: 403 | 409 | 422; mensagem: string }>;

export type CodigoErroAtendimento =
  | 'ATENDIMENTO_ABERTO'
  | 'ATENDIMENTO_ENCERRADO'
  | keyof typeof RECUSAS_ENCERRAMENTO
  | `CANCELAMENTO_${keyof typeof RECUSAS_CANCELAMENTO}`
  | 'DESFECHO_NAO_PERMITIDO'
  | 'ACADEMICO_NAO_ASSINA'
  | 'ACADEMICO_FORA_DO_ATENDIMENTO'
  | 'ATENDIMENTO_COM_ACADEMICO'
  | 'PRECEPTOR_INELEGIVEL'
  | 'REGISTRO_COM_PRECEPTOR'
  | 'REGISTRO_NAO_ENVIADO'
  | 'REGISTRO_JA_ENVIADO'
  | 'PROCEDIMENTO_BLOQUEADO'
  | 'PRAZO_DATA_PASSADA'
  | 'AGENDAMENTO_INELEGIVEL'
  | 'DOCUMENTO_INDISPONIVEL'
  | 'TABELA_CID_VAZIA'
  | 'CARGA_CID_INVALIDA'
  | 'LOTE_GRANDE'
  | 'DIA_FUTURO'
  | 'FECHAMENTO_FORA_DO_PRAZO'
  | 'CHEGADA_TARDIA_NAO_PERMITIDA'
  | 'DESTINO_DUPLICADO'
  | 'DESTINO_INATIVO'
  | 'DESTINO_SEM_AGENDA'
  | 'SEM_VAGA_NO_DESTINO'
  | 'ENCAMINHAMENTO_SITUACAO'
  | 'ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO'
  | 'PERIODO_LONGO';

/** O código do erro do cancelamento a partir da recusa (CANCELAMENTO_PRAZO, CANCELAMENTO_PRESCRICAO...). */
export function codigoDoCancelamento(recusa: keyof typeof RECUSAS_CANCELAMENTO): CodigoErroAtendimento {
  return `CANCELAMENTO_${recusa}`;
}

/** As ações de auditoria desta entrega (a trilha encadeada: payload só com ids, datas, códigos e contagens). */
export const AUDITORIA_ATENDIMENTO = {
  'atendimento.cancelar': 'Atendimento cancelado (aberto por engano)',
  'agenda.chegada_desfeita': 'Chegada desfeita',
  'atendimento.data_passada': 'Atendimento registrado com data passada',
  'atendimento.academico': 'Acadêmico assumiu o atendimento',
  'atendimento.preceptor': 'Preceptor trocado',
  'prontuario.enviar': 'Registro enviado ao preceptor',
  'prontuario.devolver': 'Registro devolvido ao acadêmico',
  'prontuario.validar': 'Registro validado e assinado pelo preceptor',
  'prontuario.procedimentos': 'Procedimentos do registro alterados',
  'documento.imprimir': 'Documento impresso',
  'cid10.carregar': 'Tabela CID-10 carregada',
  'preceptoria.alterar': 'Lotação de preceptoria alterada',
  'atendimento.chegada_lote': 'Chegada em lote',
  'atendimento.fechar_dia': 'Fechamento do dia',
  'encaminhamento.destino': 'Destino de encaminhamento cadastrado ou alterado',
  'encaminhamento.criar': 'Encaminhamento',
  'encaminhamento.agendar': 'Encaminhamento interno marcado',
  'encaminhamento.acompanhar': 'Acompanhamento do encaminhamento externo',
  'encaminhamento.cancelar': 'Encaminhamento cancelado',
  'encaminhamento.guia': 'Guia de referência impressa',
  'encaminhamento.visualizar': 'Encaminhamento aberto (o detalhe, com o motivo e o CID)',
} as const;
export type AcaoAuditoriaAtendimento = keyof typeof AUDITORIA_ATENDIMENTO;
