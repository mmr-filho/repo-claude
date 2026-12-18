/**
 * Contrato da API da agenda (Fase 1, entrega 2): as rotas em /api/agenda, os corpos, as respostas e os códigos de erro.
 * O desenho completo (modelo, regras, telas e decisões) está em docs/AGENDA.md; as regras puras, em ./agenda.
 *
 * Convenções: datas civis "AAAA-MM-DD" no fuso da instituição; instantes em ISO 8601 (UTC, como o JSON os grava);
 * horários "HH:MM". Toda rota de /agenda age na unidade da sessão: a agenda, o agendamento, o bloqueio e o feriado de
 * outra unidade respondem 404 NAO_ENCONTRADO. A regulação segue a regra dela: as rotas /regulacao/solicitacoes/:id/...
 * agem na unidade executante da solicitação, para a regulação (regulacao.regular) ou para a própria executante. Os erros
 * de formato e os da grade respondem 400 VALIDACAO com `details: { path, message }[]` (o caminho do campo no corpo).
 *
 * Dados pessoais (LGPD): as listas trazem a pessoa sem CPF nem telefones (PacienteRef); o detalhe do agendamento traz os
 * telefones (PacienteDetalhe); o comprovante, o nome, o CNS, o nascimento e o prontuário; o histórico (`dados`) e a
 * trilha de auditoria guardam ids, datas e posições, nunca nome, CPF, CNS ou telefone.
 */
import type {
  AbrangenciaFeriado,
  AbrangenciaFeriadoCadastrado,
  AcoesDoAgendamento,
  CanalAgendamento,
  CanalDaEquipe,
  DiaDaPrevia,
  EntradaGrade,
  ErroDeCampo,
  EscopoBloqueio,
  EventoAgendamento,
  ModoAgenda,
  MotivoAfetado,
  MotivoFechamento,
  RecusaEncaixe,
  RecusaMarcacao,
  SituacaoAgenda,
  SituacaoAgendamento,
  SituacaoVaga,
  TipoAusencia,
  TipoBloqueio,
  TipoFeriado,
  TurnoDaGrade,
} from './agenda';
import { DIAS_PARA_DESFAZER_FALTA, RECUSAS_ENCAIXE, RECUSAS_MARCACAO } from './agenda';
import type { UnitType } from './clinical';
import type { Permission } from './roles';

// ─── Referências ──────────────────────────────────────────────────────────────

export interface UnidadeAgendaRef {
  id: string;
  cnes: string;
  nome: string;
  /** Unidade externa: só solicitante (sem agenda, lotação nem produção). */
  externa: boolean;
}

export interface ProfissionalRef {
  id: string;
  /** Nome social, se houver, senão o civil. */
  nome: string;
  /** Usuário ativo com lotação ativa na unidade da agenda (inativo: a agenda não oferece vagas). */
  ativo: boolean;
}

export interface UsuarioRef {
  id: string;
  nome: string;
}

/**
 * A pessoa nas listas (vagas do dia, lista de agendamentos, afetados, lista de espera): o necessário para reconhecê-la,
 * sem CPF nem telefones (LGPD: o mínimo para a finalidade). A busca por CPF continua (FiltroAgendamentos.texto), sem
 * devolver o número; os telefones vêm no detalhe do agendamento (PacienteDetalhe) e na lista de quem avisar (Aviso).
 */
export interface PacienteRef {
  id: string;
  /** Nome social, se houver, senão o civil (a regra de patientSummary). */
  nome: string;
  cns: string | null;
  nascimento: string;
  idade: number;
  sexo: string;
  /** Data do óbito: a pessoa falecida não é marcada (422 PACIENTE_FALECIDO). */
  falecidoEm: string | null;
  codigoLegado: string | null;
  /** Número do prontuário na unidade da agenda (patient_records; o mais antigo), ou null. */
  prontuario: string | null;
}

/** A pessoa no detalhe do agendamento: com o nome civil e os telefones (para confirmar por telefone e avisar). */
export interface PacienteDetalhe extends PacienteRef {
  nomeCivil: string;
  /** Celular, fixo e de recado, sem repetir (telefonesParaAvisar). */
  telefones: string[];
}

export interface AgendaRef {
  id: string;
  codigo: number;
  nome: string;
}

// ─── Agendas, versões da grade e prévia (etapa AGENDAS) ───────────────────────

export interface VigenciaRef {
  versaoId: string;
  numero: number;
  de: string;
  ate: string | null;
  /** Os modos dos turnos da versão (modosDaGrade): um, ou os dois na agenda mista. */
  modos: ModoAgenda[];
}

export interface ResumoAgenda extends AgendaRef {
  unidade: UnidadeAgendaRef;
  profissional: ProfissionalRef;
  cbo: string;
  /** Nome da ocupação do CBO (cboLabel), ou null. */
  ocupacao: string | null;
  situacao: SituacaoAgenda;
  /** A versão em vigor hoje (null: fora da vigência). */
  vigente: VigenciaRef | null;
  /** A próxima versão gravada, que começa depois de hoje. */
  proxima: VigenciaRef | null;
  /** Vagas por semana pela versão em vigor (soma de vagasDoTurno). */
  vagasPorSemana: number;
  horizonteDias: number;
  /** Encaixes por dia; null = sem limite. */
  encaixesPorDia: number | null;
  /** Falso quando encerrada, sem versão em vigor nem futura ou com o profissional inativo: não oferece vagas. */
  ofereceVagas: boolean;
  motivoSemVagas: string | null;
  codigoLegado: string | null;
}

/** Turno gravado (schedule_rules): o turno da grade com o id e as vagas (vagasDoTurno). */
export interface TurnoDto extends TurnoDaGrade {
  id: string;
  vagas: number;
}

export interface VersaoDetalhe {
  id: string;
  numero: number;
  vigenciaDe: string;
  vigenciaAte: string | null;
  /** Os modos dos turnos (modosDaGrade). */
  modos: ModoAgenda[];
  motivo: string | null;
  criadaPor: UsuarioRef | null;
  criadaEm: string;
  descartadaEm: string | null;
  descartadaPor: UsuarioRef | null;
  turnos: TurnoDto[];
  vagasPorSemana: number;
}

export interface DetalheAgenda extends ResumoAgenda {
  orientacoes: string | null;
  criadaPor: UsuarioRef | null;
  criadaEm: string;
  encerramento: { em: string; por: UsuarioRef | null; motivo: string } | null;
  /** Todas as versões, da mais nova para a mais antiga (as descartadas também, marcadas). */
  versoes: VersaoDetalhe[];
}

/** GET /agenda/agendas (query). */
export interface FiltroAgendas {
  /** Padrão ATIVA; TODAS inclui as encerradas. */
  situacao?: SituacaoAgenda | 'TODAS';
  profissionalId?: string;
  cbo?: string;
  /** Nome da agenda, código ou nome do profissional. */
  texto?: string;
}

