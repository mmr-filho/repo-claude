import { validarGrade, type BloqueioDto, type DiaDaPrevia, type FeriadoDto, type ResumoAgenda, type TurnoDaGrade } from '@omnisaude/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ATALHOS,
  EXPLICACAO_PLANTAO,
  FILTRO_INICIAL,
  anuncioDaLista,
  atalhoDoTeclado,
  bloqueiosParaRegras,
  completarHorario,
  copiarTurno,
  descricaoDoDia,
  emCampoDeTexto,
  errosDoPedido,
  errosDoTurno,
  errosPorCampo,
  feriadosParaRegras,
  filtrarAgendas,
  filtrosLigados,
  fmtData,
  fmtDiaCurto,
  fmtDiaLongo,
  gradeDoFormulario,
  gradeVazia,
  idDoCampo,
  inteiro,
  listaDeDias,
  mascaraHorario,
  montarPrevia,
  nomePadraoDaAgenda,
  opcoesDeFiltro,
  ordemDosCamposDaGrade,
  periodoPadraoDaPrevia,
  planoEmTexto,
  pontosQueNaoFecham,
  primeiroCampoComErro,
  repetirTurno,
  resumoDasCotas,
  resumoDoTurno,
  rotuloDosModos,
  rotuloPeriodo,
  rotuloVigencia,
  semAcento,
  semanaSeguinte,
  semanasDoCalendario,
  situacaoDaVersao,
  soDigitos,
  tiposPadrao,
  totaisDaPrevia,
  turnoDoFormulario,
  turnoPadrao,
  turnoSeguinte,
  turnosDoFormulario,
  vagasDaLinha,
  vagasPorSemana,
  validarMotivo,
  validarParametros,
  validarPeriodoDaPrevia,
  validarTipoVaga,
  validarUnidadeExterna,
  versoesComANova,
  type GradeForm,
  type TurnoForm,
  type VersaoGravada,
} from '../src/components/agenda/agenda-regras';
import { Previa } from '../src/components/agenda/previa';
import { atalhoDeSalvar, focoDeVolta } from '../src/components/ui/dialog';

/*
 * Fase 1, entrega 2 (Agenda), etapa AGENDAS: as regras da tela Gerar agenda, sem React e com dados inventados. O
 * formulário da grade e a EntradaGrade do contrato, o erro de validarGrade e do 400 VALIDACAO no campo da tela (com a
 * explicação do plantão), "Repetir nos dias", o plano da versão nova, a prévia das vagas com as regras de
 * @omnisaude/shared (o feriado nacional fecha, o ponto facultativo nacional não, o cadastrado com "fecha" sim, a
 * ausência e o bloqueio de parte do turno), os filtros da lista, os textos e os atalhos de teclado.
 */

const FUSO = 'America/Sao_Paulo';
const TIPOS = ['PRIMEIRA_CONSULTA', 'RETORNO'];

/** Turno de hora marcada das 07:00 às 11:00, de 20 minutos e uma vaga por horário (12 vagas). */
const manha = (diaSemana: number, extra: Partial<TurnoForm> = {}): TurnoForm => ({ ...turnoPadrao(diaSemana, TIPOS), ...extra });

/** A grade de segunda a sexta, das 07:00 às 11:00. */
const semanaUtil = (): TurnoDaGrade[] => [1, 2, 3, 4, 5].map((d) => turnoDoFormulario(manha(d)));

function agenda(extra: Partial<ResumoAgenda> = {}): ResumoAgenda {
  return {
    id: 'ag1',
    codigo: 12,
    nome: 'Clínica médica - Dra. Ana Exemplo',
    unidade: { id: 'u1', cnes: '9000001', nome: 'UBS Jardim Inventado', externa: false },
    profissional: { id: 'p1', nome: 'Ana Exemplo', ativo: true },
    cbo: '225125',
    ocupacao: 'Médico clínico',
    situacao: 'ATIVA',
    vigente: { versaoId: 'v1', numero: 1, de: '2026-01-05', ate: null, modos: ['HORA_MARCADA'] },
    proxima: null,
    vagasPorSemana: 60,
    horizonteDias: 90,
    encaixesPorDia: 2,
    ofereceVagas: true,
    motivoSemVagas: null,
    codigoLegado: null,
    ...extra,
  };
}

describe('campos da grade: horário e números digitados', () => {
  it('a máscara do horário e o completar ao sair do campo', () => {
    expect(mascaraHorario('0730')).toBe('07:30');
    expect(mascaraHorario('07')).toBe('07');
    expect(mascaraHorario('7:3a0')).toBe('73:0');
    expect(mascaraHorario('24000')).toBe('24:00');
    expect(completarHorario('7')).toBe('07:00');
    expect(completarHorario('13')).toBe('13:00');
    expect(completarHorario('730')).toBe('07:30');
    expect(completarHorario('1330')).toBe('13:30');
    expect(completarHorario('')).toBe('');
  });

  it('só dígitos, o inteiro do campo (vazio é null, não 0) e a busca sem acento', () => {
    expect(soDigitos('1a2b3', 2)).toBe('12');
    expect(inteiro('')).toBeNull();
    expect(inteiro(' 12 ')).toBe(12);
    expect(inteiro('1.5')).toBeNull();
    expect(semAcento('Médico CLÍNICO')).toBe('medico clinico');
  });
});

