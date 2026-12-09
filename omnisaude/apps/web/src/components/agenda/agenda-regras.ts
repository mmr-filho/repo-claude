/**
 * Regras das telas da agenda (Gerar agenda e Manutenção da agenda), sem React: o formulário da grade e a conversão para
 * a `EntradaGrade` do contrato, o caminho do erro (validarGrade e o 400 VALIDACAO) e o campo da tela, a prévia das
 * vagas com as regras de @omnisaude/shared (as mesmas da API), os filtros da lista de agendas, os formulários do
 * bloqueio, do feriado, do tipo de vaga e da unidade solicitante, os agendados afetados por data e agenda, os avisos do
 * lote e os atalhos de teclado. As contas da grade e das vagas são as de packages/shared/src/agenda.ts: aqui só o que é
 * da tela.
 */
import {
  ABRANGENCIAS_FERIADO,
  CANAIS_DA_EQUIPE,
  ESCOPOS_BLOQUEIO,
  LIMITES_GRADE,
  MODOS_AGENDA,
  NOMES_DIAS_SEMANA,
  NOMES_DIAS_SEMANA_CURTOS,
  SITUACOES_QUE_OCUPAM,
  TIPOS_AUSENCIA,
  TIPOS_BLOQUEIO,
  codigoTipoVaga,
  codigoTipoVagaValido,
  dataValida,
  diaDaSemana,
  diasEntre,
  fechamentosDoDia,
  isValidCnes,
  minutosDoHorario,
  planejarNovaVersao,
  previaDoPeriodo,
  somarDias,
  tipoDoBloqueioValido,
  vagasDoTurno,
  type AbrangenciaFeriadoCadastrado,
  type AgendamentoAfetado,
  type AgendaRef,
  type AlterarBloqueio,
  type AlterarFeriado,
  type Aviso,
  type BloqueioDto,
  type BloqueioVigente,
  type CanalDaEquipe,
  type CancelarLote,
  type DiaDaPrevia,
  type Encaixe,
  type EntradaGrade,
  type ErroDeCampo,
  type EscopoBloqueio,
  type FeriadoCadastrado,
  type FeriadoDto,
  type ItemAgendamento,
  type ModoAgenda,
  type NovoBloqueio,
  type NovoFeriado,
  type RemanejarLote,
  type ResultadoLote,
  type ResumoAgenda,
  type SituacaoAgenda,
  type TipoBloqueio,
  type TipoFeriado,
  type TipoVagaDto,
  type TurnoDaGrade,
  type VersaoDaGrade,
  type VigenciaRef,
} from '@omnisaude/shared';

// ─── Texto e números dos campos ───────────────────────────────────────────────