/** POST /agenda/agendas: a agenda nova na unidade da sessão, com a versão 1 da grade. */
export interface NovaAgenda {
  profissionalId: string;
  cbo: string;
  /** Padrão: "<ocupação> - <profissional>". */
  nome?: string | null;
  /** Padrão HORIZONTE_PADRAO_DIAS (90); de 1 a 366. */
  horizonteDias?: number;
  encaixesPorDia?: number | null;
  orientacoes?: string | null;
  grade: EntradaGrade;
}

/** PATCH /agenda/agendas/:id: o que muda sem versão nova (a grade muda por POST .../versoes). */
export interface AlterarAgenda {
  nome?: string;
  horizonteDias?: number;
  encaixesPorDia?: number | null;
  orientacoes?: string | null;
}

/** POST /agenda/agendas/:id/versoes: a grade nova a partir de vigenciaDe (hoje ou depois), com o motivo. */
export interface NovaVersao extends EntradaGrade {
  motivo: string;
}

export interface ResultadoNovaVersao {
  agenda: DetalheAgenda;
  versao: VersaoDetalhe;
  /** Versões que passaram a terminar na véspera da nova. */
  encerradas: { numero: number; vigenciaAte: string }[];
  /** Números das versões descartadas (ainda não tinham começado). */
  descartadas: number[];
  /** A cópia da grade anterior depois do fim da nova (planejarNovaVersao). */
  continuacao: { numero: number; vigenciaDe: string; vigenciaAte: string | null } | null;
  /** Agendados de hoje em diante que a grade nova deixa fora (para remanejar ou cancelar). */
  afetados: AgendamentoAfetado[];
  avisos: ErroDeCampo[];
}

/**
 * POST /agenda/agendas/:id/encerrar: a grade termina na véspera de `aPartirDe` (padrão hoje; planejarNovaVersao sem a
 * versão nova: a que está em vigor termina, as que começariam depois são descartadas). Com `aPartirDe` hoje, a agenda
 * fica encerrada (situação ENCERRADA, não marca mais); com data futura, continua ativa e oferece vagas até a véspera.
 * Os agendados a partir da data ficam afetados (para remanejar ou cancelar).
 */
export interface EncerrarAgenda {
  motivo: string;
  aPartirDe?: string | null;
}

export interface ResultadoEncerramento {
  agenda: DetalheAgenda;
  encerradas: { numero: number; vigenciaAte: string }[];
  descartadas: number[];
  afetados: AgendamentoAfetado[];
}

/** POST /agenda/agendas/:id/reabrir: volta a ATIVA sem grade; as vagas voltam com uma versão nova (POST .../versoes). */
export interface ReabrirAgenda {
  motivo: string;
}

/** POST /agenda/agendas/:id/copiar: agenda nova (outro profissional ou CBO) com a grade da versão em vigor (ou da próxima). */
export interface CopiarAgenda {
  profissionalId: string;
  cbo?: string;
  nome?: string | null;
  vigenciaDe: string;
  vigenciaAte?: string | null;
}

/** POST /agenda/previa: as vagas que a grade daria no período, sem gravar (máximo LIMITES_GRADE.previaMaxDias dias). */
export interface PedidoPrevia {
  /** A agenda que vai receber a grade: entram os fechamentos dela e a lista dos agendados afetados. */
  agendaId?: string | null;
  /** Sem agenda: o profissional, para as ausências dele. */
  profissionalId?: string | null;
  grade: EntradaGrade;
  de: string;
  ate: string;
}

export interface RespostaPrevia {
  dias: DiaDaPrevia[];
  totais: { dias: number; diasComVagas: number; capacidade: number; bloqueadas: number; oferecidas: number };
  /** Erros da grade (validarGrade): a prévia responde 200 com eles, para a tela marcar os campos. */
  erros: ErroDeCampo[];
  avisos: ErroDeCampo[];
  afetados: AgendamentoAfetado[];
}

// ─── Vagas ────────────────────────────────────────────────────────────────────

export interface FechamentoDto {
  motivo: MotivoFechamento;
  descricao: string;
}

export interface VagaDto {
  inicio: string;
  fim: string;
  /** "07:20" ou "Ficha 5" (rotuloDaVaga). */
  rotulo: string;
  ficha: number | null;
  /** Janela do turno ("07:00–11:00"). */
  turno: string;
  capacidade: number;
  ocupadas: number;
  livres: number;
  situacao: SituacaoVaga;
  fechamento: FechamentoDto | null;
  /** Quem ocupa a vaga, pela posição. */
  agendamentos: ItemAgendamento[];
}

export interface UsoDoTurnoDto {
  janela: string;
  vagas: number;
  oferecidas: number;
  ocupadas: number;
  porTipo: { tipo: string; rotulo: string; cota: number | null; usadas: number; restantes: number | null }[];
  porSolicitante: { unidade: UnidadeAgendaRef; reservadas: number; usadas: number }[];
  abertas: { vagas: number; usadas: number };
  encaixes: number;
}

/** GET /agenda/agendas/:id/vagas?data=AAAA-MM-DD (padrão hoje). */
export interface VagasDoDia {
  agenda: ResumoAgenda;
  data: string;
  versao: number | null;
  /** Os modos dos turnos do dia (vazio sem turno no dia). */
  modos: ModoAgenda[];
  /**
   * Os totais da linha do dia (schedule_days): capacity, blocked, offered; `ocupadas` (os que ocupam vaga, sem os
   * encaixes) e `restantes` (oferecidas − ocupadas, nunca abaixo de 0: o excesso são agendados num fechamento ou fora da
   * grade, que aparecem nos afetados) contadas agora.
   */
  capacidade: number;
  bloqueadas: number;
  oferecidas: number;
  ocupadas: number;
  restantes: number;
  fechadoPor: FechamentoDto | null;
  feriados: { nome: string; tipo: TipoFeriado; fecha: boolean }[];
  turnos: UsoDoTurnoDto[];
  vagas: VagaDto[];
  encaixes: ItemAgendamento[];
  /** Agendamentos que ocupam e não caem em nenhuma vaga da grade do dia (grade mudou depois da marcação). */
  foraDaGrade: ItemAgendamento[];
  /** A data está dentro do horizonte, a agenda oferece vagas e o dia não passou. */
  podeMarcar: boolean;
}

/** GET /agenda/agendas/:id/dias?de=&ate= (máximo 62 dias): o calendário da agenda. */
export interface DiasDaAgenda {
  agenda: ResumoAgenda;
  dias: {
    data: string;
    diaSemana: number;
    oferecidas: number;
    ocupadas: number;
    livres: number;
    encaixes: number;
    fechadoPor: FechamentoDto | null;
    feriados: { nome: string; tipo: TipoFeriado; fecha: boolean }[];
  }[];
}