describe('formulário da grade ↔ EntradaGrade do contrato', () => {
  it('o turno padrão é hora marcada das 07:00 às 11:00, de 20 minutos, com os tipos do sistema sem teto', () => {
    const t = turnoDoFormulario(manha(1));
    expect(t).toEqual({ diaSemana: 1, inicio: '07:00', fim: '11:00', modo: 'HORA_MARCADA', duracaoMin: 20, vagasPorHorario: 1, fichas: null, cotas: TIPOS.map((tipo) => ({ tipo, cota: null })), reservas: [] });
    expect(vagasDaLinha(manha(1))).toBe(12);
  });

  it('na ordem de chegada valem as fichas (a duração some e cada ficha é de uma pessoa)', () => {
    const t = turnoDoFormulario(manha(2, { modo: 'ORDEM_CHEGADA', fichas: '15', duracaoMin: '20', vagasPorHorario: '3' }));
    expect(t.duracaoMin).toBeNull();
    expect(t.vagasPorHorario).toBe(1);
    expect(t.fichas).toBe(15);
    expect(vagasDaLinha(manha(2, { modo: 'ORDEM_CHEGADA', fichas: '15' }))).toBe(15);
  });

  it('a cota vazia é sem teto; a cota digitada vira número; a reserva leva a unidade e as vagas', () => {
    const t = turnoDoFormulario(
      manha(1, {
        cotas: [
          { tipo: 'PRIMEIRA_CONSULTA', cota: '8' },
          { tipo: 'RETORNO', cota: '' },
        ],
        reservas: [{ unidadeId: 'u9', vagas: '2' }],
      }),
    );
    expect(t.cotas).toEqual([
      { tipo: 'PRIMEIRA_CONSULTA', cota: 8 },
      { tipo: 'RETORNO', cota: null },
    ]);
    expect(t.reservas).toEqual([{ unidadeId: 'u9', vagas: 2 }]);
  });

  it('o turno incompleto não conta vagas (sem duração, sem fichas, fim antes do início)', () => {
    expect(vagasDaLinha(manha(1, { duracaoMin: '' }))).toBe(0);
    expect(vagasDaLinha(manha(1, { modo: 'ORDEM_CHEGADA', fichas: '' }))).toBe(0);
    expect(vagasDaLinha(manha(1, { inicio: '11:00', fim: '07:00' }))).toBe(0);
  });

  it('a vigência sem fim vai como null; a grade gravada volta ao formulário igual', () => {
    const f: GradeForm = { vigenciaDe: '2027-01-04', vigenciaAte: '', turnos: [manha(1), manha(3, { modo: 'ORDEM_CHEGADA', fichas: '10' })] };
    const entrada = gradeDoFormulario(f);
    expect(entrada.vigenciaAte).toBeNull();
    expect(gradeDoFormulario({ ...f, vigenciaAte: '2027-06-30' }).vigenciaAte).toBe('2027-06-30');
    const deVolta = turnosDoFormulario(entrada.turnos).map(turnoDoFormulario);
    expect(deVolta).toEqual(entrada.turnos);
    expect(vagasPorSemana(entrada.turnos)).toBe(22);
  });

  it('os tipos do turno novo: primeira consulta e retorno se ativos; senão, o primeiro ativo', () => {
    expect(
      tiposPadrao([
        { codigo: 'RETORNO', ativo: true },
        { codigo: 'PRIMEIRA_CONSULTA', ativo: true },
        { codigo: 'PREVENTIVO', ativo: true },
      ]),
    ).toEqual(['PRIMEIRA_CONSULTA', 'RETORNO']);
    expect(
      tiposPadrao([
        { codigo: 'PRIMEIRA_CONSULTA', ativo: false },
        { codigo: 'PREVENTIVO', ativo: true },
      ]),
    ).toEqual(['PREVENTIVO']);
    expect(gradeVazia('2027-01-04', TIPOS).turnos).toHaveLength(1);
  });

  it('"Adicionar turno" copia o último para o dia seguinte; a cópia tem chave nova e cotas próprias', () => {
    const sexta = manha(5);
    const novo = turnoSeguinte([sexta], TIPOS);
    expect(novo.diaSemana).toBe(6);
    expect(turnoSeguinte([manha(6)], TIPOS).diaSemana).toBe(0);
    const copia = copiarTurno(sexta);
    expect(copia.chave).not.toBe(sexta.chave);
    copia.cotas[0]!.cota = '3';
    expect(sexta.cotas[0]!.cota).toBe('');
  });
});

