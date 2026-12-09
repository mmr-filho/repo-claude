import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  localDateString,
  mascaraTelefone,
  type AgendamentoAfetado,
  type Aviso,
  type BloqueioDto,
  type FeriadoDto,
  type FeriadosDoAno,
  type ItemAgendamento,
  type ResultadoLote,
  type ResumoAgenda,
  type VagasDoDia,
} from '@omnisaude/shared';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * Fase 1, entrega 2 (Agenda), etapa AGENDAS: as regras e a acessibilidade da Manutenção da agenda, com dados
 * inventados. Bloqueios e ausências (o que já começou só muda o fim e o motivo; o que acabou não muda), feriados (a
 * sugestão do ponto facultativo, o que fecha), os agendados afetados por data e agenda, o lote (remanejar, cancelar,
 * quem avisar com os telefones, o WhatsApp e o texto) e o encaixe (o uso do limite do dia, a hora dentro do turno). As
 * telas são renderizadas no servidor, com as respostas da API, a sessão e o Dialog simulados.
 */

const simulado = vi.hoisted(() => ({ respostas: new Map<string, unknown>(), permissoes: new Set<string>(), pedidos: [] as string[] }));

vi.mock('@/lib/hooks', () => ({
  useApi: (path: string | null) => {
    if (path) simulado.pedidos.push(path);
    // A chave mais longa que é começo do caminho ("/agenda/agendas/ag1/vagas" antes de "/agenda/agendas").
    const chave = path ? [...simulado.respostas.keys()].filter((k) => path.startsWith(k)).sort((a, b) => b.length - a.length)[0] : undefined;
    return { data: chave ? simulado.respostas.get(chave) : null, error: null, loading: false, reload: async () => {}, setData: () => {} };
  },
}));

vi.mock('@/lib/session', () => ({
  useSession: () => ({
    me: { tenant: { timeZone: 'America/Sao_Paulo' }, context: { role: 'GESTOR', unitId: 'u1', unitName: 'UBS Jardim Inventado' } },
    can: (p: string) => simulado.permissoes.has(p),
  }),
}));

vi.mock('@/lib/realtime', () => ({ useRealtime: () => {} }));

// O Dialog do Radix só monta no navegador (portal): aqui ele mostra o conteúdo direto, só quando aberto.
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, title, children, footer }: { open: boolean; title: string; children: ReactNode; footer?: ReactNode }) => (open ? createElement('section', { 'aria-label': title }, children, footer) : null),
}));

const regras = await import('../src/components/agenda/agenda-regras');
const { Bloqueios } = await import('../src/components/agenda/bloqueios');
const { Feriados } = await import('../src/components/agenda/feriados');
const { Afetados } = await import('../src/components/agenda/afetados');
const { ResultadoDoLote, LoteDialog } = await import('../src/components/agenda/lote-afetados');
const { EncaixeDialog } = await import('../src/components/agenda/encaixe-dialog');
const { UnidadesSolicitantes } = await import('../src/components/agenda/unidades-solicitantes');
const { quandoDoAgendamento } = await import('../src/components/citizen/types');
const { fmtDateTime } = await import('../src/lib/format');

const fonte = (caminho: string) => readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), 'utf8');
/** O HTML sem os separadores de texto do React (para procurar frases inteiras). */
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/<!-- -->/g, '');

const GESTOR = ['agenda.ler', 'agenda.gerir', 'agenda.encaixar'];
const RECEPCAO = ['agenda.ler', 'agenda.marcar', 'agenda.encaixar'];
const MEDICO = ['agenda.ler'];
const permitir = (lista: string[]) => {
  simulado.permissoes = new Set(lista);
};

beforeEach(() => {
  simulado.respostas.clear();
  simulado.pedidos = [];
  permitir(GESTOR);
});

const UNIDADE = { id: 'u1', cnes: '9000001', nome: 'UBS Jardim Inventado', externa: false };
const PROF = { id: 'p1', nome: 'Ana Exemplo', ativo: true };