/** GET /agenda/vagas-livres (query): o "próximo horário livre" em uma agenda ou em todas as do CBO na unidade. */
export interface FiltroVagasLivres {
  agendaId?: string;
  cbo?: string;
  profissionalId?: string;
  tipo: string;
  /** Padrão: a unidade da sessão. */
  solicitanteId?: string;
  /** Exclui os dias em que o paciente já tem horário na agenda. */
  pacienteId?: string;
  /** Padrão: agora. */
  aPartirDe?: string;
  /** Padrão 10, máximo 50. */
  limite?: number;
}

/**
 * Uma vaga livre. Na ordem de chegada, uma por turno e dia: a menor ficha livre, a que a marcação leva (listar as fichas
 * uma a uma só repetiria o mesmo turno). Para a pessoa, o horário é `horarioParaPaciente` ("07:00, ficha 5").
 */
export interface VagaLivre {
  agenda: AgendaRef & { profissional: ProfissionalRef; cbo: string };
  data: string;
  inicio: string;
  rotulo: string;
  ficha: number | null;
  posicao: number;
}

// ─── Tipos de vaga e unidades solicitantes ────────────────────────────────────

export interface TipoVagaDto {
  codigo: string;
  rotulo: string;
  ativo: boolean;
  /** PRIMEIRA_CONSULTA e RETORNO: não se desativam. */
  sistema: boolean;
  ordem: number;
}

/** POST /agenda/tipos-vaga. Sem código, ele vem do rótulo (codigoTipoVaga). */
export interface NovoTipoVaga {
  rotulo: string;
  codigo?: string;
  ordem?: number;
}

/** PATCH /agenda/tipos-vaga/:codigo. Desativar o tipo usado por versão em vigor ou futura: 409 TIPO_VAGA_EM_USO. */
export interface AlterarTipoVaga {
  rotulo?: string;
  ativo?: boolean;
  ordem?: number;
}

export interface UnidadeSolicitanteDto extends UnidadeAgendaRef {
  tipo: UnitType;
  /** CNES provisório "X000001" (a unidade externa sem número conhecido). */
  cnesProvisorio: boolean;
  ativa: boolean;
  codigoLegado: string | null;
}

/** POST /agenda/unidades-solicitantes: a unidade externa (só solicitante). */
export interface NovaUnidadeSolicitante {
  nome: string;
  /** CNES com 7 dígitos válido; sem ele, a API dá um provisório (cnesProvisorio). */
  cnes?: string | null;
  /** Padrão UBS. */
  tipo?: UnitType;
  /** Padrão: o município da instituição. */
  ibgeCode?: string;
}

/** PATCH /agenda/unidades-solicitantes/:id (só a externa; a própria se altera na Administração). */
export interface AlterarUnidadeSolicitante {
  nome?: string;
  /** Troca o provisório pelo CNES de verdade. */
  cnes?: string;
  tipo?: UnitType;
  ativa?: boolean;
}

// ─── Feriados ─────────────────────────────────────────────────────────────────

export interface FeriadoDto {
  /** null nos nacionais (calculados). */
  id: string | null;
  data: string;
  nome: string;
  abrangencia: AbrangenciaFeriado;
  tipo: TipoFeriado;
  fecha: boolean;
  /** null: todas as unidades. */
  unidade: UnidadeAgendaRef | null;
  recorrente: boolean;
  criadoPor: UsuarioRef | null;
  criadoEm: string | null;
}

/** GET /agenda/feriados?ano=AAAA (padrão o ano corrente). */
export interface FeriadosDoAno {
  ano: number;
  /** Nacionais fixos e móveis (feriadosNacionais): sempre fecham. */
  nacionais: FeriadoDto[];
  /** Pontos facultativos nacionais (Carnaval, Cinzas, Corpus Christi): só sugestão; fecham se cadastrados com fecha. */
  sugestoes: (FeriadoDto & { cadastrado: boolean })[];
  /** Os cadastrados que valem no ano (os recorrentes de anos anteriores entram com a data do ano). */
  cadastrados: FeriadoDto[];
}

/** POST /agenda/feriados. */
export interface NovoFeriado {
  data: string;
  nome: string;
  abrangencia: AbrangenciaFeriadoCadastrado;
  tipo: TipoFeriado;
  /** O feriado sempre fecha; o ponto facultativo fecha se true (padrão true). */
  fecha?: boolean;
  /** null (padrão): todas as unidades; senão, só a unidade da sessão. */
  unidadeId?: string | null;
  recorrente?: boolean;
}

/** PATCH /agenda/feriados/:id (a data e a unidade não mudam: remova e cadastre outro). */
export interface AlterarFeriado {
  nome?: string;
  tipo?: TipoFeriado;
  fecha?: boolean;
  recorrente?: boolean;
}

/** POST /agenda/feriados/:id/remover. */
export interface RemoverFeriado {
  motivo: string;
}

export interface ResultadoFeriado {
  feriado: FeriadoDto;
  /** Agendados de hoje em diante que o feriado fecha. */
  afetados: AgendamentoAfetado[];
  diasRecalculados: number;
}

// ─── Bloqueios e ausências ────────────────────────────────────────────────────

export interface BloqueioDto {
  id: string;
  escopo: EscopoBloqueio;
  tipo: TipoBloqueio;
  agenda: AgendaRef | null;
  profissional: ProfissionalRef | null;
  unidade: UnidadeAgendaRef;
  diaInteiro: boolean;
  /** Primeiro e último dia (datas civis). */
  de: string;
  ate: string;
  /** Sem dia inteiro: a hora do começo no primeiro dia e a do fim no último (um período contínuo). */
  horaInicio: string | null;
  horaFim: string | null;
  inicio: string;
  fim: string;
  motivo: string;
  situacao: 'VIGENTE' | 'DESFEITO';
  criadoPor: UsuarioRef | null;
  criadoEm: string;
  alteradoPor: UsuarioRef | null;
  alteradoEm: string | null;
  desfeitoPor: UsuarioRef | null;
  desfeitoEm: string | null;
  motivoDesfazer: string | null;
}

/** GET /agenda/bloqueios (query). Padrão: os vigentes que terminam de hoje em diante. */
export interface FiltroBloqueios {
  de?: string;
  ate?: string;
  agendaId?: string;
  profissionalId?: string;
  escopo?: EscopoBloqueio;
  incluirDesfeitos?: boolean;
}

/**
 * POST /agenda/bloqueios. AGENDA: agendaId; PROFISSIONAL: profissionalId e um tipo de ausência; UNIDADE: a da sessão.
 * O período começa hoje ou depois (422 DIA_PASSADO): o passado da agenda não muda.
 */
export interface NovoBloqueio {
  escopo: EscopoBloqueio;
  /** BLOQUEIO nos escopos AGENDA e UNIDADE; um de TIPOS_AUSENCIA no PROFISSIONAL. */
  tipo?: TipoBloqueio;
  agendaId?: string | null;
  profissionalId?: string | null;
  diaInteiro: boolean;
  de: string;
  ate: string;
  horaInicio?: string | null;
  horaFim?: string | null;
  motivo: string;
}