describe('validação no campo da tela', () => {
  const hoje = '2026-12-09';
  const validar = (f: GradeForm) => errosPorCampo(validarGrade(gradeDoFormulario(f), { hoje, tiposAtivos: TIPOS }).erros);

  it('o fim antes do início leva a explicação do plantão que passa da meia-noite', () => {
    const erros = validar({ vigenciaDe: hoje, vigenciaAte: '', turnos: [manha(1, { inicio: '19:00', fim: '07:00' })] });
    expect(erros['turnos.0.fim']).toBe(`O fim do turno é antes do início. ${EXPLICACAO_PLANTAO}`);
    expect(errosDoTurno(erros, 0)).toContain(erros['turnos.0.fim']);
    expect(errosDoTurno(erros, 1)).toEqual([]);
  });

  it('o plantão em dois turnos (até 24:00 e desde 00:00) passa', () => {
    expect(validar({ vigenciaDe: hoje, vigenciaAte: '', turnos: [manha(1, { inicio: '19:00', fim: '24:00', duracaoMin: '60' }), manha(2, { inicio: '00:00', fim: '07:00', duracaoMin: '60' })] })).toEqual({});
  });

  it('turnos sobrepostos no mesmo dia: o erro vai no início de cada um', () => {
    const erros = validar({ vigenciaDe: hoje, vigenciaAte: '', turnos: [manha(1), manha(1, { inicio: '10:00', fim: '12:00' })] });
    expect(erros['turnos.0.inicio']).toMatch(/^Sobrepõe o turno 10:00–12:00/);
    expect(erros['turnos.1.inicio']).toMatch(/^Sobrepõe o turno 07:00–11:00/);
  });

  it('a vigência no passado e a cota acima das vagas ficam no próprio campo', () => {
    const erros = validar({ vigenciaDe: '2026-12-01', vigenciaAte: '', turnos: [manha(1, { cotas: [{ tipo: 'RETORNO', cota: '13' }] })] });
    expect(erros.vigenciaDe).toMatch(/hoje ou depois/);
    expect(erros['turnos.0.cotas.0.cota']).toBe('A cota passa das 12 vagas do turno');
  });

  it('o primeiro erro na ordem do formulário (o foco vai para ele) e o id do controle', () => {
    const f: GradeForm = { vigenciaDe: '2026-12-01', vigenciaAte: '', turnos: [manha(1, { fim: '06:00' })] };
    const erros = { 'turnos.0.fim': 'x', vigenciaDe: 'y', motivo: 'z' };
    expect(primeiroCampoComErro(erros, ordemDosCamposDaGrade(f))).toBe('vigenciaDe');
    expect(primeiroCampoComErro({ 'turnos.0.fim': 'x', motivo: 'z' }, ordemDosCamposDaGrade(f))).toBe('turnos.0.fim');
    expect(primeiroCampoComErro({ desconhecido: 'x' }, ordemDosCamposDaGrade(f))).toBe('desconhecido');
    expect(idDoCampo('turnos.0.cotas.1.cota')).toBe('grade-turnos-0-cotas-1-cota');
  });

  it('o 400 VALIDACAO da agenda nova (caminho com "grade.") e o código da agenda vão para o campo', () => {
    const validacao = {
      code: 'VALIDACAO',
      message: 'Dados inválidos',
      details: [
        { path: 'grade.turnos.0.fim', message: 'O fim do turno é antes do início' },
        { path: 'profissionalId', message: 'Obrigatório' },
      ],
    };
    expect(errosDoPedido(validacao)).toEqual({ campos: { 'turnos.0.fim': `O fim do turno é antes do início. ${EXPLICACAO_PLANTAO}`, profissionalId: 'Obrigatório' }, geral: null });
    expect(errosDoPedido({ code: 'PROFISSIONAL_INVALIDO', message: 'O profissional precisa estar ativo' }, { PROFISSIONAL_INVALIDO: 'profissionalId' })).toEqual({
      campos: { profissionalId: 'O profissional precisa estar ativo' },
      geral: null,
    });
    expect(errosDoPedido({ code: 'OPERACAO_SIMULTANEA', message: 'Outra pessoa mudou' })).toEqual({ campos: {}, geral: 'Outra pessoa mudou' });
    expect(errosDoPedido(new Error(''))).toEqual({ campos: {}, geral: 'Erro inesperado' });
  });

  it('os parâmetros da agenda nova e o motivo', () => {
    const base = { profissionalId: '', cbo: '', nome: '', horizonteDias: '90', encaixesPorDia: '', orientacoes: '' };
    expect(Object.keys(validarParametros(base, { agendaNova: true })).sort()).toEqual(['cbo', 'profissionalId']);
    expect(validarParametros(base, { agendaNova: false })).toEqual({});
    expect(validarParametros({ ...base, horizonteDias: '0' }, { agendaNova: false }).horizonteDias).toBe('Horizonte de 1 a 366 dias');
    expect(validarParametros({ ...base, horizonteDias: '367' }, { agendaNova: false }).horizonteDias).toBeTruthy();
    expect(validarParametros({ ...base, encaixesPorDia: '100' }, { agendaNova: false }).encaixesPorDia).toBeTruthy();
    expect(validarParametros({ ...base, nome: 'AB' }, { agendaNova: false }).nome).toBeTruthy();
    expect(validarMotivo('')).toBe('Informe o motivo');
    expect(validarMotivo(' ab ')).toBe('Motivo com pelo menos 3 letras');
    expect(validarMotivo('Férias da equipe')).toBeNull();
    expect(validarMotivo('x'.repeat(501))).toBe('Motivo com até 500 letras');
    expect(nomePadraoDaAgenda('Médico clínico', 'Ana Exemplo')).toBe('Médico clínico - Ana Exemplo');
    expect(nomePadraoDaAgenda(null, 'Ana Exemplo')).toBe('Ana Exemplo');
  });
});