/** Minúsculas sem acento, para a busca. */
export function semAcento(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Número inteiro digitado ("" = vazio, null). O campo só aceita dígitos (`soDigitos`). */
export function inteiro(texto: string): number | null {
  const t = texto.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

/** O que o campo numérico aceita enquanto se digita: só dígitos, até `max` deles. */
export function soDigitos(texto: string, max = 4): string {
  return texto.replace(/\D/g, '').slice(0, max);
}

/** Máscara do horário enquanto se digita: "0730" → "07:30" (o campo é texto: o fim do turno pode ser 24:00). */
export function mascaraHorario(texto: string): string {
  const d = texto.replace(/\D/g, '').slice(0, 4);
  return d.length <= 2 ? d : `${d.slice(0, 2)}:${d.slice(2)}`;
}

/** O horário completo ao sair do campo: "7" → "07:00", "730" → "07:30", "13" → "13:00"; o resto fica como está. */
export function completarHorario(texto: string): string {
  const d = texto.replace(/\D/g, '');
  if (d.length === 1 || d.length === 2) return `${d.padStart(2, '0')}:00`;
  if (d.length === 3) return `0${d[0]}:${d.slice(1)}`;
  if (d.length === 4) return `${d.slice(0, 2)}:${d.slice(2)}`;
  return texto;
}

// ─── Formulário da grade ──────────────────────────────────────────────────────

/** Cota de um tipo no turno, como o campo a guarda ("" = sem teto além das vagas do turno). */
export interface CotaForm {
  tipo: string;
  cota: string;
}

/** Reserva de vagas do turno para uma unidade solicitante. */
export interface ReservaForm {
  unidadeId: string;
  vagas: string;
}

/** Linha da tabela de turnos: os números como texto (o campo vazio não vira 0). */
export interface TurnoForm {
  /** Chave da linha na tela (não vai para a API). */
  chave: string;
  diaSemana: number;
  inicio: string;
  fim: string;
  modo: ModoAgenda;
  duracaoMin: string;
  vagasPorHorario: string;
  fichas: string;
  cotas: CotaForm[];
  reservas: ReservaForm[];
}

export interface GradeForm {
  vigenciaDe: string;
  /** "" = sem fim. */
  vigenciaAte: string;
  turnos: TurnoForm[];
}

let sequenciaDaChave = 0;
/** Chave nova de linha (a ordem das linhas muda; a chave, não). */
export function novaChave(): string {
  sequenciaDaChave += 1;
  return `t${sequenciaDaChave}`;
}

/** Os tipos que entram no turno novo: primeira consulta e retorno, se ativos, senão o primeiro ativo. */
export function tiposPadrao(tipos: readonly Pick<TipoVagaDto, 'codigo' | 'ativo'>[]): string[] {
  const ativos = tipos.filter((t) => t.ativo).map((t) => t.codigo);
  const padrao = ['PRIMEIRA_CONSULTA', 'RETORNO'].filter((c) => ativos.includes(c));
  return padrao.length ? padrao : ativos.slice(0, 1);
}

/** Turno novo da tabela: manhã das 07:00 às 11:00, hora marcada de 20 minutos, uma vaga por horário. */
export function turnoPadrao(diaSemana: number, tipos: readonly string[]): TurnoForm {
  return {
    chave: novaChave(),
    diaSemana,
    inicio: '07:00',
    fim: '11:00',
    modo: 'HORA_MARCADA',
    duracaoMin: '20',
    vagasPorHorario: '1',
    fichas: '',
    cotas: tipos.map((tipo) => ({ tipo, cota: '' })),
    reservas: [],
  };
}

/** "Adicionar turno": o mesmo turno do último da tabela no dia seguinte (assim a semana se monta de segunda a sexta). */
export function turnoSeguinte(turnos: readonly TurnoForm[], tipos: readonly string[]): TurnoForm {
  const ultimo = turnos[turnos.length - 1];
  if (!ultimo) return turnoPadrao(1, tipos);
  return { ...copiarTurno(ultimo), diaSemana: (ultimo.diaSemana + 1) % 7 };
}

/** Cópia da linha com chave nova (as cotas e as reservas também copiadas). */
export function copiarTurno(t: TurnoForm): TurnoForm {
  return { ...t, chave: novaChave(), cotas: t.cotas.map((c) => ({ ...c })), reservas: t.reservas.map((r) => ({ ...r })) };
}

/** Grade vazia para a agenda nova: vigência a partir de `de`, sem fim, um turno na segunda-feira. */
export function gradeVazia(de: string, tipos: readonly string[]): GradeForm {
  return { vigenciaDe: de, vigenciaAte: '', turnos: [turnoPadrao(1, tipos)] };
}

/** O turno da linha como a regra o lê (o modo decide se valem a duração e as vagas por horário ou as fichas). */
export function turnoDoFormulario(t: TurnoForm): TurnoDaGrade {
  const chegada = t.modo === 'ORDEM_CHEGADA';
  return {
    diaSemana: t.diaSemana,
    inicio: t.inicio.trim(),
    fim: t.fim.trim(),
    modo: t.modo,
    duracaoMin: chegada ? null : inteiro(t.duracaoMin),
    vagasPorHorario: chegada ? 1 : (inteiro(t.vagasPorHorario) ?? 0),
    fichas: chegada ? inteiro(t.fichas) : null,
    cotas: t.cotas.map((c) => ({ tipo: c.tipo, cota: c.cota.trim() === '' ? null : (inteiro(c.cota) ?? -1) })),
    reservas: t.reservas.map((r) => ({ unidadeId: r.unidadeId, vagas: inteiro(r.vagas) ?? 0 })),
  };
}

/** O formulário como o contrato recebe (NovaAgenda.grade, NovaVersao, PedidoPrevia.grade). */
export function gradeDoFormulario(f: GradeForm): EntradaGrade {
  return { vigenciaDe: f.vigenciaDe, vigenciaAte: f.vigenciaAte.trim() === '' ? null : f.vigenciaAte, turnos: f.turnos.map(turnoDoFormulario) };
}

/** Os turnos gravados no formulário (a versão nova parte da grade em vigor; a cópia, da grade da origem). */
export function turnosDoFormulario(turnos: readonly TurnoDaGrade[]): TurnoForm[] {
  return turnos.map((t) => ({
    chave: novaChave(),
    diaSemana: t.diaSemana,
    inicio: t.inicio,
    fim: t.fim,
    modo: t.modo,
    duracaoMin: t.duracaoMin != null ? String(t.duracaoMin) : '20',
    vagasPorHorario: t.modo === 'HORA_MARCADA' ? String(t.vagasPorHorario) : '1',
    fichas: t.fichas != null ? String(t.fichas) : '',
    cotas: t.cotas.map((c) => ({ tipo: c.tipo, cota: c.cota === null ? '' : String(c.cota) })),
    reservas: t.reservas.map((r) => ({ unidadeId: r.unidadeId, vagas: String(r.vagas) })),
  }));
}

/** Vagas da linha pela grade (0 enquanto o turno está incompleto). */
export function vagasDaLinha(t: TurnoForm): number {
  const v = vagasDoTurno(turnoDoFormulario(t));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Vagas por semana de uma grade (soma das vagas dos turnos). */
export function vagasPorSemana(turnos: readonly Pick<TurnoDaGrade, 'inicio' | 'fim' | 'duracaoMin' | 'vagasPorHorario' | 'fichas'>[]): number {
  return turnos.reduce((s, t) => {
    const v = vagasDoTurno(t);
    return s + (Number.isFinite(v) && v > 0 ? v : 0);
  }, 0);
}

/** Os modos como a lista mostra: "Hora marcada", "Fichas" ou "Hora marcada e fichas". */
export function rotuloDosModos(modos: readonly ModoAgenda[]): string {
  const hora = modos.includes('HORA_MARCADA');
  const fichas = modos.includes('ORDEM_CHEGADA');
  if (hora && fichas) return 'Hora marcada e fichas';
  if (hora) return 'Hora marcada';
  if (fichas) return 'Fichas';
  return '—';
}

/** Os dias da semana na ordem da tela de grade: de segunda a domingo. */
export const DIAS_DA_GRADE: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

/** Ordem do dia na tabela (segunda primeiro). */
const ordemDoDia = (dia: number) => (dia + 6) % 7;

/** Os turnos na ordem da semana (segunda primeiro) e do início. */
export function ordenarTurnos<T extends Pick<TurnoDaGrade, 'diaSemana' | 'inicio'>>(turnos: readonly T[]): T[] {
  return [...turnos].sort((a, b) => ordemDoDia(a.diaSemana) - ordemDoDia(b.diaSemana) || (minutosDoHorario(a.inicio) ?? 0) - (minutosDoHorario(b.inicio) ?? 0));
}

/**
 * "Repetir nos dias": copia a linha para os dias escolhidos. O dia em que a cópia se sobreporia a um turno que já existe
 * fica de fora (a tabela não ganha conflito). Devolve os turnos na ordem da semana e os dias pulados.
 */
export function repetirTurno(turnos: readonly TurnoForm[], indice: number, dias: readonly number[]): { turnos: TurnoForm[]; pulados: number[] } {
  const base = turnos[indice];
  if (!base) return { turnos: [...turnos], pulados: [] };
  const ini = minutosDoHorario(base.inicio);
  const fim = minutosDoHorario(base.fim);
  const out = [...turnos];
  const pulados: number[] = [];
  for (const dia of dias) {
    if (dia === base.diaSemana) continue;
    const conflito =
      ini !== null &&
      fim !== null &&
      out.some((t) => {
        if (t.diaSemana !== dia) return false;
        const a = minutosDoHorario(t.inicio);
        const b = minutosDoHorario(t.fim);
        return a !== null && b !== null && a < fim && ini < b;
      });
    if (conflito) pulados.push(dia);
    else out.push({ ...copiarTurno(base), diaSemana: dia });
  }
  return { turnos: ordenarTurnos(out), pulados };
}

/** "Seg, Qua e Sex". */
export function listaDeDias(dias: readonly number[]): string {
  const nomes = [...dias].sort((a, b) => ordemDoDia(a) - ordemDoDia(b)).map((d) => NOMES_DIAS_SEMANA_CURTOS[d] ?? String(d));
  return nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
}

/** Turno em uma linha, para a linha do tempo das versões: "Seg 07:00–11:00 · hora marcada, 20 min × 1 · 12 vagas". */
export function resumoDoTurno(t: Pick<TurnoDaGrade, 'diaSemana' | 'inicio' | 'fim' | 'modo' | 'duracaoMin' | 'vagasPorHorario' | 'fichas'>): string {
  const dia = NOMES_DIAS_SEMANA_CURTOS[t.diaSemana] ?? '?';
  const modo = t.modo === 'ORDEM_CHEGADA' ? `${t.fichas ?? 0} ${t.fichas === 1 ? 'ficha' : 'fichas'}` : `hora marcada, ${t.duracaoMin ?? '?'} min × ${t.vagasPorHorario}`;
  const vagas = vagasDoTurno(t);
  return `${dia} ${t.inicio}–${t.fim} · ${modo} · ${vagas} ${vagas === 1 ? 'vaga' : 'vagas'}`;
}

/** Cotas do turno em texto: "Primeira consulta 6, Retorno sem teto". */
export function resumoDasCotas(cotas: readonly { tipo: string; cota: number | null }[], rotulos: Readonly<Record<string, string>>): string {
  return cotas.map((c) => `${rotulos[c.tipo] ?? c.tipo} ${c.cota === null ? 'sem teto' : c.cota}`).join(', ');
}

// ─── Erros por campo ──────────────────────────────────────────────────────────

/** A explicação do plantão noturno, junto do erro do fim antes do início (o turno não passa da meia-noite). */
export const EXPLICACAO_PLANTAO = 'O plantão que passa da meia-noite são dois turnos: um até 24:00 e outro desde 00:00 do dia seguinte.';

/** A mensagem do campo como a tela mostra (o fim antes do início ganha a explicação do plantão). */
export function mensagemDoCampo(campo: string, mensagem: string): string {
  return /\.fim$/.test(campo) && mensagem === 'O fim do turno é antes do início' ? `${mensagem}. ${EXPLICACAO_PLANTAO}` : mensagem;
}

/** Erros (ou avisos) por campo: a primeira mensagem de cada caminho ("turnos.0.inicio"). */
export function errosPorCampo(lista: readonly ErroDeCampo[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of lista) out[e.campo] ??= mensagemDoCampo(e.campo, e.mensagem);
  return out;
}

/** Os erros de um turno (para a linha da tabela no celular e o resumo do turno): os caminhos que começam por ele. */
export function errosDoTurno(erros: Readonly<Record<string, string>>, indice: number): string[] {
  const prefixo = `turnos.${indice}.`;
  return Object.entries(erros)
    .filter(([campo]) => campo.startsWith(prefixo))
    .map(([, m]) => m);
}

/**
 * O erro da API nos campos da tela: o 400 VALIDACAO traz `details: { path, message }[]` com o caminho no corpo ("grade."
 * na agenda nova; sem prefixo na versão nova); o código da agenda (422/409) vai para o campo do mapa `codigos`. O resto
 * é a mensagem geral do formulário.
 */
export function errosDoPedido(err: unknown, codigos: Readonly<Record<string, string>> = {}): { campos: Record<string, string>; geral: string | null } {
  const e = err as { code?: unknown; details?: unknown; message?: unknown } | null;
  const mensagem = typeof e?.message === 'string' && e.message ? e.message : 'Erro inesperado';
  if (e && e.code === 'VALIDACAO' && Array.isArray(e.details)) {
    const campos: Record<string, string> = {};
    for (const d of e.details as { path?: unknown; message?: unknown }[]) {
      if (typeof d?.path !== 'string' || typeof d.message !== 'string') continue;
      const campo = d.path.replace(/^grade\./, '');
      campos[campo] ??= mensagemDoCampo(campo, d.message);
    }
    return Object.keys(campos).length ? { campos, geral: null } : { campos, geral: mensagem };
  }
  if (e && typeof e.code === 'string' && codigos[e.code]) return { campos: { [codigos[e.code]!]: mensagem }, geral: null };
  return { campos: {}, geral: mensagem };
}

/** O campo da tela para o primeiro erro (para levar o foco a ele): na ordem do formulário. */
export function primeiroCampoComErro(erros: Readonly<Record<string, string>>, ordem: readonly string[]): string | null {
  for (const campo of ordem) if (erros[campo]) return campo;
  return Object.keys(erros)[0] ?? null;
}

/** A ordem dos campos do editor da grade (o foco vai ao primeiro com erro). */
export function ordemDosCamposDaGrade(f: GradeForm): string[] {
  const out = ['profissionalId', 'cbo', 'nome', 'horizonteDias', 'encaixesPorDia', 'vigenciaDe', 'vigenciaAte', 'turnos'];
  f.turnos.forEach((t, i) => {
    const p = `turnos.${i}`;
    out.push(`${p}.diaSemana`, `${p}.inicio`, `${p}.fim`, `${p}.modo`, `${p}.duracaoMin`, `${p}.vagasPorHorario`, `${p}.fichas`, `${p}.cotas`);
    t.cotas.forEach((_, j) => out.push(`${p}.cotas.${j}.tipo`, `${p}.cotas.${j}.cota`));
    out.push(`${p}.reservas`);
    t.reservas.forEach((_, j) => out.push(`${p}.reservas.${j}.unidadeId`, `${p}.reservas.${j}.vagas`));
  });
  out.push('motivo');
  return out;
}

/** Id do controle do campo (o editor usa o caminho com o prefixo da tela). */
export function idDoCampo(campo: string): string {
  return `grade-${campo.replace(/\./g, '-')}`;
}

/** Os parâmetros da agenda nova (fora da grade), conferidos na tela. */
export interface ParametrosForm {
  profissionalId: string;
  cbo: string;
  nome: string;
  horizonteDias: string;
  /** "" = sem limite. */
  encaixesPorDia: string;
  orientacoes: string;
}

export function validarParametros(p: ParametrosForm, opcoes: { agendaNova: boolean }): Record<string, string> {
  const erros: Record<string, string> = {};
  if (opcoes.agendaNova) {
    if (!p.profissionalId) erros.profissionalId = 'Escolha o profissional';
    if (!p.cbo) erros.cbo = 'Escolha a ocupação (CBO) do profissional na unidade';
  }
  if (p.nome.trim() && p.nome.trim().length < 3) erros.nome = 'Nome com pelo menos 3 letras (ou deixe em branco para o nome padrão)';
  if (p.nome.trim().length > 120) erros.nome = 'Nome com até 120 letras';
  const horizonte = inteiro(p.horizonteDias);
  if (horizonte === null || horizonte < LIMITES_GRADE.horizonteMin || horizonte > LIMITES_GRADE.horizonteMax) {
    erros.horizonteDias = `Horizonte de ${LIMITES_GRADE.horizonteMin} a ${LIMITES_GRADE.horizonteMax} dias`;
  }
  if (p.encaixesPorDia.trim() !== '' && (inteiro(p.encaixesPorDia) === null || inteiro(p.encaixesPorDia)! > 99)) erros.encaixesPorDia = 'Encaixes por dia de 0 a 99 (vazio: sem limite)';
  if (p.orientacoes.length > 1000) erros.orientacoes = 'Orientações com até 1.000 letras';
  return erros;
}

/** O nome padrão da agenda ("<ocupação> - <profissional>"), mostrado no campo vazio. */
export function nomePadraoDaAgenda(ocupacao: string | null | undefined, profissional: string | null | undefined): string {
  if (!profissional) return '';
  return ocupacao ? `${ocupacao} - ${profissional}` : profissional;
}

/** O motivo obrigatório (versão nova, encerrar, reabrir, desfazer, remover, lote): pelo menos 3 letras. */
export function validarMotivo(motivo: string): string | null {
  const t = motivo.trim();
  if (!t) return 'Informe o motivo';
  if (t.length < 3) return 'Motivo com pelo menos 3 letras';
  if (t.length > 500) return 'Motivo com até 500 letras';
  return null;
}

// ─── Versões e plano da versão nova ───────────────────────────────────────────

/** A versão gravada como as regras a leem. */
export interface VersaoGravada {
  id: string;
  numero: number;
  vigenciaDe: string;
  vigenciaAte: string | null;
  descartadaEm?: string | null;
  turnos: readonly TurnoDaGrade[];
}

/**
 * As versões como ficam com a nova (o plano de planejarNovaVersao aplicado): a que estava em vigor termina na véspera,
 * as que começariam dentro dela são descartadas e, se a nova tem fim, a grade anterior continua depois dele. É o que a
 * prévia usa para os dias antes e depois da nova.
 */
export function versoesComANova(existentes: readonly VersaoGravada[], nova: EntradaGrade): VersaoDaGrade[] {
  const validas = existentes.map((v) => ({ id: v.id, numero: v.numero, vigenciaDe: v.vigenciaDe, vigenciaAte: v.vigenciaAte, descartada: !!v.descartadaEm }));
  const plano = planejarNovaVersao(validas, { vigenciaDe: nova.vigenciaDe, vigenciaAte: nova.vigenciaAte });
  const out: VersaoDaGrade[] = existentes.map((v) => {
    const encerrar = plano.encerrar.find((e) => e.id === v.id);
    return {
      id: v.id,
      numero: v.numero,
      vigenciaDe: v.vigenciaDe,
      vigenciaAte: encerrar ? encerrar.vigenciaAte : v.vigenciaAte,
      turnos: v.turnos,
      descartada: !!v.descartadaEm || plano.descartar.includes(v.id),
    };
  });
  const comNova: VersaoDaGrade[] = [{ id: null, numero: plano.numero, vigenciaDe: nova.vigenciaDe, vigenciaAte: nova.vigenciaAte, turnos: nova.turnos }, ...out];
  if (plano.continuar) {
    const origem = existentes.find((v) => v.id === plano.continuar!.copiaDe);
    comNova.unshift({ id: null, numero: plano.continuar.numero, vigenciaDe: plano.continuar.vigenciaDe, vigenciaAte: plano.continuar.vigenciaAte, turnos: origem?.turnos ?? [] });
  }
  return comNova;
}

/** O que acontece com as versões ao gravar a nova, em frases (antes de gravar). */
export function planoEmTexto(existentes: readonly VersaoGravada[], nova: { vigenciaDe: string; vigenciaAte: string | null }): string[] {
  if (!dataValida(nova.vigenciaDe) || (nova.vigenciaAte !== null && (!dataValida(nova.vigenciaAte) || nova.vigenciaAte < nova.vigenciaDe))) return [];
  const plano = planejarNovaVersao(
    existentes.map((v) => ({ id: v.id, numero: v.numero, vigenciaDe: v.vigenciaDe, vigenciaAte: v.vigenciaAte, descartada: !!v.descartadaEm })),
    nova,
  );
  const numero = (id: string) => existentes.find((v) => v.id === id)?.numero ?? '?';
  const out = [`A grade nova será a versão ${plano.numero}, ${rotuloPeriodo(nova.vigenciaDe, nova.vigenciaAte)}.`];
  for (const e of plano.encerrar) out.push(`A versão ${numero(e.id)} passa a terminar em ${fmtData(e.vigenciaAte)}.`);
  for (const id of plano.descartar) out.push(`A versão ${numero(id)}, que ainda não começou, será descartada.`);
  if (plano.continuar) out.push(`Depois do fim da nova, a grade da versão ${numero(plano.continuar.copiaDe)} continua como versão ${plano.continuar.numero}, ${rotuloPeriodo(plano.continuar.vigenciaDe, plano.continuar.vigenciaAte)}.`);
  return out;
}

/** Situação da versão na linha do tempo. */
export type SituacaoVersao = 'DESCARTADA' | 'ENCERRADA' | 'EM_VIGOR' | 'FUTURA';
export const SITUACOES_VERSAO: Record<SituacaoVersao, string> = { DESCARTADA: 'Descartada', ENCERRADA: 'Encerrada', EM_VIGOR: 'Em vigor', FUTURA: 'Futura' };

export function situacaoDaVersao(v: Pick<VersaoGravada, 'vigenciaDe' | 'vigenciaAte' | 'descartadaEm'>, hoje: string): SituacaoVersao {
  if (v.descartadaEm) return 'DESCARTADA';
  if (v.vigenciaAte !== null && v.vigenciaAte < hoje) return 'ENCERRADA';
  if (v.vigenciaDe > hoje) return 'FUTURA';
  return 'EM_VIGOR';
}

// ─── Datas ────────────────────────────────────────────────────────────────────

/** "09/12/2026" de "2026-12-09" (data civil, sem fuso). */
export function fmtData(data: string | null | undefined): string {
  if (!data || !/^\d{4}-\d{2}-\d{2}/.test(data)) return '—';
  return `${data.slice(8, 10)}/${data.slice(5, 7)}/${data.slice(0, 4)}`;
}

/** "Qua, 09/12". */
export function fmtDiaCurto(data: string): string {
  return `${NOMES_DIAS_SEMANA_CURTOS[diaDaSemana(data)]}, ${data.slice(8, 10)}/${data.slice(5, 7)}`;
}

/** "Quarta-feira, 09/12/2026". */
export function fmtDiaLongo(data: string): string {
  return `${NOMES_DIAS_SEMANA[diaDaSemana(data)]}, ${fmtData(data)}`;
}

/** "de 01/12/2026 a 31/03/2027" ou "a partir de 01/12/2026". */
export function rotuloPeriodo(de: string, ate: string | null): string {
  return ate ? `de ${fmtData(de)} a ${fmtData(ate)}` : `a partir de ${fmtData(de)}`;
}

/** A vigência da lista: "Desde 01/12/2026", "01/12/2026 a 31/03/2027" ou "Sem grade em vigor". */
export function rotuloVigencia(v: Pick<VigenciaRef, 'de' | 'ate'> | null): string {
  if (!v) return 'Sem grade em vigor';
  return v.ate ? `${fmtData(v.de)} a ${fmtData(v.ate)}` : `Desde ${fmtData(v.de)}`;
}

/** Os anos de um período (os feriados se buscam por ano). */
export function anosDoPeriodo(de: string, ate: string): number[] {
  if (!dataValida(de) || !dataValida(ate) || ate < de) return [];
  const out: number[] = [];
  for (let a = Number(de.slice(0, 4)); a <= Number(ate.slice(0, 4)); a++) out.push(a);
  return out;
}

// ─── Prévia ───────────────────────────────────────────────────────────────────

/** Período padrão da prévia: 4 semanas a partir do começo da vigência (ou de hoje, se ela já começou). */
export function periodoPadraoDaPrevia(hoje: string, vigenciaDe: string): { de: string; ate: string } {
  const de = dataValida(vigenciaDe) && vigenciaDe > hoje ? vigenciaDe : hoje;
  return { de, ate: somarDias(de, 27) };
}

/** Confere o período da prévia (até LIMITES_GRADE.previaMaxDias dias). */
export function validarPeriodoDaPrevia(de: string, ate: string): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!dataValida(de)) erros.de = 'Data inicial inválida';
  if (!dataValida(ate)) erros.ate = 'Data final inválida';
  else if (dataValida(de) && ate < de) erros.ate = 'O fim do período é antes do início';
  else if (dataValida(de) && diasEntre(de, ate) + 1 > LIMITES_GRADE.previaMaxDias) erros.ate = `A prévia vai até ${LIMITES_GRADE.previaMaxDias} dias`;
  return erros;
}

/** Os feriados cadastrados (das respostas de cada ano) como a regra os lê, sem repetir o recorrente. */
export function feriadosParaRegras(listas: readonly (readonly FeriadoDto[])[]): FeriadoCadastrado[] {
  const porId = new Map<string, FeriadoCadastrado>();
  for (const lista of listas) {
    for (const f of lista) {
      if (!f.id || f.abrangencia === 'NACIONAL') continue;
      const atual = porId.get(f.id);
      // O recorrente vem com a data de cada ano: fica a mais antiga (a regra repete o recorrente nos anos seguintes).
      if (atual && atual.data <= f.data) continue;
      porId.set(f.id, { id: f.id, data: f.data, nome: f.nome, abrangencia: f.abrangencia as AbrangenciaFeriadoCadastrado, tipo: f.tipo, fecha: f.fecha, unidadeId: f.unidade?.id ?? null, recorrente: f.recorrente });
    }
  }
  return [...porId.values()];
}

/** Os bloqueios e ausências vigentes como a regra os lê. */
export function bloqueiosParaRegras(lista: readonly BloqueioDto[]): BloqueioVigente[] {
  return lista
    .filter((b) => b.situacao === 'VIGENTE')
    .map((b) => ({
      id: b.id,
      escopo: b.escopo,
      tipo: b.tipo,
      agendaId: b.agenda?.id ?? null,
      profissionalId: b.profissional?.id ?? null,
      unidadeId: b.unidade.id,
      inicio: new Date(b.inicio),
      fim: new Date(b.fim),
      motivo: b.motivo,
    }));
}

/**
 * A prévia na tela, com as mesmas regras da API (previaDoPeriodo e fechamentosDoDia): as vagas de cada dia pela grade,
 * fechadas pelos feriados, ausências e bloqueios. Na agenda nova, ainda sem id, valem a ausência do profissional e o
 * bloqueio da unidade (o bloqueio de agenda é de outra).
 */
export function montarPrevia(args: {
  de: string;
  ate: string;
  fuso: string;
  versoes: readonly VersaoDaGrade[];
  agenda: { id: string | null; profissionalId: string; unidadeId: string; encerradaAPartirDe?: string | null };
  profissionalAtivo: boolean;
  feriados: readonly FeriadoCadastrado[];
  bloqueios: readonly BloqueioVigente[];
}): DiaDaPrevia[] {
  if (Object.keys(validarPeriodoDaPrevia(args.de, args.ate)).length) return [];
  const agenda = { id: args.agenda.id ?? '', profissionalId: args.agenda.profissionalId, unidadeId: args.agenda.unidadeId, encerradaAPartirDe: args.agenda.encerradaAPartirDe ?? null };
  return previaDoPeriodo({
    de: args.de,
    ate: args.ate,
    fuso: args.fuso,
    unidadeId: args.agenda.unidadeId,
    versoes: args.versoes,
    feriados: args.feriados,
    fechamentos: (data) => fechamentosDoDia({ data, fuso: args.fuso, agenda, profissionalAtivo: args.profissionalAtivo, feriados: args.feriados, bloqueios: args.bloqueios }),
  });
}

/** Os totais da prévia (como RespostaPrevia.totais). */
export function totaisDaPrevia(dias: readonly DiaDaPrevia[]): { dias: number; diasComVagas: number; capacidade: number; bloqueadas: number; oferecidas: number } {
  return dias.reduce((t, d) => ({ dias: t.dias + 1, diasComVagas: t.diasComVagas + (d.oferecidas > 0 ? 1 : 0), capacidade: t.capacidade + d.capacidade, bloqueadas: t.bloqueadas + d.bloqueadas, oferecidas: t.oferecidas + d.oferecidas }), {
    dias: 0,
    diasComVagas: 0,
    capacidade: 0,
    bloqueadas: 0,
    oferecidas: 0,
  });
}

/** As semanas do calendário da prévia (domingo a sábado), com null antes do primeiro e depois do último dia. */
export function semanasDoCalendario<D extends { data: string; diaSemana: number }>(dias: readonly D[]): (D | null)[][] {
  if (!dias.length) return [];
  const celulas: (D | null)[] = [...Array<null>(dias[0]!.diaSemana).fill(null), ...dias];
  while (celulas.length % 7) celulas.push(null);
  const semanas: (D | null)[][] = [];
  for (let i = 0; i < celulas.length; i += 7) semanas.push(celulas.slice(i, i + 7));
  return semanas;
}

/** O dia da prévia em uma frase (o nome acessível da célula do calendário). */
export function descricaoDoDia(d: DiaDaPrevia): string {
  const dia = fmtDiaLongo(d.data);
  if (d.versao === null) return `${dia}: fora da vigência`;
  if (d.fechadoPor) return `${dia}: fechado, ${d.fechadoPor.descricao}`;
  if (d.capacidade === 0) return `${dia}: sem turno`;
  const fechadas = d.bloqueadas ? `, ${d.bloqueadas} fechadas` : '';
  return `${dia}: ${d.oferecidas} ${d.oferecidas === 1 ? 'vaga oferecida' : 'vagas oferecidas'} de ${d.capacidade}${fechadas}`;
}

/**
 * Os pontos facultativos do período que não fecham a agenda (a tela oferece o cadastro, com a escolha de fechar). O dia
 * que já fecha (um cadastrado com "fecha", um feriado, um bloqueio do dia inteiro) não entra: não há o que decidir.
 */
export function pontosQueNaoFecham(dias: readonly DiaDaPrevia[]): { data: string; nome: string }[] {
  return dias
    .filter((d) => !d.fechadoPor && !d.feriados.some((f) => f.fecha))
    .flatMap((d) => d.feriados.filter((f) => f.tipo === 'PONTO_FACULTATIVO' && !f.fecha).map((f) => ({ data: d.data, nome: f.nome })));
}

// ─── Lista das agendas ────────────────────────────────────────────────────────

export interface FiltroDaLista {
  texto: string;
  situacao: SituacaoAgenda | 'TODAS';
  profissionalId: string;
  cbo: string;
}

export const FILTRO_INICIAL: FiltroDaLista = { texto: '', situacao: 'ATIVA', profissionalId: '', cbo: '' };

/** As agendas que passam no filtro (texto sem acento em nome, código, profissional, ocupação, CBO e código antigo). */
export function filtrarAgendas<A extends ResumoAgenda>(lista: readonly A[], f: FiltroDaLista): A[] {
  const termos = semAcento(f.texto).split(/\s+/).filter(Boolean);
  return lista.filter((a) => {
    if (f.situacao !== 'TODAS' && a.situacao !== f.situacao) return false;
    if (f.profissionalId && a.profissional.id !== f.profissionalId) return false;
    if (f.cbo && a.cbo !== f.cbo) return false;
    if (!termos.length) return true;
    const alvo = semAcento([a.nome, String(a.codigo), a.profissional.nome, a.ocupacao ?? '', a.cbo, a.codigoLegado ?? ''].join(' '));
    return termos.every((t) => alvo.includes(t));
  });
}

/** As opções dos filtros (profissionais e especialidades das agendas), em ordem alfabética. */
export function opcoesDeFiltro(lista: readonly ResumoAgenda[]): { profissionais: { id: string; nome: string }[]; especialidades: { cbo: string; nome: string }[] } {
  const prof = new Map<string, string>();
  const esp = new Map<string, string>();
  for (const a of lista) {
    prof.set(a.profissional.id, a.profissional.nome);
    esp.set(a.cbo, a.ocupacao ?? `CBO ${a.cbo}`);
  }
  const ordem = (x: { nome: string }, y: { nome: string }) => x.nome.localeCompare(y.nome, 'pt-BR');
  return {
    profissionais: [...prof.entries()].map(([id, nome]) => ({ id, nome })).sort(ordem),
    especialidades: [...esp.entries()].map(([cbo, nome]) => ({ cbo, nome })).sort(ordem),
  };
}

/** Quantos filtros estão ligados (o botão do painel recolhível no celular mostra o número). */
export function filtrosLigados(f: FiltroDaLista): number {
  return [f.texto.trim() !== '', f.situacao !== 'ATIVA', !!f.profissionalId, !!f.cbo].filter(Boolean).length;
}

/** A frase do resultado da lista, anunciada ao leitor de tela. */
export function anuncioDaLista(mostradas: number, total: number): string {
  if (total === 0) return 'Nenhuma agenda na unidade.';
  if (mostradas === 0) return 'Nenhuma agenda com estes filtros.';
  return mostradas === total ? `${total} ${total === 1 ? 'agenda' : 'agendas'}.` : `${mostradas} de ${total} agendas.`;
}

// ─── Bloqueios e ausências ────────────────────────────────────────────────────

export interface BloqueioForm {
  escopo: EscopoBloqueio;
  tipo: TipoBloqueio;
  agendaId: string;
  profissionalId: string;
  diaInteiro: boolean;
  de: string;
  ate: string;
  horaInicio: string;
  horaFim: string;
  motivo: string;
}

export function bloqueioVazio(hoje: string, escopo: EscopoBloqueio = 'AGENDA'): BloqueioForm {
  return { escopo, tipo: escopo === 'PROFISSIONAL' ? 'FERIAS' : 'BLOQUEIO', agendaId: '', profissionalId: '', diaInteiro: true, de: hoje, ate: hoje, horaInicio: '', horaFim: '', motivo: '' };
}

/** Troca o escopo: o tipo acompanha (ausência no profissional; bloqueio nos outros). */
export function trocarEscopo(f: BloqueioForm, escopo: EscopoBloqueio): BloqueioForm {
  const tipo: TipoBloqueio = escopo === 'PROFISSIONAL' ? ((TIPOS_AUSENCIA as readonly string[]).includes(f.tipo) ? f.tipo : 'FERIAS') : 'BLOQUEIO';
  return { ...f, escopo, tipo };
}

export function formularioDoBloqueio(b: BloqueioDto): BloqueioForm {
  return {
    escopo: b.escopo,
    tipo: b.tipo,
    agendaId: b.agenda?.id ?? '',
    profissionalId: b.profissional?.id ?? '',
    diaInteiro: b.diaInteiro,
    de: b.de,
    ate: b.ate,
    horaInicio: b.horaInicio ?? '',
    horaFim: b.horaFim ?? '',
    motivo: b.motivo,
  };
}

/** Onde o bloqueio está no tempo: o que já começou só muda o fim e o motivo; o que já acabou não muda. */
export type EstadoDoBloqueio = 'FUTURO' | 'EM_CURSO' | 'PASSADO' | 'DESFEITO';

export function estadoDoBloqueio(b: Pick<BloqueioDto, 'inicio' | 'fim' | 'situacao'>, agora: Date): EstadoDoBloqueio {
  if (b.situacao === 'DESFEITO') return 'DESFEITO';
  if (new Date(b.fim) <= agora) return 'PASSADO';
  if (new Date(b.inicio) <= agora) return 'EM_CURSO';
  return 'FUTURO';
}

/** As ações do bloqueio na lista (com agenda.gerir). */
export function acoesDoBloqueio(b: Pick<BloqueioDto, 'inicio' | 'fim' | 'situacao'>, agora: Date, podeGerir: boolean): { alterar: boolean; desfazer: boolean; soFimEMotivo: boolean } {
  const estado = estadoDoBloqueio(b, agora);
  const ativo = podeGerir && (estado === 'FUTURO' || estado === 'EM_CURSO');
  return { alterar: ativo, desfazer: ativo, soFimEMotivo: estado === 'EM_CURSO' };
}

/**
 * Confere o bloqueio na tela (a API confere de novo): o alvo do escopo, o tipo, o período de hoje em diante (o que já
 * começou, só o fim não antes de hoje), as horas (sem dia inteiro, um período contínuo do primeiro ao último dia) e o
 * motivo.
 */
export function validarBloqueio(f: BloqueioForm, opcoes: { hoje: string; soFimEMotivo?: boolean }): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!opcoes.soFimEMotivo) {
    if (f.escopo === 'AGENDA' && !f.agendaId) erros.agendaId = 'Escolha a agenda';
    if (f.escopo === 'PROFISSIONAL' && !f.profissionalId) erros.profissionalId = 'Escolha o profissional';
    if (!tipoDoBloqueioValido(f.escopo, f.tipo)) erros.tipo = f.escopo === 'PROFISSIONAL' ? 'Escolha o tipo da ausência' : 'O bloqueio de agenda ou unidade é do tipo bloqueio';
    if (!dataValida(f.de)) erros.de = 'Informe o primeiro dia';
    else if (f.de < opcoes.hoje) erros.de = 'O bloqueio começa hoje ou depois: o passado da agenda não muda';
  }
  if (!dataValida(f.ate)) erros.ate = 'Informe o último dia';
  else if (dataValida(f.de) && f.ate < f.de) erros.ate = 'O último dia é antes do primeiro';
  else if (f.ate < opcoes.hoje) erros.ate = 'O fim não vai para antes de hoje';
  if (!f.diaInteiro) {
    const ini = minutosDoHorario(f.horaInicio);
    const fim = minutosDoHorario(f.horaFim);
    if (!opcoes.soFimEMotivo && (ini === null || ini >= 24 * 60)) erros.horaInicio = 'Hora do começo inválida (HH:MM)';
    if (fim === null || fim === 0) erros.horaFim = 'Hora do fim inválida (HH:MM, até 24:00)';
    else if (ini !== null && f.de === f.ate && fim <= ini) erros.horaFim = 'No mesmo dia, o fim é depois do começo';
  }
  const motivo = validarMotivo(f.motivo);
  if (motivo) erros.motivo = motivo;
  return erros;
}