/**
 * PATCH /agenda/bloqueios/:id: muda o período, o tipo de ausência ou o motivo (o escopo e o alvo não mudam). O que já
 * começou só muda o fim (não para antes de hoje) e o motivo; o que já acabou não muda (422 BLOQUEIO_PASSADO).
 */
export interface AlterarBloqueio {
  tipo?: TipoBloqueio;
  diaInteiro?: boolean;
  de?: string;
  ate?: string;
  horaInicio?: string | null;
  horaFim?: string | null;
  motivo?: string;
}

/**
 * POST /agenda/bloqueios/:id/desfazer. O que já acabou não se desfaz (422 BLOQUEIO_PASSADO); o que já começou, desfeito,
 * reabre só os dias de hoje em diante (as linhas dos dias que passaram ficam como estavam).
 */
export interface DesfazerBloqueio {
  motivo: string;
}

export interface ResultadoBloqueio {
  bloqueio: BloqueioDto;
  /** Agendados de hoje em diante que o bloqueio (como ficou) fecha. */
  afetados: AgendamentoAfetado[];
  diasRecalculados: number;
}

export interface EventoDoBloqueio {
  tipo: 'CRIADO' | 'ALTERADO' | 'DESFEITO';
  em: string;
  usuario: UsuarioRef | null;
  /** CRIADO: o bloqueio; ALTERADO: { antes, depois }; DESFEITO: { motivo }. */
  dados: Record<string, unknown>;
}

// ─── Agendados afetados ───────────────────────────────────────────────────────

export interface AgendamentoAfetado {
  agendamento: ItemAgendamento;
  motivo: MotivoAfetado;
  descricao: string;
}

/** GET /agenda/afetados (query): padrão de hoje até o fim do horizonte, todas as agendas da unidade. */
export interface FiltroAfetados {
  agendaId?: string;
  profissionalId?: string;
  de?: string;
  ate?: string;
}

export interface ListaAfetados {
  afetados: AgendamentoAfetado[];
  total: number;
}

// ─── Agendamentos (etapa AGENDAMENTOS) ────────────────────────────────────────

export interface ItemAgendamento {
  id: string;
  codigo: number;
  data: string;
  inicio: string;
  fim: string;
  rotulo: string;
  posicao: number | null;
  ficha: number | null;
  agenda: AgendaRef;
  profissional: ProfissionalRef;
  cbo: string;
  unidade: UnidadeAgendaRef;
  solicitante: UnidadeAgendaRef;
  paciente: PacienteRef;
  tipo: { codigo: string; rotulo: string };
  situacao: SituacaoAgendamento;
  canal: CanalAgendamento;
  encaixe: boolean;
  confirmadoEm: string | null;
  canalConfirmacao: CanalAgendamento | null;
  chegadaEm: string | null;
  /** O atendimento aberto pela chegada (encounters.appointment_id, único). */
  atendimentoId: string | null;
  remarcadoDeId: string | null;
  /** O agendamento novo da remarcação (o mais recente ligado a este), ou null. */
  remarcadoParaId: string | null;
  observacao: string | null;
  /**
   * acoesDoAgendamento (com a ficha, o fim do turno dela, o atendimento, a remarcação ativa e, no da regulação, se a
   * solicitação ainda o acompanha), com a permissão da sessão aplicada (sem agenda.marcar, tudo falso).
   */
  acoes: AcoesDoAgendamento;
}

export interface EventoDoAgendamento {
  id: string;
  tipo: EventoAgendamento;
  rotulo: string;
  em: string;
  usuario: UsuarioRef | null;
  papel: string | null;
  unidade: UnidadeAgendaRef | null;
  canal: CanalAgendamento;
  motivo: string | null;
  /**
   * O que mudou: { de, para } na remarcação, a vaga, o lote do remanejamento, { migrado } no que veio da 0036. Só ids,
   * datas, horários e posições: nenhum dado pessoal.
   */
  dados: Record<string, unknown>;
}

export interface DetalheAgendamento extends ItemAgendamento {
  /** Com os telefones (o detalhe é o lugar de ligar para a pessoa). */
  paciente: PacienteDetalhe;
  marcadoPor: UsuarioRef | null;
  marcadoEm: string;
  encaixeAutorizadoPor: UsuarioRef | null;
  motivoEncaixe: string | null;
  canceladoEm: string | null;
  canceladoPor: UsuarioRef | null;
  canalCancelamento: CanalAgendamento | null;
  motivoCancelamento: string | null;
  faltaEm: string | null;
  faltaPor: UsuarioRef | null;
  regulacao: { id: string; protocolo: string } | null;
  legado: { sistema: string; codigo: string } | null;
  eventos: EventoDoAgendamento[];
}

/** GET /agenda/agendamentos (query). `data` ou `de`/`ate` (máximo 92 dias); sem nenhum, hoje. */
export interface FiltroAgendamentos {
  data?: string;
  de?: string;
  ate?: string;
  agendaId?: string;
  profissionalId?: string;
  cbo?: string;
  pacienteId?: string;
  solicitanteId?: string;
  /** Lista separada por vírgula na query. */
  situacao?: SituacaoAgendamento[];
  canal?: CanalAgendamento;
  encaixe?: boolean;
  /** Nome, CNS, CPF (só para achar: a lista não devolve o CPF), código legado ou código do agendamento. */
  texto?: string;
  pagina?: number;
  /** Padrão 50, máximo 200. */
  porPagina?: number;
}

export interface ListaAgendamentos {
  itens: ItemAgendamento[];
  total: number;
  pagina: number;
  porPagina: number;
  /** Contagem por situação no filtro (sem o filtro de situação), para as abas da tela. */
  porSituacao: Record<SituacaoAgendamento, number>;
}

/** POST /agenda/agendamentos: marca na vaga que começa em `inicio` (a API escolhe a posição). */
export interface MarcarAgendamento {
  agendaId: string;
  pacienteId: string;
  inicio: string;
  tipo: string;
  /** Padrão: a unidade da sessão. */
  solicitanteId?: string | null;
  /** Padrão RECEPCAO. */
  canal?: CanalDaEquipe;
  observacao?: string | null;
  /** O item da lista de espera atendido (passa a AGENDADO). */
  listaEsperaId?: string | null;
}

/** POST /agenda/encaixes (agenda.encaixar): vaga extra, fora da cota; quem faz é quem autoriza. */
export interface Encaixe {
  agendaId: string;
  pacienteId: string;
  data: string;
  /** Padrão: o início do turno que ainda não acabou (o primeiro do dia). */
  hora?: string | null;
  tipo: string;
  solicitanteId?: string | null;
  canal?: CanalDaEquipe;
  motivo: string;
  observacao?: string | null;
}