describe('"Repetir nos dias"', () => {
  it('copia o turno para os dias escolhidos e pula o dia em que se sobreporia', () => {
    const turnos = [manha(1), manha(3, { inicio: '08:00', fim: '12:00' })];
    const r = repetirTurno(turnos, 0, [2, 3, 4, 1]);
    expect(r.pulados).toEqual([3]);
    expect(r.turnos.map((t) => `${t.diaSemana} ${t.inicio}`)).toEqual(['1 07:00', '2 07:00', '3 08:00', '4 07:00']);
    expect(new Set(r.turnos.map((t) => t.chave)).size).toBe(4);
    expect(listaDeDias([4, 2])).toBe('Ter e Qui');
    expect(listaDeDias([0, 1, 6])).toBe('Seg, Sáb e Dom');
  });

  it('no turno da tarde do mesmo dia não há conflito', () => {
    const r = repetirTurno([manha(1), manha(2, { inicio: '13:00', fim: '17:00' })], 0, [2]);
    expect(r.pulados).toEqual([]);
    expect(r.turnos).toHaveLength(3);
  });
});

describe('versão nova da grade a partir de uma data', () => {
  const v1: VersaoGravada = { id: 'v1', numero: 1, vigenciaDe: '2026-01-05', vigenciaAte: null, turnos: semanaUtil() };
  const v2Futura: VersaoGravada = { id: 'v2', numero: 2, vigenciaDe: '2027-03-01', vigenciaAte: null, turnos: semanaUtil() };

  it('a que está em vigor termina na véspera; a futura dentro da nova é descartada', () => {
    const versoes = versoesComANova([v1, v2Futura], { vigenciaDe: '2027-02-01', vigenciaAte: null, turnos: [turnoDoFormulario(manha(1))] });
    const nova = versoes.find((v) => v.id === null)!;
    expect(nova.numero).toBe(3);
    expect(versoes.find((v) => v.id === 'v1')!.vigenciaAte).toBe('2027-01-31');
    expect(versoes.find((v) => v.id === 'v2')!.descartada).toBe(true);
    expect(planoEmTexto([v1, v2Futura], { vigenciaDe: '2027-02-01', vigenciaAte: null })).toEqual([
      'A grade nova será a versão 3, a partir de 01/02/2027.',
      'A versão 1 passa a terminar em 31/01/2027.',
      'A versão 2, que ainda não começou, será descartada.',
    ]);
  });

  it('a nova com fim: depois dela a grade anterior continua (cópia numerada depois da nova)', () => {
    const versoes = versoesComANova([v1], { vigenciaDe: '2027-01-04', vigenciaAte: '2027-01-31', turnos: [] });
    const continuacao = versoes.find((v) => v.numero === 3)!;
    expect(continuacao).toMatchObject({ id: null, vigenciaDe: '2027-02-01', vigenciaAte: null });
    expect(continuacao.turnos).toEqual(v1.turnos);
    expect(planoEmTexto([v1], { vigenciaDe: '2027-01-04', vigenciaAte: '2027-01-31' })).toContain('Depois do fim da nova, a grade da versão 1 continua como versão 3, a partir de 01/02/2027.');
    expect(planoEmTexto([v1], { vigenciaDe: '2027-01-31', vigenciaAte: '2027-01-04' })).toEqual([]);
  });

  it('a situação de cada versão na linha do tempo', () => {
    const hoje = '2026-12-09';
    expect(situacaoDaVersao({ vigenciaDe: '2026-01-05', vigenciaAte: null, descartadaEm: null }, hoje)).toBe('EM_VIGOR');
    expect(situacaoDaVersao({ vigenciaDe: '2026-01-05', vigenciaAte: '2026-06-30', descartadaEm: null }, hoje)).toBe('ENCERRADA');
    expect(situacaoDaVersao({ vigenciaDe: '2027-01-04', vigenciaAte: null, descartadaEm: null }, hoje)).toBe('FUTURA');
    expect(situacaoDaVersao({ vigenciaDe: '2027-01-04', vigenciaAte: null, descartadaEm: '2026-12-01T12:00:00Z' }, hoje)).toBe('DESCARTADA');
  });
});

