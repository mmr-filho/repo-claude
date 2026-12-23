import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROLE_PERMISSIONS,
  type AgendamentosDoPaciente,
  type AgendasDaSolicitacao,
  type ComprovanteAgendamento,
  type DetalheAgendamento,
  type EventoDoAgendamento,
  type ItemAgendamento,
  type ItemListaEspera,
  type LinhaAbsenteismo,
  type ListaAgendamentos,
  type ResumoAgenda,
  type UsoDoTurnoDto,
  type VagaDto,
  type VagaLivre,
  type VagaOfertada,
  type VagasDoDia,
} from '@omnisaude/shared';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Fase 1, entrega 2 (Agenda), etapa AGENDAMENTOS: as regras e a acessibilidade da tela de Agendamentos, da aba
 * "Agendados hoje" da recepção, do cartão da ficha da pessoa e da escolha do horário na regulação, com dados inventados.
 * O endereço da tela, a semana, os filtros rápidos, a grade do dia (as linhas por horário e por ficha, a próxima ficha, os
 * encaixes), o próximo horário livre, as regras do turno antes da API, os pedidos de marcar, remarcar, cancelar e desfazer
 * a falta, a lista com as abas e a paginação, a baixa de faltas, o histórico em frases, o comprovante, a lista de espera e
 * o absenteísmo. As telas são renderizadas no servidor, com as respostas da API, a sessão e o Dialog simulados.
 */

const simulado = vi.hoisted(() => ({ respostas: new Map<string, unknown>(), permissoes: new Set<string>(), pedidos: [] as string[] }));

vi.mock('@/lib/hooks', () => ({
  useApi: (path: string | null) => {
    if (path) simulado.pedidos.push(path);
    const chave = path ? [...simulado.respostas.keys()].filter((k) => path.startsWith(k)).sort((a, b) => b.length - a.length)[0] : undefined;
    return { data: chave ? simulado.respostas.get(chave) : null, error: null, loading: false, reload: async () => {}, setData: () => {} };
  },
}));

vi.mock('@/lib/session', () => ({
  useSession: () => ({
    me: { tenant: { timeZone: 'America/Sao_Paulo' }, context: { role: 'RECEPCAO', unitId: 'u1', unitName: 'UBS Jardim Inventado' } },
    can: (...p: string[]) => p.some((x) => simulado.permissoes.has(x)),
  }),
}));

vi.mock('@/lib/realtime', () => ({ useRealtime: () => {} }));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, title, children, footer }: { open: boolean; title: string; children: ReactNode; footer?: ReactNode }) => (open ? createElement('section', { 'aria-label': title }, children, footer) : null),
}));

const r = await import('../src/components/agenda/agendamentos-regras');
const { errosDoPedido } = await import('../src/components/agenda/agenda-regras');
const { GradeDoDia } = await import('../src/components/agenda/vagas-dia');
const { SemanaTabela } = await import('../src/components/agenda/semana');
const { TabelaDeAgendamentos, AgendadosHoje, AgendamentosDaPessoa } = await import('../src/components/agenda/agendamentos-lista');
const { AcoesDosAgendamentos, CartaoDoAgendado } = await import('../src/components/agenda/acoes-agendamento');
const { VagasPicker } = await import('../src/components/agenda/vagas-picker');
const { MarcarDialog, alvoInicial } = await import('../src/components/agenda/marcar-dialog');
const { ItensDaEspera, ListaEspera } = await import('../src/components/agenda/lista-espera');
const { Absenteismo } = await import('../src/components/agenda/absenteismo');
const { BaixaDeFaltasDialog } = await import('../src/components/agenda/baixa-faltas');
const { BotoesDoComprovante, ComprovanteImpresso } = await import('../src/components/agenda/comprovante');
const { DetalheDoAgendamento } = await import('../src/components/agenda/historico');
const { itensDoMenu } = await import('../src/lib/nav');

const fonte = (caminho: string) => readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), 'utf8');
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/<!-- -->/g, '');

const FUSO = 'America/Sao_Paulo';
const HOJE = '2026-12-09';
const AGORA = new Date('2026-12-09T15:00:00.000Z');
const RECEPCAO = ['agenda.ler', 'agenda.marcar'];
const MEDICO = ['agenda.ler'];
const permitir = (lista: string[]) => {
  simulado.permissoes = new Set(lista);
};

beforeEach(() => {
  simulado.respostas.clear();
  simulado.pedidos = [];
  permitir(RECEPCAO);
});

const UNIDADE = { id: 'u1', cnes: '9000001', nome: 'UBS Jardim Inventado', externa: false };
const NORTE = { id: 'u2', cnes: '9000002', nome: 'UBS Norte Inventada', externa: false };
const PROF = { id: 'p1', nome: 'Ana Exemplo', ativo: true };
const REF = { id: 'ag1', codigo: 12, nome: 'Clínica médica - Ana Exemplo' };

function agenda(extra: Partial<ResumoAgenda> = {}): ResumoAgenda {
  return {
    ...REF,
    unidade: UNIDADE,
    profissional: PROF,
    cbo: '225125',
    ocupacao: 'Médico clínico',
    situacao: 'ATIVA',
    vigente: { versaoId: 'v1', numero: 1, de: '2026-01-05', ate: null, modos: ['HORA_MARCADA', 'ORDEM_CHEGADA'] },
    proxima: null,
    vagasPorSemana: 60,
    horizonteDias: 90,
    encaixesPorDia: 3,
    ofereceVagas: true,
    motivoSemVagas: null,
    codigoLegado: null,
    ...extra,
  };
}

let sequencia = 0;
function item(extra: Partial<ItemAgendamento> = {}): ItemAgendamento {
  sequencia += 1;
  return {
    id: `a${sequencia}`,
    codigo: 1000 + sequencia,
    data: '2027-01-11',
    inicio: '2027-01-11T10:00:00.000Z',
    fim: '2027-01-11T10:20:00.000Z',
    rotulo: '07:00',
    posicao: 1,
    ficha: null,
    agenda: REF,
    profissional: PROF,
    cbo: '225125',
    unidade: UNIDADE,
    solicitante: UNIDADE,
    paciente: { id: `pac${sequencia}`, nome: `Pessoa Inventada ${sequencia}`, cns: null, nascimento: '1980-01-01', idade: 46, sexo: 'F', falecidoEm: null, codigoLegado: null, prontuario: null },
    tipo: { codigo: 'RETORNO', rotulo: 'Retorno' },
    situacao: 'AGENDADO',
    canal: 'RECEPCAO',
    encaixe: false,
    confirmadoEm: null,
    canalConfirmacao: null,
    chegadaEm: null,
    atendimentoId: null,
    remarcadoDeId: null,
    remarcadoParaId: null,
    observacao: null,
    acoes: { confirmar: true, cancelar: true, falta: false, desfazerFalta: false, chegada: false, remarcar: true },
    ...extra,
  };
}

function vaga(extra: Partial<VagaDto> = {}): VagaDto {
  return {
    inicio: '2027-01-11T10:00:00.000Z',
    fim: '2027-01-11T10:20:00.000Z',
    rotulo: '07:00',
    ficha: null,
    turno: '07:00–11:00',
    capacidade: 1,
    ocupadas: 0,
    livres: 1,
    situacao: 'LIVRE',
    fechamento: null,
    agendamentos: [],
    ...extra,
  };
}