/** POST /agenda/agendamentos/:id/confirmar. */
export interface ConfirmarAgendamento {
  /** Padrão RECEPCAO. */
  canal?: CanalDaEquipe;
}

/** POST /agenda/agendamentos/:id/cancelar: motivo e canal obrigatórios (CHECK appointment_events_motivo). */
export interface CancelarAgendamento {
  motivo: string;
  canal: CanalDaEquipe;
}

export interface ResultadoCancelamento {
  agendamento: DetalheAgendamento;
  /** O primeiro da lista de espera do CBO a quem a vaga foi oferecida (como hoje), ou null. */
  ofertadaA: ItemListaEspera | null;
}

/**
 * POST /agenda/agendamentos/:id/remarcar: cria o agendamento novo ligado ao anterior, numa transação só. O anterior
 * passa a REMARCADO antes de o novo ser gravado (assim o novo pode ficar no mesmo horário e posição); o que faltou fica
 * FALTOU. O que já tem remarcação ativa responde 409 JA_REMARCADO.
 */
export interface RemarcarAgendamento {
  /** Padrão: a mesma agenda. */
  agendaId?: string;
  inicio: string;
  /** Padrão: o tipo do anterior. */
  tipo?: string;
  solicitanteId?: string | null;
  motivo: string;
  canal: CanalDaEquipe;
  observacao?: string | null;
}

export interface ResultadoRemarcacao {
  anterior: DetalheAgendamento;
  novo: DetalheAgendamento;
}

/** POST /agenda/agendamentos/:id/desfazer-falta (até DIAS_PARA_DESFAZER_FALTA dias, sem atendimento). */
export interface DesfazerFalta {
  motivo: string;
}

/** POST /agenda/agendamentos/:id/chegada: só no dia; repetir devolve o mesmo atendimento (jaRegistrada). */
export interface ResultadoChegada {
  agendamento: DetalheAgendamento;
  atendimentoId: string;
  jaRegistrada: boolean;
}

/** POST /agenda/faltas: lança a falta dos agendados de um dia cujo horário passou e que não chegaram. */
export interface BaixaDeFaltas {
  data: string;
  /** Sem agenda: todas as agendas da unidade. */
  agendaId?: string | null;
}

export interface ResultadoBaixaDeFaltas {
  lancadas: number;
  agendamentos: string[];
}

/**
 * O texto pronto e os telefones de quem avisar depois de um remanejamento ou cancelamento. O texto leva a data, o horário,
 * a unidade e o motivo, sem o profissional, a especialidade nem o tipo de vaga (a mensagem pode ser lida por outra pessoa
 * no telefone de recado).
 */
export interface Aviso {
  agendamentoId: string;
  paciente: { id: string; nome: string };
  telefones: string[];
  /**
   * O texto pronto: a data e a hora de antes e de depois (ou o cancelamento), a unidade e o motivo; sem o
   * profissional, a especialidade nem o tipo de vaga (o telefone de recado pode ser de outra pessoa).
   */
  mensagem: string;
}

/** POST /agenda/lotes/remanejar: os afetados vão, na ordem dos horários, para as primeiras vagas livres da agenda destino. */
export interface RemanejarLote {
  agendamentos: string[];
  destino: { agendaId: string; aPartirDe?: string | null };
  motivo: string;
  canal: CanalDaEquipe;
}

/** POST /agenda/lotes/cancelar. */
export interface CancelarLote {
  agendamentos: string[];
  motivo: string;
  canal: CanalDaEquipe;
}

export interface ResultadoLote {
  /** Identifica o lote nos eventos (data.lote). */
  lote: string;
  feitos: { id: string; novoId: string | null; inicio: string | null }[];
  recusados: { id: string; codigo: string; mensagem: string }[];
  avisos: Aviso[];
}

/** GET /agenda/pacientes/:pacienteId/agendamentos (na unidade da sessão). */
export interface AgendamentosDoPaciente {
  proximos: ItemAgendamento[];
  /** Os 20 mais recentes do passado. */
  anteriores: ItemAgendamento[];
  faltasUltimos12Meses: number;
}

/**
 * GET /agenda/agendamentos/:id/comprovante: os dados da página de impressão (PrintPortal); com `?formato=pdf`, o mesmo
 * conteúdo num PDF pronto (application/pdf). Sem CPF nem telefone da pessoa (o papel sai da unidade com ela); cada
 * emissão vai para a trilha de auditoria (agenda.comprovante).
 */
export interface ComprovanteAgendamento {
  instituicao: string;
  unidade: UnidadeAgendaRef & { endereco: string | null; telefone: string | null };
  codigo: number;
  data: string;
  rotulo: string;
  inicio: string;
  /** O da vaga: ficha (ORDEM_CHEGADA, "chegar a partir de" o início do turno) ou horário (HORA_MARCADA). */
  modo: ModoAgenda;
  tipo: string;
  encaixe: boolean;
  agenda: AgendaRef;
  profissional: { nome: string; ocupacao: string | null; conselho: string | null };
  paciente: { nome: string; cns: string | null; nascimento: string; prontuario: string | null };
  orientacoes: string | null;
  emitidoEm: string;
  emitidoPor: string;
}

// ─── Lista de espera e absenteísmo (vêm de /scheduling) ───────────────────────

/**
 * A vaga oferecida pela lista de espera (o agendamento cancelado): só a vaga, sem a pessoa que cancelou. Na agenda por
 * ordem de chegada, `ficha` é a ficha do agendamento cancelado, mas a marcação dá a menor ficha livre do turno: a tela
 * mostra só o turno. `encaixe`: a vaga cancelada era um encaixe (usa a cota de encaixes, não aparece como vaga da grade).
 */
export interface VagaOfertada {
  agenda: AgendaRef;
  /** AAAA-MM-DD. */
  data: string;
  /** Início do horário (ISO); na ficha, o horário de chegada daquela ficha. */
  inicio: string;
  ficha: number | null;
  encaixe: boolean;
}

export interface ItemListaEspera {
  id: string;
  paciente: PacienteRef;
  cbo: string;
  prioridade: number;
  motivo: string | null;
  situacao: 'AGUARDANDO' | 'OFERTADO' | 'AGENDADO' | 'DESISTIU';
  ofertadoAgendamentoId: string | null;
  /** A vaga oferecida (dia, hora e agenda), quando houve oferta e o agendamento ainda existe; senão null. */
  vagaOfertada: VagaOfertada | null;
  criadoEm: string;
}

/** POST /agenda/lista-espera. */
export interface NovoItemListaEspera {
  pacienteId: string;
  cbo: string;
  prioridade?: number;
  motivo?: string | null;
}

/**
 * GET /agenda/absenteismo?de=&ate=: por agenda, no período (datas civis de `appointments.date`, `de` e `ate`
 * inclusivos; o de /scheduling usava instantes em UTC com o `ate` exclusivo).
 */