/** O corpo do POST /agenda/bloqueios. */
export function corpoDoBloqueio(f: BloqueioForm): NovoBloqueio {
  return {
    escopo: f.escopo,
    tipo: f.tipo,
    agendaId: f.escopo === 'AGENDA' ? f.agendaId : null,
    profissionalId: f.escopo === 'PROFISSIONAL' ? f.profissionalId : null,
    diaInteiro: f.diaInteiro,
    de: f.de,
    ate: f.ate,
    horaInicio: f.diaInteiro ? null : f.horaInicio,
    horaFim: f.diaInteiro ? null : f.horaFim,
    motivo: f.motivo.trim(),
  };
}

/** O corpo do PATCH: só o que mudou (o que já começou, só o fim e o motivo). */
export function alteracaoDoBloqueio(f: BloqueioForm, original: BloqueioDto, soFimEMotivo: boolean): AlterarBloqueio {
  const out: AlterarBloqueio = {};
  if (!soFimEMotivo) {
    if (f.tipo !== original.tipo) out.tipo = f.tipo;
    if (f.diaInteiro !== original.diaInteiro) out.diaInteiro = f.diaInteiro;
    if (f.de !== original.de) out.de = f.de;
    if (!f.diaInteiro && f.horaInicio !== (original.horaInicio ?? '')) out.horaInicio = f.horaInicio;
    if (f.diaInteiro && original.horaInicio !== null) out.horaInicio = null;
  }
  if (f.ate !== original.ate) out.ate = f.ate;
  if (!f.diaInteiro && f.horaFim !== (original.horaFim ?? '')) out.horaFim = f.horaFim;
  if (f.diaInteiro && original.horaFim !== null && !soFimEMotivo) out.horaFim = null;
  if (f.motivo.trim() !== original.motivo) out.motivo = f.motivo.trim();
  return out;
}