describe('prévia das vagas com as regras compartilhadas', () => {
  const nova = (turnos: TurnoDaGrade[]) => [{ numero: 1, vigenciaDe: '2026-12-01', vigenciaAte: null, turnos }];
  const agendaNova = { id: null, profissionalId: 'p1', unidadeId: 'u1' };
  const previa = (de: string, ate: string, extra: { feriados?: FeriadoDto[]; bloqueios?: BloqueioDto[] } = {}) =>
    montarPrevia({
      de,
      ate,
      fuso: FUSO,
      versoes: nova(semanaUtil()),
      agenda: agendaNova,
      profissionalAtivo: true,
      feriados: feriadosParaRegras([extra.feriados ?? []]),
      bloqueios: bloqueiosParaRegras(extra.bloqueios ?? []),
    });

  it('o feriado nacional fecha o dia (o Natal numa sexta-feira)', () => {
    const dias = previa('2026-12-21', '2026-12-27');
    expect(dias.map((d) => d.oferecidas)).toEqual([12, 12, 12, 12, 0, 0, 0]);
    const natal = dias[4]!;
    expect(natal.fechadoPor).toEqual({ motivo: 'FERIADO', descricao: 'Natal' });
    expect(descricaoDoDia(natal)).toBe('Sexta-feira, 25/12/2026: fechado, Natal');
    expect(descricaoDoDia(dias[0]!)).toBe('Segunda-feira, 21/12/2026: 12 vagas oferecidas de 12');
    expect(descricaoDoDia(dias[5]!)).toBe('Sábado, 26/12/2026: sem turno');
    expect(totaisDaPrevia(dias)).toEqual({ dias: 7, diasComVagas: 4, capacidade: 60, bloqueadas: 12, oferecidas: 48 });
  });

  it('o ponto facultativo nacional (Carnaval) não fecha e vira sugestão; o cadastrado com "fecha" fecha', () => {
    const aberto = previa('2027-02-08', '2027-02-12');
    expect(aberto[0]!.oferecidas).toBe(12);
    expect(aberto[0]!.feriados).toEqual([{ nome: 'Carnaval (segunda-feira)', tipo: 'PONTO_FACULTATIVO', fecha: false }]);
    expect(pontosQueNaoFecham(aberto).map((p) => p.data)).toEqual(['2027-02-08', '2027-02-09', '2027-02-10']);

    const cadastrado: FeriadoDto = {
      id: 'f1',
      data: '2027-02-09',
      nome: 'Carnaval na instituição',
      abrangencia: 'INSTITUCIONAL',
      tipo: 'PONTO_FACULTATIVO',
      fecha: true,
      unidade: null,
      recorrente: false,
      criadoPor: null,
      criadoEm: null,
    };
    const fechado = previa('2027-02-08', '2027-02-12', { feriados: [cadastrado] });
    expect(fechado[1]!.fechadoPor).toEqual({ motivo: 'PONTO_FACULTATIVO', descricao: 'Carnaval na instituição' });
    // O dia já fechado não pede o cadastro de novo.
    expect(pontosQueNaoFecham(fechado).map((p) => p.data)).toEqual(['2027-02-08', '2027-02-10']);
  });

  it('a ausência do profissional fecha o dia; o bloqueio da unidade de 08:00 às 09:00 fecha 3 horários; o de outra agenda não vale', () => {
    const bloqueio = (extra: Partial<BloqueioDto>): BloqueioDto => ({
      id: 'b',
      escopo: 'PROFISSIONAL',
      tipo: 'FERIAS',
      agenda: null,
      profissional: { id: 'p1', nome: 'Ana Exemplo', ativo: true },
      unidade: { id: 'u1', cnes: '9000001', nome: 'UBS Jardim Inventado', externa: false },
      diaInteiro: true,
      de: '2027-02-11',
      ate: '2027-02-11',
      horaInicio: null,
      horaFim: null,
      inicio: '2027-02-11T03:00:00.000Z',
      fim: '2027-02-12T03:00:00.000Z',
      motivo: 'férias de verão',
      situacao: 'VIGENTE',
      criadoPor: null,
      criadoEm: '2026-12-01T12:00:00.000Z',
      alteradoPor: null,
      alteradoEm: null,
      desfeitoPor: null,
      desfeitoEm: null,
      motivoDesfazer: null,
      ...extra,
    });
    const dias = previa('2027-02-08', '2027-02-12', {
      bloqueios: [
        bloqueio({ id: 'b1' }),
        bloqueio({
          id: 'b2',
          escopo: 'UNIDADE',
          tipo: 'BLOQUEIO',
          profissional: null,
          diaInteiro: false,
          de: '2027-02-12',
          ate: '2027-02-12',
          horaInicio: '08:00',
          horaFim: '09:00',
          inicio: '2027-02-12T11:00:00.000Z',
          fim: '2027-02-12T12:00:00.000Z',
          motivo: 'falta de energia',
        }),
        bloqueio({
          id: 'b3',
          escopo: 'AGENDA',
          tipo: 'BLOQUEIO',
          agenda: { id: 'outra', codigo: 3, nome: 'Outra' },
          profissional: null,
          de: '2027-02-08',
          ate: '2027-02-08',
          inicio: '2027-02-08T03:00:00.000Z',
          fim: '2027-02-09T03:00:00.000Z',
        }),
        bloqueio({ id: 'b4', situacao: 'DESFEITO', de: '2027-02-10', ate: '2027-02-10', inicio: '2027-02-10T03:00:00.000Z', fim: '2027-02-11T03:00:00.000Z' }),
      ],
    });
    expect(dias[3]!.fechadoPor).toEqual({ motivo: 'AUSENCIA', descricao: 'Férias: férias de verão' });
    expect(dias[4]!).toMatchObject({ capacidade: 12, bloqueadas: 3, oferecidas: 9, fechadoPor: null });
    expect(descricaoDoDia(dias[4]!)).toBe('Sexta-feira, 12/02/2027: 9 vagas oferecidas de 12, 3 fechadas');
    expect(dias[0]!.oferecidas).toBe(12);
    expect(dias[2]!.oferecidas).toBe(12);
  });

  it('fora da vigência e o período da prévia (até 92 dias)', () => {
    const dias = montarPrevia({ de: '2026-11-30', ate: '2026-12-01', fuso: FUSO, versoes: nova(semanaUtil()), agenda: agendaNova, profissionalAtivo: true, feriados: [], bloqueios: [] });
    expect(dias[0]!.versao).toBeNull();
    expect(descricaoDoDia(dias[0]!)).toBe('Segunda-feira, 30/11/2026: fora da vigência');
    expect(validarPeriodoDaPrevia('2026-12-01', '2027-03-02')).toEqual({});
    expect(validarPeriodoDaPrevia('2026-12-01', '2027-03-03').ate).toBe('A prévia vai até 92 dias');
    expect(validarPeriodoDaPrevia('2026-12-10', '2026-12-01').ate).toBeTruthy();
    expect(montarPrevia({ de: '2026-12-10', ate: '2026-12-01', fuso: FUSO, versoes: [], agenda: agendaNova, profissionalAtivo: true, feriados: [], bloqueios: [] })).toEqual([]);
    expect(periodoPadraoDaPrevia('2026-12-09', '2026-12-01')).toEqual({ de: '2026-12-09', ate: '2027-01-05' });
    expect(periodoPadraoDaPrevia('2026-12-09', '2027-01-04')).toEqual({ de: '2027-01-04', ate: '2027-01-31' });
    expect(semanaSeguinte({ de: '2026-12-09', ate: '2027-01-05' }, -1)).toEqual({ de: '2026-12-02', ate: '2026-12-29' });
  });

  it('o calendário começa no domingo e completa as semanas', () => {
    const dias = previa('2026-12-21', '2026-12-27');
    const semanas = semanasDoCalendario(dias);
    expect(semanas).toHaveLength(2);
    expect(semanas[0]![0]).toBeNull();
    expect(semanas[0]![1]!.data).toBe('2026-12-21');
    expect(semanas[1]![0]!.data).toBe('2026-12-27');
    expect(semanas[1]!.slice(1).every((c) => c === null)).toBe(true);
    expect(semanasDoCalendario([])).toEqual([]);
  });

  it('a prévia na tela: o nome de cada dia para o leitor de tela, os totais e o atalho para cadastrar o ponto facultativo', () => {
    const dias: DiaDaPrevia[] = previa('2027-02-08', '2027-02-12');
    const html = renderToStaticMarkup(
      createElement(Previa, {
        dias,
        periodo: { de: '2027-02-08', ate: '2027-02-12' },
        onPeriodo: () => {},
        onPasso: () => {},
        onInicio: () => {},
        carregando: false,
        erro: null,
        afetados: null,
        podeCadastrarFeriado: true,
      }),
    );
    expect(html).toContain('Segunda-feira, 08/02/2027: 12 vagas oferecidas de 12');
    expect(html).toContain('/agenda/manutencao?aba=feriados&amp;ano=2027&amp;sugestao=2027-02-08');
    expect(html).toContain(`aria-keyshortcuts="${ATALHOS.ANTERIOR.aria}"`);
    expect(html).toContain('aria-live="polite"');
  });
});