export interface LinhaAbsenteismo {
  agenda: AgendaRef;
  /** Agendamentos do período, sem os cancelados e os remarcados (com os encaixes). */
  total: number;
  /** FALTOU. */
  faltas: number;
  /** ATENDIDO: a chegada registrada (o atendimento realizado é da entrega 3). */
  atendidos: number;
  /** AGENDADO ou CONFIRMADO de um dia que já passou: a falta não foi lançada (a baixa de faltas resolve). */
  semBaixa: number;
}

// ─── Marcação regulada (etapa AGENDAMENTOS, no módulo da regulação) ──────────

/**
 * GET /regulacao/solicitacoes/:id/agendas: as agendas ativas da unidade executante da solicitação (a do prestador
 * autorizado ou a executante gravada) que aceitam o tipo da marcação regulada, cada uma com os próximos horários livres
 * para a unidade solicitante e a pessoa da solicitação. Pede a regulação (regulacao.regular) ou a própria executante
 * (agenda.marcar com a sessão nela), a mesma regra da marcação regulada; a solicitação que não está AUTORIZADA nem
 * AGENDADA responde 409 da regulação.
 */
export interface AgendasDaSolicitacao {
  solicitacaoId: string;
  /** null: a solicitação ainda não tem executante (a tela pede o prestador na autorização). */
  executante: UnidadeAgendaRef | null;
  /** O tipo de vaga da marcação regulada (PRIMEIRA_CONSULTA). */
  tipo: string;
  agendas: { agenda: ResumoAgenda; proximas: VagaLivre[] }[];
}

/**
 * GET /regulacao/solicitacoes/:id/vagas?agendaId=&data=: um dia de uma agenda da executante, para escolher o horário,
 * sem os agendamentos das outras pessoas (LGPD: quem regula de outra unidade vê as vagas, não quem está marcado). A
 * agenda de outra unidade que não a executante responde 422 AGENDA_DE_OUTRA_UNIDADE (o erro que a regulação já tem).
 */
export interface VagasDaSolicitacao extends Omit<VagasDoDia, 'vagas' | 'encaixes' | 'foraDaGrade'> {
  vagas: Omit<VagaDto, 'agendamentos'>[];
}

// ─── Rotas, permissões e erros ────────────────────────────────────────────────

export type EtapaAgenda = 'AGENDAS' | 'AGENDAMENTOS';

export interface RotaAgenda {
  metodo: 'GET' | 'POST' | 'PATCH';
  /** Caminho depois de /api. */
  caminho: string;
  /** Basta uma (RequirePermission). */
  permissoes: readonly Permission[];
  /** A etapa que implementa a rota (os arquivos de cada uma estão em docs/AGENDA.md). */
  etapa: EtapaAgenda;
  /** Tipo do corpo (POST/PATCH) ou da query (GET), deste arquivo. */
  entrada: string | null;
  /** Tipo da resposta, deste arquivo. */
  resposta: string;
  /** 201 nas que criam; 200 nas outras. */
  status: 200 | 201;
  descricao: string;
}

const rota = (etapa: EtapaAgenda, metodo: RotaAgenda['metodo'], caminho: string, permissoes: readonly Permission[], entrada: string | null, resposta: string, status: 200 | 201, descricao: string): RotaAgenda => ({
  etapa,
  metodo,
  caminho,
  permissoes,
  entrada,
  resposta,
  status,
  descricao,
});

/**
 * O catálogo das rotas: as duas etapas implementam exatamente estas (o teste de cada uma confere os controladores da
 * agenda e, nas duas de /regulacao, o da regulação).
 */
