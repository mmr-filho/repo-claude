import { describe, expect, it } from 'vitest';
import {
  acoesDoAgendamento,
  afetadosDoDia,
  cnesProvisorio,
  codigoTipoVaga,
  codigoTipoVagaValido,
  conferirEncaixe,
  conferirMarcacao,
  datasDoPeriodo,
  dentroDoHorizonte,
  diaDaSemana,
  diasEntre,
  faltaPodeSerLancada,
  fechamentosDoDia,
  feriadoNacional,
  feriadosNacionais,
  feriadosNoDia,
  fimDoTurnoDeFichas,
  gerarDia,
  horarioParaPaciente,
  instanteLocal,
  isCnesProvisorio,
  limitesDoDia,
  minutosDoHorario,
  modoDoTurno,
  modosDaGrade,
  ocuparVagas,
  ordenarVagasLivres,
  pascoa,
  planejarNovaVersao,
  pontosFacultativosNacionais,
  previaDoPeriodo,
  primeiraVagaLivre,
  reservasDoDia,
  rotuloDaVaga,
  somarDias,
  telefonesParaAvisar,
  usoDosTurnos,
  validarGrade,
  vagasDoTurno,
  versaoVigente,
  type AgendamentoDoDia,
  type BloqueioVigente,
  type EntradaGrade,
  type FeriadoCadastrado,
  type Fechamento,
  type TurnoDaGrade,
  type VersaoDaGrade,
} from '../src/agenda';
import { detalhesDaGrade, ERROS_AGENDA, ROTAS_AGENDA, tipoDoBloqueioValido } from '../src/agenda-api';
import { cboLabel } from '../src/cbo';
import { PERMISSIONS, roleHasPermission } from '../src/roles';

const FUSO = 'America/Sao_Paulo';
const at = (data: string, hora: string) => instanteLocal(data, hora, FUSO);
const QUARTA = '2026-12-09';
const QUINTA = '2026-12-10';
const LIVRES = [
  { tipo: 'PRIMEIRA_CONSULTA', cota: null },
  { tipo: 'RETORNO', cota: null },
];

function turno(diaSemana: number, inicio: string, fim: string, extra: Partial<TurnoDaGrade> = {}): TurnoDaGrade {
  return { id: `t${diaSemana}-${inicio}`, diaSemana, inicio, fim, modo: 'HORA_MARCADA', duracaoMin: 20, vagasPorHorario: 1, fichas: null, cotas: LIVRES, reservas: [], ...extra };
}

function versao(turnos: TurnoDaGrade[], extra: Partial<VersaoDaGrade> = {}): VersaoDaGrade {
  return { id: 'v1', numero: 1, vigenciaDe: '2026-01-01', vigenciaAte: null, turnos, ...extra };
}

let seq = 0;
function agendamento(inicio: Date, extra: Partial<AgendamentoDoDia> = {}): AgendamentoDoDia {
  seq++;
  return { id: `a${seq}`, inicio, posicao: 1, ficha: null, tipo: 'PRIMEIRA_CONSULTA', solicitanteId: 'U1', pacienteId: `p${seq}`, encaixe: false, situacao: 'AGENDADO', ...extra };
}

const manha = (extra: Partial<TurnoDaGrade> = {}) => turno(3, '07:00', '11:00', extra);
/** Turno de fichas (ordem de chegada). */
const fichas = (diaSemana: number, inicio: string, fim: string, n: number, extra: Partial<TurnoDaGrade> = {}) => turno(diaSemana, inicio, fim, { modo: 'ORDEM_CHEGADA', duracaoMin: null, fichas: n, ...extra });
const diaDe = (v: VersaoDaGrade, data = QUARTA, fechamentos: Fechamento[] = []) => gerarDia({ data, fuso: FUSO, versoes: [v], fechamentos });
const antes = new Date('2026-12-01T12:00:00Z');