describe('lista das agendas: filtros', () => {
  const lista = [
    agenda(),
    agenda({ id: 'ag2', codigo: 7, nome: 'Enfermagem - João Inventado', profissional: { id: 'p2', nome: 'João Inventado', ativo: true }, cbo: '223505', ocupacao: 'Enfermeiro' }),
    agenda({ id: 'ag3', codigo: 3, nome: 'Clínica médica - Dr. Caio Fictício', profissional: { id: 'p3', nome: 'Caio Fictício', ativo: false }, situacao: 'ENCERRADA', codigoLegado: 'L-889' }),
  ];

  it('a situação padrão é ativa; o texto sem acento casa nome, código, profissional e código antigo', () => {
    expect(filtrarAgendas(lista, FILTRO_INICIAL).map((a) => a.id)).toEqual(['ag1', 'ag2']);
    expect(filtrarAgendas(lista, { ...FILTRO_INICIAL, situacao: 'TODAS', texto: 'clinica' }).map((a) => a.id)).toEqual(['ag1', 'ag3']);
    expect(filtrarAgendas(lista, { ...FILTRO_INICIAL, situacao: 'TODAS', texto: 'l-889' }).map((a) => a.id)).toEqual(['ag3']);
    expect(filtrarAgendas(lista, { ...FILTRO_INICIAL, texto: '7' }).map((a) => a.id)).toEqual(['ag2']);
    expect(filtrarAgendas(lista, { ...FILTRO_INICIAL, situacao: 'ENCERRADA' }).map((a) => a.id)).toEqual(['ag3']);
    expect(filtrarAgendas(lista, { ...FILTRO_INICIAL, situacao: 'TODAS', profissionalId: 'p2' }).map((a) => a.id)).toEqual(['ag2']);
    expect(filtrarAgendas(lista, { ...FILTRO_INICIAL, situacao: 'TODAS', cbo: '225125' }).map((a) => a.id)).toEqual(['ag1', 'ag3']);
  });

  it('as opções em ordem alfabética, os filtros ligados e o anúncio', () => {
    const op = opcoesDeFiltro(lista);
    expect(op.profissionais.map((p) => p.nome)).toEqual(['Ana Exemplo', 'Caio Fictício', 'João Inventado']);
    expect(op.especialidades).toEqual([
      { cbo: '223505', nome: 'Enfermeiro' },
      { cbo: '225125', nome: 'Médico clínico' },
    ]);
    expect(filtrosLigados(FILTRO_INICIAL)).toBe(0);
    expect(filtrosLigados({ ...FILTRO_INICIAL, texto: 'x', situacao: 'TODAS' })).toBe(2);
    expect(anuncioDaLista(2, 3)).toBe('2 de 3 agendas.');
    expect(anuncioDaLista(1, 1)).toBe('1 agenda.');
    expect(anuncioDaLista(0, 3)).toBe('Nenhuma agenda com estes filtros.');
    expect(anuncioDaLista(0, 0)).toBe('Nenhuma agenda na unidade.');
  });
});