/** O alvo do bloqueio na lista: a agenda, o profissional ou a unidade. */
export function alvoDoBloqueio(b: Pick<BloqueioDto, 'escopo' | 'agenda' | 'profissional' | 'unidade'>): string {
  if (b.escopo === 'AGENDA') return b.agenda ? `${b.agenda.codigo} · ${b.agenda.nome}` : 'Agenda';
  if (b.escopo === 'PROFISSIONAL') return b.profissional?.nome ?? 'Profissional';
  return b.unidade.nome;
}

/** O período do bloqueio: "10/12/2026 a 12/12/2026 (dia inteiro)" ou "10/12/2026 08:00 a 12/12/2026 12:00". */
export function periodoDoBloqueio(b: Pick<BloqueioDto, 'diaInteiro' | 'de' | 'ate' | 'horaInicio' | 'horaFim'>): string {
  if (b.diaInteiro) return b.de === b.ate ? `${fmtData(b.de)} (dia inteiro)` : `${fmtData(b.de)} a ${fmtData(b.ate)} (dias inteiros)`;
  if (b.de === b.ate) return `${fmtData(b.de)}, ${b.horaInicio ?? '?'}–${b.horaFim ?? '?'}`;
  return `${fmtData(b.de)} ${b.horaInicio ?? '?'} a ${fmtData(b.ate)} ${b.horaFim ?? '?'}`;
}