describe('agenda: datas e horários', () => {
  it('conta dias, semanas e horários no fuso da instituição', () => {
    expect(diaDaSemana(QUARTA)).toBe(3);
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(somarDias('2024-03-01', -1)).toBe('2024-02-29');
    expect(diasEntre('2026-12-01', '2027-01-01')).toBe(31);
    expect(datasDoPeriodo('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(minutosDoHorario('07:30')).toBe(450);
    expect(minutosDoHorario('24:00')).toBe(1440);
    expect([minutosDoHorario('24:01'), minutosDoHorario('7:30'), minutosDoHorario('12:60')]).toEqual([null, null, null]);
    expect(at(QUARTA, '07:00').toISOString()).toBe('2026-12-09T10:00:00.000Z');
    expect(at(QUARTA, '24:00').toISOString()).toBe('2026-12-10T03:00:00.000Z');
    expect(instanteLocal(QUARTA, '07:00', 'America/Araguaina').toISOString()).toBe('2026-12-09T10:00:00.000Z');
    expect(instanteLocal(QUARTA, '07:00', 'America/Rio_Branco').toISOString()).toBe('2026-12-09T12:00:00.000Z');
    const { inicio, fim } = limitesDoDia(QUARTA, FUSO);
    expect([inicio.toISOString(), fim.toISOString()]).toEqual(['2026-12-09T03:00:00.000Z', '2026-12-10T03:00:00.000Z']);
    expect(dentroDoHorizonte('2027-03-09', QUARTA, 90)).toBe(true);
    expect(dentroDoHorizonte('2027-03-10', QUARTA, 90)).toBe(false);
    expect(dentroDoHorizonte('2026-12-08', QUARTA, 90)).toBe(false);
  });
});

describe('agenda: feriados', () => {
  it('calcula a Páscoa e os feriados móveis', () => {
    expect([pascoa(2024), pascoa(2025), pascoa(2026), pascoa(2027)]).toEqual(['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28']);
    expect(feriadoNacional('2026-04-03')?.nome).toMatch(/Sexta-feira Santa/);
    expect(pontosFacultativosNacionais(2026).map((f) => f.data)).toEqual(['2026-02-16', '2026-02-17', '2026-02-18', '2026-06-04']);
    expect(pontosFacultativosNacionais(2026).every((f) => f.tipo === 'PONTO_FACULTATIVO' && !f.fecha)).toBe(true);
  });

  it('tem os fixos da lei com o ano em que passaram a valer (Consciência Negra desde 2024)', () => {
    const datas2026 = feriadosNacionais(2026).map((f) => f.data);
    expect(datas2026).toEqual(['2026-01-01', '2026-04-03', '2026-04-21', '2026-05-01', '2026-09-07', '2026-10-12', '2026-11-02', '2026-11-15', '2026-11-20', '2026-12-25']);
    expect(feriadosNacionais(2023).some((f) => f.data === '2023-11-20')).toBe(false);
    expect(feriadoNacional('2026-12-25')).toMatchObject({ nome: 'Natal', abrangencia: 'NACIONAL', fecha: true, id: null });
    expect(feriadoNacional('2026-12-24')).toBeNull();
  });

  it('junta os cadastrados da unidade e de todas, e o recorrente dos anos seguintes', () => {
    const cadastrados: FeriadoCadastrado[] = [
      { id: 'h1', data: '2025-03-19', nome: 'São José (municipal)', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', fecha: true, unidadeId: null, recorrente: true },
      { id: 'h2', data: '2026-03-19', nome: 'Dedetização', abrangencia: 'INSTITUCIONAL', tipo: 'PONTO_FACULTATIVO', fecha: false, unidadeId: 'U2', recorrente: false },
      { id: 'h3', data: '2026-02-17', nome: 'Carnaval (fecha)', abrangencia: 'INSTITUCIONAL', tipo: 'PONTO_FACULTATIVO', fecha: true, unidadeId: null, recorrente: false },
      { id: 'h4', data: '2027-03-19', nome: 'Futuro', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', fecha: true, unidadeId: null, recorrente: true },
    ];
    expect(feriadosNoDia('2026-03-19', 'U1', cadastrados).map((f) => f.id)).toEqual(['h1']);
    expect(feriadosNoDia('2026-03-19', 'U2', cadastrados).map((f) => f.id)).toEqual(['h1', 'h2']);
    expect(feriadosNoDia('2024-03-19', 'U1', cadastrados)).toEqual([]);
    const carnaval = feriadosNoDia('2026-02-17', 'U1', cadastrados);
    expect(carnaval.map((f) => [f.id, f.fecha])).toEqual([
      [null, false],
      ['h3', true],
    ]);
  });
});

describe('agenda: grade e versões', () => {
  it('conta as vagas do turno na hora marcada e nas fichas', () => {
    expect(vagasDoTurno(manha())).toBe(12);
    expect(vagasDoTurno(manha({ vagasPorHorario: 2 }))).toBe(24);
    expect(vagasDoTurno(manha({ duracaoMin: 25 }))).toBe(9);
    expect(vagasDoTurno(fichas(3, '07:00', '11:00', 30))).toBe(30);
    expect([modoDoTurno({ fichas: 30 }), modoDoTurno({ fichas: null })]).toEqual(['ORDEM_CHEGADA', 'HORA_MARCADA']);
    expect(modosDaGrade([fichas(3, '13:00', '17:00', 30), manha()])).toEqual(['HORA_MARCADA', 'ORDEM_CHEGADA']);
    expect(modosDaGrade([manha()])).toEqual(['HORA_MARCADA']);
  });

  it('acha a versão em vigor sem as descartadas', () => {
    const vs = [versao([], { id: 'a', vigenciaAte: '2026-12-31' }), versao([], { id: 'b', numero: 2, vigenciaDe: '2027-01-01', descartada: true })];
    expect(versaoVigente(vs, '2026-12-31')?.id).toBe('a');
    expect(versaoVigente(vs, '2027-01-02')).toBeNull();
  });

  it('planeja a versão nova: encerra a vigente, descarta a futura e continua a anterior depois do fim', () => {
    const vs = [
      { id: 'v1', numero: 1, vigenciaDe: '2026-01-01', vigenciaAte: null },
      { id: 'v9', numero: 3, vigenciaDe: '2026-10-01', vigenciaAte: '2026-10-31', descartada: true },
    ];
    expect(planejarNovaVersao(vs, { vigenciaDe: '2027-01-01', vigenciaAte: null })).toEqual({
      numero: 4,
      encerrar: [{ id: 'v1', vigenciaAte: '2026-12-31' }],
      descartar: [],
      continuar: null,
    });
    // Férias coletivas de janeiro com grade reduzida: a grade anterior volta em fevereiro.
    expect(planejarNovaVersao(vs, { vigenciaDe: '2027-01-01', vigenciaAte: '2027-01-31' })).toEqual({
      numero: 4,
      encerrar: [{ id: 'v1', vigenciaAte: '2026-12-31' }],
      descartar: [],
      continuar: { copiaDe: 'v1', numero: 5, vigenciaDe: '2027-02-01', vigenciaAte: null },
    });
    const comFutura = [
      { id: 'v1', numero: 1, vigenciaDe: '2026-01-01', vigenciaAte: '2026-12-31' },
      { id: 'v2', numero: 2, vigenciaDe: '2027-01-01', vigenciaAte: null },
    ];
    expect(planejarNovaVersao(comFutura, { vigenciaDe: '2026-12-15', vigenciaAte: null })).toEqual({
      numero: 3,
      encerrar: [{ id: 'v1', vigenciaAte: '2026-12-14' }],
      descartar: ['v2'],
      continuar: null,
    });
  });

  it('valida a grade com a mensagem no campo', () => {
    const tiposAtivos = ['PRIMEIRA_CONSULTA', 'RETORNO'];
    const ok: EntradaGrade = {
      vigenciaDe: QUARTA,
      vigenciaAte: null,
      turnos: [
        manha({
          cotas: [
            { tipo: 'PRIMEIRA_CONSULTA', cota: 6 },
            { tipo: 'RETORNO', cota: 6 },
          ],
        }),
      ],
    };
    expect(validarGrade(ok, { hoje: QUARTA, tiposAtivos })).toEqual({ erros: [], avisos: [] });

    const campos = (g: EntradaGrade, o: Partial<Parameters<typeof validarGrade>[1]> = {}) => validarGrade(g, { hoje: QUARTA, tiposAtivos, ...o }).erros.map((e) => e.campo);
    expect(campos({ ...ok, vigenciaDe: '2026-12-08' })).toEqual(['vigenciaDe']);
    expect(campos({ ...ok, vigenciaDe: '2026-12-08' }, { permitirPassado: true })).toEqual([]);
    expect(campos({ ...ok, vigenciaAte: '2026-12-01' })).toEqual(['vigenciaAte']);
    expect(campos({ ...ok, turnos: [] })).toEqual(['turnos']);
    expect(campos({ ...ok, turnos: [manha({ fim: '06:00' })] })).toEqual(['turnos.0.fim']);
    expect(campos({ ...ok, turnos: [manha({ inicio: '7h' })] })).toEqual(['turnos.0.inicio']);
    expect(campos({ ...ok, turnos: [manha({ duracaoMin: 300 })] })).toEqual(['turnos.0.duracaoMin']);
    expect(campos({ ...ok, turnos: [manha({ fichas: 10 })] })).toEqual(['turnos.0.fichas']);
    expect(campos({ ...ok, turnos: [manha({ cotas: [] })] })).toEqual(['turnos.0.cotas']);
    expect(campos({ ...ok, turnos: [manha({ cotas: [{ tipo: 'EXAME', cota: 1 }] })] })).toEqual(['turnos.0.cotas.0.tipo']);
    expect(campos({ ...ok, turnos: [manha({ cotas: [{ tipo: 'RETORNO', cota: 13 }] })] })).toEqual(['turnos.0.cotas.0.cota']);
    expect(
      campos({
        ...ok,
        turnos: [
          manha({
            reservas: [
              { unidadeId: 'U2', vagas: 8 },
              { unidadeId: 'U3', vagas: 8 },
            ],
          }),
        ],
      }),
    ).toEqual(['turnos.0.reservas']);
    expect(campos({ ...ok, turnos: [manha({ reservas: [{ unidadeId: 'U9', vagas: 1 }] })] }, { unidadesSolicitantes: ['U2'] })).toEqual(['turnos.0.reservas.0.unidadeId']);
    expect(campos({ ...ok, turnos: [manha(), turno(3, '10:00', '12:00')] })).toEqual(['turnos.0.inicio', 'turnos.1.inicio']);
    expect(campos({ ...ok, turnos: [manha(), turno(4, '10:00', '12:00')] })).toEqual([]);

    const grandes: EntradaGrade = { ...ok, turnos: [fichas(3, '07:00', '11:00', 300)] };
    const erro = validarGrade(grandes, { hoje: QUARTA, tiposAtivos }).erros;
    expect(erro).toEqual([{ campo: 'turnos.0.fichas', mensagem: 'Número de fichas de 1 a 240' }]);
    expect(campos({ ...ok, turnos: [fichas(3, '07:00', '11:00', 30, { duracaoMin: 20 })] })).toEqual(['turnos.0.duracaoMin']);
    expect(campos({ ...ok, turnos: [manha({ modo: 'OUTRO' as TurnoDaGrade['modo'] })] })).toEqual(['turnos.0.modo']);
    // Agenda mista: a manhã com hora marcada e a tarde com fichas; os turnos de modos diferentes também não se sobrepõem.
    expect(campos({ ...ok, turnos: [manha(), fichas(3, '13:00', '17:00', 30)] })).toEqual([]);
    expect(campos({ ...ok, turnos: [manha(), fichas(3, '10:00', '12:00', 30)] })).toEqual(['turnos.0.inicio', 'turnos.1.inicio']);

    const avisos = validarGrade(
      {
        ...ok,
        turnos: [
          manha({
            duracaoMin: 25,
            cotas: [
              { tipo: 'PRIMEIRA_CONSULTA', cota: 3 },
              { tipo: 'RETORNO', cota: 3 },
            ],
          }),
        ],
      },
      { hoje: QUARTA, tiposAtivos },
    ).avisos;
    expect(avisos).toEqual([
      { campo: 'turnos.0.duracaoMin', mensagem: 'Sobram 15 minutos no fim do turno' },
      { campo: 'turnos.0.cotas', mensagem: 'As cotas somam 6 das 9 vagas: 3 ficam sem uso' },
    ]);
    expect(detalhesDaGrade(erro, 'grade')).toEqual([{ path: 'grade.turnos.0.fichas', message: 'Número de fichas de 1 a 240' }]);
  });
});

describe('agenda: vagas do dia', () => {
  it('gera os horários da hora marcada no fuso, com as posições', () => {
    const dia = diaDe(versao([manha({ vagasPorHorario: 2 })]));
    expect(dia.vagas).toHaveLength(12);
    expect(dia.vagas[0]).toMatchObject({ inicio: at(QUARTA, '07:00'), fim: at(QUARTA, '07:20'), capacidade: 2, ficha: null, fechamento: null });
    expect(dia.vagas[11]!.inicio).toEqual(at(QUARTA, '10:40'));
    expect([dia.capacidade, dia.bloqueadas, dia.oferecidas, dia.fechadoPor]).toEqual([24, 0, 24, null]);
    expect(rotuloDaVaga(dia.vagas[1]!, FUSO)).toBe('07:20');
    expect(horarioParaPaciente(dia.vagas[1]!, FUSO)).toBe('07:20');
  });

  it('gera as fichas da ordem de chegada (posições de 1 minuto, como no legado)', () => {
    const v = versao([fichas(3, '07:00', '11:00', 30), fichas(3, '13:00', '13:10', 50)]);
    const dia = diaDe(v);
    expect(dia.vagas).toHaveLength(40);
    expect(dia.vagas[0]).toMatchObject({ inicio: at(QUARTA, '07:00'), fim: at(QUARTA, '07:01'), capacidade: 1, ficha: 1 });
    expect(dia.vagas[29]).toMatchObject({ inicio: at(QUARTA, '07:29'), ficha: 30 });
    expect(dia.vagas[30]).toMatchObject({ inicio: at(QUARTA, '13:00'), ficha: 1 });
    expect(rotuloDaVaga(dia.vagas[4]!, FUSO)).toBe('Ficha 5');
    // Para a pessoa, a hora de chegar é o começo do turno, não a posição de 1 minuto (07:04).
    expect(horarioParaPaciente(dia.vagas[4]!, FUSO)).toBe('07:00, ficha 5');
    expect(horarioParaPaciente(dia.vagas[31]!, FUSO)).toBe('13:00, ficha 2');
    expect(horarioParaPaciente({ inicio: instanteLocal(QUARTA, '07:29', 'America/Araguaina'), ficha: 30 }, 'America/Araguaina')).toBe('07:00, ficha 30');
  });

  it('junta hora marcada e fichas na mesma agenda (um modo por turno)', () => {
    const dia = diaDe(versao([manha({ vagasPorHorario: 2 }), fichas(3, '13:00', '17:00', 20)]));
    expect([dia.capacidade, dia.vagas.length]).toEqual([44, 32]);
    expect(dia.vagas[0]).toMatchObject({ inicio: at(QUARTA, '07:00'), capacidade: 2, ficha: null });
    expect(dia.vagas[12]).toMatchObject({ inicio: at(QUARTA, '13:00'), capacidade: 1, ficha: 1, fimDoTurno: at(QUARTA, '17:00') });
    const agora = at(QUARTA, '13:30');
    const vagas = ocuparVagas(dia, [], agora).vagas;
    expect(vagas.filter((v) => v.situacao === 'PASSADA')).toHaveLength(12);
    expect(vagas.filter((v) => v.situacao === 'LIVRE')).toHaveLength(20);
  });

  it('gera o turno que termina à meia-noite no dia em que começa', () => {
    const noite = versao([turno(3, '22:00', '24:00', { duracaoMin: 30 })]);
    const dia = diaDe(noite);
    expect(dia.vagas.map((v) => rotuloDaVaga(v, FUSO))).toEqual(['22:00', '22:30', '23:00', '23:30']);
    expect(dia.vagas[3]!.fim.toISOString()).toBe('2026-12-10T03:00:00.000Z');
    expect(diaDe(noite, QUINTA).vagas).toEqual([]);
  });

  it('não gera vaga fora do dia da semana nem fora da vigência', () => {
    expect(diaDe(versao([manha()]), QUINTA).vagas).toEqual([]);
    const fora = diaDe(versao([manha()], { vigenciaDe: '2027-01-01' }));
    expect([fora.versao, fora.capacidade, fora.oferecidas]).toEqual([null, 0, 0]);
  });

  it('fecha as vagas que encostam no bloqueio e o dia inteiro no feriado', () => {
    const bloqueio: Fechamento = { inicio: at(QUARTA, '08:00'), fim: at(QUARTA, '09:00'), motivo: 'BLOQUEIO', descricao: 'Bloqueio: reunião' };
    const parcial = diaDe(versao([manha()]), QUARTA, [bloqueio]);
    expect([parcial.capacidade, parcial.bloqueadas, parcial.oferecidas, parcial.fechadoPor]).toEqual([12, 3, 9, null]);
    const { inicio, fim } = limitesDoDia(QUARTA, FUSO);
    const feriado: Fechamento = { inicio, fim, motivo: 'FERIADO', descricao: 'Feriado municipal' };
    const fechado = diaDe(versao([manha()]), QUARTA, [feriado]);
    expect([fechado.bloqueadas, fechado.oferecidas, fechado.fechadoPor?.descricao]).toEqual([12, 0, 'Feriado municipal']);
  });

  it('na ordem de chegada, o fechamento de parte do turno fecha as últimas fichas, na proporção do turno', () => {
    // Turno das 7h às 11h (240 minutos) com 20 fichas, que ocupam as posições das 07:00 às 07:19.
    const v = versao([fichas(3, '07:00', '11:00', 20)]);
    const fech = (de: string, ate: string, descricao = 'Bloqueio: x'): Fechamento => ({ inicio: at(QUARTA, de), fim: at(QUARTA, ate), motivo: 'BLOQUEIO', descricao });
    const fechadas = (dia: ReturnType<typeof diaDe>) => dia.vagas.filter((x) => x.fechamento).map((x) => x.ficha);
    // O médico sai às 9h: metade do turno, as 10 últimas fichas (antes, nenhuma: o bloqueio não encostava nas posições).
    const saiAs9 = diaDe(v, QUARTA, [fech('09:00', '11:00')]);
    expect(fechadas(saiAs9)).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect([saiAs9.capacidade, saiAs9.bloqueadas, saiAs9.oferecidas, saiAs9.fechadoPor]).toEqual([20, 10, 10, null]);
    // Atraso de meia hora: 2,5 fichas, arredondado para cima (antes, as 20: todas as posições caíam no bloqueio).
    expect(fechadas(diaDe(v, QUARTA, [fech('07:00', '07:30')]))).toEqual([18, 19, 20]);
    // Dois fechamentos que se cruzam contam a união (das 8h às 10h, não 60 + 90 minutos): 10 fichas; o motivo é o do
    // que mais pega o turno.
    const dois = diaDe(v, QUARTA, [fech('08:00', '09:00', 'Bloqueio: a'), fech('08:30', '10:00', 'Bloqueio: b')]);
    expect([dois.bloqueadas, dois.vagas[19]!.fechamento?.descricao]).toEqual([10, 'Bloqueio: b']);
    expect(diaDe(v, QUARTA, [fech('08:00', '09:00'), fech('08:30', '09:30')]).bloqueadas).toBe(8);
    expect(fechadas(diaDe(v, QUARTA, [fech('11:00', '12:00')]))).toEqual([]);
    const { inicio, fim } = limitesDoDia(QUARTA, FUSO);
    const feriado = diaDe(v, QUARTA, [{ inicio, fim, motivo: 'FERIADO', descricao: 'Feriado municipal' }]);
    expect([feriado.bloqueadas, feriado.fechadoPor?.descricao]).toEqual([20, 'Feriado municipal']);
    // Os afetados são os das últimas fichas (os que marcaram por último).
    const marcados = [agendamento(at(QUARTA, '07:02'), { ficha: 3 }), agendamento(at(QUARTA, '07:15'), { ficha: 16 })];
    expect(afetadosDoDia(saiAs9, marcados, FUSO).map((x) => [x.id, x.motivo])).toEqual([[marcados[1]!.id, 'BLOQUEIO']]);
  });

  it('junta os fechamentos do dia: feriado, ponto facultativo, ausência, bloqueio, profissional inativo e agenda encerrada', () => {
    const agenda = { id: 'AG1', profissionalId: 'P1', unidadeId: 'U1' };
    const bloqueio = (b: Partial<BloqueioVigente>): BloqueioVigente => ({
      id: 'b',
      escopo: 'AGENDA',
      tipo: 'BLOQUEIO',
      agendaId: 'AG1',
      profissionalId: null,
      unidadeId: 'U1',
      inicio: at(QUARTA, '08:00'),
      fim: at(QUARTA, '09:00'),
      motivo: 'reunião',
      ...b,
    });
    const args = { data: QUARTA, fuso: FUSO, agenda, profissionalAtivo: true, feriados: [] as FeriadoCadastrado[], bloqueios: [] as BloqueioVigente[] };
    expect(fechamentosDoDia(args)).toEqual([]);
    expect(fechamentosDoDia({ ...args, data: '2026-12-25' }).map((f) => f.motivo)).toEqual(['FERIADO']);
    expect(fechamentosDoDia({ ...args, data: '2026-02-17' })).toEqual([]);
    expect(fechamentosDoDia({ ...args, profissionalAtivo: false }).map((f) => f.motivo)).toEqual(['PROFISSIONAL_INATIVO']);
    expect(fechamentosDoDia({ ...args, agenda: { ...agenda, encerradaAPartirDe: '2026-12-01' } }).map((f) => f.motivo)).toEqual(['AGENDA_ENCERRADA']);
    const varios = fechamentosDoDia({
      ...args,
      bloqueios: [
        bloqueio({ id: 'b1' }),
        bloqueio({ id: 'b2', agendaId: 'AG2' }),
        bloqueio({ id: 'b3', escopo: 'PROFISSIONAL', tipo: 'FERIAS', agendaId: null, profissionalId: 'P1', motivo: 'férias' }),
        bloqueio({ id: 'b4', escopo: 'PROFISSIONAL', tipo: 'FOLGA', agendaId: null, profissionalId: 'P2' }),
        bloqueio({ id: 'b5', escopo: 'UNIDADE', agendaId: null }),
        bloqueio({ id: 'b6', escopo: 'UNIDADE', agendaId: null, unidadeId: 'U2' }),
        bloqueio({ id: 'b7', inicio: at(QUINTA, '08:00'), fim: at(QUINTA, '09:00') }),
      ],
    });
    expect(varios.map((f) => [f.origemId, f.motivo])).toEqual([
      ['b1', 'BLOQUEIO'],
      ['b3', 'AUSENCIA'],
      ['b5', 'BLOQUEIO'],
    ]);
    expect(varios[1]!.descricao).toBe('Férias: férias');
  });
});

describe('agenda: ocupação, cotas e marcação', () => {
  it('ocupa as vagas pela posição; o encaixe e o cancelado não ocupam; o que não cai na grade fica fora', () => {
    const dia = diaDe(versao([manha({ vagasPorHorario: 2 })]));
    const a1 = agendamento(at(QUARTA, '07:00'));
    const a2 = agendamento(at(QUARTA, '07:00'), { posicao: 2 });
    const cancelado = agendamento(at(QUARTA, '07:20'), { situacao: 'CANCELADO' });
    const encaixe = agendamento(at(QUARTA, '07:20'), { encaixe: true, posicao: null });
    const fora = agendamento(at(QUARTA, '07:10'));
    const { vagas, foraDaGrade } = ocuparVagas(dia, [a1, a2, cancelado, encaixe, fora], antes);
    expect(vagas[0]).toMatchObject({ ocupadas: 2, livres: 0, situacao: 'LOTADA', agendamentos: [a1.id, a2.id] });
    expect(vagas[1]).toMatchObject({ ocupadas: 0, livres: 2, situacao: 'LIVRE' });
    expect(foraDaGrade).toEqual([fora.id]);
  });

  it('a hora marcada passa quando o horário começa; a ficha, quando o turno acaba', () => {
    const agora = at(QUARTA, '07:30');
    const hm = ocuparVagas(diaDe(versao([manha()])), [], agora).vagas;
    expect(hm.slice(0, 3).map((v) => v.situacao)).toEqual(['PASSADA', 'PASSADA', 'LIVRE']);
    const doTurno = ocuparVagas(diaDe(versao([fichas(3, '07:00', '11:00', 30)])), [], agora).vagas;
    expect(doTurno.every((v) => v.situacao === 'LIVRE')).toBe(true);
    expect(ocuparVagas(diaDe(versao([fichas(3, '07:00', '11:00', 30)])), [], at(QUARTA, '11:00')).vagas[0]!.situacao).toBe('PASSADA');
  });

  it('confere a marcação: grade, fechamento, passado, vaga, tipo, cota e paciente no dia', () => {
    const v = versao([
      manha({
        cotas: [
          { tipo: 'PRIMEIRA_CONSULTA', cota: 1 },
          { tipo: 'RETORNO', cota: null },
        ],
      }),
    ]);
    const bloqueio: Fechamento = { inicio: at(QUARTA, '10:00'), fim: at(QUARTA, '11:00'), motivo: 'BLOQUEIO', descricao: 'Bloqueio: x' };
    const dia = diaDe(v, QUARTA, [bloqueio]);
    const ja = agendamento(at(QUARTA, '07:00'), { pacienteId: 'pJ' });
    const base = { dia, agendamentos: [ja], tipo: 'RETORNO', solicitanteId: 'U1', pacienteId: 'pN', agora: antes, fuso: FUSO };
    const recusa = (o: Partial<typeof base> & { inicio: Date }) => {
      const r = conferirMarcacao({ ...base, ...o });
      return r.ok ? 'OK' : r.recusa;
    };
    expect(recusa({ inicio: at(QUARTA, '07:20') })).toBe('OK');
    expect(recusa({ inicio: at(QUARTA, '07:10') })).toBe('FORA_DA_GRADE');
    expect(recusa({ inicio: at(QUARTA, '10:20') })).toBe('VAGA_FECHADA');
    expect(recusa({ inicio: at(QUARTA, '07:20'), agora: at(QUARTA, '08:00') })).toBe('VAGA_PASSADA');
    expect(recusa({ inicio: at(QUARTA, '07:00') })).toBe('VAGA_OCUPADA');
    expect(recusa({ inicio: at(QUARTA, '07:20'), tipo: 'EXAME' })).toBe('TIPO_NAO_ACEITO');
    expect(recusa({ inicio: at(QUARTA, '07:20'), tipo: 'PRIMEIRA_CONSULTA' })).toBe('COTA_ESGOTADA');
    expect(recusa({ inicio: at(QUARTA, '07:20'), pacienteId: 'pJ' })).toBe('PACIENTE_JA_MARCADO_NO_DIA');
    // Na remarcação, o agendamento que sai não conta: o paciente pode ir para outro horário do mesmo dia.
    expect(recusa({ inicio: at(QUARTA, '07:20'), pacienteId: 'pJ', tipo: 'PRIMEIRA_CONSULTA', ...{ ignorar: ja.id } })).toBe('OK');
  });

  it('dá a menor posição livre do horário', () => {
    const dia = diaDe(versao([manha({ vagasPorHorario: 3 })]));
    const r = conferirMarcacao({
      dia,
      agendamentos: [agendamento(at(QUARTA, '07:00'), { posicao: 1 }), agendamento(at(QUARTA, '07:00'), { posicao: 3 })],
      inicio: at(QUARTA, '07:00'),
      tipo: 'RETORNO',
      solicitanteId: 'U1',
      pacienteId: 'pN',
      agora: antes,
      fuso: FUSO,
    });
    expect(r.ok && r.posicao).toBe(2);
  });

  it('na ordem de chegada, leva a menor ficha livre do turno, não a pedida (sem 409 entre marcações simultâneas)', () => {
    const v = versao([fichas(3, '07:00', '11:00', 5)]);
    const ficha = (n: number) => at(QUARTA, `07:0${n - 1}`);
    const marcadas = [agendamento(ficha(1), { ficha: 1 }), agendamento(ficha(2), { ficha: 2 })];
    const base = { dia: diaDe(v), tipo: 'RETORNO', solicitanteId: 'U1', pacienteId: 'pN', agora: at(QUARTA, '08:00'), fuso: FUSO };
    const pedir = (inicio: Date, agendamentos: AgendamentoDoDia[], extra: Partial<typeof base> = {}) => conferirMarcacao({ ...base, agendamentos, inicio, ...extra });
    // Pediu a ficha 5 ou a 1 (ocupada): leva a 3, a menor livre, com o início dela.
    for (const pedida of [ficha(5), ficha(1)]) {
      const r = pedir(pedida, marcadas);
      expect(r.ok && [r.ficha, r.posicao, r.vaga.inicio]).toEqual([3, 1, ficha(3)]);
    }
    // A segunda das duas marcações simultâneas na ficha 1 relê o dia depois da trava e leva a 4.
    const segunda = pedir(ficha(1), [...marcadas, agendamento(ficha(3), { ficha: 3 })]);
    expect(segunda.ok && segunda.ficha).toBe(4);
    expect(primeiraVagaLivre({ ...base, agendamentos: marcadas })?.vaga.ficha).toBe(3);
    // Turno lotado: a recusa é a da pedida.
    const lotado = [1, 2, 3, 4, 5].map((n) => agendamento(ficha(n), { ficha: n }));
    const r = pedir(ficha(2), lotado);
    expect(r.ok ? 'OK' : r.recusa).toBe('VAGA_OCUPADA');
    // As últimas fichas fechadas (o médico sai às 9h) não são dadas: fichas 1 e 2 ocupadas, 3 a 5 fechadas.
    const saiAs9: Fechamento = { inicio: at(QUARTA, '09:00'), fim: at(QUARTA, '11:00'), motivo: 'BLOQUEIO', descricao: 'Bloqueio: reunião' };
    const parcial = pedir(ficha(1), marcadas, { dia: diaDe(v, QUARTA, [saiAs9]) });
    expect(parcial.ok ? 'OK' : parcial.recusa).toBe('VAGA_OCUPADA');
  });

  it('reserva vagas para a unidade solicitante: as outras disputam só as abertas', () => {
    // Turno de 4 vagas: 2 reservadas para U2, 2 abertas.
    const v = versao([turno(3, '07:00', '08:20', { reservas: [{ unidadeId: 'U2', vagas: 2 }] })]);
    const dia = diaDe(v);
    const marcados = [agendamento(at(QUARTA, '07:00'), { solicitanteId: 'U1' }), agendamento(at(QUARTA, '07:20'), { solicitanteId: 'U3' })];
    const conf = (solicitanteId: string, agendamentos = marcados) => conferirMarcacao({ dia, agendamentos, inicio: at(QUARTA, '07:40'), tipo: 'RETORNO', solicitanteId, pacienteId: 'pN', agora: antes, fuso: FUSO });
    expect(conf('U1')).toMatchObject({ ok: false, recusa: 'COTA_SOLICITANTE_ESGOTADA' });
    expect(conf('U2').ok).toBe(true);
    const uso = usoDosTurnos(dia, marcados, FUSO)[0]!;
    expect(uso).toMatchObject({ vagas: 4, oferecidas: 4, ocupadas: 2, abertas: { vagas: 2, usadas: 2 }, porSolicitante: [{ unidadeId: 'U2', reservadas: 2, usadas: 0 }] });
    // U2 usou a reserva e mais uma aberta: as abertas acabam para todos.
    const u2 = [agendamento(at(QUARTA, '07:00'), { solicitanteId: 'U2' }), agendamento(at(QUARTA, '07:20'), { solicitanteId: 'U2' }), agendamento(at(QUARTA, '08:00'), { solicitanteId: 'U2' })];
    expect(conf('U2', u2).ok).toBe(true);
    expect(conf('U1', u2).ok).toBe(true);
    expect(reservasDoDia(dia)).toEqual([{ unidadeId: 'U2', vagas: 2 }]);
    const { inicio, fim } = limitesDoDia(QUARTA, FUSO);
    expect(reservasDoDia(diaDe(v, QUARTA, [{ inicio, fim, motivo: 'FERIADO', descricao: 'x' }]))).toEqual([]);
  });

  it('conta as cotas por tipo e os encaixes no uso do turno', () => {
    const v = versao([
      manha({
        cotas: [
          { tipo: 'PRIMEIRA_CONSULTA', cota: 6 },
          { tipo: 'RETORNO', cota: 6 },
        ],
      }),
    ]);
    const dia = diaDe(v);
    const uso = usoDosTurnos(
      dia,
      [
        agendamento(at(QUARTA, '07:00')),
        agendamento(at(QUARTA, '07:20'), { tipo: 'RETORNO' }),
        agendamento(at(QUARTA, '07:40'), { situacao: 'FALTOU' }),
        agendamento(at(QUARTA, '08:00'), { situacao: 'CANCELADO' }),
        agendamento(at(QUARTA, '08:05'), { encaixe: true, posicao: null }),
      ],
      FUSO,
    )[0]!;
    expect(uso.porTipo).toEqual([
      { tipo: 'PRIMEIRA_CONSULTA', cota: 6, usadas: 2, restantes: 4 },
      { tipo: 'RETORNO', cota: 6, usadas: 1, restantes: 5 },
    ]);
    expect([uso.ocupadas, uso.encaixes, uso.janela]).toEqual([3, 1, '07:00–11:00']);
  });

  it('confere o encaixe: no turno, aberto, antes do fim, sem outro horário do paciente e no limite do dia', () => {
    const bloqueio: Fechamento = { inicio: at(QUARTA, '10:00'), fim: at(QUARTA, '11:00'), motivo: 'BLOQUEIO', descricao: 'Bloqueio: x' };
    const dia = diaDe(versao([manha()]), QUARTA, [bloqueio]);
    const outro = agendamento(at(QUARTA, '07:00'), { pacienteId: 'pJ' });
    const enc = agendamento(at(QUARTA, '07:05'), { encaixe: true, posicao: null });
    const base = { dia, agendamentos: [outro, enc], pacienteId: 'pN', limitePorDia: 2 as number | null, agora: antes, fuso: FUSO };
    const r = (o: Partial<typeof base> & { inicio: Date }) => {
      const x = conferirEncaixe({ ...base, ...o });
      return x.ok ? 'OK' : x.recusa;
    };
    expect(r({ inicio: at(QUARTA, '07:10') })).toBe('OK');
    expect(r({ inicio: at(QUARTA, '12:00') })).toBe('ENCAIXE_FORA_DO_TURNO');
    expect(r({ inicio: at(QUARTA, '10:30') })).toBe('ENCAIXE_FECHADO');
    expect(r({ inicio: at(QUARTA, '09:00'), agora: at(QUARTA, '11:00') })).toBe('ENCAIXE_PASSADO');
    expect(r({ inicio: at(QUARTA, '07:10'), pacienteId: 'pJ' })).toBe('PACIENTE_JA_MARCADO_NO_DIA');
    expect(r({ inicio: at(QUARTA, '07:10'), limitePorDia: 1 })).toBe('LIMITE_DE_ENCAIXES');
    expect(r({ inicio: at(QUARTA, '07:10'), limitePorDia: null })).toBe('OK');
    // O horário das 10:40 fica fechado pelo bloqueio das 10h às 11h, mas o bloqueio de 10:10 a 10:30 deixa 10:35 aberto.
    const curto: Fechamento = { inicio: at(QUARTA, '10:10'), fim: at(QUARTA, '10:30'), motivo: 'BLOQUEIO', descricao: 'Bloqueio: y' };
    expect(r({ inicio: at(QUARTA, '10:35'), dia: diaDe(versao([manha()]), QUARTA, [curto]) })).toBe('OK');
    // No turno de fichas, as fichas ocupam só o começo do turno: o bloqueio das 9h vale para o encaixe das 9h30.
    const turnoDeFichas = diaDe(versao([fichas(3, '07:00', '11:00', 20)]), QUARTA, [{ ...bloqueio, inicio: at(QUARTA, '09:00') }]);
    expect(r({ inicio: at(QUARTA, '09:30'), dia: turnoDeFichas })).toBe('ENCAIXE_FECHADO');
    expect(r({ inicio: at(QUARTA, '08:30'), dia: turnoDeFichas })).toBe('OK');
  });

  it('acha a primeira vaga livre a partir de um horário', () => {
    const dia = diaDe(versao([manha()]));
    const ocupados = [agendamento(at(QUARTA, '07:00')), agendamento(at(QUARTA, '07:20'))];
    const args = { dia, agendamentos: ocupados, tipo: 'RETORNO', solicitanteId: 'U1', pacienteId: 'pN', agora: antes, fuso: FUSO };
    expect(primeiraVagaLivre(args)?.vaga.inicio).toEqual(at(QUARTA, '07:40'));
    expect(primeiraVagaLivre({ ...args, aPartirDe: at(QUARTA, '09:00') })?.vaga.inicio).toEqual(at(QUARTA, '09:00'));
    expect(primeiraVagaLivre({ ...args, pacienteId: ocupados[0]!.pacienteId })).toBeNull();
    expect(primeiraVagaLivre({ ...args, agora: at(QUARTA, '10:50') })).toBeNull();
    expect(
      ordenarVagasLivres([
        { inicio: '2026-12-09T11:00:00Z', agendaCodigo: 2 },
        { inicio: '2026-12-09T10:00:00Z', agendaCodigo: 3 },
        { inicio: '2026-12-09T10:00:00Z', agendaCodigo: 1 },
      ]).map((v) => v.agendaCodigo),
    ).toEqual([1, 3, 2]);
  });
});

describe('agenda: afetados e prévia', () => {
  it('lista os agendados que a grade nova, o fechamento ou a vigência deixam fora', () => {
    const grade20 = versao([manha({ vagasPorHorario: 2 })]);
    const a0700 = agendamento(at(QUARTA, '07:00'), { posicao: 2 });
    const a0720 = agendamento(at(QUARTA, '07:20'));
    const cancelado = agendamento(at(QUARTA, '07:20'), { situacao: 'CANCELADO' });
    const encaixe = agendamento(at(QUARTA, '07:05'), { encaixe: true, posicao: null });
    const todos = [a0700, a0720, cancelado, encaixe];
    expect(afetadosDoDia(diaDe(grade20), todos, FUSO)).toEqual([]);
    // Grade nova de 30 minutos com 1 vaga por horário: 07:20 some; a posição 2 de 07:00, sozinha no horário, cabe na vaga
    // única (como na marcação); com a posição 1 junto, ela passa da capacidade (a ordem no horário, não a posição gravada).
    const grade30 = versao([manha({ duracaoMin: 30 })]);
    expect(afetadosDoDia(diaDe(grade30), todos, FUSO).map((a) => [a.id, a.motivo])).toEqual([[a0720.id, 'FORA_DA_GRADE']]);
    const a0700b = agendamento(at(QUARTA, '07:00'), { posicao: 1 });
    expect(afetadosDoDia(diaDe(grade30), [a0700, a0700b], FUSO).map((a) => [a.id, a.motivo])).toEqual([[a0700.id, 'ACIMA_DA_CAPACIDADE']]);
    const { inicio, fim } = limitesDoDia(QUARTA, FUSO);
    expect(afetadosDoDia(diaDe(grade20, QUARTA, [{ inicio, fim, motivo: 'FERIADO', descricao: 'Aniversário da cidade' }]), todos, FUSO).map((a) => [a.motivo, a.descricao])).toEqual([
      ['FERIADO', 'Aniversário da cidade'],
      ['FERIADO', 'Aniversário da cidade'],
      ['FERIADO', 'Aniversário da cidade'],
    ]);
    expect(afetadosDoDia(diaDe(versao([manha()], { vigenciaAte: '2026-12-01' })), [a0720], FUSO)[0]!.motivo).toBe('FORA_DA_VIGENCIA');
    // O encaixe das 9h30 num turno de fichas com o bloqueio das 9h às 11h é afetado (as fichas só ocupam o começo do turno).
    const saiAs9: Fechamento = { inicio: at(QUARTA, '09:00'), fim: at(QUARTA, '11:00'), motivo: 'BLOQUEIO', descricao: 'Bloqueio: reunião' };
    const encaixeNaFicha = agendamento(at(QUARTA, '09:30'), { encaixe: true, posicao: null });
    expect(afetadosDoDia(diaDe(versao([fichas(3, '07:00', '11:00', 20)]), QUARTA, [saiAs9]), [encaixeNaFicha], FUSO).map((a) => a.motivo)).toEqual(['BLOQUEIO']);
  });

  it('mostra a prévia do período com os feriados de cada dia', () => {
    const v = versao([turno(1, '07:00', '11:00'), turno(2, '07:00', '11:00'), turno(3, '07:00', '11:00'), turno(4, '07:00', '11:00'), turno(5, '07:00', '11:00')]);
    const cadastrados: FeriadoCadastrado[] = [{ id: 'h1', data: '2026-12-08', nome: 'Imaculada Conceição', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', fecha: true, unidadeId: null, recorrente: false }];
    const dias = previaDoPeriodo({
      de: '2026-12-07',
      ate: '2026-12-13',
      fuso: FUSO,
      unidadeId: 'U1',
      versoes: [v],
      feriados: cadastrados,
      fechamentos: (data) => fechamentosDoDia({ data, fuso: FUSO, agenda: { id: 'AG1', profissionalId: 'P1', unidadeId: 'U1' }, profissionalAtivo: true, feriados: cadastrados, bloqueios: [] }),
    });
    expect(dias.map((d) => d.oferecidas)).toEqual([12, 0, 12, 12, 12, 0, 0]);
    expect(dias[1]).toMatchObject({ data: '2026-12-08', versao: 1, capacidade: 12, bloqueadas: 12, fechadoPor: { motivo: 'FERIADO', descricao: 'Imaculada Conceição' } });
    expect(dias[0]!.turnos).toEqual([{ janela: '07:00–11:00', vagas: 12, fechadas: 0 }]);
    expect(dias[1]!.feriados).toEqual([{ nome: 'Imaculada Conceição', tipo: 'FERIADO', fecha: true }]);
  });
});

describe('agenda: ações, códigos e contrato', () => {
  it('diz o que a equipe pode fazer com o agendamento', () => {
    const agora = at(QUARTA, '09:00');
    const acoes = (situacao: AgendamentoDoDia['situacao'], data: string, hora: string, temAtendimento = false) => acoesDoAgendamento({ situacao, data, inicio: at(data, hora), temAtendimento }, agora, QUARTA);
    expect(acoes('AGENDADO', QUARTA, '10:00')).toEqual({ confirmar: true, cancelar: true, falta: false, desfazerFalta: false, chegada: true, remarcar: true });
    expect(acoes('CONFIRMADO', QUARTA, '08:00')).toEqual({ confirmar: false, cancelar: true, falta: true, desfazerFalta: false, chegada: true, remarcar: true });
    expect(acoes('AGENDADO', '2026-12-08', '08:00')).toEqual({ confirmar: false, cancelar: false, falta: true, desfazerFalta: false, chegada: false, remarcar: false });
    expect(acoes('FALTOU', '2026-12-02', '08:00')).toMatchObject({ desfazerFalta: true, remarcar: true });
    expect(acoes('FALTOU', '2026-12-01', '08:00')).toMatchObject({ desfazerFalta: false, remarcar: true });
    expect(acoes('FALTOU', '2026-12-08', '08:00', true).desfazerFalta).toBe(false);
    expect(Object.values(acoes('ATENDIDO', QUARTA, '08:00')).some(Boolean)).toBe(false);
    expect(Object.values(acoes('CANCELADO', QUARTA, '10:00')).some(Boolean)).toBe(false);
    // O faltoso já remarcado (o novo ocupa vaga) não volta a valer nem se remarca de novo: seriam dois horários.
    const remarcado = acoesDoAgendamento({ situacao: 'FALTOU', data: '2026-12-08', inicio: at('2026-12-08', '08:00'), remarcacaoAtiva: true }, agora, QUARTA);
    expect([remarcado.desfazerFalta, remarcado.remarcar]).toEqual([false, false]);
    // O da regulação que a solicitação não acompanha mais (a regulação lançou a falta): quem agenda de novo é a regulação.
    const regulado = (situacao: AgendamentoDoDia['situacao'], data: string) => acoesDoAgendamento({ situacao, data, inicio: at(data, '08:00'), foraDaSolicitacao: true }, agora, QUARTA);
    expect([regulado('FALTOU', '2026-12-08').desfazerFalta, regulado('FALTOU', '2026-12-08').remarcar, regulado('AGENDADO', '2026-12-10').remarcar]).toEqual([false, false, false]);
    expect(regulado('AGENDADO', '2026-12-10')).toMatchObject({ confirmar: true, cancelar: true });
    // A ficha: a falta só depois do fim do turno (a pessoa pega ficha enquanto o turno corre); sem o turno, depois do dia.
    const ficha = (fimDoTurno: Date | null, data = QUARTA) => acoesDoAgendamento({ situacao: 'AGENDADO', data, inicio: at(data, '07:00'), ficha: 1, fimDoTurno }, agora, QUARTA).falta;
    expect([ficha(at(QUARTA, '11:00')), ficha(at(QUARTA, '08:30')), ficha(null), ficha(null, '2026-12-08')]).toEqual([false, true, false, true]);
    expect(faltaPodeSerLancada({ data: QUARTA, inicio: at(QUARTA, '09:00') }, agora, QUARTA)).toBe(true);
    // O encaixe num turno de fichas segue a ficha (depois do fim do turno); o encaixe na hora marcada, o horário.
    const dia = diaDe(versao([turno(3, '07:00', '08:00'), fichas(3, '08:00', '11:00', 10)]));
    const fimDoEncaixe = (hora: string) => fimDoTurnoDeFichas(dia, { inicio: at(QUARTA, hora), ficha: null, encaixe: true }, FUSO);
    expect([fimDoEncaixe('08:20'), fimDoEncaixe('07:30'), fimDoEncaixe('12:00')]).toEqual([at(QUARTA, '11:00'), null, null]);
    expect(fimDoTurnoDeFichas(dia, { inicio: at(QUARTA, '08:00'), ficha: 1, encaixe: false }, FUSO)).toEqual(at(QUARTA, '11:00'));
    expect(fimDoTurnoDeFichas(dia, { inicio: at(QUARTA, '07:30'), ficha: null, encaixe: false }, FUSO)).toBeNull();
    const encaixe = (hora: string) => acoesDoAgendamento({ situacao: 'AGENDADO', data: QUARTA, inicio: at(QUARTA, hora), ficha: null, fimDoTurno: fimDoEncaixe(hora) }, agora, QUARTA).falta;
    expect([encaixe('08:20'), encaixe('07:30')]).toEqual([false, true]);
  });

  it('gera o código do tipo de vaga e o CNES provisório da unidade externa', () => {
    expect(codigoTipoVaga('Exame preventivo')).toBe('EXAME_PREVENTIVO');
    expect(codigoTipoVaga('Pré-natal / puerpério')).toBe('PRE_NATAL_PUERPERIO');
    expect(codigoTipoVaga('1ª vez')).toBe('T_1_VEZ');
    expect([codigoTipoVagaValido('RETORNO'), codigoTipoVagaValido('retorno'), codigoTipoVagaValido('R')]).toEqual([true, false, false]);
    expect(cnesProvisorio(1)).toBe('X000001');
    expect([isCnesProvisorio('X000123'), isCnesProvisorio('2345678'), isCnesProvisorio('0000000'), isCnesProvisorio(null)]).toEqual([true, false, false, false]);
    expect(telefonesParaAvisar({ phone: '(63) 99999-0001', landlinePhone: '6399999 0001', messagePhone: '63 3333-0002' })).toEqual(['63999990001', '6333330002']);
  });

  it('tem o catálogo das rotas sem repetição e com permissões que existem', () => {
    const chaves = ROTAS_AGENDA.map((r) => `${r.metodo} ${r.caminho}`);
    expect(new Set(chaves).size).toBe(chaves.length);
    for (const r of ROTAS_AGENDA) {
      const daRegulacao = r.caminho.startsWith('/regulacao/solicitacoes/:id/');
      expect(r.caminho.startsWith('/agenda/') || daRegulacao).toBe(true);
      expect(r.permissoes.length).toBeGreaterThan(0);
      for (const p of r.permissoes) expect(PERMISSIONS).toContain(p);
      // A leitura da agenda é agenda.ler; a da regulação segue a marcação regulada (a regulação ou a executante).
      if (r.metodo === 'GET') expect(r.permissoes).toEqual(daRegulacao ? ['regulacao.regular', 'agenda.marcar'] : ['agenda.ler']);
    }
    expect(ROTAS_AGENDA.filter((r) => r.etapa === 'AGENDAS')).toHaveLength(28);
    expect(ROTAS_AGENDA.filter((r) => r.etapa === 'AGENDAMENTOS')).toHaveLength(22);
    expect(ROTAS_AGENDA.filter((r) => r.caminho.startsWith('/regulacao/')).every((r) => r.etapa === 'AGENDAMENTOS')).toBe(true);
    expect(ERROS_AGENDA.VAGA_OCUPADA).toEqual({ status: 409, mensagem: 'Horário sem vaga: escolha outro' });
    expect(ERROS_AGENDA.TIPO_NAO_ACEITO.status).toBe(422);
    expect(ERROS_AGENDA.LIMITE_DE_ENCAIXES.status).toBe(409);
    // O cadastro inativo não impede marcar (decisão da entrega 1); o unificado manda para o que ficou, como no cadastro.
    expect(Object.keys(ERROS_AGENDA)).not.toContain('PACIENTE_INATIVO');
    expect(ERROS_AGENDA.PACIENTE_UNIFICADO).toEqual({ status: 409, mensagem: 'Este cadastro foi unificado em outro; use o cadastro que ficou' });
    expect(ERROS_AGENDA.JA_REMARCADO.status).toBe(409);
    expect([tipoDoBloqueioValido('PROFISSIONAL', 'FERIAS'), tipoDoBloqueioValido('PROFISSIONAL', 'BLOQUEIO'), tipoDoBloqueioValido('AGENDA', 'BLOQUEIO'), tipoDoBloqueioValido('UNIDADE', 'FOLGA')]).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it('dá o encaixe à recepção e à gestão; marcar continua da recepção e do serviço social', () => {
    expect(roleHasPermission('RECEPCAO', 'agenda.encaixar')).toBe(true);
    expect(roleHasPermission('GESTOR', 'agenda.encaixar')).toBe(true);
    expect(roleHasPermission('MEDICO', 'agenda.encaixar')).toBe(false);
    expect(roleHasPermission('SERVICO_SOCIAL', 'agenda.marcar')).toBe(true);
    expect(roleHasPermission('GESTOR', 'agenda.marcar')).toBe(false);
  });

  it('dá o nome da ocupação pelo CBO 2002 (a especialidade da agenda, no comprovante e na regulação)', () => {
    expect([cboLabel('225265'), cboLabel('225270'), cboLabel('225125'), cboLabel('999999')]).toEqual(['Médico oftalmologista', 'Médico ortopedista e traumatologista', 'Médico clínico', undefined]);
  });
});