describe('textos da tela', () => {
  it('datas, vigência, modos, turno e cotas', () => {
    expect(fmtData('2026-12-09')).toBe('09/12/2026');
    expect(fmtData(null)).toBe('—');
    expect(fmtDiaCurto('2026-12-09')).toBe('Qua, 09/12');
    expect(fmtDiaLongo('2026-12-09')).toBe('Quarta-feira, 09/12/2026');
    expect(rotuloVigencia(null)).toBe('Sem grade em vigor');
    expect(rotuloVigencia({ de: '2026-12-01', ate: null })).toBe('Desde 01/12/2026');
    expect(rotuloVigencia({ de: '2026-12-01', ate: '2027-03-31' })).toBe('01/12/2026 a 31/03/2027');
    expect(rotuloPeriodo('2026-12-01', null)).toBe('a partir de 01/12/2026');
    expect(rotuloDosModos(['HORA_MARCADA', 'ORDEM_CHEGADA'])).toBe('Hora marcada e fichas');
    expect(rotuloDosModos(['ORDEM_CHEGADA'])).toBe('Fichas');
    expect(rotuloDosModos([])).toBe('—');
    expect(resumoDoTurno(turnoDoFormulario(manha(1)))).toBe('Seg 07:00–11:00 · hora marcada, 20 min × 1 · 12 vagas');
    expect(resumoDoTurno(turnoDoFormulario(manha(3, { modo: 'ORDEM_CHEGADA', fichas: '1' })))).toBe('Qua 07:00–11:00 · 1 ficha · 1 vaga');
    expect(
      resumoDasCotas(
        [
          { tipo: 'PRIMEIRA_CONSULTA', cota: 6 },
          { tipo: 'RETORNO', cota: null },
        ],
        { PRIMEIRA_CONSULTA: 'Primeira consulta', RETORNO: 'Retorno' },
      ),
    ).toBe('Primeira consulta 6, Retorno sem teto');
  });
});