/** Os filtros da aba de bloqueios na query (FiltroBloqueios). */
export function consultaDosBloqueios(f: { de: string; ate: string; agendaId: string; profissionalId: string; escopo: EscopoBloqueio | ''; incluirDesfeitos: boolean }): string {
  const q = new URLSearchParams();
  if (dataValida(f.de)) q.set('de', f.de);
  if (dataValida(f.ate)) q.set('ate', f.ate);
  if (f.agendaId) q.set('agendaId', f.agendaId);
  if (f.profissionalId) q.set('profissionalId', f.profissionalId);
  if (f.escopo) q.set('escopo', f.escopo);
  if (f.incluirDesfeitos) q.set('incluirDesfeitos', 'true');
  const s = q.toString();
  return `/agenda/bloqueios${s ? `?${s}` : ''}`;
}

/** As mudanças de um evento ALTERADO do histórico, em frases ("Fim: 12/12/2026 → 15/12/2026"). */
export function diferencasDoEvento(dados: Record<string, unknown>): string[] {
  const antes = (dados.antes ?? {}) as Record<string, unknown>;
  const depois = (dados.depois ?? {}) as Record<string, unknown>;
  const nomes: Record<string, string> = { tipo: 'Tipo', diaInteiro: 'Dia inteiro', de: 'Primeiro dia', ate: 'Último dia', horaInicio: 'Hora do começo', horaFim: 'Hora do fim', motivo: 'Motivo' };
  const valor = (campo: string, v: unknown) => {
    if (v === null || v === undefined || v === '') return '—';
    if (campo === 'diaInteiro') return v ? 'sim' : 'não';
    if (campo === 'tipo' && typeof v === 'string') return TIPOS_BLOQUEIO[v as TipoBloqueio] ?? v;
    if ((campo === 'de' || campo === 'ate') && typeof v === 'string') return fmtData(v);
    return String(v);
  };
  return Object.keys(nomes)
    .filter((c) => c in depois && JSON.stringify(antes[c]) !== JSON.stringify(depois[c]))
    .map((c) => `${nomes[c]}: ${valor(c, antes[c])} → ${valor(c, depois[c])}`);
}