export const ROTAS_AGENDA: readonly RotaAgenda[] = [
  rota('AGENDAS', 'GET', '/agenda/agendas', ['agenda.ler'], 'FiltroAgendas', 'ResumoAgenda[]', 200, 'Agendas da unidade'),
  rota('AGENDAS', 'POST', '/agenda/agendas', ['agenda.gerir'], 'NovaAgenda', 'DetalheAgenda', 201, 'Cria a agenda com a versão 1 da grade'),
  rota('AGENDAS', 'GET', '/agenda/agendas/:id', ['agenda.ler'], null, 'DetalheAgenda', 200, 'A agenda com as versões'),
  rota('AGENDAS', 'PATCH', '/agenda/agendas/:id', ['agenda.gerir'], 'AlterarAgenda', 'DetalheAgenda', 200, 'Nome, horizonte, encaixes por dia e orientações'),
  rota('AGENDAS', 'POST', '/agenda/agendas/:id/versoes', ['agenda.gerir'], 'NovaVersao', 'ResultadoNovaVersao', 201, 'Grade nova a partir de uma data'),
  rota('AGENDAS', 'POST', '/agenda/agendas/:id/encerrar', ['agenda.gerir'], 'EncerrarAgenda', 'ResultadoEncerramento', 200, 'Encerra a agenda'),
  rota('AGENDAS', 'POST', '/agenda/agendas/:id/reabrir', ['agenda.gerir'], 'ReabrirAgenda', 'DetalheAgenda', 200, 'Reabre a agenda encerrada'),
  rota('AGENDAS', 'POST', '/agenda/agendas/:id/copiar', ['agenda.gerir'], 'CopiarAgenda', 'DetalheAgenda', 201, 'Agenda nova com a mesma grade'),
  rota('AGENDAS', 'POST', '/agenda/previa', ['agenda.gerir'], 'PedidoPrevia', 'RespostaPrevia', 200, 'Prévia das vagas de uma grade, sem gravar'),
  rota('AGENDAS', 'GET', '/agenda/agendas/:id/vagas', ['agenda.ler'], '{ data?: string }', 'VagasDoDia', 200, 'Vagas e ocupação de um dia'),
  rota('AGENDAS', 'GET', '/agenda/agendas/:id/dias', ['agenda.ler'], '{ de: string; ate: string }', 'DiasDaAgenda', 200, 'Calendário da agenda (até 62 dias)'),
  rota('AGENDAS', 'GET', '/agenda/vagas-livres', ['agenda.ler'], 'FiltroVagasLivres', 'VagaLivre[]', 200, 'Próximos horários livres'),
  rota('AGENDAS', 'GET', '/agenda/tipos-vaga', ['agenda.ler'], null, 'TipoVagaDto[]', 200, 'Catálogo dos tipos de vaga'),
  rota('AGENDAS', 'POST', '/agenda/tipos-vaga', ['agenda.gerir'], 'NovoTipoVaga', 'TipoVagaDto', 201, 'Cadastra tipo de vaga'),
  rota('AGENDAS', 'PATCH', '/agenda/tipos-vaga/:codigo', ['agenda.gerir'], 'AlterarTipoVaga', 'TipoVagaDto', 200, 'Altera ou desativa tipo de vaga'),
  rota('AGENDAS', 'GET', '/agenda/unidades-solicitantes', ['agenda.ler'], null, 'UnidadeSolicitanteDto[]', 200, 'Unidades da rede e externas ativas'),
  rota('AGENDAS', 'POST', '/agenda/unidades-solicitantes', ['agenda.gerir'], 'NovaUnidadeSolicitante', 'UnidadeSolicitanteDto', 201, 'Cadastra unidade externa'),
  rota('AGENDAS', 'PATCH', '/agenda/unidades-solicitantes/:id', ['agenda.gerir'], 'AlterarUnidadeSolicitante', 'UnidadeSolicitanteDto', 200, 'Altera unidade externa'),
  rota('AGENDAS', 'GET', '/agenda/feriados', ['agenda.ler'], '{ ano?: number }', 'FeriadosDoAno', 200, 'Feriados nacionais, sugestões e cadastrados'),
  rota('AGENDAS', 'POST', '/agenda/feriados', ['agenda.gerir'], 'NovoFeriado', 'ResultadoFeriado', 201, 'Cadastra feriado ou ponto facultativo'),
  rota('AGENDAS', 'PATCH', '/agenda/feriados/:id', ['agenda.gerir'], 'AlterarFeriado', 'ResultadoFeriado', 200, 'Altera feriado cadastrado'),
  rota('AGENDAS', 'POST', '/agenda/feriados/:id/remover', ['agenda.gerir'], 'RemoverFeriado', 'ResultadoFeriado', 200, 'Remove feriado cadastrado (fica no histórico)'),
  rota('AGENDAS', 'GET', '/agenda/bloqueios', ['agenda.ler'], 'FiltroBloqueios', 'BloqueioDto[]', 200, 'Bloqueios e ausências'),
  rota('AGENDAS', 'POST', '/agenda/bloqueios', ['agenda.gerir'], 'NovoBloqueio', 'ResultadoBloqueio', 201, 'Bloqueio de agenda ou unidade, ou ausência do profissional'),
  rota('AGENDAS', 'PATCH', '/agenda/bloqueios/:id', ['agenda.gerir'], 'AlterarBloqueio', 'ResultadoBloqueio', 200, 'Altera bloqueio ou ausência'),
  rota('AGENDAS', 'POST', '/agenda/bloqueios/:id/desfazer', ['agenda.gerir'], 'DesfazerBloqueio', 'ResultadoBloqueio', 200, 'Desfaz bloqueio ou ausência'),
  rota('AGENDAS', 'GET', '/agenda/bloqueios/:id/historico', ['agenda.ler'], null, 'EventoDoBloqueio[]', 200, 'Histórico do bloqueio'),
  rota('AGENDAS', 'GET', '/agenda/afetados', ['agenda.ler'], 'FiltroAfetados', 'ListaAfetados', 200, 'Agendados que a grade, o feriado ou o bloqueio deixou fora'),

  rota('AGENDAMENTOS', 'GET', '/agenda/agendamentos', ['agenda.ler'], 'FiltroAgendamentos', 'ListaAgendamentos', 200, 'Lista dos agendamentos'),
  rota('AGENDAMENTOS', 'POST', '/agenda/agendamentos', ['agenda.marcar'], 'MarcarAgendamento', 'DetalheAgendamento', 201, 'Marca na vaga (com trava)'),
  rota('AGENDAMENTOS', 'GET', '/agenda/agendamentos/:id', ['agenda.ler'], null, 'DetalheAgendamento', 200, 'O agendamento com o histórico'),
  rota('AGENDAMENTOS', 'POST', '/agenda/agendamentos/:id/confirmar', ['agenda.marcar'], 'ConfirmarAgendamento', 'DetalheAgendamento', 200, 'Confirma a presença'),
  rota('AGENDAMENTOS', 'POST', '/agenda/agendamentos/:id/cancelar', ['agenda.marcar'], 'CancelarAgendamento', 'ResultadoCancelamento', 200, 'Cancela (motivo e canal)'),
  rota('AGENDAMENTOS', 'POST', '/agenda/agendamentos/:id/falta', ['agenda.marcar'], null, 'DetalheAgendamento', 200, 'Lança a falta'),
  rota('AGENDAMENTOS', 'POST', '/agenda/agendamentos/:id/desfazer-falta', ['agenda.marcar'], 'DesfazerFalta', 'DetalheAgendamento', 200, 'Desfaz a falta'),
  rota('AGENDAMENTOS', 'POST', '/agenda/agendamentos/:id/chegada', ['agenda.marcar'], null, 'ResultadoChegada', 200, 'Registra a chegada e abre o atendimento'),
  rota('AGENDAMENTOS', 'POST', '/agenda/agendamentos/:id/remarcar', ['agenda.marcar'], 'RemarcarAgendamento', 'ResultadoRemarcacao', 201, 'Remarca (motivo e canal)'),
  rota('AGENDAMENTOS', 'GET', '/agenda/agendamentos/:id/historico', ['agenda.ler'], null, 'EventoDoAgendamento[]', 200, 'Histórico do agendamento'),
  rota('AGENDAMENTOS', 'GET', '/agenda/agendamentos/:id/comprovante', ['agenda.ler'], '{ formato?: "pdf" }', 'ComprovanteAgendamento', 200, 'Dados do comprovante (ou o PDF)'),
  rota('AGENDAMENTOS', 'POST', '/agenda/faltas', ['agenda.marcar'], 'BaixaDeFaltas', 'ResultadoBaixaDeFaltas', 200, 'Baixa das faltas do dia'),
  rota('AGENDAMENTOS', 'POST', '/agenda/encaixes', ['agenda.encaixar'], 'Encaixe', 'DetalheAgendamento', 201, 'Encaixe (vaga extra)'),
  rota('AGENDAMENTOS', 'POST', '/agenda/lotes/remanejar', ['agenda.gerir', 'agenda.marcar'], 'RemanejarLote', 'ResultadoLote', 200, 'Remaneja os afetados'),
  rota('AGENDAMENTOS', 'POST', '/agenda/lotes/cancelar', ['agenda.gerir', 'agenda.marcar'], 'CancelarLote', 'ResultadoLote', 200, 'Cancela os afetados'),
  rota('AGENDAMENTOS', 'GET', '/agenda/pacientes/:pacienteId/agendamentos', ['agenda.ler'], null, 'AgendamentosDoPaciente', 200, 'Agendamentos da pessoa na unidade'),
  rota('AGENDAMENTOS', 'GET', '/agenda/lista-espera', ['agenda.ler'], '{ situacao?: string }', 'ItemListaEspera[]', 200, 'Lista de espera da unidade'),
  rota('AGENDAMENTOS', 'POST', '/agenda/lista-espera', ['agenda.marcar'], 'NovoItemListaEspera', 'ItemListaEspera', 201, 'Inclui na lista de espera'),
  rota('AGENDAMENTOS', 'POST', '/agenda/lista-espera/:id/desistir', ['agenda.marcar'], null, 'ItemListaEspera', 200, 'Tira da lista de espera'),
  rota('AGENDAMENTOS', 'GET', '/agenda/absenteismo', ['agenda.ler'], '{ de: string; ate: string }', 'LinhaAbsenteismo[]', 200, 'Absenteísmo por agenda'),
  rota('AGENDAMENTOS', 'GET', '/regulacao/solicitacoes/:id/agendas', ['regulacao.regular', 'agenda.marcar'], null, 'AgendasDaSolicitacao', 200, 'Agendas da executante com os próximos horários (regulação)'),
  rota(
    'AGENDAMENTOS',
    'GET',
    '/regulacao/solicitacoes/:id/vagas',
    ['regulacao.regular', 'agenda.marcar'],
    '{ agendaId: string; data?: string }',
    'VagasDaSolicitacao',
    200,
    'Vagas de um dia da executante, sem os marcados (regulação)',
  ),
];