describe('catálogos: tipo de vaga e unidade solicitante externa', () => {
  it('o código do tipo sai do rótulo e não se repete', () => {
    expect(validarTipoVaga({ rotulo: 'Exame preventivo', codigo: '' }, [])).toEqual({ erros: {}, codigo: 'EXAME_PREVENTIVO' });
    expect(validarTipoVaga({ rotulo: 'Retorno', codigo: '' }, [{ codigo: 'RETORNO' }]).erros.codigo).toBe('Já existe tipo de vaga com este código');
    expect(validarTipoVaga({ rotulo: 'Xy', codigo: '' }, []).erros.rotulo).toBeTruthy();
    expect(validarTipoVaga({ rotulo: 'Pré-natal', codigo: '1abc' }, []).erros.codigo).toBeTruthy();
  });

  it('a unidade externa: o nome e o CNES opcional (sem ele, a API dá um provisório)', () => {
    expect(validarUnidadeExterna({ nome: 'Clínica Particular Inventada', cnes: '' })).toEqual({});
    expect(validarUnidadeExterna({ nome: 'Clínica Particular Inventada', cnes: '123' }).cnes).toMatch(/7 dígitos/);
    expect(validarUnidadeExterna({ nome: '', cnes: '' }).nome).toBe('Informe o nome da unidade');
  });
});

describe('atalhos de teclado', () => {
  const tecla = (code: string, extra: Partial<Parameters<typeof atalhoDoTeclado>[0]> = {}) => ({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code, ...extra });

  it('Alt+Shift e a tecla, pelo code (o Option do Mac muda o caractere, não o code)', () => {
    expect(atalhoDoTeclado(tecla('KeyN'))).toBe('NOVO');
    expect(atalhoDoTeclado(tecla('ArrowLeft'))).toBe('ANTERIOR');
    expect(atalhoDoTeclado(tecla('ArrowRight'))).toBe('SEGUINTE');
    expect(atalhoDoTeclado(tecla('KeyH'))).toBe('HOJE');
    expect(atalhoDoTeclado(tecla('KeyE'))).toBe('ENCAIXE');
    expect(atalhoDoTeclado(tecla('KeyZ'))).toBeNull();
  });

  it('nenhum atalho de uma tecla só, com Ctrl, repetido, dentro de campo de texto ou com diálogo aberto', () => {
    expect(atalhoDoTeclado(tecla('KeyN', { altKey: false, shiftKey: false }))).toBeNull();
    expect(atalhoDoTeclado(tecla('KeyN', { shiftKey: false }))).toBeNull();
    expect(atalhoDoTeclado(tecla('KeyN', { ctrlKey: true }))).toBeNull();
    expect(atalhoDoTeclado(tecla('KeyN', { repeat: true }))).toBeNull();
    expect(atalhoDoTeclado(tecla('KeyN', { target: { tagName: 'input', type: 'text' } }))).toBeNull();
    expect(atalhoDoTeclado(tecla('KeyN', { target: { tagName: 'TEXTAREA' } }))).toBeNull();
    expect(atalhoDoTeclado(tecla('KeyN', { target: { tagName: 'INPUT', type: 'checkbox' } }))).toBe('NOVO');
    expect(atalhoDoTeclado(tecla('KeyN'), { dialogoAberto: true })).toBeNull();
    expect(emCampoDeTexto({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(emCampoDeTexto({ tagName: 'BUTTON' })).toBe(false);
    expect(emCampoDeTexto(null)).toBe(false);
  });

  it('Ctrl+Enter (ou Cmd+Enter) salva o diálogo, fora da composição de texto', () => {
    expect(atalhoDeSalvar({ key: 'Enter', ctrlKey: true, metaKey: false })).toBe(true);
    expect(atalhoDeSalvar({ key: 'Enter', ctrlKey: false, metaKey: true })).toBe(true);
    expect(atalhoDeSalvar({ key: 'Enter', ctrlKey: false, metaKey: false })).toBe(false);
    expect(atalhoDeSalvar({ key: 'Enter', ctrlKey: true, metaKey: false, isComposing: true })).toBe(false);
    expect(atalhoDeSalvar({ key: 's', ctrlKey: true, metaKey: false })).toBe(false);
  });

  it('ao fechar o diálogo, o foco volta para quem abriu; se ele saiu da tela ou ficou desabilitado, para o título da lista', () => {
    const el = (nome: string, isConnected = true, desabilitado = false) => ({ nome, isConnected, matches: (s: string) => s === ':disabled' && desabilitado }) as unknown as HTMLElement;
    const corpo = el('body');
    const botao = el('Desfazer');
    const titulo = el('Bloqueios e ausências');
    expect(focoDeVolta([botao, titulo], corpo)).toBe(botao);
    expect(focoDeVolta([el('Desfazer', false), titulo], corpo)).toBe(titulo);
    expect(focoDeVolta([el('Remanejar', true, true), titulo], corpo)).toBe(titulo);
    expect(focoDeVolta([corpo, titulo], corpo)).toBe(titulo);
    expect(focoDeVolta([null, undefined], corpo)).toBeNull();
  });
});