export const OPCOES_ESCOPO = Object.entries(ESCOPOS_BLOQUEIO) as [EscopoBloqueio, string][];

// ─── Feriados ─────────────────────────────────────────────────────────────────

export interface FeriadoForm {
  data: string;
  nome: string;
  abrangencia: AbrangenciaFeriadoCadastrado;
  tipo: TipoFeriado;
  fecha: boolean;
  /** Só a unidade da sessão (senão, todas as unidades). */
  soEstaUnidade: boolean;
  recorrente: boolean;
}

export function feriadoVazio(data: string): FeriadoForm {
  return { data, nome: '', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', fecha: true, soEstaUnidade: false, recorrente: false };
}

/** A sugestão (ponto facultativo nacional) no formulário: da instituição, com a escolha de fechar. */
export function feriadoDaSugestao(s: Pick<FeriadoDto, 'data' | 'nome'>): FeriadoForm {
  return { data: s.data, nome: s.nome, abrangencia: 'INSTITUCIONAL', tipo: 'PONTO_FACULTATIVO', fecha: true, soEstaUnidade: false, recorrente: false };
}

export function formularioDoFeriado(f: FeriadoDto): FeriadoForm {
  return {
    data: f.data,
    nome: f.nome,
    abrangencia: (f.abrangencia === 'NACIONAL' ? 'INSTITUCIONAL' : f.abrangencia) as AbrangenciaFeriadoCadastrado,
    tipo: f.tipo,
    fecha: f.fecha,
    soEstaUnidade: !!f.unidade,
    recorrente: f.recorrente,
  };
}

export function validarFeriado(f: FeriadoForm): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!dataValida(f.data)) erros.data = 'Informe a data';
  const nome = f.nome.trim();
  if (!nome) erros.nome = 'Informe o nome do feriado';
  else if (nome.length < 3) erros.nome = 'Nome com pelo menos 3 letras';
  else if (nome.length > 120) erros.nome = 'Nome com até 120 letras';
  return erros;
}

/** O feriado sempre fecha; o ponto facultativo, se a instituição escolher. */
export function feriadoFecha(f: Pick<FeriadoForm, 'tipo' | 'fecha'>): boolean {
  return f.tipo === 'FERIADO' || f.fecha;
}

export function corpoDoFeriado(f: FeriadoForm, unidadeId: string): NovoFeriado {
  return { data: f.data, nome: f.nome.trim(), abrangencia: f.abrangencia, tipo: f.tipo, fecha: feriadoFecha(f), unidadeId: f.soEstaUnidade ? unidadeId : null, recorrente: f.recorrente };
}

/** O PATCH do feriado: nome, tipo, fecha e recorrente (a data e a unidade não mudam). */
export function alteracaoDoFeriado(f: FeriadoForm, original: FeriadoDto): AlterarFeriado {
  const out: AlterarFeriado = {};
  if (f.nome.trim() !== original.nome) out.nome = f.nome.trim();
  if (f.tipo !== original.tipo) out.tipo = f.tipo;
  if (feriadoFecha(f) !== original.fecha) out.fecha = feriadoFecha(f);
  if (f.recorrente !== original.recorrente) out.recorrente = f.recorrente;
  return out;
}

/** Onde o feriado vale: "Todas as unidades" ou o nome da unidade. */
export function abrangenciaDoFeriado(f: Pick<FeriadoDto, 'abrangencia' | 'unidade'>): string {
  return `${ABRANGENCIAS_FERIADO[f.abrangencia]} · ${f.unidade ? f.unidade.nome : 'todas as unidades'}`;
}

export const OPCOES_ABRANGENCIA = (Object.entries(ABRANGENCIAS_FERIADO) as [keyof typeof ABRANGENCIAS_FERIADO, string][]).filter(([a]) => a !== 'NACIONAL') as [AbrangenciaFeriadoCadastrado, string][];

// ─── Tipos de vaga e unidades solicitantes ────────────────────────────────────

/** Confere o tipo de vaga novo: rótulo e o código (do rótulo, se em branco), sem repetir. */
export function validarTipoVaga(f: { rotulo: string; codigo: string }, existentes: readonly Pick<TipoVagaDto, 'codigo'>[]): { erros: Record<string, string>; codigo: string } {
  const erros: Record<string, string> = {};
  const rotulo = f.rotulo.trim();
  if (!rotulo) erros.rotulo = 'Informe o nome do tipo de vaga';
  else if (rotulo.length < 3) erros.rotulo = 'Nome com pelo menos 3 letras';
  else if (rotulo.length > 60) erros.rotulo = 'Nome com até 60 letras';
  const codigo = f.codigo.trim() ? f.codigo.trim().toUpperCase() : rotulo ? codigoTipoVaga(rotulo) : '';
  if (codigo && !codigoTipoVagaValido(codigo)) erros.codigo = 'Código com letras maiúsculas, números e _ (começa por letra; até 30)';
  else if (codigo && existentes.some((t) => t.codigo === codigo)) erros.codigo = 'Já existe tipo de vaga com este código';
  return { erros, codigo };
}