function agenda(extra: Partial<ResumoAgenda> = {}): ResumoAgenda {
  return {
    id: 'ag1',
    codigo: 12,
    nome: 'Clínica médica - Ana Exemplo',
    unidade: UNIDADE,
    profissional: PROF,
    cbo: '225125',
    ocupacao: 'Médico clínico',
    situacao: 'ATIVA',
    vigente: { versaoId: 'v1', numero: 1, de: '2026-01-05', ate: null, modos: ['HORA_MARCADA'] },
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

function bloqueio(extra: Partial<BloqueioDto> = {}): BloqueioDto {
  return {
    id: 'b1',
    escopo: 'AGENDA',
    tipo: 'BLOQUEIO',
    agenda: { id: 'ag1', codigo: 12, nome: 'Clínica médica - Ana Exemplo' },
    profissional: null,
    unidade: UNIDADE,
    diaInteiro: true,
    de: '2027-01-11',
    ate: '2027-01-12',
    horaInicio: null,
    horaFim: null,
    inicio: '2027-01-11T03:00:00.000Z',
    fim: '2027-01-13T03:00:00.000Z',
    motivo: 'reforma da sala',
    situacao: 'VIGENTE',
    criadoPor: { id: 'us1', nome: 'Gestora Inventada' },
    criadoEm: '2026-12-01T12:00:00.000Z',
    alteradoPor: null,
    alteradoEm: null,
    desfeitoPor: null,
    desfeitoEm: null,
    motivoDesfazer: null,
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
    agenda: { id: 'ag1', codigo: 12, nome: 'Clínica médica - Ana Exemplo' },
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
const afetado = (extra: Partial<ItemAgendamento> = {}, motivo: AgendamentoAfetado['motivo'] = 'BLOQUEIO'): AgendamentoAfetado => ({ agendamento: item(extra), motivo, descricao: 'Bloqueio: reforma da sala' });

// ─── Bloqueios e ausências ────────────────────────────────────────────────────

describe('bloqueio e ausência: regras do formulário', () => {
  const hoje = '2026-12-09';

  it('o escopo leva o tipo: ausência no profissional (férias por padrão), bloqueio nos outros', () => {
    const vazio = regras.bloqueioVazio(hoje);
    expect(vazio).toMatchObject({ escopo: 'AGENDA', tipo: 'BLOQUEIO', diaInteiro: true, de: hoje, ate: hoje });
    expect(regras.trocarEscopo(vazio, 'PROFISSIONAL').tipo).toBe('FERIAS');
    expect(regras.trocarEscopo({ ...vazio, escopo: 'PROFISSIONAL', tipo: 'LICENCA' }, 'PROFISSIONAL').tipo).toBe('LICENCA');
    expect(regras.trocarEscopo({ ...vazio, escopo: 'PROFISSIONAL', tipo: 'LICENCA' }, 'UNIDADE').tipo).toBe('BLOQUEIO');
  });

  it('confere o alvo, o período de hoje em diante, as horas e o motivo', () => {
    const f = { ...regras.bloqueioVazio(hoje), motivo: 'reforma' };
    expect(regras.validarBloqueio(f, { hoje })).toEqual({ agendaId: 'Escolha a agenda' });
    expect(regras.validarBloqueio({ ...f, escopo: 'PROFISSIONAL', tipo: 'FERIAS' }, { hoje }).profissionalId).toBe('Escolha o profissional');
    expect(regras.validarBloqueio({ ...f, escopo: 'PROFISSIONAL', tipo: 'BLOQUEIO', profissionalId: 'p1' }, { hoje }).tipo).toBe('Escolha o tipo da ausência');
    expect(regras.validarBloqueio({ ...f, escopo: 'UNIDADE', de: '2026-12-08' }, { hoje }).de).toMatch(/passado da agenda não muda/);
    expect(regras.validarBloqueio({ ...f, escopo: 'UNIDADE', ate: '2026-12-08' }, { hoje }).ate).toBe('O último dia é antes do primeiro');
    const horas = { ...f, escopo: 'UNIDADE' as const, diaInteiro: false };
    expect(regras.validarBloqueio({ ...horas, horaInicio: '', horaFim: '24:00' }, { hoje }).horaInicio).toBeTruthy();
    expect(regras.validarBloqueio({ ...horas, horaInicio: '10:00', horaFim: '09:00' }, { hoje }).horaFim).toBe('No mesmo dia, o fim é depois do começo');
    expect(regras.validarBloqueio({ ...horas, horaInicio: '13:00', horaFim: '24:00' }, { hoje })).toEqual({});
    // Em dias diferentes, o período é contínuo: das 13h do primeiro às 09h do último.
    expect(regras.validarBloqueio({ ...horas, ate: '2026-12-10', horaInicio: '13:00', horaFim: '09:00' }, { hoje })).toEqual({});
    expect(regras.validarBloqueio({ ...f, escopo: 'UNIDADE', motivo: 'ab' }, { hoje }).motivo).toBeTruthy();
  });

  it('o que já começou só muda o fim (não antes de hoje) e o motivo', () => {
    const f = { ...regras.formularioDoBloqueio(bloqueio({ de: '2026-12-01', ate: '2026-12-20' })), de: '2026-11-01', tipo: 'FERIAS' as const };
    expect(regras.validarBloqueio(f, { hoje, soFimEMotivo: true })).toEqual({});
    expect(regras.validarBloqueio({ ...f, ate: '2026-12-08' }, { hoje, soFimEMotivo: true }).ate).toBe('O fim não vai para antes de hoje');
  });

  it('onde o bloqueio está no tempo e o que a lista oferece', () => {
    const agora = new Date('2026-12-09T15:00:00.000Z');
    const futuro = bloqueio();
    const emCurso = bloqueio({ inicio: '2026-12-08T03:00:00.000Z', fim: '2026-12-11T03:00:00.000Z' });
    const passado = bloqueio({ inicio: '2026-12-01T03:00:00.000Z', fim: '2026-12-02T03:00:00.000Z' });
    const desfeito = bloqueio({ situacao: 'DESFEITO' });
    expect([futuro, emCurso, passado, desfeito].map((b) => regras.estadoDoBloqueio(b, agora))).toEqual(['FUTURO', 'EM_CURSO', 'PASSADO', 'DESFEITO']);
    expect(regras.acoesDoBloqueio(futuro, agora, true)).toEqual({ alterar: true, desfazer: true, soFimEMotivo: false });
    expect(regras.acoesDoBloqueio(emCurso, agora, true)).toEqual({ alterar: true, desfazer: true, soFimEMotivo: true });
    expect(regras.acoesDoBloqueio(passado, agora, true)).toMatchObject({ alterar: false, desfazer: false });
    expect(regras.acoesDoBloqueio(desfeito, agora, true)).toMatchObject({ alterar: false, desfazer: false });
    expect(regras.acoesDoBloqueio(futuro, agora, false)).toMatchObject({ alterar: false, desfazer: false });
  });

  it('o corpo do POST leva só o alvo do escopo; as horas só sem dia inteiro', () => {
    const f = { ...regras.bloqueioVazio('2026-12-10', 'PROFISSIONAL'), agendaId: 'ag1', profissionalId: 'p1', motivo: '  férias  ' };
    expect(regras.corpoDoBloqueio(f)).toEqual({
      escopo: 'PROFISSIONAL',
      tipo: 'FERIAS',
      agendaId: null,
      profissionalId: 'p1',
      diaInteiro: true,
      de: '2026-12-10',
      ate: '2026-12-10',
      horaInicio: null,
      horaFim: null,
      motivo: 'férias',
    });
    expect(regras.corpoDoBloqueio({ ...f, escopo: 'AGENDA', tipo: 'BLOQUEIO', diaInteiro: false, horaInicio: '08:00', horaFim: '12:00' })).toMatchObject({
      agendaId: 'ag1',
      profissionalId: null,
      horaInicio: '08:00',
      horaFim: '12:00',
    });
  });

  it('o PATCH leva só o que mudou; o que já começou, só o fim e o motivo', () => {
    const original = bloqueio();
    const f = regras.formularioDoBloqueio(original);
    expect(regras.alteracaoDoBloqueio(f, original, false)).toEqual({});
    expect(regras.alteracaoDoBloqueio({ ...f, ate: '2027-01-15', motivo: 'reforma maior' }, original, false)).toEqual({ ate: '2027-01-15', motivo: 'reforma maior' });
    expect(regras.alteracaoDoBloqueio({ ...f, diaInteiro: false, horaInicio: '08:00', horaFim: '12:00' }, original, false)).toEqual({ diaInteiro: false, horaInicio: '08:00', horaFim: '12:00' });
    expect(regras.alteracaoDoBloqueio({ ...f, de: '2027-01-10', ate: '2027-01-20' }, original, true)).toEqual({ ate: '2027-01-20' });
  });

  it('o alvo, o período, a consulta da lista e as mudanças do histórico em frases', () => {
    expect(regras.alvoDoBloqueio(bloqueio())).toBe('12 · Clínica médica - Ana Exemplo');
    expect(regras.alvoDoBloqueio(bloqueio({ escopo: 'PROFISSIONAL', agenda: null, profissional: PROF }))).toBe('Ana Exemplo');
    expect(regras.alvoDoBloqueio(bloqueio({ escopo: 'UNIDADE', agenda: null }))).toBe('UBS Jardim Inventado');
    expect(regras.periodoDoBloqueio(bloqueio())).toBe('11/01/2027 a 12/01/2027 (dias inteiros)');
    expect(regras.periodoDoBloqueio(bloqueio({ ate: '2027-01-11' }))).toBe('11/01/2027 (dia inteiro)');
    expect(regras.periodoDoBloqueio(bloqueio({ diaInteiro: false, ate: '2027-01-11', horaInicio: '08:00', horaFim: '12:00' }))).toBe('11/01/2027, 08:00–12:00');
    expect(regras.periodoDoBloqueio(bloqueio({ diaInteiro: false, horaInicio: '13:00', horaFim: '09:00' }))).toBe('11/01/2027 13:00 a 12/01/2027 09:00');
    expect(regras.consultaDosBloqueios({ de: '', ate: '', agendaId: '', profissionalId: '', escopo: '', incluirDesfeitos: false })).toBe('/agenda/bloqueios');
    expect(regras.consultaDosBloqueios({ de: '2027-01-01', ate: 'x', agendaId: 'ag1', profissionalId: '', escopo: 'AGENDA', incluirDesfeitos: true })).toBe(
      '/agenda/bloqueios?de=2027-01-01&agendaId=ag1&escopo=AGENDA&incluirDesfeitos=true',
    );
    expect(regras.diferencasDoEvento({ antes: { ate: '2027-01-12', motivo: 'reforma', tipo: 'FERIAS' }, depois: { ate: '2027-01-15', motivo: 'reforma', tipo: 'LICENCA', diaInteiro: false } })).toEqual([
      'Tipo: Férias → Licença',
      'Dia inteiro: — → não',
      'Último dia: 12/01/2027 → 15/01/2027',
    ]);
  });
});

describe('bloqueios na tela', () => {
  const agora = Date.now();
  const lista = [
    bloqueio({ id: 'futuro', inicio: new Date(agora + 86_400_000).toISOString(), fim: new Date(agora + 3 * 86_400_000).toISOString() }),
    bloqueio({ id: 'passado', agenda: { id: 'ag9', codigo: 9, nome: 'Agenda antiga' }, inicio: new Date(agora - 3 * 86_400_000).toISOString(), fim: new Date(agora - 86_400_000).toISOString() }),
  ];

  it('a gestão vê "Novo" com o atalho, a tabela com cabeçalhos e as ações com o alvo para o leitor de tela', () => {
    simulado.respostas.set('/agenda/bloqueios', lista);
    simulado.respostas.set('/agenda/agendas', [agenda()]);
    const h = html(createElement(Bloqueios, { onVerAfetados: () => {} }));
    expect(h).toContain('aria-keyshortcuts="Alt+Shift+N"');
    expect(h).toMatch(/<th scope="col"[^>]*>Escopo e alvo<\/th>/);
    expect(h).toMatch(/<th scope="col"[^>]*>Período<\/th>/);
    expect(h).toMatch(/<th scope="row"/);
    expect(h).toContain('Alterar<span class="sr-only"> 12 · Clínica médica - Ana Exemplo');
    expect(h).toContain('Desfazer<span class="sr-only"> 12 · Clínica médica - Ana Exemplo');
    // O que já acabou não muda nem se desfaz: só o histórico.
    expect(h).not.toContain('Alterar<span class="sr-only"> 9 · Agenda antiga');
    expect(h).toContain('Histórico<span class="sr-only"> de 9 · Agenda antiga');
    // A tabela no computador e os cartões no celular e no tablet (sem rolagem lateral).
    expect(h).toContain('hidden w-full border-collapse text-sm lg:table');
    expect(h).toContain('lg:hidden');
    expect(h).toContain('2 bloqueios e ausências.');
    expect(simulado.pedidos).toContain('/agenda/bloqueios');
    // O título recebe o foco quando o diálogo fecha e o botão que o abriu saiu da tela (a linha desfeita).
    expect(h).toContain('<span tabindex="-1" class="rounded-sm">Bloqueios e ausências</span>');
  });

  it('quem só lê não vê novo, alterar nem desfazer', () => {
    permitir(RECEPCAO);
    simulado.respostas.set('/agenda/bloqueios', lista);
    const h = html(createElement(Bloqueios, { onVerAfetados: () => {} }));
    expect(h).not.toContain('Alt+Shift+N');
    expect(h).not.toContain('Alterar<span');
    expect(h).not.toContain('Desfazer<span');
    expect(h).toContain('Histórico<span');
  });

  it('a agenda do endereço vira o filtro da lista', () => {
    simulado.respostas.set('/agenda/bloqueios', []);
    const h = html(createElement(Bloqueios, { onVerAfetados: () => {}, agendaInicial: 'ag1' }));
    expect(simulado.pedidos).toContain('/agenda/bloqueios?agendaId=ag1');
    expect(h).toContain('Nenhum bloqueio ou ausência');
  });
});

// ─── Feriados ─────────────────────────────────────────────────────────────────

describe('feriado: regras do formulário', () => {
  const cadastrado: FeriadoDto = { id: 'f1', data: '2027-03-19', nome: 'São José (padroeiro)', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', fecha: true, unidade: null, recorrente: true, criadoPor: null, criadoEm: null };

  it('a sugestão vira ponto facultativo da instituição, que fecha se a gestão quiser', () => {
    expect(regras.feriadoDaSugestao({ data: '2027-02-09', nome: 'Carnaval (terça-feira)' })).toEqual({
      data: '2027-02-09',
      nome: 'Carnaval (terça-feira)',
      abrangencia: 'INSTITUCIONAL',
      tipo: 'PONTO_FACULTATIVO',
      fecha: true,
      soEstaUnidade: false,
      recorrente: false,
    });
    expect(regras.feriadoFecha({ tipo: 'FERIADO', fecha: false })).toBe(true);
    expect(regras.feriadoFecha({ tipo: 'PONTO_FACULTATIVO', fecha: false })).toBe(false);
  });

  it('confere a data e o nome; o corpo leva a unidade só com "só nesta unidade"', () => {
    expect(regras.validarFeriado(regras.feriadoVazio(''))).toEqual({ data: 'Informe a data', nome: 'Informe o nome do feriado' });
    expect(regras.validarFeriado({ ...regras.feriadoVazio('2027-03-19'), nome: 'SJ' }).nome).toBe('Nome com pelo menos 3 letras');
    const f = { ...regras.feriadoVazio('2027-03-19'), nome: ' São José ', tipo: 'PONTO_FACULTATIVO' as const, fecha: false };
    expect(regras.corpoDoFeriado(f, 'u1')).toEqual({ data: '2027-03-19', nome: 'São José', abrangencia: 'MUNICIPAL', tipo: 'PONTO_FACULTATIVO', fecha: false, unidadeId: null, recorrente: false });
    expect(regras.corpoDoFeriado({ ...f, soEstaUnidade: true }, 'u1').unidadeId).toBe('u1');
  });

  it('alterar leva nome, tipo, fecha e recorrente (a data e a unidade não mudam)', () => {
    const f = regras.formularioDoFeriado(cadastrado);
    expect(f).toMatchObject({ data: '2027-03-19', abrangencia: 'MUNICIPAL', soEstaUnidade: false, recorrente: true });
    expect(regras.alteracaoDoFeriado(f, cadastrado)).toEqual({});
    expect(regras.alteracaoDoFeriado({ ...f, tipo: 'PONTO_FACULTATIVO', fecha: false, recorrente: false }, cadastrado)).toEqual({ tipo: 'PONTO_FACULTATIVO', fecha: false, recorrente: false });
    expect(regras.abrangenciaDoFeriado(cadastrado)).toBe('Municipal · todas as unidades');
    expect(regras.abrangenciaDoFeriado({ abrangencia: 'INSTITUCIONAL', unidade: UNIDADE })).toBe('Da instituição · UBS Jardim Inventado');
    expect(regras.OPCOES_ABRANGENCIA.map(([a]) => a)).toEqual(['ESTADUAL', 'MUNICIPAL', 'INSTITUCIONAL']);
  });
});

describe('feriados na tela', () => {
  const doAno: FeriadosDoAno = {
    ano: 2027,
    nacionais: [{ id: null, data: '2027-12-25', nome: 'Natal', abrangencia: 'NACIONAL', tipo: 'FERIADO', fecha: true, unidade: null, recorrente: false, criadoPor: null, criadoEm: null }],
    sugestoes: [
      {
        id: null,
        data: '2027-02-08',
        nome: 'Carnaval (segunda-feira)',
        abrangencia: 'NACIONAL',
        tipo: 'PONTO_FACULTATIVO',
        fecha: false,
        unidade: null,
        recorrente: false,
        criadoPor: null,
        criadoEm: null,
        cadastrado: false,
      },
      { id: null, data: '2027-05-27', nome: 'Corpus Christi', abrangencia: 'NACIONAL', tipo: 'PONTO_FACULTATIVO', fecha: false, unidade: null, recorrente: false, criadoPor: null, criadoEm: null, cadastrado: true },
    ],
    cadastrados: [{ id: 'f1', data: '2027-03-19', nome: 'São José (padroeiro)', abrangencia: 'MUNICIPAL', tipo: 'FERIADO', fecha: true, unidade: null, recorrente: true, criadoPor: null, criadoEm: null }],
  };

  it('os nacionais só leitura, as sugestões com "Cadastrar" e os cadastrados com alterar e remover; o ano com os atalhos', () => {
    simulado.respostas.set('/agenda/feriados', doAno);
    const h = html(createElement(Feriados, { anoInicial: 2027, onVerAfetados: () => {} }));
    expect(simulado.pedidos).toContain('/agenda/feriados?ano=2027');
    expect(h).toContain('Ano anterior (2026)');
    expect(h).toContain('aria-keyshortcuts="Alt+Shift+ArrowLeft"');
    expect(h).toContain('aria-keyshortcuts="Alt+Shift+ArrowRight"');
    expect(h).toContain('Sábado, 25/12/2027');
    expect(h).toContain('Cadastrar<span class="sr-only"> Carnaval (segunda-feira)');
    expect(h).not.toContain('Cadastrar<span class="sr-only"> Corpus Christi');
    expect(h).toContain('>Cadastrado<');
    expect(h).toContain('Alterar<span class="sr-only"> São José (padroeiro)');
    expect(h).toContain('Remover<span class="sr-only"> São José (padroeiro)');
    expect(h).toContain('>Todo ano<');
    expect(h).toContain('<span tabindex="-1" class="rounded-sm">Cadastrados</span>');
  });

  it('quem só lê vê os três grupos, sem cadastrar, alterar nem remover', () => {
    permitir(MEDICO);
    simulado.respostas.set('/agenda/feriados', doAno);
    const h = html(createElement(Feriados, { anoInicial: 2027, onVerAfetados: () => {} }));
    expect(h).toContain('Corpus Christi');
    expect(h).not.toContain('Cadastrar<span');
    expect(h).not.toContain('Remover<span');
    expect(h).not.toContain('Novo feriado');
  });
});

// ─── Agendados afetados e lote ────────────────────────────────────────────────

describe('afetados: grupos, filtros e o lote', () => {
  it('por data e, nela, por agenda (na ordem do código e dos horários)', () => {
    sequencia = 0;
    const lista = [
      afetado({ data: '2027-01-12', inicio: '2027-01-12T11:00:00.000Z', rotulo: '08:00' }),
      afetado({ data: '2027-01-11', inicio: '2027-01-11T10:40:00.000Z', rotulo: '07:40' }),
      afetado({ data: '2027-01-11', inicio: '2027-01-11T10:00:00.000Z', rotulo: '07:00', agenda: { id: 'ag2', codigo: 3, nome: 'Enfermagem' } }),
      afetado({ data: '2027-01-11', inicio: '2027-01-11T10:00:00.000Z', rotulo: '07:00' }),
    ];
    const grupos = regras.gruposDeAfetados(lista);
    expect(grupos.map((g) => [g.data, g.total])).toEqual([
      ['2027-01-11', 3],
      ['2027-01-12', 1],
    ]);
    expect(grupos[0]!.agendas.map((a) => a.agenda.codigo)).toEqual([3, 12]);
    expect(grupos[0]!.agendas[1]!.itens.map((a) => a.agendamento.rotulo)).toEqual(['07:00', '07:40']);
    expect(regras.linkDoDia({ agenda: { id: 'ag 1' }, data: '2027-01-11' })).toBe('/agenda?agenda=ag%201&data=2027-01-11');
    expect(regras.consultaDosAfetados({ agendaId: '', profissionalId: 'p1', de: '2027-01-01', ate: '' })).toBe('/agenda/afetados?profissionalId=p1&de=2027-01-01');
  });

  it('o lote confere a escolha (1 a 200), a agenda destino, a data, o canal e o motivo', () => {
    const hoje = '2026-12-09';
    const base = { selecionados: 3, acao: 'REMANEJAR' as const, agendaId: 'ag2', aPartirDe: '', motivo: 'férias da médica', canal: 'TELEFONE' };
    expect(regras.validarLote(base, hoje)).toEqual({});
    expect(regras.validarLote({ ...base, selecionados: 0 }, hoje).selecao).toBe('Escolha pelo menos um agendamento');
    expect(regras.validarLote({ ...base, selecionados: 201 }, hoje).selecao).toMatch(/Até 200/);
    expect(regras.validarLote({ ...base, agendaId: '' }, hoje).agendaId).toBe('Escolha a agenda destino');
    expect(regras.validarLote({ ...base, aPartirDe: '2026-12-08' }, hoje).aPartirDe).toBe('Data de hoje em diante');
    expect(regras.validarLote({ ...base, acao: 'CANCELAR', agendaId: '' }, hoje)).toEqual({});
    expect(regras.validarLote({ ...base, canal: 'APLICATIVO' }, hoje).canal).toBe('Escolha o canal');
    expect(regras.validarLote({ ...base, motivo: '' }, hoje).motivo).toBe('Informe o motivo');
  });

  it('o corpo do lote, a agenda sugerida, o resumo e o erro no campo', () => {
    const f = { agendamentos: ['a1', 'a2'], agendaId: 'ag2', aPartirDe: '', motivo: ' férias ', canal: 'RECEPCAO' as const };
    expect(regras.corpoDoLote({ ...f, acao: 'REMANEJAR' })).toEqual({ agendamentos: ['a1', 'a2'], destino: { agendaId: 'ag2', aPartirDe: null }, motivo: 'férias', canal: 'RECEPCAO' });
    expect(regras.corpoDoLote({ ...f, acao: 'REMANEJAR', aPartirDe: '2027-01-18' })).toMatchObject({ destino: { agendaId: 'ag2', aPartirDe: '2027-01-18' } });
    expect(regras.corpoDoLote({ ...f, acao: 'CANCELAR' })).toEqual({ agendamentos: ['a1', 'a2'], motivo: 'férias', canal: 'RECEPCAO' });
    const doisDaMesma = [afetado(), afetado()];
    expect(regras.destinoSugerido(doisDaMesma, [agenda()])).toBe('ag1');
    expect(regras.destinoSugerido(doisDaMesma, [agenda({ ofereceVagas: false })])).toBe('');
    expect(regras.destinoSugerido([afetado(), afetado({ agenda: { id: 'ag2', codigo: 3, nome: 'Enfermagem' } })], [agenda()])).toBe('');
    expect(regras.resumoDoLote({ feitos: [{ id: 'a1', novoId: 'n1', inicio: null }], recusados: [] }, 'REMANEJAR')).toBe('1 remanejado.');
    expect(
      regras.resumoDoLote(
        {
          feitos: [],
          recusados: [
            { id: 'a1', codigo: 'X', mensagem: 'y' },
            { id: 'a2', codigo: 'X', mensagem: 'y' },
          ],
        },
        'CANCELAR',
      ),
    ).toBe('0 cancelados e 2 recusados.');
    expect(regras.errosDoPedido({ code: 'LOTE_GRANDE', message: 'Até 200 agendamentos por lote' }, regras.ERROS_DO_LOTE).campos).toEqual({ selecao: 'Até 200 agendamentos por lote' });
    expect(regras.errosDoPedido({ code: 'FORA_DO_HORIZONTE', message: 'Data além do horizonte' }, regras.ERROS_DO_LOTE).campos).toEqual({ aPartirDe: 'Data além do horizonte' });
  });

  it('quem avisar: o celular recebe WhatsApp; o fixo só a ligação; o texto de todos para copiar', () => {
    expect(regras.celularComDdd('(63) 99999-0001')).toBe('63999990001');
    expect(regras.celularComDdd('5563999990001')).toBe('63999990001');
    expect(regras.celularComDdd('6332150000')).toBeNull();
    expect(regras.linkWhatsApp('63999990001', 'Olá, sua consulta mudou')).toBe('https://wa.me/5563999990001?text=Ol%C3%A1%2C%20sua%20consulta%20mudou');
    expect(regras.linkWhatsApp('6332150000', 'x')).toBeNull();
    expect(regras.linkDoTelefone('6332150000')).toBe('tel:+556332150000');
    expect(regras.linkDoTelefone('5563999990001')).toBe('tel:+5563999990001');
    expect(regras.linkDoTelefone('192')).toBe('tel:192');
    const avisos: Aviso[] = [
      { agendamentoId: 'a1', paciente: { id: 'p1', nome: 'Pessoa Inventada 1' }, telefones: ['63999990001', '6332150000'], mensagem: 'Sua consulta de 11/01 passou para 18/01, 07:00.' },
      { agendamentoId: 'a2', paciente: { id: 'p2', nome: 'Pessoa Inventada 2' }, telefones: [], mensagem: 'Sua consulta de 11/01 foi cancelada.' },
    ];
    expect(regras.textoDosAvisos(avisos, mascaraTelefone)).toBe(
      'Pessoa Inventada 1: (63) 99999-0001, (63) 3215-0000\nSua consulta de 11/01 passou para 18/01, 07:00.\n\nPessoa Inventada 2: sem telefone\nSua consulta de 11/01 foi cancelada.',
    );
    expect(regras.avisosSemTelefone(avisos).map((a) => a.agendamentoId)).toEqual(['a2']);
  });
});

describe('afetados e lote na tela', () => {
  it('com quem marca: a caixa de cada agendado com o nome, a de cada agenda do dia e o link para o dia', () => {
    permitir(RECEPCAO);
    sequencia = 0;
    simulado.respostas.set('/agenda/afetados', { afetados: [afetado(), afetado({ rotulo: '07:20', encaixe: true, canal: 'REGULACAO' })], total: 250 });
    simulado.respostas.set('/agenda/agendas', [agenda()]);
    const h = html(createElement(Afetados, { filtroInicial: { agendaId: 'ag1' } }));
    expect(simulado.pedidos).toContain('/agenda/afetados?agendaId=ag1');
    expect(h).toContain('<input id="afetado-a1" type="checkbox"');
    expect(h).toMatch(/<label for="afetado-a1"[^>]*>.*Pessoa Inventada 1/);
    expect(h).toContain('aria-describedby="afetado-a1-motivo"');
    expect(h).toContain('12 · Clínica médica - Ana Exemplo (2)');
    expect(h).toContain('href="/agenda?agenda=ag1&amp;data=2027-01-11"');
    expect(h).toContain('Segunda-feira, 11/01/2027');
    expect(h).toContain('>Encaixe<');
    expect(h).toContain('>Da regulação<');
    expect(h).toContain('Mostrando 2 de 250');
    expect(h).toContain('250 agendados afetados.');
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>.*Remanejar/);
    expect(h).toContain('<span tabindex="-1" class="rounded-sm">Agendados afetados</span>');
  });

  it('com quem só lê: a lista, sem caixas nem ações', () => {
    permitir(MEDICO);
    sequencia = 0;
    simulado.respostas.set('/agenda/afetados', { afetados: [afetado()], total: 1 });
    const h = html(createElement(Afetados, { filtroInicial: {} }));
    expect(h).toContain('Pessoa Inventada 1');
    expect(h).not.toContain('type="checkbox"');
    expect(h).not.toContain('Remanejar');
  });

  it('o resultado do lote: os feitos com o horário novo, os recusados com o motivo e quem avisar com telefone e WhatsApp', () => {
    sequencia = 0;
    const escolhidos = [afetado(), afetado({ rotulo: '07:20' })];
    const resultado: ResultadoLote = {
      lote: 'l1',
      feitos: [{ id: 'a1', novoId: 'n1', inicio: '2027-01-18T10:00:00.000Z' }],
      recusados: [{ id: 'a2', codigo: 'VAGA_OCUPADA', mensagem: 'Horário sem vaga: escolha outro' }],
      avisos: [
        { agendamentoId: 'a1', paciente: { id: 'pac1', nome: 'Pessoa Inventada 1' }, telefones: ['63999990001', '6332150000'], mensagem: 'Sua consulta passou para 18/01/2027, 07:00.' },
        { agendamentoId: 'a3', paciente: { id: 'pac3', nome: 'Pessoa Sem Telefone' }, telefones: [], mensagem: 'Sua consulta foi cancelada.' },
      ],
    };
    const h = html(createElement(ResultadoDoLote, { acao: 'REMANEJAR', resultado, selecionados: escolhidos }));
    expect(h).toContain('1 remanejado e 1 recusado.');
    expect(h).toContain('Pessoa Inventada 1 (11/01/2027, 07:00) → 18/01/2027');
    expect(h).toContain('Pessoa Inventada 2 (11/01/2027, 07:20): Horário sem vaga: escolha outro');
    expect(h).toContain('href="tel:+5563999990001"');
    expect(h).toContain('href="tel:+556332150000"');
    expect(h).toContain('<span class="sr-only">Ligar para </span>(63) 99999-0001');
    expect(h).toContain('href="https://wa.me/5563999990001?text=');
    expect(h).toContain('target="_blank" rel="noopener noreferrer"');
    expect(h).toContain('(abre em nova aba)');
    expect(h).toContain('1 pessoa sem telefone');
    expect(h).toContain('Imprimir a lista');
    expect(h).toContain('Copiar todos');
  });

  it('o diálogo do lote: a agenda destino sugerida, o canal e o motivo, com o atalho de salvar', () => {
    sequencia = 0;
    const h = html(
      createElement(LoteDialog, {
        acao: 'REMANEJAR',
        selecionados: [afetado(), afetado()],
        agendas: [agenda(), agenda({ id: 'ag2', codigo: 3, nome: 'Clínica médica - Caio Fictício' })],
        open: true,
        onOpenChange: () => {},
        onFeito: () => {},
      }),
    );
    expect(h).toContain('aria-label="Remanejar 2 agendamentos"');
    expect(h).toMatch(/<option value="ag1" selected="">12 · Clínica médica - Ana Exemplo<\/option>/);
    expect(h).toContain('for="lote-motivo"');
    expect(h).toContain('aria-required="true"');
    expect(h).toContain('aria-keyshortcuts="Control+Enter"');
    const cancelar = html(createElement(LoteDialog, { acao: 'CANCELAR', selecionados: [afetado()], agendas: [agenda()], open: true, onOpenChange: () => {}, onFeito: () => {} }));
    expect(cancelar).toContain('aria-label="Cancelar 1 agendamento"');
    expect(cancelar).not.toContain('lote-agenda');
  });
});

// ─── Encaixe ──────────────────────────────────────────────────────────────────

describe('encaixe: regras', () => {
  const hoje = '2026-12-09';
  const doDia = (situacoes: ItemAgendamento['situacao'][], limite: number | null) => ({ encaixes: situacoes.map((situacao) => ({ situacao })), agenda: { encaixesPorDia: limite } });

  it('o uso do limite do dia conta os que ocupam (o cancelado não conta)', () => {
    expect(regras.usoDosEncaixes(doDia(['AGENDADO', 'CONFIRMADO', 'CANCELADO'], 3))).toEqual({ usados: 2, limite: 3, esgotado: false, texto: '2 de 3 encaixes neste dia' });
    expect(regras.usoDosEncaixes(doDia(['AGENDADO', 'FALTOU', 'ATENDIDO'], 3))).toMatchObject({ esgotado: true, texto: '3 de 3 encaixes neste dia: limite atingido' });
    expect(regras.usoDosEncaixes(doDia(['AGENDADO'], null))).toMatchObject({ esgotado: false, texto: '1 encaixe neste dia (sem limite)' });
    expect(regras.usoDosEncaixes(doDia([], 0))).toMatchObject({ esgotado: true, texto: 'Esta agenda não aceita encaixe' });
    expect(regras.usoDosEncaixes(doDia([], 1)).texto).toBe('0 de 1 encaixe neste dia');
  });

  it('a hora dentro de um turno do dia (o fim do turno fica fora); em branco vale o início do turno', () => {
    const janelas = ['07:00–11:00', '13:00–17:00'];
    expect(regras.horaNoTurno('07:00', janelas)).toBe(true);
    expect(regras.horaNoTurno('10:59', janelas)).toBe(true);
    expect(regras.horaNoTurno('11:00', janelas)).toBe(false);
    expect(regras.horaNoTurno('12:00', janelas)).toBe(false);
    expect(regras.horaNoTurno('99:00', janelas)).toBe(false);
    const f = { ...regras.encaixeVazio(hoje, 'u1', 'RETORNO', 'ag1'), pacienteId: 'pac1', motivo: 'dor aguda' };
    expect(regras.validarEncaixe(f, { hoje, janelas })).toEqual({});
    expect(regras.validarEncaixe({ ...f, hora: '12:00' }, { hoje, janelas }).hora).toBe('Fora dos turnos do dia (07:00–11:00, 13:00–17:00)');
    expect(regras.validarEncaixe({ ...f, hora: '12:00' }, { hoje, janelas: null })).toEqual({});
    expect(regras.validarEncaixe({ ...f, hora: '08:00' }, { hoje, janelas: [] }).hora).toBe('A agenda não tem turno neste dia');
    expect(regras.validarEncaixe({ ...f, hora: '25:00' }, { hoje, janelas }).hora).toBe('Hora inválida (HH:MM)');
  });

  it('confere a pessoa, a agenda, a data de hoje em diante, o tipo e o motivo', () => {
    const vazio = regras.encaixeVazio(hoje, 'u1', '');
    expect(Object.keys(regras.validarEncaixe(vazio, { hoje })).sort()).toEqual(['agendaId', 'motivo', 'pacienteId', 'tipo']);
    expect(regras.validarEncaixe({ ...vazio, data: '2026-12-08' }, { hoje }).data).toBe('O encaixe é de hoje em diante');
    expect(regras.validarEncaixe(vazio, { hoje, alemDoHorizonte: 60 }).data).toBe('Data além do horizonte de marcação da agenda (60 dias)');
    expect(regras.validarEncaixe(vazio, { hoje, alemDoHorizonte: null }).data).toBeUndefined();
  });

  it('o corpo do POST: sem hora e sem observação vão null; o erro da API vai para o campo', () => {
    const f = { ...regras.encaixeVazio(hoje, 'u1', 'RETORNO', 'ag1'), pacienteId: 'pac1', motivo: ' dor aguda ' };
    expect(regras.corpoDoEncaixe(f)).toEqual({ agendaId: 'ag1', pacienteId: 'pac1', data: hoje, hora: null, tipo: 'RETORNO', solicitanteId: 'u1', canal: 'RECEPCAO', motivo: 'dor aguda', observacao: null });
    expect(regras.corpoDoEncaixe({ ...f, hora: '08:30', observacao: 'trazer exames' })).toMatchObject({ hora: '08:30', observacao: 'trazer exames' });
    const campo = (code: string) => Object.keys(regras.errosDoPedido({ code, message: 'm' }, regras.ERROS_DO_ENCAIXE).campos);
    expect(campo('LIMITE_DE_ENCAIXES')).toEqual(['data']);
    expect(campo('ENCAIXE_FORA_DO_TURNO')).toEqual(['hora']);
    expect(campo('PACIENTE_FALECIDO')).toEqual(['pacienteId']);
    expect(campo('PACIENTE_UNIFICADO')).toEqual(['pacienteId']);
    expect(campo('AGENDA_ENCERRADA')).toEqual(['agendaId']);
  });
});

describe('encaixe na tela', () => {
  it('o uso do limite e os turnos do dia, os campos com rótulo e o atalho de salvar', () => {
    const hoje = localDateString(new Date(), 'America/Sao_Paulo');
    const vagas: Partial<VagasDoDia> = {
      agenda: agenda(),
      data: hoje,
      turnos: [
        { janela: '07:00–11:00', vagas: 12, oferecidas: 12, ocupadas: 3, porTipo: [], porSolicitante: [], abertas: { vagas: 12, usadas: 3 }, encaixes: 2 },
        { janela: '13:00–17:00', vagas: 12, oferecidas: 12, ocupadas: 0, porTipo: [], porSolicitante: [], abertas: { vagas: 12, usadas: 0 }, encaixes: 0 },
      ],
      encaixes: [item({ encaixe: true }), item({ encaixe: true, situacao: 'CONFIRMADO' }), item({ encaixe: true, situacao: 'CANCELADO' })],
      fechadoPor: null,
      feriados: [],
      podeMarcar: true,
    };
    simulado.respostas.set('/agenda/agendas/ag1/vagas', vagas);
    simulado.respostas.set('/agenda/agendas', [agenda()]);
    simulado.respostas.set('/agenda/tipos-vaga', [{ codigo: 'RETORNO', rotulo: 'Retorno', ordem: 2, ativo: true, sistema: true }]);
    simulado.respostas.set('/agenda/unidades-solicitantes', [{ ...UNIDADE, tipo: 'UBS', ativa: true }]);
    const h = html(createElement(EncaixeDialog, { open: true, onOpenChange: () => {}, agendaInicial: 'ag1' }));
    expect(simulado.pedidos).toContain(`/agenda/agendas/ag1/vagas?data=${hoje}`);
    expect(h).toContain('2 de 3 encaixes neste dia');
    expect(h).toContain('Turnos do dia: 07:00–11:00, 13:00–17:00.');
    expect(h).toContain('for="enc-hora"');
    expect(h).toContain('Em branco: o início do turno que ainda não acabou.');
    expect(h).toContain('aria-label="Pessoa do encaixe"');
    expect(h).toContain('aria-keyshortcuts="Control+Enter"');
    expect(h).toMatch(/<option value="ag1" selected="">/);
    expect(h).toMatch(/<option value="RETORNO" selected="">Retorno<\/option>/);
  });
});

describe('as unidades solicitantes só para quem lê a agenda', () => {
  it('sem agenda.ler, nenhum pedido (nenhum 403 na tela do papel que não acessa a agenda); com ela, a lista da API', () => {
    simulado.respostas.set('/agenda/unidades-solicitantes', [{ ...UNIDADE, tipo: 'UBS', ativa: true, cnesProvisorio: false, codigoLegado: null }]);
    permitir([]);
    html(createElement(UnidadesSolicitantes));
    expect(simulado.pedidos).not.toContain('/agenda/unidades-solicitantes');
    permitir(MEDICO);
    const h = html(createElement(UnidadesSolicitantes));
    expect(simulado.pedidos).toContain('/agenda/unidades-solicitantes');
    expect(h).toContain('UBS Jardim Inventado');
    expect(h).not.toContain('Nova unidade externa');
  });
});

// ─── Cidadão, atalhos dos diálogos e contraste ────────────────────────────────

describe('o horário do agendamento no aplicativo do cidadão', () => {
  it('na ficha, a data e o horário da API ("07:00, ficha 5"); na hora marcada, a data e a hora', () => {
    expect(quandoDoAgendamento({ quando: '2027-01-11T10:04:00.000Z', ficha: 5, horario: '07:00, ficha 5' })).toBe('11/01/2027, 07:00, ficha 5');
    expect(quandoDoAgendamento({ quando: '2027-01-11T10:20:00.000Z', ficha: null, horario: '07:20' })).toBe(fmtDateTime('2027-01-11T10:20:00.000Z'));
    expect(quandoDoAgendamento({ quando: '2027-01-11T10:20:00.000Z' })).toBe(fmtDateTime('2027-01-11T10:20:00.000Z'));
  });
});

describe('diálogos com Ctrl+Enter e Esc; contraste de pelo menos 4,5:1', () => {
  it('todo diálogo de formulário da Manutenção salva com Ctrl+Enter e mostra o atalho no botão', () => {
    for (const arquivo of ['bloqueios.tsx', 'feriados.tsx', 'lote-afetados.tsx', 'encaixe-dialog.tsx']) {
      const codigo = fonte(`../src/components/agenda/${arquivo}`);
      expect(codigo, arquivo).toContain('onSubmitShortcut=');
      expect(codigo, arquivo).toContain('aria-keyshortcuts={ATALHO_SALVAR.aria}');
    }
  });

  it('o foco não fica atrás das barras fixas (WCAG 2.4.11): a folga do cabeçalho na página e a do rodapé do editor', () => {
    expect(fonte('../src/app/globals.css')).toMatch(/scroll-padding-top:\s*4\.5rem/);
    expect(fonte('../src/components/agenda/grade-editor.tsx')).toMatch(/<div ref=\{folgaDoRodape\} className="sticky bottom-0/);
    expect(fonte('../src/components/agenda/hooks.ts')).toMatch(/scrollPaddingBottom = `\$\{barra\.offsetHeight \+ 16\}px`/);
  });

  it('as telas da agenda não usam texto em slate-400 nem slate-300 (abaixo de 4,5:1 no branco)', () => {
    for (const arquivo of [
      'bloqueios.tsx',
      'feriados.tsx',
      'afetados.tsx',
      'lote-afetados.tsx',
      'encaixe-dialog.tsx',
      'agendas-lista.tsx',
      'grade-editor.tsx',
      'previa.tsx',
      'versoes.tsx',
      'tipos-vaga.tsx',
      'unidades-solicitantes.tsx',
    ]) {
      expect(fonte(`../src/components/agenda/${arquivo}`), arquivo).not.toMatch(/text-slate-(300|400)\b/);
    }
  });

  it('os pares de cor de texto e fundo das telas da agenda', () => {
    // Cores do Tailwind (as aproximações em hexadecimal) e do tema (globals.css).
    const pares: [string, string, string][] = [
      ['selo âmbar (motivo, em curso)', '#92400e', '#fffbeb'],
      ['selo vermelho (fecha a agenda, desfeito)', '#991b1b', '#fef2f2'],
      ['selo verde (não fecha, confirmado)', '#065f46', '#ecfdf5'],
      ['selo violeta (encaixe, todo ano)', '#5b21b6', '#f5f3ff'],
      ['selo azul (escopo, cadastrado)', '#1343ab', '#eef7ff'],
      ['selo cinza (tipo)', '#334155', '#f1f5f9'],
      ['link (brand-700) no branco', '#0f52d4', '#ffffff'],
      ['texto de apoio (slate-600) no cinza claro', '#475569', '#f8fafc'],
      ['dica do campo (slate-500) no branco', '#64748b', '#ffffff'],
      ['dia fechado (amber-900) no cinza claro', '#78350f', '#f8fafc'],
      ['vagas da prévia (emerald-800) no verde claro', '#065f46', '#ecfdf5'],
      ['fechado na prévia (red-800) no vermelho claro', '#991b1b', '#fef2f2'],
    ];
    for (const [nome, texto, fundo] of pares) expect(contraste(texto, fundo), nome).toBeGreaterThanOrEqual(4.5);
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