const USO_MANHA: UsoDoTurnoDto = {
  janela: '07:00–11:00',
  vagas: 4,
  oferecidas: 3,
  ocupadas: 1,
  porTipo: [
    { tipo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta', cota: 2, usadas: 1, restantes: 1 },
    { tipo: 'RETORNO', rotulo: 'Retorno', cota: null, usadas: 0, restantes: null },
  ],
  porSolicitante: [{ unidade: NORTE, reservadas: 1, usadas: 0 }],
  abertas: { vagas: 3, usadas: 1 },
  encaixes: 1,
};
const USO_TARDE: UsoDoTurnoDto = {
  janela: '13:00–17:00',
  vagas: 4,
  oferecidas: 4,
  ocupadas: 1,
  porTipo: [{ tipo: 'RETORNO', rotulo: 'Retorno', cota: 4, usadas: 1, restantes: 3 }],
  porSolicitante: [],
  abertas: { vagas: 4, usadas: 1 },
  encaixes: 0,
};

/** Um dia com a manhã na hora marcada (07:00 ocupada, 07:20 com duas posições, 07:40 bloqueada) e a tarde em fichas. */
function dia(extra: Partial<VagasDoDia> = {}) {
  const a = item({ solicitante: NORTE, situacao: 'CONFIRMADO', tipo: { codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta' } });
  const b = item({ inicio: '2027-01-11T16:00:00.000Z', rotulo: 'Ficha 1', ficha: 1, posicao: 1 });
  const e = item({ inicio: '2027-01-11T11:10:00.000Z', rotulo: '08:10', encaixe: true, posicao: null });
  const fora = item({ inicio: '2027-01-11T21:00:00.000Z', rotulo: '18:00', encaixe: true, posicao: null });
  const ficha = (n: number, ag: ItemAgendamento[] = []) =>
    vaga({
      inicio: new Date(Date.parse('2027-01-11T16:00:00.000Z') + (n - 1) * 60_000).toISOString(),
      rotulo: `Ficha ${n}`,
      ficha: n,
      turno: '13:00–17:00',
      ocupadas: ag.length,
      livres: ag.length ? 0 : 1,
      situacao: ag.length ? 'LOTADA' : 'LIVRE',
      agendamentos: ag,
    });
  const d: VagasDoDia = {
    agenda: agenda(),
    data: '2027-01-11',
    versao: 1,
    modos: ['HORA_MARCADA', 'ORDEM_CHEGADA'],
    capacidade: 8,
    bloqueadas: 1,
    oferecidas: 7,
    ocupadas: 2,
    restantes: 5,
    fechadoPor: null,
    feriados: [],
    turnos: [USO_MANHA, USO_TARDE],
    vagas: [
      vaga({ ocupadas: 1, livres: 0, situacao: 'LOTADA', agendamentos: [a] }),
      vaga({ inicio: '2027-01-11T10:20:00.000Z', fim: '2027-01-11T10:40:00.000Z', rotulo: '07:20', capacidade: 2, livres: 2 }),
      vaga({ inicio: '2027-01-11T10:40:00.000Z', fim: '2027-01-11T11:00:00.000Z', rotulo: '07:40', livres: 0, situacao: 'FECHADA', fechamento: { motivo: 'BLOQUEIO', descricao: 'Bloqueio: reforma da sala' } }),
      ficha(1, [b]),
      ficha(2),
      ficha(3),
      ficha(4),
    ],
    encaixes: [e, fora],
    foraDaGrade: [],
    podeMarcar: true,
    ...extra,
  };
  return { d, a, b, e, fora };
}

function livre(extra: Partial<VagaLivre> = {}): VagaLivre {
  return { agenda: { ...REF, profissional: PROF, cbo: '225125' }, data: '2027-01-11', inicio: '2027-01-11T10:20:00.000Z', rotulo: '07:20', ficha: null, posicao: 1, ...extra };
}

// ─── Endereço, semana e formatação ────────────────────────────────────────────

describe('o endereço da tela e a semana', () => {
  it('a visão e a data do endereço, com os padrões (dia e hoje) fora da consulta', () => {
    expect(r.visaoDoEndereco('semana')).toBe('semana');
    expect(r.visaoDoEndereco('qualquer')).toBe('dia');
    expect(r.visaoDoEndereco(null)).toBe('dia');
    expect(r.dataDoEndereco('2027-01-11', HOJE)).toBe('2027-01-11');
    expect(r.dataDoEndereco('2027-02-30', HOJE)).toBe(HOJE);
    expect(r.consultaDoEndereco({ agenda: 'ag1', especialidade: '', data: HOJE, visao: 'dia' }, HOJE)).toBe('?agenda=ag1');
    expect(r.consultaDoEndereco({ agenda: '', especialidade: '225125', data: '2027-01-11', visao: 'semana' }, HOJE)).toBe('?especialidade=225125&data=2027-01-11&visao=semana');
    expect(r.consultaDoEndereco({ agenda: '', especialidade: '', data: HOJE, visao: 'dia' }, HOJE)).toBe('');
    expect(r.linkParaAgendar('pac 1')).toBe('/agenda?paciente=pac%201');
  });

  it('a semana vai de segunda a domingo; o passo da semana é de sete dias', () => {
    expect(r.inicioDaSemana('2026-12-09')).toBe('2026-12-07');
    expect(r.inicioDaSemana('2026-12-13')).toBe('2026-12-07');
    expect(r.inicioDaSemana('2026-12-07')).toBe('2026-12-07');
    expect(r.diasDaSemana('2026-12-31')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(r.rotuloDaSemana('2026-12-09')).toBe('07/12 a 13/12/2026');
    expect(r.passoDaData('2026-12-09', 'semana', 1)).toBe('2026-12-16');
    expect(r.passoDaData('2026-12-01', 'dia', -1)).toBe('2026-11-30');
  });

  it('o horário como a pessoa lê, no fuso da instituição (na ficha, o começo do turno e a ficha)', () => {
    expect(r.horarioDoAgendamento({ inicio: '2027-01-11T10:20:00.000Z', ficha: null }, FUSO)).toBe('07:20');
    expect(r.horarioDoAgendamento({ inicio: '2027-01-11T16:04:00.000Z', ficha: 5 }, FUSO)).toBe('13:00, ficha 5');
    expect(r.quandoDoAgendamento({ data: '2027-01-11', inicio: '2027-01-11T10:20:00.000Z', ficha: null }, FUSO)).toBe('Segunda-feira, 11/01/2027, 07:20');
    expect(r.rotuloDaVagaLivre(livre(), FUSO)).toBe('Seg, 11/01 · 07:20 · Ana Exemplo (12 · Clínica médica - Ana Exemplo)');
    expect(r.descricaoDaVaga(r.vagaDaLista(livre()), FUSO)).toBe('Segunda-feira, 11/01/2027, 07:20 · 12 · Clínica médica - Ana Exemplo');
  });
});

// ─── Filtros rápidos e agendas da visão ───────────────────────────────────────

describe('filtros rápidos e as agendas da visão', () => {
  const lista = [
    agenda({ id: 'ag3', codigo: 3, situacao: 'ENCERRADA' }),
    agenda({ id: 'ag2', codigo: 20, profissional: { id: 'p2', nome: 'Bia Exemplo', ativo: true } }),
    agenda({ id: 'ag1', codigo: 12 }),
    agenda({ id: 'ag9', codigo: 9, cbo: '223208', ocupacao: 'Cirurgião-dentista' }),
  ];

  it('as agendas do filtro: as ativas primeiro, pelo código; a especialidade e o profissional filtram', () => {
    expect(r.agendasDoFiltro(lista, { cbo: '225125', profissionalId: '' }).map((a) => a.id)).toEqual(['ag1', 'ag2', 'ag3']);
    expect(r.agendasDoFiltro(lista, { cbo: '225125', profissionalId: 'p2' }).map((a) => a.id)).toEqual(['ag2']);
  });

  it('a visão: a agenda escolhida; "todas da especialidade" só com as ativas (até o limite); sem as duas, nenhuma', () => {
    expect(r.agendasDaVisao(lista, { agendaId: 'ag3', cbo: '', profissionalId: '' }).agendas.map((a) => a.id)).toEqual(['ag3']);
    expect(r.agendasDaVisao(lista, { agendaId: '', cbo: '225125', profissionalId: '' })).toMatchObject({ total: 2 });
    expect(r.agendasDaVisao(lista, { agendaId: '', cbo: '', profissionalId: '' })).toEqual({ agendas: [], total: 0 });
    const muitas = Array.from({ length: 14 }, (_, i) => agenda({ id: `m${i}`, codigo: 100 + i }));
    const v = r.agendasDaVisao(muitas, { agendaId: '', cbo: '225125', profissionalId: '' });
    expect([v.agendas.length, v.total]).toEqual([r.MAX_AGENDAS_JUNTAS, 14]);
  });

  it('a situação e a solicitante filtram os agendados; o número de filtros ligados', () => {
    const a = item({ situacao: 'FALTOU', solicitante: NORTE });
    expect(r.agendamentoNoFiltro(a, { situacao: 'FALTOU', solicitanteId: '' })).toBe(true);
    expect(r.agendamentoNoFiltro(a, { situacao: '', solicitanteId: 'u1' })).toBe(false);
    expect(r.filtraAgendados({ situacao: '', solicitanteId: '' })).toBe(false);
    expect(r.quantosFiltrosRapidos({ cbo: '225125', profissionalId: '', situacao: 'AGENDADO', solicitanteId: '' })).toBe(2);
  });
});

// ─── A grade do dia ───────────────────────────────────────────────────────────

describe('a grade do dia na tela', () => {
  it('a hora marcada mostra uma linha por horário; a ordem de chegada, as fichas ocupadas e a próxima livre', () => {
    const { d, a, b, e, fora } = dia();
    const t = r.turnosNaTela(d, { situacao: '', solicitanteId: '' });
    const [manha, tarde] = t.turnos;
    expect(manha!.fichas).toBe(false);
    expect(manha!.linhas.map((l) => l.vaga.rotulo)).toEqual(['07:00', '07:20', '07:40']);
    expect(manha!.linhas[0]!.agendamentos).toEqual([a]);
    expect(manha!.encaixes).toEqual([e]);
    expect(tarde!.fichas).toBe(true);
    expect(tarde!.linhas.map((l) => [l.vaga.rotulo, l.agendamentos])).toEqual([['Ficha 1', [b]]]);
    expect(tarde!.proximaFicha?.rotulo).toBe('Ficha 2');
    expect(tarde!.fichasLivres).toBe(3);
    expect(t.encaixesSemTurno).toEqual([fora]);
    expect(t.escondidas).toBe(0);
  });

  it('com a situação escolhida, só as linhas com agendados que passam (as outras contadas), sem a próxima ficha', () => {
    const { d, a } = dia();
    const t = r.turnosNaTela(d, { situacao: 'CONFIRMADO', solicitanteId: '' });
    expect(t.turnos[0]!.linhas.map((l) => l.agendamentos)).toEqual([[a]]);
    expect(t.turnos[1]!.linhas).toEqual([]);
    expect(t.turnos[1]!.proximaFicha).toBeNull();
    expect(t.turnos[0]!.encaixes).toEqual([]);
    expect(t.escondidas).toBe(3);
  });

  it('o nome da vaga e da próxima ficha (o texto do botão)', () => {
    expect(r.nomeDaVaga({ rotulo: '07:20', capacidade: 2, livres: 1 })).toBe('07:20, 1 de 2 vagas livres');
    expect(r.nomeDaVaga({ rotulo: '07:40', capacidade: 1, livres: 1 })).toBe('07:40, vaga livre');
    expect(r.nomeDaProximaFicha({ rotulo: 'Ficha 12', turno: '07:00–11:00' }, 29)).toBe('Ficha 12, a próxima livre do turno 07:00–11:00 (29 livres)');
  });

  it('o próximo horário livre do dia pula o lotado, o fechado e o que passou; no dia sem marcação, nenhum', () => {
    const { d } = dia();
    expect(r.proximaVagaDoDia(d, AGORA)?.rotulo).toBe('07:20');
    expect(r.proximaVagaDoDia(d, new Date('2027-01-11T10:30:00.000Z'))?.rotulo).toBe('Ficha 2');
    expect(r.proximaVagaDoDia({ ...d, podeMarcar: false }, AGORA)).toBeNull();
  });

  it('os números do dia, as cotas e as reservas em frases; as pessoas com horário no dia', () => {
    const { d, a, b, e, fora } = dia();
    expect(r.resumoDoDia(d)).toEqual({ oferecidas: 7, ocupadas: 2, restantes: 5, encaixes: 2 });
    expect(r.textoDaCota(USO_MANHA.porTipo[0]!)).toBe('Primeira consulta: 1 de 2 (1 restante)');
    expect(r.textoDaCota(USO_MANHA.porTipo[1]!)).toBe('Retorno: 0 (sem limite)');
    expect(r.textoDaReserva(USO_MANHA.porSolicitante[0]!)).toBe('UBS Norte Inventada: 0 de 1 reservada');
    expect(r.pacientesAtivosDoDia(d).sort()).toEqual([a, b, e, fora].map((x) => x.paciente.id).sort());
  });

  it('por que não se marca no dia: encerrada, sem vagas, passado, além do horizonte, fechado', () => {
    const { d } = dia();
    const sem = { ...d, podeMarcar: false };
    expect(r.motivoSemMarcacao(d, HOJE)).toBeNull();
    expect(r.motivoSemMarcacao({ ...sem, agenda: agenda({ situacao: 'ENCERRADA' }) }, HOJE)).toBe('Agenda encerrada: só consulta.');
    expect(r.motivoSemMarcacao({ ...sem, agenda: agenda({ ofereceVagas: false, motivoSemVagas: 'profissional inativo' }) }, HOJE)).toBe('A agenda não oferece vagas: profissional inativo.');
    expect(r.motivoSemMarcacao({ ...sem, data: '2026-12-01' }, HOJE)).toMatch(/^Dia que já passou/);
    expect(r.motivoSemMarcacao({ ...sem, data: '2027-06-01' }, HOJE)).toBe('Fora do horizonte de marcação: a agenda marca até 09/03/2027.');
    expect(r.motivoSemMarcacao({ ...sem, fechadoPor: { motivo: 'FERIADO', descricao: 'Feriado: Natal' } }, HOJE)).toBe('Dia fechado: Feriado: Natal.');
  });
});

// ─── Próximo horário livre e regras do turno ──────────────────────────────────

describe('o próximo horário livre e as regras do turno antes da API', () => {
  it('a lista em ordem: o início, depois o código da agenda; a da regulação junta as agendas da executante', () => {
    const x = livre({ inicio: '2027-01-11T11:00:00.000Z', rotulo: '08:00' });
    const y = livre({ agenda: { id: 'ag0', codigo: 5, nome: 'Outra', profissional: PROF, cbo: '225125' }, inicio: '2027-01-11T11:00:00.000Z', rotulo: '08:00' });
    const z = livre({ inicio: '2027-01-11T10:40:00.000Z', rotulo: '07:40' });
    expect(r.proximaVagaLivre([x, y, z], AGORA)).toBe(z);
    expect(r.proximaVagaLivre([x], new Date('2027-01-11T12:00:00.000Z'))).toBeNull();
    const agendas = [
      { agenda: { id: 'ag1' }, proximas: [x, z] },
      { agenda: { id: 'ag0' }, proximas: [y] },
    ];
    expect(r.vagasDaSolicitacao(agendas, null, 10)).toEqual([z, y, x]);
    expect(r.vagasDaSolicitacao(agendas, 'ag0', 10)).toEqual([y]);
    expect(r.vagasDaSolicitacao(agendas, null, 2)).toEqual([z, y]);
  });

  it('a consulta do próximo horário livre: uma agenda ou a especialidade (com o profissional), o tipo e a pessoa', () => {
    expect(r.consultaDasVagasLivres({ agendaId: 'ag1', tipo: '' })).toBeNull();
    expect(r.consultaDasVagasLivres({ agendaId: null, cbo: null, tipo: 'RETORNO' })).toBeNull();
    expect(r.consultaDasVagasLivres({ agendaId: 'ag1', cbo: '225125', profissionalId: 'p1', tipo: 'RETORNO', solicitanteId: 'u1', pacienteId: 'pac1', limite: 8 })).toBe(
      '/agenda/vagas-livres?agendaId=ag1&tipo=RETORNO&solicitanteId=u1&pacienteId=pac1&limite=8',
    );
    expect(r.consultaDasVagasLivres({ cbo: '225125', profissionalId: 'p1', tipo: 'PRIMEIRA_CONSULTA' })).toBe('/agenda/vagas-livres?cbo=225125&profissionalId=p1&tipo=PRIMEIRA_CONSULTA');
  });

  it('o turno recusa o tipo que não aceita, a cota esgotada e a solicitante sem vaga aberta (a reservada passa)', () => {
    const cheio = { ...USO_MANHA, porTipo: [{ ...USO_MANHA.porTipo[0]!, usadas: 2, restantes: 0 }], abertas: { vagas: 2, usadas: 2 } };
    expect(r.recusaDoTurno(USO_MANHA, 'EXAME', 'u1')).toEqual({ campo: 'tipo', mensagem: expect.stringMatching(/tipo/i) });
    expect(r.recusaDoTurno(cheio, 'PRIMEIRA_CONSULTA', 'u1')?.campo).toBe('inicio');
    const semAberta = { ...USO_MANHA, abertas: { vagas: 2, usadas: 2 } };
    expect(r.recusaDoTurno(semAberta, 'RETORNO', 'u1')?.campo).toBe('solicitanteId');
    expect(r.recusaDoTurno(semAberta, 'RETORNO', 'u2')).toBeNull();
    expect(r.recusaDoTurno(semAberta, 'RETORNO', '')).toBeNull();
    expect(r.recusaDoTurno(null, 'RETORNO', 'u1')).toBeNull();
  });

  it('as opções do dia: cada horário livre na hora marcada e uma ficha por turno, com o aviso do turno', () => {
    const { d } = dia();
    const opcoes = r.opcoesDoDia(d, { tipo: 'PRIMEIRA_CONSULTA', solicitanteId: 'u1' });
    expect(opcoes.map((o) => [o.rotulo, o.aviso])).toEqual([
      ['07:20 · 2 de 2 livres', null],
      ['Ficha 2 · turno 13:00–17:00, 3 fichas livres', expect.stringMatching(/tipo/i)],
    ]);
  });
});

// ─── Marcar, remarcar, cancelar e desfazer a falta ────────────────────────────

describe('os formulários e os pedidos', () => {
  const { d, a } = dia();
  const vagaDaGrade = r.vagaDoDia(d, d.vagas[1]!, 'grade', r.pacientesAtivosDoDia(d));

  it('a marcação confere a pessoa (a falecida não marca), o tipo, o horário, a pessoa no dia e o turno', () => {
    const vazio = r.marcacaoVazia('u1');
    expect(vazio).toMatchObject({ solicitanteId: 'u1', canal: 'RECEPCAO', tipo: '', listaEsperaId: null });
    expect(Object.keys(r.validarMarcacao(vazio, { vaga: null }))).toEqual(['pacienteId', 'tipo', 'inicio']);
    expect(r.validarMarcacao({ ...vazio, pacienteId: 'x', tipo: 'RETORNO' }, { vaga: vagaDaGrade, falecida: true }).pacienteId).toMatch(/óbito/);
    expect(r.validarMarcacao({ ...vazio, pacienteId: a.paciente.id, tipo: 'RETORNO' }, { vaga: vagaDaGrade }).inicio).toMatch(/já tem/i);
    expect(r.validarMarcacao({ ...vazio, pacienteId: 'nova', tipo: 'EXAME' }, { vaga: vagaDaGrade }).tipo).toMatch(/tipo/i);
    expect(r.validarMarcacao({ ...vazio, pacienteId: 'nova', tipo: 'RETORNO' }, { vaga: vagaDaGrade })).toEqual({});
    // A vaga da lista do próximo horário livre: a API já filtrou o tipo e a solicitante.
    expect(r.validarMarcacao({ ...vazio, pacienteId: 'nova', tipo: 'EXAME' }, { vaga: r.vagaDaLista(livre()) })).toEqual({});
  });

  it('o corpo da marcação: a agenda e o início da vaga, sem a observação vazia; a lista de espera atendida', () => {
    const f = { ...r.marcacaoVazia('u1'), pacienteId: 'pac9', tipo: 'RETORNO', observacao: '  ', listaEsperaId: 'le1' };
    expect(r.corpoDaMarcacao(f, vagaDaGrade)).toEqual({
      agendaId: 'ag1',
      pacienteId: 'pac9',
      inicio: '2027-01-11T10:20:00.000Z',
      tipo: 'RETORNO',
      solicitanteId: 'u1',
      canal: 'RECEPCAO',
      observacao: null,
      listaEsperaId: 'le1',
    });
    expect(r.corpoDaMarcacao({ ...f, solicitanteId: '' }, vagaDaGrade).solicitanteId).toBeNull();
  });

  it('a remarcação pede um horário diferente, o motivo e o canal; o corpo leva o tipo e a solicitante só quando mudam', () => {
    const f = r.remarcacaoVazia(a);
    expect(f).toEqual({ tipo: 'PRIMEIRA_CONSULTA', solicitanteId: 'u2', motivo: '', canal: 'RECEPCAO', observacao: '' });
    const mesma = r.vagaDoDia(d, d.vagas[0]!, 'grade', null);
    expect(r.validarRemarcacao(f, { vaga: mesma, original: a })).toMatchObject({ inicio: 'Escolha um horário diferente do atual', motivo: 'Informe o motivo' });
    expect(r.validarRemarcacao({ ...f, motivo: 'pediu outro dia' }, { vaga: null, original: a })).toEqual({ inicio: 'Escolha o novo horário' });
    // No mesmo dia, a pessoa já marcada é ela mesma: não conta.
    expect(r.validarRemarcacao({ ...f, motivo: 'pediu outro horário' }, { vaga: vagaDaGrade, original: a })).toEqual({});
    expect(r.corpoDaRemarcacao({ ...f, motivo: ' pediu outro horário ' }, vagaDaGrade, a)).toEqual({
      agendaId: 'ag1',
      inicio: '2027-01-11T10:20:00.000Z',
      motivo: 'pediu outro horário',
      canal: 'RECEPCAO',
    });
    expect(r.corpoDaRemarcacao({ ...f, tipo: 'RETORNO', solicitanteId: 'u1', motivo: 'mudou' }, vagaDaGrade, a)).toMatchObject({ tipo: 'RETORNO', solicitanteId: 'u1' });
  });

  it('a remarcação traz a observação do atual: sem mudança, o novo a herda (a API copia); apagada, vai null', () => {
    const comObs = { ...a, observacao: 'cadeira de rodas' };
    const f = { ...r.remarcacaoVazia(comObs), motivo: 'pediu outro dia' };
    expect(f.observacao).toBe('cadeira de rodas');
    expect(r.corpoDaRemarcacao(f, vagaDaGrade, comObs)).not.toHaveProperty('observacao');
    expect(r.corpoDaRemarcacao({ ...f, observacao: ' ' }, vagaDaGrade, comObs).observacao).toBeNull();
    expect(r.corpoDaRemarcacao({ ...f, observacao: 'cadeira de rodas\ne acompanhante' }, vagaDaGrade, comObs).observacao).toBe('cadeira de rodas\ne acompanhante');
    // A observação é a da API (até 2000, com linhas): a que veio maior do legado não trava a remarcação.
    expect(r.validarRemarcacao({ ...f, observacao: 'x'.repeat(1500) }, { vaga: vagaDaGrade, original: comObs })).toEqual({});
    expect(r.validarRemarcacao({ ...f, observacao: 'x'.repeat(2001) }, { vaga: vagaDaGrade, original: comObs })).toEqual({ observacao: 'Observação com até 2000 letras' });
    expect(r.validarMarcacao({ ...r.marcacaoVazia('u1'), pacienteId: 'nova', tipo: 'RETORNO', observacao: 'x'.repeat(2001) }, { vaga: vagaDaGrade }).observacao).toBe('Observação com até 2000 letras');
  });

  it('cancelar pede o motivo e o canal; desfazer a falta, o motivo', () => {
    expect(r.validarCancelamento({ motivo: '', canal: 'RECEPCAO' })).toEqual({ motivo: 'Informe o motivo' });
    expect(r.validarCancelamento({ motivo: 'viagem', canal: 'APLICATIVO' })).toEqual({ canal: 'Escolha o canal' });
    expect(r.corpoDoCancelamento({ motivo: ' viagem ', canal: 'TELEFONE' })).toEqual({ motivo: 'viagem', canal: 'TELEFONE' });
    expect(r.validarDesfazerFalta('ok')).toEqual({ motivo: 'Motivo com pelo menos 3 letras' });
    expect(r.validarDesfazerFalta('chegou atrasada')).toEqual({});
    expect(r.corpoDoDesfazerFalta(' chegou atrasada ')).toEqual({ motivo: 'chegou atrasada' });
  });

  it('o motivo vai numa linha só (a API recusa a quebra de linha e outro caractere de controle)', () => {
    expect(r.numaLinha('  viagem\n\n marcada\tem   janeiro\r\n')).toBe('viagem marcada em janeiro');
    expect(r.numaLinha('a\u0000b')).toBe('a b');
    expect(r.corpoDoCancelamento({ motivo: 'viagem\nmarcada', canal: 'RECEPCAO' }).motivo).toBe('viagem marcada');
    expect(r.corpoDaRemarcacao({ ...r.remarcacaoVazia(a), motivo: 'pediu\r\noutro dia' }, vagaDaGrade, a).motivo).toBe('pediu outro dia');
    expect(r.corpoDoDesfazerFalta('chegou\n atrasada').motivo).toBe('chegou atrasada');
    expect(r.corpoDaEspera({ pacienteId: 'pac1', cbo: '225125', prioridade: '2', motivo: 'dor\nno joelho' }).motivo).toBe('dor no joelho');
    expect(r.corpoDaEspera({ pacienteId: 'pac1', cbo: '225125', prioridade: '2', motivo: ' \n ' }).motivo).toBeNull();
    // A validação conta o motivo sem as pontas: o que passa com 3 letras continua com 3 numa linha ("a b").
    expect(r.validarCancelamento({ motivo: 'a\n\nb', canal: 'RECEPCAO' })).toEqual({});
    expect(r.numaLinha('a\n\nb')).toHaveLength(3);
  });

  it('a recusa da API vai para o campo (409 de vaga recarrega); a unificada leva ao cadastro que ficou', () => {
    const ocupada = { code: 'VAGA_OCUPADA', message: 'Vaga ocupada: escolha outro horário' };
    expect(errosDoPedido(ocupada, r.ERROS_DA_MARCACAO)).toEqual({ campos: { inicio: 'Vaga ocupada: escolha outro horário' }, geral: null });
    expect(r.recusaDeConflito(ocupada)).toBe(true);
    expect(r.recusaDeConflito({ code: 'PACIENTE_FALECIDO' })).toBe(false);
    expect(errosDoPedido({ code: 'COTA_SOLICITANTE_ESGOTADA', message: 'x' }, r.ERROS_DA_MARCACAO).campos).toEqual({ solicitanteId: 'x' });
    expect(r.cadastroQueFicou({ code: 'PACIENTE_UNIFICADO', details: { mergedIntoId: 'pac-ficou' } })).toBe('pac-ficou');
    expect(r.cadastroQueFicou({ code: 'VAGA_OCUPADA', details: { mergedIntoId: 'x' } })).toBeNull();
  });

  it('a marcação abre na agenda da tela; a que não marca leva às outras da especialidade', () => {
    const lista = [agenda({ id: 'ag1' }), agenda({ id: 'ag2', situacao: 'ENCERRADA' }), agenda({ id: 'ag9', cbo: '223208' })];
    expect(alvoInicial({ agendaId: 'ag1' }, lista)).toBe('ag1');
    expect(alvoInicial({ agendaId: 'ag2' }, lista)).toBe('cbo:225125');
    expect(alvoInicial({ cbo: '223208' }, lista)).toBe('cbo:223208');
    expect(alvoInicial({ vaga: vagaDaGrade }, lista)).toBe('ag1');
    expect(alvoInicial({}, lista)).toBe('ag1');
  });
});

// ─── Menu, lista, recepção e baixa de faltas ──────────────────────────────────

describe('o menu do agendamento', () => {
  it('as ações que a API permite, o comprovante (imprimir ou o PDF) do que vai acontecer e o histórico sempre', () => {
    expect(r.acoesDoMenu(item())).toEqual(['confirmar', 'remarcar', 'cancelar', 'comprovante', 'comprovantePdf', 'historico']);
    expect(r.acoesDoMenu(item({ situacao: 'FALTOU', acoes: { confirmar: false, cancelar: false, falta: false, desfazerFalta: true, chegada: false, remarcar: true } }))).toEqual([
      'desfazerFalta',
      'remarcar',
      'historico',
    ]);
    expect(r.acoesDoMenu(item({ situacao: 'ATENDIDO', acoes: { confirmar: false, cancelar: false, falta: false, desfazerFalta: false, chegada: false, remarcar: false } }))).toEqual(['historico']);
    expect(r.ROTULOS_DAS_ACOES.chegada).toBe('Registrar chegada');
    expect(r.nomeDoAgendamento(item({ paciente: { ...item().paciente, nome: 'Pessoa X' }, rotulo: 'Ficha 3' }))).toBe('Pessoa X, Ficha 3');
  });
});

describe('a lista dos agendamentos', () => {
  it('a consulta: um dia (data) ou o período (de e até), os filtros, a situação e a página', () => {
    expect(r.consultaDosAgendamentos(r.filtroDaLista('2027-01-11'))).toBe('/agenda/agendamentos?data=2027-01-11');
    expect(r.consultaDosAgendamentos(r.filtroDaLista('2027-01-11', { ate: '2027-01-31', agendaId: 'ag1', canal: 'WHATSAPP', encaixe: 'nao', texto: ' Maria ' }), { situacao: ['AGENDADO', 'CONFIRMADO'], pagina: 2 })).toBe(
      '/agenda/agendamentos?de=2027-01-11&ate=2027-01-31&agendaId=ag1&canal=WHATSAPP&encaixe=false&texto=Maria&situacao=AGENDADO%2CCONFIRMADO&pagina=2',
    );
    expect(r.consultaDosAgendamentos(r.filtroDaLista('2027-01-11', { ate: '2027-06-30' }))).toBeNull();
    expect(r.validarPeriodoDaLista('2027-01-11', '2027-01-10')).toEqual({ ate: 'A data final é antes da inicial' });
    expect(r.validarPeriodoDaLista('2027-01-01', '2027-04-02')).toEqual({});
    expect(r.validarPeriodoDaLista('2027-01-01', '2027-04-03')).toEqual({ ate: 'O período vai até 92 dias' });
    expect(r.filtrosDaListaLigados(r.filtroDaLista('2027-01-11', { cbo: '225125', texto: ' ' }))).toBe(1);
  });

  it('as abas contam todas as situações; a página e a frase anunciada', () => {
    expect(r.totalDasSituacoes({ AGENDADO: 3, CONFIRMADO: 2, FALTOU: 1 })).toBe(6);
    expect(r.totalDePaginas(101, 50)).toBe(3);
    expect(r.totalDePaginas(0, 50)).toBe(1);
    expect(r.anuncioDosAgendamentos(0, 1, 1)).toBe('Nenhum agendamento com estes filtros.');
    expect(r.anuncioDosAgendamentos(1, 1, 1)).toBe('1 agendamento.');
    expect(r.anuncioDosAgendamentos(120, 2, 3)).toBe('120 agendamentos, página 2 de 3.');
  });
});

describe('a recepção e a baixa de faltas', () => {
  it('os agendados de hoje (sem cancelados e remarcados), a busca sem acento e os números', () => {
    expect(r.consultaDaRecepcao(HOJE)).toBe('/agenda/agendamentos?data=2026-12-09&situacao=AGENDADO,CONFIRMADO,ATENDIDO,FALTOU&porPagina=200');
    const joao = item({ paciente: { ...item().paciente, nome: 'João Inventado', cns: '700000000000005' } });
    const outra = item({ situacao: 'ATENDIDO' });
    const faltou = item({ situacao: 'FALTOU' });
    expect(r.buscarAgendados([joao, outra], 'joao')).toEqual([joao]);
    expect(r.buscarAgendados([joao, outra], '700000000000005')).toEqual([joao]);
    expect(r.buscarAgendados([joao, outra], String(outra.codigo))).toEqual([outra]);
    expect(r.buscarAgendados([joao, outra], '  ')).toEqual([joao, outra]);
    expect(r.buscarAgendados([joao, outra, faltou], 'inventad')).toHaveLength(3);
    expect(r.resumoDaRecepcao({ AGENDADO: 1, CONFIRMADO: 0, ATENDIDO: 1, FALTOU: 1, CANCELADO: 2, REMARCADO: 1 })).toEqual({ total: 3, aguardando: 1, chegaram: 1, faltaram: 1 });
  });

  it('mais agendados hoje que a página: os números da API (o dia todo), o aviso no alto e a busca na API', () => {
    const porSituacao = { AGENDADO: 200, CONFIRMADO: 6, ATENDIDO: 5, FALTOU: 0, CANCELADO: 3, REMARCADO: 1 };
    expect(r.resumoDaRecepcao(porSituacao)).toEqual({ total: 211, aguardando: 206, chegaram: 5, faltaram: 0 });
    expect(r.consultaDaRecepcao(HOJE, '  Joao  Inventado ')).toBe('/agenda/agendamentos?data=2026-12-09&situacao=AGENDADO,CONFIRMADO,ATENDIDO,FALTOU&porPagina=200&texto=Joao%20Inventado');
    expect(r.consultaDaRecepcao(HOJE, ' ')).toBe(r.consultaDaRecepcao(HOJE));
    const lista: ListaAgendamentos = { itens: [item({ acoes: { ...item().acoes, chegada: true } }), item({ situacao: 'ATENDIDO', atendimentoId: 'enc9' })], total: 211, pagina: 1, porPagina: 200, porSituacao };
    simulado.respostas.set('/agenda/agendamentos', lista);
    const h = html(createElement(AgendadosHoje, {}));
    expect(h).toContain('211 no dia · 206 aguardando · 5 chegaram · 0 faltaram');
    const aviso = h.indexOf('Hoje há 211 agendados: a lista mostra os 2 primeiros pelo horário, e a busca procura em todos.');
    expect(aviso).toBeGreaterThan(-1);
    expect(aviso).toBeLessThan(h.indexOf('aria-label="Agendados de hoje"'));
  });

  it('o acolhimento de quem tem agendamento hoje: as opções da escolha e o aviso do que aconteceu', () => {
    const escolha = { agendamentos: [{ id: 'a1', horario: '08:30', agenda: 'Clínica médica - Ana Exemplo' }, { id: 7 }, { id: 'a2', horario: 'Ficha 3', agenda: 'Enfermagem' }] };
    expect(r.agendadosDoAcolhimento(escolha)).toEqual([
      { id: 'a1', horario: '08:30', agenda: 'Clínica médica - Ana Exemplo' },
      { id: 'a2', horario: 'Ficha 3', agenda: 'Enfermagem' },
    ]);
    expect([r.agendadosDoAcolhimento(null), r.agendadosDoAcolhimento({ agendamentos: 'x' })]).toEqual([[], []]);
    expect(r.textoDoAcolhimento('Ana Inventada', { appointmentId: 'a1', kind: 'AMBULATORIAL' })).toBe('Ana Inventada acolhido(a): chegada registrada no agendamento de hoje.');
    expect(r.textoDoAcolhimento('Ana Inventada', { appointmentId: null, kind: 'URGENCIA' })).toBe('Ana Inventada acolhido(a): aguardando classificação de risco.');
    expect(r.textoDoAcolhimento('Ana Inventada', { appointmentId: null, kind: 'AMBULATORIAL' })).toBe('Ana Inventada acolhido(a).');
  });

  it('a baixa conta os que a API deixa lançar, pergunta com o número e diz o resultado', () => {
    const passou = item({ acoes: { ...item().acoes, falta: true } });
    expect(r.faltasParaLancar([passou, item(), item({ situacao: 'FALTOU', acoes: { ...item().acoes, falta: true } })])).toEqual([passou]);
    expect(r.consultaDaBaixa(HOJE, null)).toBe('/agenda/agendamentos?data=2026-12-09&situacao=AGENDADO%2CCONFIRMADO&porPagina=200');
    expect(r.consultaDaBaixa(HOJE, 'ag1', 2)).toBe('/agenda/agendamentos?data=2026-12-09&situacao=AGENDADO%2CCONFIRMADO&porPagina=200&agendaId=ag1&pagina=2');
    expect(r.validarBaixa('2026-12-10', HOJE)).toEqual({ data: 'A baixa é de hoje ou de um dia que passou' });
    expect(r.validarBaixa(HOJE, HOJE)).toEqual({});
    expect(r.perguntaDaBaixa(5, HOJE, null)).toBe('Lançar a falta de 5 agendados de Quarta-feira, 09/12/2026 em todas as agendas da unidade que não chegaram?');
    expect(r.perguntaDaBaixa(0, HOJE, '12 · Clínica')).toMatch(/^Nenhum agendado de Quarta-feira, 09\/12\/2026 na agenda 12 · Clínica/);
    expect(r.resultadoDaBaixa({ lancadas: 4 }, 5)).toBe('4 faltas lançadas (1 chegou ou mudou enquanto isso).');
    expect(r.resultadoDaBaixa({ lancadas: 1 }, 1)).toBe('1 falta lançada.');
  });
});

// ─── Histórico, comprovante e a pessoa ────────────────────────────────────────

describe('o histórico, o comprovante e a pessoa', () => {
  const evento = (extra: Partial<EventoDoAgendamento> = {}): EventoDoAgendamento => ({
    id: 'e1',
    tipo: 'REMARCADO',
    rotulo: 'Remarcado',
    em: '2026-12-09T13:00:00.000Z',
    usuario: { id: 'us1', nome: 'Recepcionista Inventada' },
    papel: 'RECEPCAO',
    unidade: UNIDADE,
    canal: 'TELEFONE',
    motivo: 'a pessoa pediu',
    dados: { de: { inicio: '2027-01-11T10:20:00.000Z' }, para: { inicio: '2027-01-12T11:00:00.000Z', agenda: { codigo: 12, nome: 'Clínica médica - Ana Exemplo' } } },
    ...extra,
  });

  it('cada evento em frases: quem, o papel, a unidade, o canal, o motivo e o de e para', () => {
    expect(r.detalhesDoEvento(evento(), FUSO)).toEqual([
      'Recepcionista Inventada · Recepção / Acolhimento · UBS Jardim Inventado',
      'Canal: Telefone',
      'Motivo: a pessoa pediu',
      'De 11/01/2027 07:20 para 12/01/2027 08:00, 12 · Clínica médica - Ana Exemplo',
    ]);
    // O que a API e a 0036 gravam (de: o instante de antes; para: o id do novo, com o novoInicio) e o texto sem o fuso (UTC).
    const ids = { novo: '01a25b52-0000-7000-8000-00000000a002', agenda: '01a25b52-0000-7000-8000-00000000a003' };
    expect(r.deParaDoEvento({ de: '2027-01-11T10:20:00.000Z', para: ids.novo, novoInicio: '2027-01-12T11:00:00.000Z', novaAgendaId: ids.agenda }, FUSO)).toBe('De 11/01/2027 07:20 para 12/01/2027 08:00');
    expect(r.deParaDoEvento({ migrado: true, de: '2026-12-01T12:00:00', para: ids.novo, novoInicio: '2026-12-03T13:30:00' }, FUSO)).toBe('De 01/12/2026 09:00 para 03/12/2026 10:30');
    expect(r.deParaDoEvento({ de: ids.novo }, FUSO)).toBeNull();
    // O novo da remarcação diz de onde veio.
    expect(r.detalhesDoEvento(evento({ tipo: 'MARCADO', motivo: null, dados: { inicio: '2027-01-12T11:00:00.000Z', remarcacaoDe: ids.novo } }), FUSO).at(-1)).toBe(
      'Remarcação de outro agendamento (o anterior mostra o motivo e o horário de antes)',
    );
    expect(r.quemFez({ usuario: null, canal: 'WHATSAPP' })).toBe('A pessoa, pelo WhatsApp');
    expect(r.detalhesDoEvento(evento({ usuario: null, papel: null, unidade: null, canal: 'SISTEMA', motivo: null, dados: { baixa: true } }), FUSO)).toEqual(['Sistema', 'Canal: Sistema', 'Na baixa de faltas do dia']);
    expect(r.nomeDoPapel('PAPEL_NOVO')).toBe('PAPEL_NOVO');
  });

  it('o horário do comprovante: na hora marcada, a hora; na ficha, chegar a partir do começo do turno', () => {
    expect(r.fichaDoRotulo('Ficha 5')).toBe(5);
    expect(r.fichaDoRotulo('07:20')).toBeNull();
    expect(r.instrucaoDoHorario({ inicio: '2027-01-11T10:20:00.000Z', rotulo: '07:20', modo: 'HORA_MARCADA' }, FUSO)).toBe('07:20');
    expect(r.instrucaoDoHorario({ inicio: '2027-01-11T10:04:00.000Z', rotulo: 'Ficha 5', modo: 'ORDEM_CHEGADA' }, FUSO)).toBe('A partir de 07:00 (ficha 5)');
  });

  it('o comprovante impresso: a unidade, o número, o horário, o profissional e a pessoa, sem CPF nem telefone da pessoa', () => {
    const c: ComprovanteAgendamento = {
      instituicao: 'Prefeitura Inventada',
      unidade: { ...UNIDADE, endereco: 'Rua Inventada, 10', telefone: '6332150000' },
      codigo: 1234,
      data: '2027-01-11',
      rotulo: 'Ficha 5',
      inicio: '2027-01-11T10:04:00.000Z',
      modo: 'ORDEM_CHEGADA',
      tipo: 'Retorno',
      encaixe: false,
      agenda: REF,
      profissional: { nome: 'Ana Exemplo', ocupacao: 'Médico clínico', conselho: 'CRM-TO 0000' },
      paciente: { nome: 'Pessoa Inventada', cns: '700000000000005', nascimento: '1980-01-01', prontuario: '77' },
      orientacoes: 'Trazer os exames.',
      emitidoEm: '2026-12-09T13:00:00.000Z',
      emitidoPor: 'Recepcionista Inventada',
    };
    const h = html(createElement(ComprovanteImpresso, { c, fuso: FUSO }));
    expect(h).toContain('Comprovante de agendamento nº 1234');
    expect(h).toContain('A partir de 07:00 (ficha 5)');
    expect(h).toContain('Segunda-feira, 11/01/2027');
    expect(h).toContain('Ana Exemplo · Médico clínico · CRM-TO 0000');
    expect(h).toContain('Trazer os exames.');
    expect(h).not.toMatch(/CPF/);
  });

  it('depois de marcar, remarcar ou encaixar: imprimir ou baixar o PDF (desabilitados enquanto busca)', () => {
    const comprovante = { imprimir: async () => {}, baixar: async () => {}, carregando: null as string | null, portal: null };
    const h = html(createElement(BotoesDoComprovante, { agendamentoId: 'a1', codigo: 1001, comprovante }));
    expect(h).toContain('Baixar PDF</button>');
    expect(h).toContain('Imprimir comprovante</button>');
    expect(html(createElement(BotoesDoComprovante, { agendamentoId: 'a1', comprovante: { ...comprovante, carregando: 'a1' } })).match(/disabled=""/g)).toHaveLength(2);
  });

  it('a pessoa da lista como a busca a devolve; o óbito do cadastro; os avisos e o resumo da ficha', () => {
    const p = item().paciente;
    expect(r.pessoaDaRef({ ...p, falecidoEm: '2026-12-01' })).toMatchObject({ id: p.id, name: p.nome, deceasedAt: '2026-12-01', cpf: null });
    expect(r.pessoaDoCadastro({ ...r.pessoaDaRef(p), deceasedAt: undefined, deceased: { date: '2026-11-30' } }).deceasedAt).toBe('2026-11-30');
    const historico: AgendamentosDoPaciente = { proximos: [item()], anteriores: [], faltasUltimos12Meses: 2 };
    const avisos = r.avisosDaPessoa({ deceasedAt: '2026-12-01', status: 'INATIVO' }, historico, FUSO);
    expect(avisos.map((a) => a.tom)).toEqual(['error', 'warn', 'warn', 'info']);
    expect(avisos[0]!.texto).toBe('Pessoa com óbito registrado em 01/12/2026: não recebe agendamento.');
    expect(avisos[3]!.texto).toBe('Já tem 1 agendamento nesta unidade: Seg, 11/01 07:00 (Clínica médica - Ana Exemplo).');
    expect(r.resumoDoPaciente(historico)).toBe('1 próximo · 2 faltas nos últimos 12 meses');
    expect(r.resumoDoPaciente({ proximos: [], faltasUltimos12Meses: 0 })).toBe('Nenhum próximo · nenhuma falta nos últimos 12 meses');
  });
});

describe('a lista de espera, o absenteísmo e a semana', () => {
  it('a lista de espera pede a pessoa e a especialidade; a prioridade de 0 a 10', () => {
    expect(r.validarEspera({ pacienteId: '', cbo: '', prioridade: '11', motivo: '' })).toEqual({ pacienteId: 'Escolha a pessoa', cbo: 'Escolha a especialidade', prioridade: 'Prioridade de 0 a 10' });
    expect(r.corpoDaEspera({ pacienteId: 'pac1', cbo: '225125', prioridade: '', motivo: ' dor ' })).toEqual({ pacienteId: 'pac1', cbo: '225125', prioridade: 0, motivo: 'dor' });
    expect(r.especialidadesDasAgendas([agenda(), agenda({ cbo: '223208', ocupacao: 'Cirurgião-dentista' }), agenda({ cbo: '999999', situacao: 'ENCERRADA' })])).toEqual([
      { cbo: '223208', nome: 'Cirurgião-dentista' },
      { cbo: '225125', nome: 'Médico clínico' },
    ]);
  });

  it('a taxa de faltas e os totais do absenteísmo; o período padrão de 30 dias', () => {
    const linhas: LinhaAbsenteismo[] = [
      { agenda: REF, total: 8, faltas: 1, atendidos: 6, semBaixa: 1 },
      { agenda: { id: 'ag2', codigo: 20, nome: 'Outra' }, total: 0, faltas: 0, atendidos: 0, semBaixa: 0 },
    ];
    expect(r.taxaDeFaltas(linhas[0]!)).toBe('12,5%');
    expect(r.taxaDeFaltas(linhas[1]!)).toBe('—');
    expect(r.totaisDoAbsenteismo(linhas)).toEqual({ total: 8, faltas: 1, atendidos: 6, semBaixa: 1 });
    expect(r.periodoPadraoDoAbsenteismo(HOJE)).toEqual({ de: '2026-11-10', ate: HOJE });
    expect(r.fraseDoAbsenteismo({ total: 1, faltas: 0, atendidos: 1, semBaixa: 0 })).toBe('1 agendado · 0 faltas (0%) · 1 chegou · 0 sem baixa');
    expect(r.avisoSemBaixa(1)).toBe('1 agendado de um dia que passou está sem a falta lançada: use a baixa de faltas do dia.');
    expect(r.avisoSemBaixa(3)).toMatch(/^3 agendados de dias que passaram estão sem/);
  });

  it('as células da semana: livres de oferecidas, fechado, os agendados do filtro; o nome começa pelo que se vê', () => {
    const datas = r.diasDaSemana('2026-12-21');
    const celulas = r.celulasDaSemana(
      [
        { data: '2026-12-21', diaSemana: 1, oferecidas: 40, ocupadas: 28, livres: 12, encaixes: 2, fechadoPor: null, feriados: [] },
        {
          data: '2026-12-25',
          diaSemana: 5,
          oferecidas: 0,
          ocupadas: 0,
          livres: 0,
          encaixes: 0,
          fechadoPor: { motivo: 'FERIADO', descricao: 'Feriado: Natal' },
          feriados: [{ nome: 'Natal', tipo: 'NACIONAL', fecha: true }],
        },
      ],
      datas,
      r.contagemPorAgendaEDia([item({ data: '2026-12-21', situacao: 'FALTOU' })], { situacao: 'FALTOU', solicitanteId: '' }),
      'ag1',
    );
    expect(celulas).toHaveLength(7);
    expect(r.textoDaCelula(celulas[0]!)).toBe('12 livres de 40');
    expect(r.extrasDaCelula(celulas[0]!)).toEqual(['2 encaixes', '1 no filtro']);
    expect(r.textoDaCelula(celulas[4]!)).toBe('Fechado');
    expect(r.textoDaCelula(celulas[1]!)).toBe('Sem vagas');
    expect(r.nomeDaCelula(REF, celulas[0]!)).toBe('12 livres de 40, 2 encaixes, 1 no filtro: Segunda-feira, 21/12/2026, agenda 12 · Clínica médica - Ana Exemplo. Abrir o dia');
    expect(r.nomeDaCelula(REF, celulas[4]!)).toMatch(/^Fechado, 0 no filtro, Feriado: Natal: Sexta-feira, 25\/12\/2026/);
    expect(r.feriadosDaSemana([celulas]).get('2026-12-25')).toEqual(['Natal']);
  });
});

// ─── As telas renderizadas ────────────────────────────────────────────────────

describe('a grade do dia renderizada', () => {
  it('as vagas livres são botões com o nome do horário; a próxima ficha; as cotas, as reservas e os encaixes', () => {
    const { d, a } = dia();
    const h = html(createElement(GradeDoDia, { dia: d, filtros: { situacao: '', solicitanteId: '' }, hoje: HOJE, agora: AGORA, podeMarcar: true, onMarcar: () => {} }));
    expect(h).toMatch(/<button[^>]*>(?:(?!<\/button>).)*07:20, 2 de 2 vagas livres<\/button>/);
    expect(h).toMatch(/<button[^>]*>(?:(?!<\/button>).)*Ficha 2, a próxima livre do turno 13:00–17:00 \(3 livres\)<\/button>/);
    expect(h).toContain('Próximo horário livre do dia (07:20)');
    expect(h).toContain('Bloqueio: reforma da sala');
    expect(h).toContain('Primeira consulta: 1 de 2 (1 restante)');
    expect(h).toContain('UBS Norte Inventada: 0 de 1 reservada');
    expect(h).toContain('Encaixes do turno');
    expect(h).toContain('Encaixes fora dos turnos');
    expect(h).toContain(a.paciente.nome);
    expect(h).toContain('Solicitante: UBS Norte Inventada');
    expect(h).toContain('>Confirmado<');
    // Sem o provedor das ações, nenhum menu.
    expect(h).not.toContain('Ações de');
  });

  it('sem agenda.marcar, nenhum botão de marcar; no dia que passou, o aviso; com o filtro, as escondidas', () => {
    const { d } = dia();
    const leitura = html(createElement(GradeDoDia, { dia: d, filtros: { situacao: '', solicitanteId: '' }, hoje: HOJE, agora: AGORA, podeMarcar: false, onMarcar: () => {} }));
    expect(leitura).not.toContain('Próximo horário livre');
    expect(leitura).not.toContain('a próxima livre do turno');
    expect(leitura).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*vagas livres<\/button>/);
    const passado = html(createElement(GradeDoDia, { dia: { ...d, data: '2026-12-01', podeMarcar: false }, filtros: { situacao: '', solicitanteId: '' }, hoje: HOJE, agora: AGORA, podeMarcar: true, onMarcar: () => {} }));
    expect(passado).toContain('Dia que já passou');
    const filtrado = html(createElement(GradeDoDia, { dia: d, filtros: { situacao: 'CONFIRMADO', solicitanteId: '' }, hoje: HOJE, agora: AGORA, podeMarcar: true, onMarcar: () => {} }));
    expect(filtrado).toContain('3 horários sem agendado no filtro ficaram escondidos.');
  });

  it('com as ações: o menu de cada agendado nomeia a pessoa e o horário; a chegada fora do menu', () => {
    const { d } = dia();
    const chegou = item({ acoes: { ...item().acoes, chegada: true } });
    const comChegada = { ...d, vagas: [{ ...d.vagas[0]!, agendamentos: [chegou] }, ...d.vagas.slice(1)] };
    const h = html(
      createElement(
        AcoesDosAgendamentos,
        { onMudou: () => {} },
        createElement(GradeDoDia, { dia: comChegada, filtros: { situacao: '', solicitanteId: '' }, hoje: HOJE, agora: AGORA, podeMarcar: true, onMarcar: () => {} }),
      ),
    );
    expect(h).toContain(`aria-label="Ações de ${chegou.paciente.nome}, 07:00"`);
    expect(h).toContain(`aria-label="Registrar chegada de ${chegou.paciente.nome}, 07:00"`);
    expect(h).toMatch(/aria-haspopup="menu"/);
  });
});

describe('a semana e a lista renderizadas', () => {
  const datas = r.diasDaSemana(HOJE);
  const linhas = [r.celulasDaSemana([{ data: HOJE, diaSemana: 3, oferecidas: 40, ocupadas: 28, livres: 12, encaixes: 0, fechadoPor: null, feriados: [] }], datas, null, 'ag1')];

  it('no computador, a tabela com os cabeçalhos e o dia de hoje marcado; no celular, a fila de dias', () => {
    const larga = html(createElement(SemanaTabela, { agendas: [REF], linhas, datas, hoje: HOJE, larga: true, onAbrir: () => {} }));
    expect(larga).toContain('<caption class="sr-only">Vagas livres e oferecidas da semana de 07/12 a 13/12/2026, por agenda e dia</caption>');
    expect(larga).toMatch(/<th scope="col"[^>]*aria-current="date"[^>]*><span class="block">Qua, 09\/12<\/span>/);
    expect(larga).toContain('aria-label="12 livres de 40: Quarta-feira, 09/12/2026, agenda 12 · Clínica médica - Ana Exemplo. Abrir o dia"');
    expect(larga).toContain('<th scope="row"');
    const estreita = html(createElement(SemanaTabela, { agendas: [REF], linhas, datas, hoje: HOJE, larga: false, onAbrir: () => {} }));
    expect(estreita).not.toContain('<table');
    expect(estreita).toContain('Quarta-feira, 09/12/2026 (hoje)');
    expect(estreita.match(/<h3/g)).toHaveLength(7);
  });

  it('a tabela da lista tem o cabeçalho de cada coluna; no celular, cartões', () => {
    const itens = [item({ solicitante: NORTE, encaixe: true, atendimentoId: 'enc1', situacao: 'ATENDIDO' })];
    const larga = html(createElement(TabelaDeAgendamentos, { itens, larga: true, fuso: FUSO, legenda: 'Agendamentos' }));
    for (const coluna of ['Nº', 'Data e horário', 'Pessoa', 'Agenda', 'Tipo', 'Solicitante', 'Situação', 'Canal']) expect(larga).toContain(`>${coluna}</th>`);
    expect(larga).toContain('UBS Norte Inventada');
    expect(larga).toContain('href="/atendimento?id=enc1"');
    expect(larga).toContain('>Chegou<');
    const cartoes = html(createElement(TabelaDeAgendamentos, { itens, larga: false, fuso: FUSO, legenda: 'Agendamentos' }));
    expect(cartoes).not.toContain('<table');
    expect(cartoes).toContain('Abrir o atendimento');
  });

  it('o cartão do agendado: a falecida marcada, a observação e o número', () => {
    const a = item({ paciente: { ...item().paciente, falecidoEm: '2026-12-01' }, observacao: 'cadeira de rodas' });
    const h = html(createElement(CartaoDoAgendado, { a, dia: true }));
    expect(h).toContain('Óbito registrado');
    expect(h).toContain('Obs.: cadeira de rodas');
    expect(h).toContain(`Nº ${a.codigo}`);
    expect(h).toContain('Segunda-feira, 11/01/2027, 07:00');
  });
});

describe('a escolha do horário (vagas-picker)', () => {
  const fonte = (extra: Record<string, unknown> = {}) => ({ tipo: 'agenda' as const, agendaId: 'ag1', cbo: '225125', agendas: [agenda()], tipoVaga: 'RETORNO', solicitanteId: 'u1', pacienteId: 'pac1', ...extra });

  it('os próximos horários livres em botões de opção, com o "Próximo horário livre"; a consulta leva o tipo e a pessoa', () => {
    simulado.respostas.set('/agenda/vagas-livres', [livre(), livre({ inicio: '2027-01-11T16:00:00.000Z', rotulo: 'Ficha 1', ficha: 1 })]);
    const h = html(createElement(VagasPicker, { id: 'h', fonte: fonte(), valor: null, onChange: () => {} }));
    expect(simulado.pedidos).toContain('/agenda/vagas-livres?agendaId=ag1&tipo=RETORNO&solicitanteId=u1&pacienteId=pac1&limite=8');
    expect(h).toContain('<legend');
    expect(h).toContain('Próximo horário livre');
    expect(h.match(/type="radio"/g)).toHaveLength(2);
    expect(h).toContain('Seg, 11/01 · 13:00, ficha 1 · Ana Exemplo');
    expect(h).toContain('Nenhum horário escolhido.');
  });

  it('sem o tipo, pede o tipo; com o horário escolhido, a descrição anunciada', () => {
    expect(html(createElement(VagasPicker, { id: 'h', fonte: fonte({ tipoVaga: '' }), valor: null, onChange: () => {} }))).toContain('Escolha o tipo de vaga para ver os horários livres.');
    const h = html(createElement(VagasPicker, { id: 'h', fonte: fonte(), valor: r.vagaDaLista(livre()), onChange: () => {}, erro: 'Vaga ocupada' }));
    expect(h).toMatch(/aria-live="polite"[^>]*>Horário escolhido: <b>Segunda-feira, 11\/01\/2027, 07:20 · 12 · Clínica médica - Ana Exemplo<\/b>/);
    expect(h).toContain('Vaga ocupada');
  });

  it('na regulação, as agendas da executante; sem prestador, o aviso', () => {
    const resposta: AgendasDaSolicitacao = { solicitacaoId: 's1', executante: null, tipo: 'PRIMEIRA_CONSULTA', agendas: [] };
    simulado.respostas.set('/regulacao/solicitacoes/s1/agendas', resposta);
    expect(html(createElement(VagasPicker, { id: 'h', fonte: { tipo: 'regulacao', solicitacaoId: 's1' }, valor: null, onChange: () => {} }))).toContain('A solicitação foi autorizada sem prestador');
    simulado.respostas.set('/regulacao/solicitacoes/s1/agendas', { ...resposta, executante: NORTE, agendas: [{ agenda: agenda(), proximas: [livre()] }] });
    const h = html(createElement(VagasPicker, { id: 'h', fonte: { tipo: 'regulacao', solicitacaoId: 's1' }, valor: null, onChange: () => {} }));
    expect(h.match(/type="radio"/g)).toHaveLength(1);
    expect(simulado.pedidos.some((p) => p.startsWith('/agenda/vagas-livres'))).toBe(false);
  });
});

describe('os diálogos e as abas renderizados', () => {
  it('marcar com a pessoa da ficha: os avisos (óbito, faltas, próximos), o tipo, a solicitante e o canal', () => {
    simulado.respostas.set('/agenda/tipos-vaga', [
      { codigo: 'PRIMEIRA_CONSULTA', rotulo: 'Primeira consulta', ativo: true, ordem: 1, sistema: true },
      { codigo: 'RETORNO', rotulo: 'Retorno', ativo: true, ordem: 2, sistema: true },
    ]);
    simulado.respostas.set('/agenda/unidades-solicitantes', [
      { ...UNIDADE, ativa: true },
      { ...NORTE, ativa: true },
    ]);
    simulado.respostas.set('/agenda/pacientes/', { proximos: [], anteriores: [], faltasUltimos12Meses: 3 });
    const pessoa = { ...r.pessoaDaRef(item().paciente), deceasedAt: '2026-12-01' };
    const h = html(createElement(MarcarDialog, { open: true, onOpenChange: () => {}, agendas: [agenda()], inicio: { pessoa, agendaId: 'ag1' } }));
    expect(h).toContain('aria-label="Novo agendamento"');
    expect(h).toContain('Pessoa com óbito registrado em 01/12/2026: não recebe agendamento.');
    expect(h).toContain('3 faltas nos últimos 12 meses nesta unidade.');
    expect(h).toContain('Todas de Médico clínico');
    expect(h).toContain('UBS Norte Inventada');
    expect(h).toContain('>Recepção</option>');
    expect(h).toContain('Escolha o tipo de vaga para ver os horários livres.');
    expect(simulado.pedidos).toContain(`/agenda/pacientes/${pessoa.id}/agendamentos`);
  });

  const espera = (extra: Partial<ItemListaEspera>): ItemListaEspera => ({
    id: 'le1',
    paciente: item().paciente,
    cbo: '225125',
    prioridade: 0,
    motivo: null,
    situacao: 'AGUARDANDO',
    ofertadoAgendamentoId: null,
    vagaOfertada: null,
    criadoEm: '2026-12-01T12:00:00.000Z',
    ...extra,
  });

  it('a lista de espera pede uma situação por vez (a API lê uma só): os ativos são dois pedidos, a vaga oferecida primeiro', () => {
    expect(r.FILTROS_DA_ESPERA.map(([v]) => v)).toEqual(['ATIVOS', 'AGUARDANDO', 'OFERTADO', 'AGENDADO', 'DESISTIU']);
    expect(r.consultasDaEspera('ATIVOS')).toEqual(['/agenda/lista-espera?situacao=OFERTADO', '/agenda/lista-espera?situacao=AGUARDANDO']);
    expect(r.consultasDaEspera('DESISTIU')).toEqual(['/agenda/lista-espera?situacao=DESISTIU']);
    const ofertado = espera({ id: 'le3', situacao: 'OFERTADO', ofertadoAgendamentoId: 'agt1' });
    // O item que mudou de situação entre os dois pedidos fica uma vez só, na primeira lista.
    const juntas = r.juntarListasDeEspera([[ofertado], [espera({ id: 'le1', prioridade: 5 }), { ...ofertado, situacao: 'AGUARDANDO' }, espera({ id: 'le2' })]]);
    expect(juntas.map((i) => `${i.id}:${i.situacao}`)).toEqual(['le3:OFERTADO', 'le1:AGUARDANDO', 'le2:AGUARDANDO']);
    // A tela busca com a própria consulta (sem a vírgula nem o "todas" que a API recusaria); no servidor, carregando.
    const h = html(createElement(ListaEspera, { agendas: [agenda()], versao: 0, onAgendar: () => {} }));
    expect(h).toContain('Carregando a lista de espera…');
    expect(h).toContain('>Aguardando e com vaga oferecida</option>');
    expect(h).not.toContain('>Todas</option>');
    expect(fonte('../src/components/agenda/lista-espera.tsx')).not.toMatch(/situacao=\$\{|AGUARDANDO,OFERTADO/);
  });

  it('a lista de espera: agendar e tirar da lista só para quem aguarda ou tem a vaga oferecida, com agenda.marcar', () => {
    const itens = [espera({ prioridade: 5, motivo: 'dor no joelho' }), espera({ id: 'le3', situacao: 'OFERTADO' }), espera({ id: 'le2', situacao: 'DESISTIU' })];
    const props = { itens, agendas: [agenda()], onAgendar: () => {}, onDesistir: () => {} };
    const h = html(createElement(ItensDaEspera, { ...props, marca: true }));
    expect(h.match(/>Agendar<\/button>|<\/svg> Agendar<\/button>/g)).toHaveLength(2);
    expect(h.match(/>Tirar da lista<\/button>/g)).toHaveLength(2);
    expect(h).toContain('Vaga oferecida');
    expect(h).toContain('Prioridade 5');
    expect(h).toContain('Motivo: dor no joelho');
    expect(h).toContain('Médico clínico · na lista desde');
    expect(h).toContain('aria-busy="false"');
    expect(html(createElement(ItensDaEspera, { ...props, marca: false }))).not.toContain('Tirar da lista');
    expect(html(createElement(ItensDaEspera, { ...props, itens: [], marca: true }))).toContain('Ninguém na lista com esta situação.');
  });

  it('a vaga oferecida (PENDENCIAS-92): o dia, a hora e a agenda; na ordem de chegada só o turno; o encaixe dito', () => {
    const hora: VagaOfertada = { agenda: REF, data: HOJE, inicio: '2026-12-09T10:20:00.000Z', ficha: null, encaixe: false };
    expect(r.descricaoDaVagaOfertada(hora, FUSO)).toBe('Quarta-feira, 09/12/2026, 07:20 · 12 · Clínica médica - Ana Exemplo');
    // A ficha 5 do turno das 13:00 (13:04): a marcação dá a menor ficha livre do turno, então só o turno, sem o número.
    const ficha: VagaOfertada = { ...hora, inicio: '2026-12-09T16:04:00.000Z', ficha: 5 };
    expect(r.descricaoDaVagaOfertada(ficha, FUSO)).toBe('Quarta-feira, 09/12/2026, turno das 13:00 (ordem de chegada) · 12 · Clínica médica - Ana Exemplo');
    expect(r.descricaoDaVagaOfertada(ficha, FUSO)).not.toMatch(/ficha|13:04/i);
    expect(r.descricaoDaVagaOfertada({ ...ficha, inicio: '2026-12-09T16:00:00.000Z', ficha: 1 }, FUSO)).toContain('turno das 13:00 (ordem de chegada)');
    // O encaixe cancelado volta como encaixe (a cota do dia), não como vaga da grade.
    expect(r.descricaoDaVagaOfertada({ ...hora, inicio: '2026-12-09T11:10:00.000Z', encaixe: true }, FUSO)).toBe('Quarta-feira, 09/12/2026, 08:10 (encaixe) · 12 · Clínica médica - Ana Exemplo');

    // Na lista: a linha só no item com a vaga oferecida (não no que aguarda, no já agendado nem na oferta sem a vaga).
    const itens = [
      espera({ id: 'le3', situacao: 'OFERTADO', ofertadoAgendamentoId: 'agt1', vagaOfertada: ficha }),
      espera({ id: 'le4', situacao: 'OFERTADO', ofertadoAgendamentoId: 'agt2', vagaOfertada: null }),
      espera({ id: 'le5', situacao: 'AGENDADO', ofertadoAgendamentoId: 'agt3', vagaOfertada: hora }),
      espera({ id: 'le1' }),
    ];
    const h = html(createElement(ItensDaEspera, { itens, agendas: [agenda()], onAgendar: () => {}, onDesistir: () => {}, marca: true }));
    expect(h.match(/Vaga oferecida: /g)).toHaveLength(1);
    expect(h).toContain('<p class="text-xs text-slate-800">Vaga oferecida: Quarta-feira, 09/12/2026, turno das 13:00 (ordem de chegada) · 12 · Clínica médica - Ana Exemplo</p>');
    // O Agendar continua para quem tem a vaga oferecida e para quem aguarda (abre a marcação sem a vaga, como antes).
    expect(h.match(/>Agendar<\/button>|<\/svg> Agendar<\/button>/g)).toHaveLength(3);
  });

  it('o absenteísmo no celular, com o total e o aviso dos sem baixa', () => {
    simulado.respostas.set('/agenda/absenteismo', [{ agenda: REF, total: 8, faltas: 1, atendidos: 6, semBaixa: 1 }]);
    const h = html(createElement(Absenteismo, { hoje: HOJE, versao: 0 }));
    expect(simulado.pedidos).toContain('/agenda/absenteismo?de=2026-11-10&ate=2026-12-09');
    expect(h).toContain('8 agendados · 1 falta (12,5%) · 6 chegaram · 1 sem baixa');
    expect(h).toContain('Total');
    expect(h).toContain('use a baixa de faltas do dia');
  });

  it('a baixa de faltas pergunta depois de contar; o botão fica desabilitado enquanto conta', () => {
    const h = html(createElement(BaixaDeFaltasDialog, { onFechar: () => {}, agendas: [agenda()], dataInicial: '2027-01-11', agendaInicial: 'ag1', hoje: HOJE, onFeito: () => {} }));
    expect(h).toContain('aria-label="Baixa de faltas"');
    expect(h).toContain('value="2026-12-09"');
    expect(h).toContain('Contando os agendados do dia…');
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Lançar as faltas<\/button>/);
  });

  it('a recepção: os números do dia, a busca e a chegada de cada agendado', () => {
    const lista: ListaAgendamentos = {
      itens: [
        item({ acoes: { ...item().acoes, chegada: true } }),
        item({ situacao: 'ATENDIDO', atendimentoId: 'enc9', acoes: { confirmar: false, cancelar: false, falta: false, desfazerFalta: false, chegada: false, remarcar: false } }),
      ],
      total: 2,
      pagina: 1,
      porPagina: 200,
      porSituacao: { AGENDADO: 1, CONFIRMADO: 0, ATENDIDO: 1, FALTOU: 0, CANCELADO: 0, REMARCADO: 0 },
    };
    simulado.respostas.set('/agenda/agendamentos', lista);
    const h = html(createElement(AgendadosHoje, {}));
    expect(simulado.pedidos.some((p) => p.startsWith('/agenda/agendamentos?data=') && p.includes('situacao=AGENDADO,CONFIRMADO,ATENDIDO,FALTOU'))).toBe(true);
    expect(h).toContain('2 no dia · 1 aguardando · 1 chegaram · 0 faltaram');
    expect(h).toContain('Buscar nos agendados de hoje');
    expect(h.match(/>Registrar chegada<\/button>/g)).toHaveLength(1);
    expect(h).toContain('href="/atendimento?id=enc9"');
  });

  it('a ficha da pessoa: o cartão com o resumo, os próximos e o "Agendar" (não para a falecida)', () => {
    simulado.respostas.set('/agenda/pacientes/', { proximos: [item()], anteriores: [item({ situacao: 'FALTOU' })], faltasUltimos12Meses: 1 });
    const h = html(createElement(AgendamentosDaPessoa, { pacienteId: 'pac1' }));
    expect(h).toContain('1 próximo · 1 falta nos últimos 12 meses');
    expect(h).toContain('href="/agenda?paciente=pac1"');
    expect(h).toContain('Ver os anteriores (1)');
    expect(html(createElement(AgendamentosDaPessoa, { pacienteId: 'pac1', falecida: true }))).not.toContain('href="/agenda?paciente=pac1"');
    permitir(MEDICO);
    expect(html(createElement(AgendamentosDaPessoa, { pacienteId: 'pac1' }))).not.toContain('>Agendar</a>');
  });

  it('o detalhe do agendamento: os telefones para ligar e o histórico', () => {
    const d: DetalheAgendamento = {
      ...item({ situacao: 'CANCELADO' }),
      paciente: { ...item().paciente, nomeCivil: 'Pessoa Civil Inventada', telefones: ['63999990001'] },
      marcadoPor: { id: 'us1', nome: 'Recepcionista Inventada' },
      marcadoEm: '2026-12-01T12:00:00.000Z',
      encaixeAutorizadoPor: null,
      motivoEncaixe: null,
      canceladoEm: '2026-12-09T12:00:00.000Z',
      canceladoPor: { id: 'us1', nome: 'Recepcionista Inventada' },
      canalCancelamento: 'TELEFONE',
      motivoCancelamento: 'viagem',
      faltaEm: null,
      faltaPor: null,
      regulacao: null,
      legado: null,
      eventos: [
        {
          id: 'e1',
          tipo: 'CANCELADO',
          rotulo: 'Cancelado',
          em: '2026-12-09T12:00:00.000Z',
          usuario: { id: 'us1', nome: 'Recepcionista Inventada' },
          papel: 'RECEPCAO',
          unidade: UNIDADE,
          canal: 'TELEFONE',
          motivo: 'viagem',
          dados: {},
        },
      ],
    };
    const h = html(createElement(DetalheDoAgendamento, { d, fuso: FUSO }));
    expect(h).toContain('href="tel:+5563999990001"');
    expect(h).toContain('Motivo: viagem');
    expect(h).toContain('Recepcionista Inventada · Recepção / Acolhimento · UBS Jardim Inventado');
  });
});

// ─── Código: atalhos, contraste, menu e o que saiu ────────────────────────────

describe('atalhos, contraste e o que saiu (/scheduling)', () => {
  const NOVOS = [
    'acoes-agendamento.tsx',
    'marcar-dialog.tsx',
    'lista-espera.tsx',
    'baixa-faltas.tsx',
    'vagas-dia.tsx',
    'semana.tsx',
    'agendamentos-lista.tsx',
    'vagas-picker.tsx',
    'historico.tsx',
    'comprovante.tsx',
    'absenteismo.tsx',
  ];

  it('todo diálogo de formulário salva com Ctrl+Enter e mostra o atalho no botão', () => {
    for (const arquivo of ['acoes-agendamento.tsx', 'marcar-dialog.tsx', 'lista-espera.tsx', 'baixa-faltas.tsx']) {
      const codigo = fonte(`../src/components/agenda/${arquivo}`);
      expect(codigo, arquivo).toContain('onSubmitShortcut=');
      expect(codigo, arquivo).toContain('aria-keyshortcuts={ATALHO_SALVAR.aria}');
    }
  });

  it('a página: o endereço com Suspense, os atalhos com Alt+Shift e o foco que volta; a marcação foca o tipo vindo da ficha', () => {
    const pagina = fonte('../src/app/(app)/agenda/page.tsx');
    expect(pagina).toContain('<Suspense');
    expect(pagina).toContain("params.get('paciente')");
    for (const atalho of ['ATALHOS.NOVO.aria', 'ATALHOS.ANTERIOR.aria', 'ATALHOS.SEGUINTE.aria', 'ATALHOS.HOJE.aria', 'ATALHOS.ENCAIXE.aria']) expect(pagina).toContain(atalho);
    expect(pagina).toContain('returnFocusFallback=');
    expect(fonte('../src/components/agenda/marcar-dialog.tsx')).toContain('autoFocus={!!inicio.pessoa}');
    expect(fonte('../src/components/agenda/acoes-agendamento.tsx')).toContain('if (abrindo.current) e.preventDefault();');
  });

  it('as telas novas não usam texto em slate-400 nem slate-300', () => {
    for (const arquivo of NOVOS) expect(fonte(`../src/components/agenda/${arquivo}`), arquivo).not.toMatch(/text-slate-(300|400)\b/);
  });

  it('os pares de cor novos têm contraste de pelo menos 4,5:1', () => {
    const pares: [string, string, string][] = [
      ['item do menu em foco (brand-900 no brand-50)', '#163c86', '#eef7ff'],
      ['aba de situação (slate-700 no slate-100)', '#334155', '#f1f5f9'],
      ['célula fechada (amber-900 no amber-50)', '#78350f', '#fffbeb'],
      ['erro do campo (red-700 no branco)', '#b91c1c', '#ffffff'],
      ['texto do dia (slate-700 no slate-50)', '#334155', '#f8fafc'],
    ];
    for (const [nome, texto, fundo] of pares) expect(contraste(texto, fundo), nome).toBeGreaterThanOrEqual(4.5);
  });

  it('nenhuma rota /scheduling nem componente scheduling na web; a recepção, a ficha e a regulação no modelo novo', () => {
    const raiz = fileURLToPath(new URL('../src', import.meta.url));
    expect(existsSync(join(raiz, 'components/scheduling'))).toBe(false);
    const arquivos: string[] = [];
    const andar = (dir: string) => {
      for (const nome of readdirSync(dir)) {
        const caminho = join(dir, nome);
        if (statSync(caminho).isDirectory()) andar(caminho);
        else if (/\.(ts|tsx)$/.test(nome)) arquivos.push(caminho);
      }
    };
    andar(raiz);
    const comScheduling = arquivos.filter((a) => /\/scheduling\b|components\/scheduling/.test(readFileSync(a, 'utf8')));
    expect(comScheduling).toEqual([]);
    expect(fonte('../src/app/(app)/recepcao/page.tsx')).toContain('<AgendadosHoje');
    expect(fonte('../src/app/(app)/paciente/page.tsx')).toContain('<AgendamentosDaPessoa');
    const regulacao = fonte('../src/components/regulation/detail-dialog.tsx');
    expect(regulacao).toContain('<VagasPicker');
    expect(regulacao).toContain('{ startsAt: vaga.inicio, motivo: texto.trim() }');
  });

  it('o menu: Agendamentos para quem lê a agenda (recepção e médico)', () => {
    for (const papel of ['RECEPCAO', 'MEDICO'] as const) {
      const itens = itensDoMenu({ permissions: [...ROLE_PERMISSIONS[papel]] });
      expect(itens.find((i) => i.href === '/agenda')?.label, papel).toBe('Agendamentos');
    }
  });
});

/** Razão de contraste do WCAG entre duas cores. */
function contraste(a: string, b: string) {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}