/** Confere a unidade solicitante externa: nome e o CNES (7 dígitos), que é opcional (sem ele, a API dá um provisório). */
export function validarUnidadeExterna(f: { nome: string; cnes: string }): Record<string, string> {
  const erros: Record<string, string> = {};
  const nome = f.nome.trim();
  if (!nome) erros.nome = 'Informe o nome da unidade';
  else if (nome.length < 3) erros.nome = 'Nome com pelo menos 3 letras';
  else if (nome.length > 120) erros.nome = 'Nome com até 120 letras';
  const cnes = f.cnes.replace(/\D/g, '');
  if (cnes && !isValidCnes(cnes)) erros.cnes = 'CNES com 7 dígitos (deixe em branco se não souber: a unidade fica com um CNES provisório)';
  return erros;
}

// ─── Agendados afetados e lote ────────────────────────────────────────────────

export interface GrupoDeAfetados {
  data: string;
  agendas: { agenda: AgendaRef; itens: AgendamentoAfetado[] }[];
  total: number;
}

/** Os afetados por data e, dentro dela, por agenda (na ordem do código), cada agenda na ordem dos horários. */
export function gruposDeAfetados(lista: readonly AgendamentoAfetado[]): GrupoDeAfetados[] {
  const porData = new Map<string, Map<string, { agenda: AgendaRef; itens: AgendamentoAfetado[] }>>();
  for (const a of lista) {
    const ag = a.agendamento;
    const dia = porData.get(ag.data) ?? new Map<string, { agenda: AgendaRef; itens: AgendamentoAfetado[] }>();
    const grupo = dia.get(ag.agenda.id) ?? { agenda: ag.agenda, itens: [] };
    grupo.itens.push(a);
    dia.set(ag.agenda.id, grupo);
    porData.set(ag.data, dia);
  }
  return [...porData.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([data, agendas]) => {
      const lista = [...agendas.values()].sort((a, b) => a.agenda.codigo - b.agenda.codigo);
      for (const g of lista) g.itens.sort((a, b) => a.agendamento.inicio.localeCompare(b.agendamento.inicio) || (a.agendamento.posicao ?? 0) - (b.agendamento.posicao ?? 0));
      return { data, agendas: lista, total: lista.reduce((s, g) => s + g.itens.length, 0) };
    });
}

/** O dia do agendamento na tela de agendamentos (?agenda=&data=). */
export function linkDoDia(a: { agenda: { id: string }; data: string }): string {
  return `/agenda?agenda=${encodeURIComponent(a.agenda.id)}&data=${a.data}`;
}

/** Os afetados na query (FiltroAfetados). */
export function consultaDosAfetados(f: { agendaId: string; profissionalId: string; de: string; ate: string }): string {
  const q = new URLSearchParams();
  if (f.agendaId) q.set('agendaId', f.agendaId);
  if (f.profissionalId) q.set('profissionalId', f.profissionalId);
  if (dataValida(f.de)) q.set('de', f.de);
  if (dataValida(f.ate)) q.set('ate', f.ate);
  const s = q.toString();
  return `/agenda/afetados${s ? `?${s}` : ''}`;
}

/** Até 200 agendamentos por lote (422 LOTE_GRANDE). */
export const LIMITE_DO_LOTE = 200;

/** Confere o lote: a seleção (1 a 200), o motivo, o canal e, no remanejamento, a agenda destino e a data. */
export function validarLote(f: { selecionados: number; acao: 'REMANEJAR' | 'CANCELAR'; agendaId: string; aPartirDe: string; motivo: string; canal: string }, hoje: string): Record<string, string> {
  const erros: Record<string, string> = {};
  if (f.selecionados === 0) erros.selecao = 'Escolha pelo menos um agendamento';
  else if (f.selecionados > LIMITE_DO_LOTE) erros.selecao = `Até ${LIMITE_DO_LOTE} agendamentos por lote: escolha menos`;
  if (f.acao === 'REMANEJAR') {
    if (!f.agendaId) erros.agendaId = 'Escolha a agenda destino';
    if (f.aPartirDe && (!dataValida(f.aPartirDe) || f.aPartirDe < hoje)) erros.aPartirDe = 'Data de hoje em diante';
  }
  if (!(CANAIS_DA_EQUIPE as readonly string[]).includes(f.canal)) erros.canal = 'Escolha o canal';
  const motivo = validarMotivo(f.motivo);
  if (motivo) erros.motivo = motivo;
  return erros;
}

/** Celular com DDD (11 dígitos, ou 13 com o 55): o número que recebe WhatsApp. */
export function celularComDdd(telefone: string): string | null {
  const d = telefone.replace(/\D/g, '');
  const nacional = (d.length === 12 || d.length === 13) && d.startsWith('55') ? d.slice(2) : d;
  return nacional.length === 11 && nacional[2] === '9' ? nacional : null;
}

/** O link do WhatsApp com o texto pronto (só para celular). */
export function linkWhatsApp(telefone: string, mensagem: string): string | null {
  const cel = celularComDdd(telefone);
  return cel ? `https://wa.me/55${cel}?text=${encodeURIComponent(mensagem)}` : null;
}

/** O link para ligar ("tel:+5563999990001"); o número gravado com o 55 do país fica sem repetir. */
export function linkDoTelefone(telefone: string): string {
  const d = telefone.replace(/\D/g, '');
  const nacional = (d.length === 12 || d.length === 13) && d.startsWith('55') ? d.slice(2) : d;
  return nacional.length === 10 || nacional.length === 11 ? `tel:+55${nacional}` : `tel:${nacional}`;
}

/** Todos os avisos em um texto (copiar de uma vez): a pessoa, os telefones e a mensagem de cada um. */
export function textoDosAvisos(avisos: readonly Aviso[], formatarTelefone: (t: string) => string): string {
  return avisos.map((a) => [`${a.paciente.nome}: ${a.telefones.length ? a.telefones.map(formatarTelefone).join(', ') : 'sem telefone'}`, a.mensagem].join('\n')).join('\n\n');
}

/** Os avisos de quem não tem telefone (avisar de outro jeito: na recepção, pelo agente de saúde). */
export function avisosSemTelefone(avisos: readonly Aviso[]): Aviso[] {
  return avisos.filter((a) => a.telefones.length === 0);
}

export const OPCOES_CANAL = CANAIS_DA_EQUIPE as readonly CanalDaEquipe[];

/** O erro do lote no campo do diálogo (o resto é a mensagem geral). */
export const ERROS_DO_LOTE: Readonly<Record<string, string>> = {
  LOTE_GRANDE: 'selecao',
  AGENDA_ENCERRADA: 'agendaId',
  AGENDA_SEM_VAGAS: 'agendaId',
  FORA_DO_HORIZONTE: 'aPartirDe',
  DIA_PASSADO: 'aPartirDe',
};

/** O corpo do lote: remanejar (a agenda destino, a partir da data, ou de agora) ou cancelar. */
export function corpoDoLote(f: { acao: 'REMANEJAR' | 'CANCELAR'; agendamentos: readonly string[]; agendaId: string; aPartirDe: string; motivo: string; canal: CanalDaEquipe }): RemanejarLote | CancelarLote {
  const base = { agendamentos: [...f.agendamentos], motivo: f.motivo.trim(), canal: f.canal };
  return f.acao === 'REMANEJAR' ? { ...base, destino: { agendaId: f.agendaId, aPartirDe: f.aPartirDe || null } } : base;
}

/** A agenda destino que o diálogo do lote sugere: a dos selecionados, se for uma só e ainda oferecer vagas. */
export function destinoSugerido(selecionados: readonly AgendamentoAfetado[], agendas: readonly Pick<ResumoAgenda, 'id' | 'ofereceVagas'>[]): string {
  const ids = new Set(selecionados.map((a) => a.agendamento.agenda.id));
  const [unica] = [...ids];
  return ids.size === 1 && agendas.some((a) => a.id === unica && a.ofereceVagas) ? unica! : '';
}

/** O resultado do lote em uma frase ("3 remanejados e 1 recusado."). */
export function resumoDoLote(r: Pick<ResultadoLote, 'feitos' | 'recusados'>, acao: 'REMANEJAR' | 'CANCELAR'): string {
  const feito = acao === 'REMANEJAR' ? ['remanejado', 'remanejados'] : ['cancelado', 'cancelados'];
  const partes = [`${r.feitos.length} ${r.feitos.length === 1 ? feito[0] : feito[1]}`];
  if (r.recusados.length) partes.push(`${r.recusados.length} ${r.recusados.length === 1 ? 'recusado' : 'recusados'}`);
  return `${partes.join(' e ')}.`;
}

// ─── Encaixe ──────────────────────────────────────────────────────────────────