/** Erros próprios da agenda (além de VALIDACAO 400, NAO_ENCONTRADO 404, PROIBIDO 403 e OPERACAO_SIMULTANEA 409). */
export const ERROS_AGENDA = {
  AGENDA_ENCERRADA: { status: 422, mensagem: 'Agenda encerrada: não aceita marcação nem grade nova' },
  AGENDA_SEM_VAGAS: { status: 422, mensagem: 'A agenda não oferece vagas (sem grade em vigor ou profissional inativo)' },
  PROFISSIONAL_INVALIDO: { status: 422, mensagem: 'O profissional precisa estar ativo e lotado na unidade' },
  FORA_DO_HORIZONTE: { status: 422, mensagem: 'Data além do horizonte de marcação da agenda' },
  DIA_PASSADO: { status: 422, mensagem: 'Data no passado' },
  PACIENTE_FALECIDO: { status: 422, mensagem: 'Pessoa com óbito registrado' },
  PACIENTE_UNIFICADO: { status: 409, mensagem: 'Este cadastro foi unificado em outro; use o cadastro que ficou' },
  SITUACAO_NAO_PERMITE: { status: 409, mensagem: 'A situação do agendamento não permite esta ação' },
  JA_REMARCADO: { status: 409, mensagem: 'Este agendamento já foi remarcado: use o agendamento novo' },
  PRAZO_DESFAZER_FALTA: { status: 422, mensagem: `A falta só se desfaz até ${DIAS_PARA_DESFAZER_FALTA} dias depois e sem atendimento` },
  FALTA_ANTES_DO_HORARIO: { status: 422, mensagem: 'A falta só se lança depois do horário (na ficha, depois do fim do turno)' },
  CHEGADA_FORA_DO_DIA: { status: 422, mensagem: 'A chegada só se registra no dia do agendamento' },
  TIPO_VAGA_INATIVO: { status: 422, mensagem: 'Tipo de vaga desativado' },
  TIPO_VAGA_DO_SISTEMA: { status: 422, mensagem: 'Primeira consulta e retorno não se desativam' },
  TIPO_VAGA_EM_USO: { status: 409, mensagem: 'Tipo de vaga usado por grade em vigor ou futura' },
  TIPO_VAGA_DUPLICADO: { status: 409, mensagem: 'Já existe tipo de vaga com este código' },
  UNIDADE_EXTERNA: { status: 422, mensagem: 'Unidade externa: só solicitante (sem agenda nem lotação)' },
  CNES_EM_USO: { status: 409, mensagem: 'CNES já cadastrado em outra unidade' },
  FERIADO_DUPLICADO: { status: 409, mensagem: 'Já existe feriado neste dia para esta unidade' },
  BLOQUEIO_DESFEITO: { status: 409, mensagem: 'Bloqueio já desfeito' },
  BLOQUEIO_PASSADO: { status: 422, mensagem: 'O que já passou do bloqueio não muda: o começo fica, e o fim não vai para antes de hoje' },
  LOTE_GRANDE: { status: 422, mensagem: 'Até 200 agendamentos por lote' },
  ...Object.fromEntries(Object.entries(RECUSAS_MARCACAO).map(([codigo, mensagem]) => [codigo, { status: recusaEmConflito(codigo) ? 409 : 422, mensagem }])),
  ...Object.fromEntries(Object.entries(RECUSAS_ENCAIXE).map(([codigo, mensagem]) => [codigo, { status: recusaEmConflito(codigo) ? 409 : 422, mensagem }])),
} as Record<CodigoErroAgenda, { status: 409 | 422; mensagem: string }>;

/** As recusas que dependem do que os outros marcaram (repetir com outra vaga resolve): 409; as de regra, 422. */
function recusaEmConflito(codigo: string): boolean {
  return ['VAGA_OCUPADA', 'COTA_ESGOTADA', 'COTA_SOLICITANTE_ESGOTADA', 'PACIENTE_JA_MARCADO_NO_DIA', 'LIMITE_DE_ENCAIXES'].includes(codigo);
}

export type CodigoErroAgenda =
  | 'AGENDA_ENCERRADA'
  | 'AGENDA_SEM_VAGAS'
  | 'PROFISSIONAL_INVALIDO'
  | 'FORA_DO_HORIZONTE'
  | 'DIA_PASSADO'
  | 'PACIENTE_FALECIDO'
  | 'PACIENTE_UNIFICADO'
  | 'SITUACAO_NAO_PERMITE'
  | 'JA_REMARCADO'
  | 'PRAZO_DESFAZER_FALTA'
  | 'FALTA_ANTES_DO_HORARIO'
  | 'CHEGADA_FORA_DO_DIA'
  | 'TIPO_VAGA_INATIVO'
  | 'TIPO_VAGA_DO_SISTEMA'
  | 'TIPO_VAGA_EM_USO'
  | 'TIPO_VAGA_DUPLICADO'
  | 'UNIDADE_EXTERNA'
  | 'CNES_EM_USO'
  | 'FERIADO_DUPLICADO'
  | 'BLOQUEIO_DESFEITO'
  | 'BLOQUEIO_PASSADO'
  | 'LOTE_GRANDE'
  | RecusaMarcacao
  | RecusaEncaixe;

/** Os erros da grade (validarGrade) nos `details` do 400 VALIDACAO, com o caminho do campo no corpo ("grade.turnos.0.fim"). */
export function detalhesDaGrade(erros: readonly ErroDeCampo[], prefixo = ''): { path: string; message: string }[] {
  return erros.map((e) => ({ path: prefixo ? `${prefixo}.${e.campo}` : e.campo, message: e.mensagem }));
}

/** O tipo de ausência é dos escopos de profissional; BLOQUEIO, dos outros (CHECK schedule_blocks_tipo). */
export function tipoDoBloqueioValido(escopo: EscopoBloqueio, tipo: TipoBloqueio): boolean {
  return escopo === 'PROFISSIONAL' ? (['FERIAS', 'LICENCA', 'FOLGA', 'CAPACITACAO', 'OUTRO'] as readonly TipoAusencia[]).includes(tipo as TipoAusencia) : tipo === 'BLOQUEIO';
}