export interface EncaixeForm {
  pacienteId: string;
  agendaId: string;
  data: string;
  /** "" = o início do turno que ainda não acabou (o padrão da API). */
  hora: string;
  tipo: string;
  solicitanteId: string;
  canal: CanalDaEquipe;
  motivo: string;
  observacao: string;
}

export function encaixeVazio(hoje: string, solicitanteId: string, tipo: string, agendaId = ''): EncaixeForm {
  return { pacienteId: '', agendaId, data: hoje, hora: '', tipo, solicitanteId, canal: 'RECEPCAO', motivo: '', observacao: '' };
}

/** O uso do limite de encaixes do dia ("2 de 3 encaixes neste dia"): contam os que ocupam, como em conferirEncaixe. */
export function usoDosEncaixes(dia: { encaixes: readonly Pick<ItemAgendamento, 'situacao'>[]; agenda: Pick<ResumoAgenda, 'encaixesPorDia'> }): { usados: number; limite: number | null; esgotado: boolean; texto: string } {
  const usados = dia.encaixes.filter((e) => SITUACOES_QUE_OCUPAM.includes(e.situacao)).length;
  const limite = dia.agenda.encaixesPorDia;
  if (limite === null) return { usados, limite, esgotado: false, texto: `${usados} ${usados === 1 ? 'encaixe' : 'encaixes'} neste dia (sem limite)` };
  if (limite === 0) return { usados, limite, esgotado: true, texto: 'Esta agenda não aceita encaixe' };
  const esgotado = usados >= limite;
  return { usados, limite, esgotado, texto: `${usados} de ${limite} ${limite === 1 ? 'encaixe' : 'encaixes'} neste dia${esgotado ? ': limite atingido' : ''}` };
}

/** A hora cai dentro de um dos turnos do dia (janelas "07:00–11:00", o fim fora). */
export function horaNoTurno(hora: string, janelas: readonly string[]): boolean {
  const m = minutosDoHorario(hora);
  if (m === null) return false;
  return janelas.some((j) => {
    const [ini, fim] = j.split('–').map((x) => minutosDoHorario(x.trim()));
    return ini != null && fim != null && m >= ini && m < fim;
  });
}

/**
 * Confere o encaixe na tela (a API confere de novo, com o dia travado): a pessoa, a agenda, a data de hoje em diante (e
 * no horizonte, quando o dia carregado diz que passou dele: `alemDoHorizonte` com os dias), a hora (vazia: o início do
 * turno que ainda não acabou; senão dentro de um turno do dia, quando os turnos são conhecidos), o tipo, o canal e o
 * motivo.
 */
export function validarEncaixe(f: EncaixeForm, opcoes: { hoje: string; janelas?: readonly string[] | null; alemDoHorizonte?: number | null }): Record<string, string> {
  const erros: Record<string, string> = {};
  if (!f.pacienteId) erros.pacienteId = 'Escolha a pessoa';
  if (!f.agendaId) erros.agendaId = 'Escolha a agenda';
  if (!dataValida(f.data)) erros.data = 'Informe a data';
  else if (f.data < opcoes.hoje) erros.data = 'O encaixe é de hoje em diante';
  else if (opcoes.alemDoHorizonte != null) erros.data = `Data além do horizonte de marcação da agenda (${opcoes.alemDoHorizonte} dias)`;
  if (f.hora) {
    const m = minutosDoHorario(f.hora);
    if (m === null || m >= 24 * 60) erros.hora = 'Hora inválida (HH:MM)';
    else if (opcoes.janelas && !horaNoTurno(f.hora, opcoes.janelas)) erros.hora = opcoes.janelas.length ? `Fora dos turnos do dia (${opcoes.janelas.join(', ')})` : 'A agenda não tem turno neste dia';
  }
  if (!f.tipo) erros.tipo = 'Escolha o tipo de vaga';
  if (!(CANAIS_DA_EQUIPE as readonly string[]).includes(f.canal)) erros.canal = 'Escolha o canal';
  const motivo = validarMotivo(f.motivo);
  if (motivo) erros.motivo = motivo;
  if (f.observacao.length > 500) erros.observacao = 'Observação com até 500 letras';
  return erros;
}

/** O corpo do POST /agenda/encaixes. */
export function corpoDoEncaixe(f: EncaixeForm): Encaixe {
  return {
    agendaId: f.agendaId,
    pacienteId: f.pacienteId,
    data: f.data,
    hora: f.hora || null,
    tipo: f.tipo,
    solicitanteId: f.solicitanteId || null,
    canal: f.canal,
    motivo: f.motivo.trim(),
    observacao: f.observacao.trim() || null,
  };
}

/** O erro do encaixe no campo do diálogo (as recusas de RECUSAS_ENCAIXE e os erros da agenda). */
export const ERROS_DO_ENCAIXE: Readonly<Record<string, string>> = {
  ENCAIXE_FORA_DO_TURNO: 'hora',
  ENCAIXE_FECHADO: 'hora',
  ENCAIXE_PASSADO: 'hora',
  LIMITE_DE_ENCAIXES: 'data',
  FORA_DO_HORIZONTE: 'data',
  DIA_PASSADO: 'data',
  PACIENTE_JA_MARCADO_NO_DIA: 'pacienteId',
  PACIENTE_FALECIDO: 'pacienteId',
  PACIENTE_UNIFICADO: 'pacienteId',
  AGENDA_ENCERRADA: 'agendaId',
  AGENDA_SEM_VAGAS: 'agendaId',
  TIPO_VAGA_INATIVO: 'tipo',
};

// ─── Atalhos de teclado ───────────────────────────────────────────────────────

/** Os atalhos da agenda (Alt+Shift, pelo `code` da tecla: funciona com o Option do Mac e em qualquer teclado). */
export type Atalho = 'NOVO' | 'ANTERIOR' | 'SEGUINTE' | 'HOJE' | 'ENCAIXE';

const TECLAS: Record<string, Atalho> = { KeyN: 'NOVO', ArrowLeft: 'ANTERIOR', ArrowRight: 'SEGUINTE', KeyH: 'HOJE', KeyE: 'ENCAIXE' };

/** O valor de aria-keyshortcuts e o texto do título de cada atalho. */
export const ATALHOS: Record<Atalho, { aria: string; texto: string }> = {
  NOVO: { aria: 'Alt+Shift+N', texto: 'Alt+Shift+N' },
  ANTERIOR: { aria: 'Alt+Shift+ArrowLeft', texto: 'Alt+Shift+←' },
  SEGUINTE: { aria: 'Alt+Shift+ArrowRight', texto: 'Alt+Shift+→' },
  HOJE: { aria: 'Alt+Shift+H', texto: 'Alt+Shift+H' },
  ENCAIXE: { aria: 'Alt+Shift+E', texto: 'Alt+Shift+E' },
};

/** O atalho salvar dos diálogos (Ctrl+Enter), para o título e aria-keyshortcuts do botão. */
export const ATALHO_SALVAR = { aria: 'Control+Enter', texto: 'Ctrl+Enter' };

/** Elemento em que se digita (o atalho não dispara dentro dele). */
export function emCampoDeTexto(alvo: { tagName?: string; type?: string; isContentEditable?: boolean } | null | undefined): boolean {
  if (!alvo?.tagName) return false;
  const tag = alvo.tagName.toUpperCase();
  if (alvo.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes((alvo.type ?? 'text').toLowerCase());
}

/**
 * O atalho da tecla: Alt+Shift e a tecla (sem Ctrl nem Meta), fora dos campos de texto e com nenhum diálogo aberto.
 * Nenhum atalho de uma tecla só (WCAG 2.1.4).
 */
export function atalhoDoTeclado(
  e: { altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; code: string; repeat?: boolean; target?: unknown },
  opcoes: { dialogoAberto?: boolean } = {},
): Atalho | null {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.repeat || opcoes.dialogoAberto) return null;
  if (emCampoDeTexto(e.target as { tagName?: string; type?: string; isContentEditable?: boolean } | null)) return null;
  return TECLAS[e.code] ?? null;
}

/** Os nomes dos modos para o seletor do turno. */
export const OPCOES_MODO = Object.entries(MODOS_AGENDA) as [ModoAgenda, string][];

/** Os dias da semana para o seletor do turno, de segunda a domingo. */
export const OPCOES_DIA = DIAS_DA_GRADE.map((d) => [d, NOMES_DIAS_SEMANA[d]!] as const);

/** As datas de uma semana a partir de `de` (para o passo da prévia). */
export function semanaSeguinte(periodo: { de: string; ate: string }, passo: 1 | -1): { de: string; ate: string } {
  return { de: somarDias(periodo.de, 7 * passo), ate: somarDias(periodo.ate, 7 * passo) };
}

