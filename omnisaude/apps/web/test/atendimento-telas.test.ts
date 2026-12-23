import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  localDateString,
  moduloDoMenu,
  MODULOS_FASE_1,
  podeInformarCidPrincipal,
  ROLE_PERMISSIONS,
  ROTAS_ALTERADAS,
  ROTAS_ATENDIMENTO,
  ROTAS_DA_SESSAO_DO_ACADEMICO,
  type AcoesDoAtendimento,
  type DocumentosDoAtendimento,
  type FilaPreceptoria,
  type ItemAtendimento,
  type ItemFilaPreceptoria,
  type ListaAtendimentos,
  type LotacaoPreceptoria,
  type Modulo,
  type OpcoesDePreceptor,
  type PainelAtendimento,
  type PreceptorOpcao,
  type RegistroResumo,
  type Role,
  type SituacaoExibidaAtendimento,
  type SituacaoTabelaCid,
} from '@omnisaude/shared';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClinicalNote, EncounterDetail } from '../src/components/clinical/types';

/*
 * Fase 1, entrega 3 (Atendimento), etapa TELAS-ATENDIMENTO: as telas /atendimentos (a lista e a aba Validação),
 * /atendimento (o painel do atendimento) e /atendimentos/validacao (a fila do preceptor), as abas Preceptoria e CID-10 da
 * Administração, os diálogos (documentos, cancelar e desfazer a chegada, assumir como acadêmico, registro de outro dia,
 * encerrar) e o menu por módulo. O acadêmico só chama as rotas que o aceitam e não vê CNS, certificado nem o que é do
 * profissional. As telas são renderizadas no servidor, com as respostas da API, a sessão, o Dialog e a navegação
 * simulados. Dados inventados (o CNS tem os dígitos válidos).
 */

const simulado = vi.hoisted(() => ({
  respostas: new Map<string, unknown>(),
  pedidos: [] as string[],
  tempoReal: [] as string[],
  busca: '',
  sessao: { papel: 'MEDICO' as string, usuarioId: 'u-med', permissoes: [] as string[], unidadeTipo: 'UPA', cbo: '225125' },
  /** O CID que a tela do atendimento passou ao diálogo Encerrar na última renderização. */
  cidDoEncerrar: undefined as string | undefined,
}));

// A resposta pelo caminho exato (com ou sem a query); os pedidos ficam anotados, para conferir as rotas chamadas.
vi.mock('@/lib/hooks', () => ({
  useApi: (path: string | null) => {
    if (path) simulado.pedidos.push(path);
    const chave = path ? [...simulado.respostas.keys()].find((k) => path === k || path.startsWith(`${k}?`)) : undefined;
    return { data: chave === undefined ? null : simulado.respostas.get(chave), error: null, loading: false, reload: async () => {}, setData: () => {} };
  },
  useInterval: () => {},
}));

vi.mock('@/lib/session', () => ({
  useSession: () => {
    const s = simulado.sessao;
    return {
      me: {
        user: { id: s.usuarioId, name: 'Pessoa da sessão', cpf: '', cns: null, mfaEnabled: true, mustChangePassword: false },
        tenant: { id: 't1', slug: 'inventada', name: 'Prefeitura Inventada', timeZone: 'America/Sao_Paulo' },
        context: { unitId: 'un-1', unitName: 'Policlínica Inventada', unitType: s.unidadeTipo, role: s.papel, roleLabel: s.papel, cbo: s.cbo, mfa: true },
        permissions: s.permissoes,
        features: { aiEnabled: false, whatsappEnabled: false, rndsEnabled: false, icpBrasilEnabled: false, ditadoEnabled: false },
        assignments: [],
      },
      can: (...p: string[]) => p.some((x) => s.permissoes.includes(x)),
    };
  },
}));

vi.mock('@/lib/realtime', () => ({
  useRealtime: (evento: string) => {
    simulado.tempoReal.push(evento);
  },
}));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, title, description, children, footer }: { open: boolean; title: string; description?: string; children: ReactNode; footer?: ReactNode }) =>
    open ? createElement('section', { 'aria-label': title }, description ? createElement('p', null, description) : null, children, footer) : null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {}, refresh: () => {}, prefetch: () => {} }),
  useSearchParams: () => new URLSearchParams(simulado.busca),
  usePathname: () => '/atendimento',
}));

// O diálogo Encerrar é o de verdade; o CID que a tela do atendimento sugere fica anotado.
vi.mock('@/components/clinical/close-dialog', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/components/clinical/close-dialog')>();
  return {
    ...real,
    CloseEncounterDialog: (p: Parameters<typeof real.CloseEncounterDialog>[0]) => {
      simulado.cidDoEncerrar = p.defaultCid;
      return createElement(real.CloseEncounterDialog, p);
    },
  };
});

// A aba Encaminhamentos é da etapa TELAS-FLUXOS; as outras abas da Administração não são desta etapa.
vi.mock('@/components/encaminhamentos/do-atendimento', () => ({ EncaminhamentosDoAtendimento: () => null }));
vi.mock('@/components/admin/users-admin', () => ({ UsersAdmin: () => null }));
vi.mock('@/components/admin/units-admin', () => ({ UnitsAdmin: () => null }));
vi.mock('@/components/admin/cnes-admin', () => ({ CnesAdmin: () => null }));
vi.mock('@/components/admin/security-admin', () => ({ SecurityAdmin: () => null }));
vi.mock('@/components/admin/integrations-admin', () => ({ IntegrationsAdmin: () => null }));
vi.mock('@/components/admin/logotipo-admin', () => ({ LogotipoAdmin: () => null }));
vi.mock('@/components/migracao/assistente', () => ({ MigracaoLegado: () => null }));

const { default: AtendimentosPage } = await import('../src/app/(app)/atendimentos/page');
const { default: EncounterPage } = await import('../src/app/(app)/atendimento/page');
const { default: ValidacaoPage } = await import('../src/app/(app)/atendimentos/validacao/page');
const { default: AdminPage } = await import('../src/app/(app)/administracao/page');
const { TabelaDeAtendimentos } = await import('../src/components/atendimento/lista');
const { AssumirComoAcademicoDialog, CancelarAtendimentoDialog, TrocarPreceptorDialog } = await import('../src/components/atendimento/dialogos');
const { DocumentosDialog } = await import('../src/components/atendimento/documentos');
const { DataPassadaDialog } = await import('../src/components/atendimento/data-passada');
const { desfechosDoEncerramento } = await import('../src/components/atendimento/regras');
const { PreceptoriaAdmin } = await import('../src/components/admin/preceptoria');
const { TabelaCidAdmin } = await import('../src/components/admin/tabela-cid');
const { CloseEncounterDialog } = await import('../src/components/clinical/close-dialog');
const { erroDosDias } = await import('../src/components/clinical/certificate-dialog');
const { errosDoExame } = await import('../src/components/clinical/exams-panel');
const { ATALHO_SALVAR } = await import('../src/components/agenda/agenda-regras');
const { itensDoMenu, NAV } = await import('../src/lib/nav');

const fonte = (caminho: string) => readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), 'utf8');
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el).replace(/<!-- -->/g, '');
/** A tag de abertura do elemento que contém o marcador (um atributo). */
const abertura = (h: string, marcador: string) => {
  const i = h.indexOf(marcador);
  if (i < 0) return '';
  return h.slice(h.lastIndexOf('<', i), h.indexOf('>', i) + 1);
};
const opcoes = (h: string) => [...h.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1]);

// As rotas GET que aceitam o acadêmico (as da entrega, as alteradas e as da sessão), em expressões.
const caminhoComoExpressao = (caminho: string) => new RegExp(`^${caminho.replace(/:[a-zA-Z]+/g, '[^/]+')}$`);
const ROTAS_DO_ACADEMICO = [...ROTAS_ATENDIMENTO.filter((r) => r.academico), ...ROTAS_ALTERADAS.filter((r) => r.academico), ...ROTAS_DA_SESSAO_DO_ACADEMICO]
  .filter((r) => r.metodo === 'GET')
  .map((r) => caminhoComoExpressao(r.caminho));
const aceitaOAcademico = (pedido: string) => ROTAS_DO_ACADEMICO.some((re) => re.test(pedido.split('?')[0]!));

const FUSO = 'America/Sao_Paulo';
const MED = { id: 'u-med', nome: 'Dra. Clara Inventada' };
const ACAD = { id: 'u-acad', nome: 'Ana Estudante' };
const CNS = '712345678900000';
const PACIENTE = { id: 'pac-1', nome: 'Joana Fictícia', cns: CNS, nascimento: '1990-05-04', idade: 36, sexo: 'F', falecidoEm: null, codigoLegado: null, prontuario: null };

function entrar(papel: Role, usuarioId: string, unidadeTipo = 'UPA', cbo = '225125') {
  simulado.sessao = { papel, usuarioId, permissoes: [...ROLE_PERMISSIONS[papel]], unidadeTipo, cbo };
}

beforeEach(() => {
  simulado.respostas.clear();
  simulado.pedidos = [];
  simulado.tempoReal = [];
  simulado.busca = '';
  entrar('MEDICO', MED.id);
});

const acoes = (extra: Partial<AcoesDoAtendimento> = {}): AcoesDoAtendimento => ({
  assumir: false,
  assumirComoAcademico: false,
  registrar: false,
  enviarAoPreceptor: false,
  encerrar: false,
  evasao: false,
  cancelar: false,
  desfazerChegada: false,
  prescrever: false,
  solicitarExame: false,
  encaminhar: false,
  atestado: false,
  comprovante: false,
  trocarPreceptor: false,
  motivos: {},
  ...extra,
});

const AGENDAMENTO = {
  id: 'ag-1',
  codigo: 55,
  data: '2026-12-10',
  inicio: '2026-12-10T10:00:00.000Z',
  rotulo: '07:00',
  agenda: { id: 'a1', codigo: 3, nome: 'Clínica médica' },
  profissional: { id: MED.id, nome: MED.nome, ativo: true },
  tipo: { codigo: 'PRIMEIRA', rotulo: 'Primeira consulta' },
  situacao: 'CHEGOU',
  canal: 'RECEPCAO',
} as unknown as NonNullable<PainelAtendimento['agendamento']>;

function registro(extra: Partial<RegistroResumo> = {}): RegistroResumo {
  return {
    id: 'nota-1',
    tipo: 'SOAP',
    situacao: 'RASCUNHO',
    autor: MED,
    papel: 'MEDICO',
    cbo: '225125',
    academico: null,
    criadoEm: '2026-12-10T10:10:00.000Z',
    assinadoEm: null,
    enviadoEm: null,
    devolvidoEm: null,
    devolvidoPor: null,
    comentarioDevolucao: null,
    validadoPor: null,
    procedimentos: [],
    ...extra,
  };
}

function painel(extra: Partial<PainelAtendimento> = {}): PainelAtendimento {
  return {
    id: 'enc-1',
    codigo: 4321,
    tipo: 'AMBULATORIAL',
    situacao: 'EM_ATENDIMENTO',
    exibida: 'EM_ATENDIMENTO',
    inicio: '2026-12-10T10:05:00.000Z',
    paciente: PACIENTE,
    unidade: { id: 'un-1', cnes: '9000001', nome: 'Policlínica Inventada', externa: false },
    registradoEm: '2026-12-10T10:05:00.000Z',
    encerradoEm: null,
    encerradoPor: null,
    desfecho: null,
    realizadoEm: null,
    responsavel: MED,
    academico: null,
    agendamento: null,
    chegadaDesfeitaDe: null,
    dataPassada: null,
    cancelamento: null,
    trocasDePreceptor: [],
    legado: null,
    registros: [],
    acoes: acoes(),
    encaminhamentosAtivos: 0,
    ...extra,
  };
}

function nota(extra: Partial<ClinicalNote> = {}): ClinicalNote {
  return {
    id: 'nota-1',
    kind: 'SOAP',
    status: 'RASCUNHO',
    subjective: null,
    objective: null,
    assessment: null,
    plan: null,
    codes: [],
    data: {},
    authorId: MED.id,
    authorName: MED.nome,
    role: 'MEDICO',
    cbo: '225125',
    signedAt: null,
    auditHash: null,
    createdAt: '2026-12-10T10:10:00.000Z',
    academicId: null,
    ...extra,
  };
}

function conteudo(extra: Partial<EncounterDetail> = {}): EncounterDetail {
  return {
    id: 'enc-1',
    unitId: 'un-1',
    patientId: 'pac-1',
    kind: 'AMBULATORIAL',
    status: 'EM_ATENDIMENTO',
    mainCid: null,
    outcome: null,
    startedAt: '2026-12-10T10:05:00.000Z',
    endedAt: null,
    responsibleId: MED.id,
    unit: { name: 'Policlínica Inventada', type: 'POLICLINICA', cnes: '9000001' },
    patient: { id: 'pac-1', name: 'Joana Fictícia', socialName: null, cns: CNS, cpf: null, birthDate: '1990-05-04', sex: 'F', age: 36, allergies: [], conditions: [] },
    triages: [],
    notes: [],
    prescriptions: [],
    examRequests: [],
    admission: null,
    ...extra,
  };
}

function item(extra: Partial<ItemAtendimento> = {}): ItemAtendimento {
  return {
    id: 'enc-1',
    codigo: 501,
    tipo: 'AMBULATORIAL',
    situacao: 'ABERTO',
    exibida: 'ABERTO',
    inicio: '2026-12-10T10:30:00.000Z',
    paciente: PACIENTE,
    responsavel: null,
    academico: null,
    agendamento: null,
    classificacao: null,
    registradoDepois: false,
    abertoDesde: null,
    acoes: acoes(),
    ...extra,
  };
}

function lista(itens: ItemAtendimento[], porSituacao: Partial<Record<SituacaoExibidaAtendimento, number>> = {}): ListaAtendimentos {
  const zero = { ABERTO: 0, TRIADO: 0, EM_ATENDIMENTO: 0, REALIZADO: 0, AGUARDANDO_PRECEPTOR: 0, ENCERRADO_SEM_REGISTRO: 0, CANCELADO: 0, EVADIU: 0 };
  return { itens, total: itens.length, pagina: 1, porPagina: 50, porSituacao: { ...zero, ...porSituacao } };
}

function naFila(extra: Partial<ItemFilaPreceptoria> = {}): ItemFilaPreceptoria {
  return {
    registro: registro({
      id: 'nota-a',
      autor: ACAD,
      papel: 'ACADEMICO',
      academico: ACAD,
      situacao: 'AGUARDANDO_PRECEPTOR',
      enviadoEm: '2026-12-10T11:00:00.000Z',
      procedimentos: [{ codigo: '0301100039', quantidade: 1, nome: 'Procedimento inventado', instrumento: 'BPA_I', critica: [], lancado: false }],
    }),
    atendimento: { id: 'enc-a', codigo: 601, tipo: 'AMBULATORIAL', situacao: 'EM_ATENDIMENTO', exibida: 'EM_ATENDIMENTO', inicio: '2026-12-10T10:00:00.000Z' },
    paciente: { ...PACIENTE, id: 'pac-a', nome: 'Lia Inventada', cns: null },
    academico: ACAD,
    agendamento: null,
    desde: '2026-12-10T11:00:00.000Z',
    ...extra,
  };
}

const FILA: FilaPreceptoria = {
  preceptorHabilitado: true,
  aguardando: [naFila(), naFila({ registro: registro({ id: 'nota-b', autor: ACAD, academico: ACAD, situacao: 'AGUARDANDO_PRECEPTOR' }), paciente: { ...PACIENTE, id: 'pac-b', nome: 'Rui Inventado', cns: null } })],
  devolvidos: [
    naFila({
      registro: registro({ id: 'nota-c', autor: ACAD, academico: ACAD, situacao: 'DEVOLVIDO', devolvidoPor: MED, comentarioDevolucao: 'Falta a conduta.' }),
      paciente: { ...PACIENTE, id: 'pac-c', nome: 'Davi Fictício', cns: null },
    }),
  ],
};

describe('Atendimentos: a lista do dia', () => {
  it('o profissional: a consulta do dia, os filtros com a contagem, a aba Validação com o número, os cartões no celular e o tempo real', () => {
    const hoje = localDateString(new Date(), FUSO);
    simulado.respostas.set(
      '/atendimento/lista',
      lista(
        [
          item({ id: 'enc-1', classificacao: 'AMARELO', acoes: acoes({ assumir: true }), agendamento: AGENDAMENTO }),
          item({
            id: 'enc-2',
            codigo: 502,
            situacao: 'EM_ATENDIMENTO',
            exibida: 'EM_ATENDIMENTO',
            paciente: { ...PACIENTE, id: 'pac-2', nome: 'Rui Inventado', cns: null },
            responsavel: MED,
            academico: ACAD,
            registradoDepois: true,
            abertoDesde: '2026-12-08',
          }),
        ],
        { ABERTO: 1, TRIADO: 2, EM_ATENDIMENTO: 1, REALIZADO: 4, CANCELADO: 1 },
      ),
    );
    simulado.respostas.set('/atendimento/preceptoria/fila', FILA);
    const h = html(createElement(AtendimentosPage));
    // A lista de hoje; a contagem da Validação vem da fila.
    expect(simulado.pedidos).toContain(`/atendimento/lista?data=${hoje}`);
    expect(simulado.pedidos).toContain('/atendimento/preceptoria/fila');
    expect(simulado.tempoReal).toEqual(['fila.atualizada']);
    expect(h).toContain('Registrar atendimento de outro dia');
    // A busca não passa do que a API aceita (100 caracteres).
    expect(abertura(h, 'type="search"')).toMatch(/maxlength="100"/i);
    expect(h).toContain('aria-label="Atendimentos e validação"');
    expect(abertura(h, 'href="/atendimentos"')).toContain('aria-current="page"');
    expect(h).toContain('Validação<span class="tabular-nums"> (2<span class="sr-only"> aguardando</span>)</span>');
    // Os filtros rápidos: um grupo de botões com aria-pressed e a contagem ("Aguardando" junta o aberto e o classificado).
    expect(h).toContain('role="group" aria-label="Situação"');
    expect(abertura(h, 'aria-pressed="true"')).toBeTruthy();
    expect(h).toMatch(/aria-pressed="true"[^>]*>Todos<span class="tabular-nums"> \(9\)<\/span>/);
    expect(h).toContain('Aguardando<span class="tabular-nums"> (3)</span>');
    expect(h).toContain('Realizados<span class="tabular-nums"> (4)</span>');
    expect(h).toContain('<p class="text-sm text-slate-700" aria-live="polite">2 atendimentos.</p>');
    // No celular (a renderização no servidor começa estreita), os cartões: sem rolagem lateral.
    expect(h).toContain('<ul class="flex flex-col gap-2" aria-label="Atendimentos">');
    expect(h).not.toContain('<table');
    expect(h).toContain('07:30 · nº 501');
    expect(h).toContain('CNS 712 3456 7890 0000');
    expect(h).toContain('07:00 · Clínica médica · Dra. Clara Inventada');
    expect(h).toContain('<span class="sr-only">Classificação de risco: </span>');
    expect(h).toContain('>AMARELO</span>');
    expect(h).toContain('aria-label="Assumir o atendimento de Joana Fictícia"');
    expect(abertura(h, 'aria-label="Abrir o atendimento de Rui Inventado"')).toContain('href="/atendimento?id=enc-2"');
    expect(h).toContain('Acadêmico: Ana Estudante · Preceptor: Dra. Clara Inventada');
    expect(h).toContain('Registrado depois<span class="sr-only">: Atendimento registrado com data passada</span>');
    expect(h).toContain('Aberto desde 08/12/2026');
  });

  it('no computador, a tabela com o cabeçalho de cada coluna e a pessoa como cabeçalho da linha', () => {
    const fmt = (v: string) => v.split('-').reverse().join('/');
    const h = html(createElement(TabelaDeAtendimentos, { itens: [item()], larga: true, fuso: FUSO, data: fmt, academico: false, onAssumir: () => {}, assumindo: null }));
    expect(h).toContain('<caption class="sr-only">Atendimentos</caption>');
    expect(h.match(/<th scope="col"/g)).toHaveLength(7);
    expect(h).toContain('<th scope="row"');
    expect(h).toContain('CNS 712 3456 7890 0000');
    // A do acadêmico não mostra o CNS, mesmo se vier.
    const acad = html(createElement(TabelaDeAtendimentos, { itens: [item()], larga: true, fuso: FUSO, data: fmt, academico: true, onAssumir: () => {}, assumindo: null }));
    expect(acad).not.toContain('CNS');
  });

  it('o acadêmico: sem CNS, sem o registro de outro dia, sem a aba Validação e sem o tempo real; só rotas que o aceitam', () => {
    entrar('ACADEMICO', ACAD.id);
    simulado.respostas.set('/atendimento/lista', lista([item({ id: 'enc-3', acoes: acoes({ assumirComoAcademico: true }) })], { ABERTO: 1 }));
    const h = html(createElement(AtendimentosPage));
    expect(h).not.toContain('CNS');
    expect(h).not.toContain('Registrar atendimento de outro dia');
    expect(h).not.toContain('Atendimentos e validação');
    expect(h).toContain('Nome ou número do atendimento');
    expect(h).toContain('<span class="sr-only"> (os que você conduz)</span>');
    // O acadêmico assume pelo painel (escolhendo o preceptor): a linha abre.
    expect(h).toContain('aria-label="Abrir o atendimento de Joana Fictícia"');
    expect(simulado.tempoReal).toEqual([]);
    expect(simulado.pedidos.length).toBeGreaterThan(0);
    expect(simulado.pedidos.filter((p) => !aceitaOAcademico(p))).toEqual([]);
  });

  it('a lista vazia diz o porquê, pelo filtro e por quem é', () => {
    simulado.respostas.set('/atendimento/lista', lista([]));
    expect(html(createElement(AtendimentosPage))).toContain('Os atendimentos abrem na chegada da pessoa (recepção, acolhimento ou agenda).');
    entrar('ACADEMICO', ACAD.id);
    expect(html(createElement(AtendimentosPage))).toContain('Aparecem aqui os atendimentos que você conduz e os que aguardam da sua profissão.');
  });
});

describe('o atendimento (/atendimento?id=)', () => {
  it('o acadêmico que ainda não assumiu: só o cabeçalho (sem CNS) e Assumir como acadêmico; nada do conteúdo clínico', () => {
    entrar('ACADEMICO', ACAD.id);
    simulado.busca = 'id=enc-1';
    simulado.respostas.set('/atendimento/encounters/enc-1', painel({ situacao: 'ABERTO', exibida: 'ABERTO', responsavel: null, acoes: acoes({ assumirComoAcademico: true }) }));
    const h = html(createElement(EncounterPage));
    expect(h).toContain('Joana Fictícia');
    expect(h).toContain('Assumir como acadêmico');
    expect(h).toContain('Este atendimento aguarda. Assuma como acadêmico, escolhendo o preceptor, para ver o conteúdo clínico e registrar.');
    for (const fora of ['CNS', 'Imprimir', 'Atestado', 'Histórico', 'role="tab"']) expect(h).not.toContain(fora);
    // Só o painel: o conteúdo clínico, a linha do tempo e o certificado não são pedidos.
    expect(simulado.pedidos).toEqual(['/atendimento/encounters/enc-1']);
    expect(simulado.pedidos.filter((p) => !aceitaOAcademico(p))).toEqual([]);
  });

  it('o acadêmico que conduz, com o registro devolvido: o comentário, Enviar ao preceptor (sem Assinar), só a Evolução e nada de certificado', () => {
    entrar('ACADEMICO', ACAD.id);
    simulado.busca = 'id=enc-1';
    const devolvido = registro({
      id: 'nota-a',
      situacao: 'DEVOLVIDO',
      autor: ACAD,
      papel: 'ACADEMICO',
      academico: ACAD,
      enviadoEm: '2026-12-10T10:40:00.000Z',
      devolvidoEm: '2026-12-10T11:00:00.000Z',
      devolvidoPor: MED,
      comentarioDevolucao: 'Descreva o exame físico do tórax.',
    });
    const assinado = registro({ id: 'nota-b', situacao: 'ASSINADO', assinadoEm: '2026-12-10T10:30:00.000Z' });
    simulado.respostas.set('/atendimento/encounters/enc-1', painel({ academico: ACAD, registros: [assinado, devolvido], acoes: acoes({ registrar: true, enviarAoPreceptor: true, encerrar: true }) }));
    simulado.respostas.set(
      '/clinical/encounters/enc-1',
      conteudo({
        academicId: ACAD.id,
        patient: { ...conteudo().patient, cns: null },
        notes: [
          nota({ id: 'nota-b', status: 'ASSINADO', subjective: 'Retorno sem queixas.', assessment: 'Estável', codes: ['CID10:Z000'], signedAt: '2026-12-10T10:30:00.000Z', auditHash: 'a'.repeat(64) }),
          nota({ id: 'nota-a', authorId: ACAD.id, authorName: ACAD.nome, role: 'ACADEMICO', academicId: ACAD.id, subjective: 'Tosse há três dias.', assessment: 'Resfriado comum', codes: ['CID10:J00'] }),
        ],
      }),
    );
    const h = html(createElement(EncounterPage));
    expect(h).toContain('Devolvido para correção por Dra. Clara Inventada');
    expect(h).toContain('Descreva o exame físico do tórax.');
    expect(h).toContain('Corrija o registro e envie de novo ao preceptor.');
    expect(h).toContain('>Tosse há três dias.</textarea>');
    expect(abertura(h, 'aria-keyshortcuts="Control+Enter"')).toContain('title="Enviar ao preceptor (Ctrl+Enter)"');
    expect(h).not.toMatch(/\bAssinar\b/);
    // O devolvido já foi ao preceptor: não se descarta (a API recusa com REGISTRO_JA_ENVIADO).
    expect(h).not.toContain('Descartar rascunho');
    expect(h.match(/role="tab"/g)).toHaveLength(1);
    expect(h).toContain('Evolução (SOAP)');
    expect(h).toContain('O acadêmico não assina: o preceptor (Dra. Clara Inventada) confere, pode corrigir e assina.');
    // A consulta automática entra na validação do preceptor (da mesma profissão), não na assinatura de quem escreve.
    expect(h).toContain('A consulta 03.01.01.007-2 entra sozinha quando o preceptor validar.');
    expect(h).not.toContain('entra sozinha na assinatura');
    // O assinado aparece para ler, sem a assinatura digital (o certificado não é do acadêmico).
    expect(h).toContain('Registros assinados neste atendimento');
    expect(h).toContain('Retorno sem queixas.');
    expect(h).not.toContain('CNS');
    expect(simulado.pedidos.filter((p) => !aceitaOAcademico(p))).toEqual([]);
    expect(simulado.pedidos.filter((p) => p.startsWith('/signatures') || p.startsWith('/patients/'))).toEqual([]);
  });

  it('o médico: as quatro abas, Encerrar com o motivo, Atestado, Imprimir, Descartar o rascunho e a consulta que entra sozinha (fora da UBS)', () => {
    simulado.busca = 'id=enc-1';
    simulado.respostas.set(
      '/atendimento/encounters/enc-1',
      painel({
        dataPassada: { motivo: 'Sistema fora do ar no dia', registradoPor: MED },
        inicio: '2026-12-08T12:00:00.000Z',
        registradoEm: '2026-12-09T13:00:00.000Z',
        registros: [registro({ id: 'nota-m', procedimentos: [{ codigo: '0301100039', quantidade: 2, nome: 'Procedimento inventado', instrumento: 'BPA_I', critica: [], lancado: false }] })],
        acoes: acoes({
          registrar: true,
          cancelar: true,
          prescrever: true,
          solicitarExame: true,
          encaminhar: true,
          atestado: true,
          comprovante: true,
          motivos: { encerrar: 'Assine ou descarte o rascunho antes de encerrar' },
        }),
      }),
    );
    simulado.respostas.set('/clinical/encounters/enc-1', conteudo({ notes: [nota({ id: 'nota-m', subjective: 'Dor lombar.', assessment: 'Lombalgia', codes: ['CID10:M545'] })] }));
    const h = html(createElement(EncounterPage));
    expect(h.match(/role="tab"/g)).toHaveLength(4);
    for (const aba of ['Evolução (SOAP)', 'Prescrição', 'Exames', 'Encaminhamentos']) expect(h).toContain(`>${aba}</button>`);
    expect(h).toContain('aria-label="Seções do atendimento (Alt+1 a Alt+4)"');
    // Encerrar fica desligado com o motivo escrito ao lado (e ligado ao botão).
    expect(abertura(h, 'aria-describedby="at-motivo-encerrar"')).toContain('disabled=""');
    expect(h).toContain('<p id="at-motivo-encerrar" class="max-w-md text-xs text-slate-700 md:text-right">Para encerrar: Assine ou descarte o rascunho antes de encerrar</p>');
    for (const botao of ['Atestado', 'Imprimir', 'Mais', 'Histórico', 'Descartar rascunho', 'Salvar rascunho']) expect(h).toContain(botao);
    expect(abertura(h, 'aria-keyshortcuts="Control+Enter"')).toContain('title="Assinar (Ctrl+Enter)"');
    // O registro com data passada fica marcado, com o motivo, no cabeçalho.
    expect(h).toContain('Registrado depois');
    expect(h).toContain('Motivo: Sistema fora do ar no dia');
    expect(h).toContain('CNS 712 3456 7890 0000');
    // Fora da UBS, os procedimentos do rascunho e a consulta que entra sozinha pelo CBO de quem assina.
    expect(h).toContain('A consulta 03.01.01.007-2 entra sozinha na assinatura.');
    expect(h).toContain('03.01.10.003-9</span> <span class="text-slate-900">Procedimento inventado</span>');
    // A busca da SIGTAP pelo nome não passa do que a API aceita.
    expect(abertura(h, 'role="combobox"')).toMatch(/maxlength="100"/i);
    expect(h).toContain('>Dor lombar.</textarea>');
    expect(simulado.pedidos).toEqual(expect.arrayContaining(['/atendimento/encounters/enc-1', '/clinical/encounters/enc-1', '/patients/pac-1/timeline']));
  });

  it('na UBS, sem procedimentos (a produção vai pelo e-SUS APS); o preceptor vê o registro do acadêmico com o link para conferir e as trocas de preceptor no cabeçalho', () => {
    entrar('MEDICO', MED.id, 'UBS');
    simulado.busca = 'id=enc-1';
    const enviado = registro({ id: 'nota-a', situacao: 'AGUARDANDO_PRECEPTOR', autor: ACAD, papel: 'ACADEMICO', academico: ACAD, enviadoEm: '2026-12-10T10:40:00.000Z' });
    const PAULO = { id: 'u-paulo', nome: 'Dr. Paulo Fictício' };
    const trocasDePreceptor = [
      { em: '2026-12-10T10:15:00.000Z', por: { id: 'u-gestora', nome: 'Gestora Inventada' }, de: MED, para: PAULO, motivo: 'Correção da escala do dia' },
      { em: '2026-12-10T10:30:00.000Z', por: ACAD, de: PAULO, para: MED, motivo: 'O preceptor foi chamado para a sala de urgência' },
    ];
    simulado.respostas.set('/atendimento/encounters/enc-1', painel({ academico: ACAD, registros: [enviado], acoes: acoes({ trocarPreceptor: true }), trocasDePreceptor }));
    simulado.respostas.set(
      '/clinical/encounters/enc-1',
      conteudo({
        academicId: ACAD.id,
        notes: [nota({ id: 'nota-a', authorId: ACAD.id, authorName: ACAD.nome, role: 'ACADEMICO', academicId: ACAD.id, subjective: 'Cefaleia.', assessment: 'Cefaleia tensional', codes: ['CID10:G442'] })],
      }),
    );
    const h = html(createElement(EncounterPage));
    expect(h).not.toContain('Procedimentos realizados');
    expect(h).not.toContain('entra sozinha na assinatura');
    expect(h).toContain('Registros do acadêmico com o preceptor');
    expect(h).toContain('Cefaleia.');
    expect(h).toContain('href="/atendimentos/validacao?registro=nota-a"');
    expect(h).toContain('Conferir e validar');
    // As duas trocas de preceptor no cabeçalho, na ordem, cada uma com quando, quem, de quem para quem e o motivo.
    const marcas = h.slice(h.indexOf('aria-label="Marcas do atendimento"'));
    expect(marcas.match(/>Preceptor trocado</g)).toHaveLength(2);
    const primeira = marcas.indexOf('Em 10/12/2026, 07:15 por Gestora Inventada: de Dra. Clara Inventada para Dr. Paulo Fictício. Motivo: Correção da escala do dia');
    const segunda = marcas.indexOf('Em 10/12/2026, 07:30 por Ana Estudante: de Dr. Paulo Fictício para Dra. Clara Inventada. Motivo: O preceptor foi chamado para a sala de urgência');
    expect(primeira).toBeGreaterThan(-1);
    expect(segunda).toBeGreaterThan(primeira);
    // Quem não pode registrar (o acadêmico conduz) não vê o formulário do SOAP.
    expect(h).not.toContain('id="soap-subjective"');
  });

  it('o CID sugerido ao Encerrar, no Atestado e ao Encaminhar: o principal ou o do registro que dá o motivo, nunca o do SOAP substituído nem o do acadêmico não validado', () => {
    // Reverificação 1 (atr1): era o primeiro CID-10 de qualquer registro do atendimento.
    simulado.busca = 'id=enc-1';
    simulado.respostas.set('/atendimento/encounters/enc-1', painel({ acoes: acoes({ registrar: true, encerrar: true, evasao: true, encaminhar: true, atestado: true }) }));
    const assinada = (extra: Partial<ClinicalNote>) => nota({ status: 'ASSINADO', signedAt: '2026-12-10T11:00:00.000Z', auditHash: 'a'.repeat(64), ...extra });
    // O SOAP das 9h (resfriado, J06.9), o das 11h (pneumonia, J18.9) e o atestado.
    const notas = [
      assinada({ id: 'n-1', assessment: 'Resfriado comum', codes: ['CID10:J069'] }),
      assinada({ id: 'n-2', assessment: 'Pneumonia adquirida na comunidade', plan: 'Amoxicilina por 7 dias', codes: ['CID10:J189'] }),
      assinada({ id: 'n-3', kind: 'ATESTADO', plan: 'Atestado de 3 dia(s) de afastamento.', codes: ['CID10:J069'] }),
    ];
    simulado.respostas.set('/clinical/encounters/enc-1', conteudo({ notes: notas }));
    html(createElement(EncounterPage));
    expect(simulado.cidDoEncerrar).toBe('J189');
    // O SOAP do acadêmico enviado ao preceptor (E11.9), ainda não validado: a médica encerra sem CID sugerido.
    const doAcademico = nota({ id: 'n-4', authorId: ACAD.id, authorName: ACAD.nome, role: 'ACADEMICO', academicId: ACAD.id, assessment: 'Diabetes descompensado', codes: ['CID10:E119'] });
    simulado.respostas.set('/clinical/encounters/enc-1', conteudo({ academicId: ACAD.id, notes: [doAcademico] }));
    html(createElement(EncounterPage));
    expect(simulado.cidDoEncerrar).toBeUndefined();
    // O CID principal já gravado (o da internação) vem antes do registro.
    simulado.respostas.set('/clinical/encounters/enc-1', conteudo({ kind: 'INTERNACAO', mainCid: 'J18', notes: notas }));
    html(createElement(EncounterPage));
    expect(simulado.cidDoEncerrar).toBe('J18');
    // O Atestado e a aba Encaminhamentos (montados só ao abrir) recebem os mesmos; no Encaminhar, o do registro do motivo primeiro.
    const pagina = fonte('../src/app/(app)/atendimento/page.tsx');
    expect(pagina).toContain('const cidDoRegistro = cidParaEncaminhar(e?.notes, usuarioId);');
    expect(pagina).toContain('const cidDoEncerramento = e?.mainCid ?? cidDoRegistro;');
    expect(pagina).toContain('cid={cidDoRegistro ?? e.mainCid ?? null} resumo={resumoParaEncaminhar(e.notes, usuarioId)}');
    expect(pagina.match(/defaultCid=\{cidDoEncerramento \?\? undefined\}/g)).toHaveLength(2);
    expect(pagina).not.toContain('lastCid');
  });
});

describe('Validação (a fila do preceptor)', () => {
  it('sem a habilitação de preceptor na unidade: o aviso de quem habilita', () => {
    simulado.respostas.set('/atendimento/preceptoria/fila', { preceptorHabilitado: false, aguardando: [], devolvidos: [] } satisfies FilaPreceptoria);
    const h = html(createElement(ValidacaoPage));
    expect(h).toContain('Você não está habilitado como preceptor nesta unidade. A gestão habilita em Administração &gt; Preceptoria.');
  });

  it('no celular, a fila: os que aguardam (J e K andam), os devolvidos com o comentário e o anúncio; a aba com o número sem pedir a fila de novo', () => {
    simulado.respostas.set('/atendimento/preceptoria/fila', FILA);
    const h = html(createElement(ValidacaoPage));
    expect(h).toContain('aria-label="Registros aguardando (J e K andam na fila)"');
    expect(h).toContain('id="fila-nota-a"');
    expect(h).toContain('id="fila-nota-b"');
    expect(h).toContain('2 registros aguardando.');
    expect(h).toContain('Devolvidos, aguardando o acadêmico');
    expect(h).toContain('Comentário: Falta a conduta.');
    expect(h).toContain('Validação<span class="tabular-nums"> (2<span class="sr-only"> aguardando</span>)</span>');
    expect(abertura(h, 'href="/atendimentos/validacao"')).toContain('aria-current="page"');
    expect(simulado.pedidos.filter((p) => p === '/atendimento/preceptoria/fila')).toHaveLength(1);
    // Depois de validar ou devolver o último (ou de "Voltar à fila" no celular), a conferência some: o foco vai para o item
    // que estava aberto ou para o título "Aguardando", que recebe o foco (antes ia para o começo da página).
    expect(abertura(h, 'id="fila-aguardando"')).toContain('tabindex="-1"');
    // O foco vai depois da renderização, pela fila de depois da saída (focoDaFila): o item que saiu não o recebe.
    const pagina = fonte('../src/app/(app)/atendimentos/validacao/page.tsx');
    expect(pagina).toContain('const restantes = ids.filter((x) => x !== s.registroId);');
    expect(pagina).toContain('abrir(proximo, restantes);');
    expect(pagina).toContain('setFoco(focoDaFila(id, atual, restantes));');
    expect(pagina).not.toContain('`fila-${anterior}`');
  });

  it('a conferência pelo link (?registro=): o texto do acadêmico para editar, os procedimentos, Devolver (D) e Validar e assinar (Ctrl+Enter)', () => {
    simulado.busca = 'registro=nota-a';
    simulado.respostas.set('/atendimento/preceptoria/fila', FILA);
    simulado.respostas.set(
      '/clinical/encounters/enc-a',
      conteudo({ id: 'enc-a', notes: [nota({ id: 'nota-a', authorId: ACAD.id, academicId: ACAD.id, subjective: 'Febre desde ontem.', assessment: 'Síndrome gripal', codes: ['CID10:J11'] })] }),
    );
    const h = html(createElement(ValidacaoPage));
    expect(h).toContain('Atendimento nº 601 · acadêmico Ana Estudante');
    expect(h).toContain('>Febre desde ontem.</textarea>');
    expect(h).toContain('>Síndrome gripal</textarea>');
    expect(h).toContain('Procedimentos realizados');
    expect(h).toContain('03.01.10.003-9');
    expect(abertura(h, 'aria-keyshortcuts="D"')).toContain('title="Devolver ao acadêmico (D)"');
    expect(abertura(h, `aria-keyshortcuts="${ATALHO_SALVAR.aria}"`)).toContain('title="Validar e assinar (Ctrl+Enter)"');
    expect(h).toContain('Atalhos: J e K andam na fila, D devolve e Ctrl+Enter valida e assina.');
    // No celular, a conferência ocupa a tela, com a volta à fila.
    expect(h).toContain('Voltar à fila');
    expect(h).not.toContain('id="fila-nota-a"');
  });
});

describe('Administração: Preceptoria e CID-10', () => {
  it('as abas: Preceptoria com cadastros.profissionais; CID-10 e Instituição (o logotipo dos relatórios) com parametros.gerir', () => {
    entrar('GESTOR', 'u-gestor');
    const h = html(createElement(AdminPage));
    expect(h).toContain('>Preceptoria</button>');
    expect(h).toContain('>CID-10</button>');
    expect(h).toContain('>Instituição</button>');
    expect(h).toContain('o logotipo dos relatórios');
    simulado.sessao = { ...simulado.sessao, permissoes: ['parametros.gerir'] };
    const so = html(createElement(AdminPage));
    expect(so).not.toContain('>Preceptoria</button>');
    expect(so).toContain('>CID-10</button>');
    expect(so).toContain('>Instituição</button>');
    simulado.sessao = { ...simulado.sessao, permissoes: ['cadastros.profissionais'] };
    const prof = html(createElement(AdminPage));
    expect(prof).toContain('>Preceptoria</button>');
    expect(prof).not.toContain('>CID-10</button>');
    expect(prof).not.toContain('>Instituição</button>');
  });

  it('Preceptoria: o filtro, "Preceptor habilitado" só no papel clínico, o preceptor padrão do acadêmico entre os elegíveis e quem não atende', () => {
    const lot = (extra: Partial<LotacaoPreceptoria>): LotacaoPreceptoria => ({
      id: 'l',
      usuario: MED,
      papel: 'MEDICO',
      cbo: '225125',
      profissao: 'MEDICINA',
      ativa: true,
      preceptor: false,
      preceptorPadrao: null,
      ...extra,
    });
    simulado.respostas.set('/atendimento/preceptoria/lotacoes', [
      lot({ id: 'l1', preceptor: true }),
      lot({ id: 'l2', usuario: { id: 'u-enf', nome: 'Bruno Fictício' }, papel: 'ENFERMAGEM', cbo: '223505', profissao: 'ENFERMAGEM' }),
      lot({ id: 'l3', usuario: ACAD, papel: 'ACADEMICO', preceptorPadrao: MED }),
      lot({ id: 'l4', usuario: { id: 'u-rec', nome: 'Rita Inventada' }, papel: 'RECEPCAO', cbo: '422105', profissao: null }),
    ]);
    const h = html(createElement(PreceptoriaAdmin));
    expect(h).toContain('role="group" aria-label="Lotações"');
    expect(h).toMatch(/aria-pressed="true"[^>]*>Todas</);
    expect(h).toContain('aria-label="Lotações da unidade"');
    expect(h.match(/Preceptor habilitado/g)).toHaveLength(2);
    // Cada controle diz de quem é (a lista repete o mesmo rótulo).
    expect(h).toContain('Preceptor habilitado<span class="sr-only">: Bruno Fictício</span>');
    expect(h).toContain('aria-label="Preceptor padrão de Ana Estudante"');
    expect(h.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(1);
    expect(h).toContain('Preceptor padrão');
    expect(h).toContain('Sugerido quando o acadêmico assume um atendimento');
    expect(h).toMatch(/<option value="u-med" selected="">Dra\. Clara Inventada<\/option>/);
    // A enfermeira não habilitada não é elegível para o acadêmico de medicina.
    expect(opcoes(h)).toEqual(['Nenhum', 'Dra. Clara Inventada']);
    expect(h).toContain('Não atende (sem preceptoria)');
  });

  it('CID-10: sem a tabela, o aviso; carregada, as contagens, quem carregou, o arquivo e o sha256; o campo do arquivo com a dica ligada', () => {
    simulado.respostas.set('/atendimento/cid/situacao', { carregada: false, categorias: 0, subcategorias: 0, carregadaEm: null, carregadaPor: null, arquivo: null, sha256: null } satisfies SituacaoTabelaCid);
    const vazio = html(createElement(TabelaCidAdmin));
    expect(vazio).toContain('Tabela CID-10 não carregada');
    const campo = abertura(vazio, 'type="file"');
    expect(campo).toContain('accept=".zip,application/zip"');
    expect(campo).toContain('aria-required="true"');
    const dica = /aria-describedby="([^"]+)"/.exec(campo)?.[1];
    expect(dica).toMatch(/-arquivo-dica$/);
    expect(vazio).toContain(`id="${dica}" class="text-xs text-slate-500">Até 10 MB</p>`);
    simulado.respostas.set('/atendimento/cid/situacao', {
      carregada: true,
      categorias: 1234,
      subcategorias: 5678,
      carregadaEm: '2026-12-01T13:00:00.000Z',
      carregadaPor: { id: 'u-gestor', nome: 'Gil Inventado' },
      arquivo: 'CID10CSV.ZIP',
      sha256: 'f'.repeat(64),
    } satisfies SituacaoTabelaCid);
    const cheia = html(createElement(TabelaCidAdmin));
    expect(cheia).not.toContain('Tabela CID-10 não carregada');
    expect(cheia).toContain('1.234');
    expect(cheia).toContain('5.678');
    expect(cheia).toContain('por Gil Inventado');
    expect(cheia).toContain('CID10CSV.ZIP');
    expect(cheia).toContain('f'.repeat(64));
  });
});

describe('diálogos do atendimento', () => {
  it('documentos: as vias da receita, o que fica fora dela, o motivo do indisponível, o PDF assinado, o acompanhante e as impressões já feitas', () => {
    simulado.respostas.set('/atendimento/encounters/enc-1/documentos', {
      disponiveis: [
        { tipo: 'RECEITA', rotulo: 'Receita', referenciaId: 'rx-1', descricao: 'Prescrição de hoje', disponivel: true, motivo: null, vias: 2, itensFora: ['Item de notificação de receita (inventado)'] },
        { tipo: 'PEDIDO_EXAME', rotulo: 'Pedido de exames', referenciaId: null, descricao: '', disponivel: false, motivo: 'Nenhum exame pedido neste atendimento' },
        { tipo: 'ATESTADO', rotulo: 'Atestado', referenciaId: 'nota-at', descricao: '3 dias', disponivel: true, motivo: null, assinaturaDigitalId: 'sd-1' },
        { tipo: 'COMPROVANTE', rotulo: 'Comprovante de comparecimento', referenciaId: null, descricao: '', disponivel: true, motivo: null },
      ],
      impressos: [{ tipo: 'RECEITA', referenciaId: 'rx-1', em: '2026-12-10T11:00:00.000Z', por: MED, sha256: 'abcdef0123456789'.repeat(4) }],
    } satisfies DocumentosDoAtendimento);
    const h = html(createElement(DocumentosDialog, { atendimentoId: 'enc-1', codigo: 4321, onFechar: () => {} }));
    expect(h).toContain('aria-label="Documentos para imprimir"');
    expect(h).toContain('· 2 vias');
    expect(h).toContain('Fora deste PDF');
    expect(h).toContain('Item de notificação de receita (inventado)');
    expect(h).toContain('Não disponível: Nenhum exame pedido neste atendimento');
    expect(abertura(h, 'aria-label="Imprimir Pedido de exames"')).toContain('disabled=""');
    expect(abertura(h, 'aria-label="Imprimir Receita"')).not.toContain('disabled=""');
    expect(h).toContain('aria-label="PDF assinado: Atestado"');
    expect(h).toContain('Acompanhante (opcional)');
    expect(h).toContain('Impressões já feitas');
    expect(h).toContain('abcdef012345…');
  });

  it('desfazer a chegada: a confirmação com o que vai acontecer e o motivo obrigatório; cancelar sem agendamento', () => {
    const p = painel({ agendamento: AGENDAMENTO, registros: [registro({ id: 'nota-m' })], acoes: acoes({ cancelar: true, desfazerChegada: true }) });
    const h = html(createElement(CancelarAtendimentoDialog, { painel: p, modo: 'desfazer', usuarioId: MED.id, examesPendentes: 2, temClassificacao: true, onFechar: () => {}, onFeito: () => {} }));
    expect(h).toContain('aria-label="Desfazer a chegada"');
    for (const c of [
      '1 rascunho seu será descartado',
      '2 pedidos de exame serão cancelados',
      'A classificação de risco fica registrada (o ato aconteceu)',
      'O agendamento nº 55 volta para Agendado',
      'A chegada pode ser registrada de novo',
    ])
      expect(h).toContain(c);
    expect(h).toContain('Motivo de desfazer a chegada');
    expect(h).toContain('Campos com');
    expect(abertura(h, `aria-keyshortcuts="${ATALHO_SALVAR.aria}"`)).toContain('title="Desfazer a chegada (Ctrl+Enter)"');
    const cancelar = html(createElement(CancelarAtendimentoDialog, { painel: painel(), modo: 'cancelar', usuarioId: MED.id, examesPendentes: 0, temClassificacao: false, onFechar: () => {}, onFeito: () => {} }));
    expect(cancelar).toContain('aria-label="Cancelar o atendimento"');
    expect(cancelar).toContain('O atendimento fica cancelado e sai dos abertos');
    expect(cancelar).not.toContain('A chegada pode ser registrada de novo');
    expect(cancelar).toContain('Motivo do cancelamento');
  });

  it('assumir como acadêmico: o sugerido marcado e primeiro; sem preceptor habilitado, o aviso e o botão desligado', () => {
    entrar('ACADEMICO', ACAD.id);
    const opcao = (extra: Partial<PreceptorOpcao>): PreceptorOpcao => ({ id: MED.id, nome: MED.nome, cbo: '225125', profissao: 'MEDICINA', conselho: 'CRM 0000-TO', daAgenda: false, padrao: false, ...extra });
    simulado.respostas.set('/atendimento/preceptores', {
      elegiveis: [opcao({ id: 'u-med2', nome: 'Dr. Paulo Fictício', padrao: true }), opcao({ daAgenda: true })],
      sugerido: MED.id,
    } satisfies OpcoesDePreceptor);
    const p = painel({ situacao: 'ABERTO', exibida: 'ABERTO', responsavel: null, acoes: acoes({ assumirComoAcademico: true }) });
    const h = html(createElement(AssumirComoAcademicoDialog, { painel: p, onFechar: () => {}, onFeito: () => {} }));
    expect(simulado.pedidos).toEqual(['/atendimento/preceptores?atendimentoId=enc-1']);
    expect(h.indexOf('Dra. Clara Inventada')).toBeLessThan(h.indexOf('Dr. Paulo Fictício'));
    expect(abertura(h, 'value="u-med"')).toContain('checked=""');
    expect(abertura(h, 'value="u-med2"')).not.toContain('checked=""');
    expect(h).toContain('CRM 0000-TO · CBO 225125 · sugerido, profissional da agenda');
    expect(h).toContain('Campos com');
    simulado.respostas.set('/atendimento/preceptores', { elegiveis: [], sugerido: null } satisfies OpcoesDePreceptor);
    const sem = html(createElement(AssumirComoAcademicoDialog, { painel: p, onFechar: () => {}, onFeito: () => {} }));
    expect(sem).toContain('Nenhum preceptor disponível');
    expect(sem).toContain('Não há preceptor habilitado da sua profissão nesta unidade. A gestão habilita em Administração &gt; Preceptoria.');
    expect(abertura(sem, 'title="Assumir o atendimento (Ctrl+Enter)"')).toContain('disabled=""');
    expect(sem).not.toContain('Campos com');
  });

  it('trocar o preceptor: o motivo diz que fica no histórico do atendimento, com quem trocou e quando', () => {
    entrar('ACADEMICO', ACAD.id);
    const opcao: PreceptorOpcao = { id: 'u-med2', nome: 'Dr. Paulo Fictício', cbo: '225125', profissao: 'MEDICINA', conselho: 'CRM 0000-TO', daAgenda: false, padrao: false };
    simulado.respostas.set('/atendimento/preceptores', { elegiveis: [opcao], sugerido: null } satisfies OpcoesDePreceptor);
    const h = html(createElement(TrocarPreceptorDialog, { painel: painel({ academico: ACAD, acoes: acoes({ trocarPreceptor: true }) }), onFechar: () => {}, onFeito: () => {} }));
    expect(h).toContain('aria-label="Trocar o preceptor"');
    expect(h).toContain('Motivo da troca');
    expect(h).toContain('Fica no histórico do atendimento, com quem trocou e quando.');
  });

  it('registrar atendimento de outro dia: de 7 dias atrás a ontem, a busca da pessoa, o tipo pela ocupação e o motivo', () => {
    const h = html(createElement(DataPassadaDialog, { hoje: '2026-12-10', cbo: '225125', onFechar: () => {}, onCriado: () => {} }));
    expect(h).toContain('aria-label="Registrar atendimento de outro dia"');
    const data = abertura(h, 'id="dp-data"');
    expect(data).toContain('min="2026-12-03"');
    expect(data).toContain('max="2026-12-09"');
    expect(h).toContain('De 03/12/2026 a 09/12/2026');
    expect(h).toContain('Buscar a pessoa atendida');
    expect(h).toContain('role="group" aria-labelledby="dp-pessoa-rotulo"');
    expect(h).toContain('<span class="sr-only"> (obrigatório)</span>');
    expect(opcoes(h)).toEqual(['Ambulatorial', 'Domiciliar']);
    expect(h).toContain('Motivo do registro depois');
    expect(h).toContain('Ex.: sistema fora do ar no dia');
    // Os agendamentos do dia só depois de escolher a pessoa.
    expect(simulado.pedidos.filter((p) => p.startsWith('/atendimento/data-passada'))).toEqual([]);
  });

  it('encerrar: a enfermagem dá alta, encaminhamento e evasão (com a dica); o médico tem a internação, e a evasão só quando vale', () => {
    const fechar = (desfechos: ReturnType<typeof desfechosDoEncerramento>) => html(createElement(CloseEncounterDialog, { encounterId: 'enc-1', open: true, onOpenChange: () => {}, onClosed: () => {}, desfechos }));
    const enf = fechar(desfechosDoEncerramento({ papel: 'ENFERMAGEM', permissoes: ROLE_PERMISSIONS.ENFERMAGEM }, true));
    expect(opcoes(enf)).toEqual(['Alta', 'Encaminhamento', 'Evasão']);
    expect(enf).toContain('Internação, transferência e óbito são do médico ou da equipe multiprofissional');
    const med = fechar(desfechosDoEncerramento({ papel: 'MEDICO', permissoes: ROLE_PERMISSIONS.MEDICO }, false));
    expect(opcoes(med)).toContain('Internação (aciona o NIR)');
    expect(opcoes(med)).not.toContain('Evasão');
    expect(med).not.toContain('Internação, transferência e óbito são');
    expect(med).toContain('CID principal (opcional)');
    // O CID principal é do médico e da equipe multiprofissional: a enfermagem, o acadêmico e quem fecha o dia não o veem.
    const semCid = (papel: Role) =>
      html(
        createElement(CloseEncounterDialog, {
          encounterId: 'enc-1',
          open: true,
          onOpenChange: () => {},
          onClosed: () => {},
          desfechos: desfechosDoEncerramento({ papel, permissoes: ROLE_PERMISSIONS[papel] }),
          defaultCid: 'J18.9',
          cidPrincipal: podeInformarCidPrincipal({ papel, permissoes: ROLE_PERMISSIONS[papel] }),
        }),
      );
    for (const papel of ['ENFERMAGEM', 'ACADEMICO', 'RECEPCAO', 'GESTOR'] as const) {
      const h = semCid(papel);
      expect(h, papel).not.toContain('CID principal');
      expect(h, papel).not.toContain('id="close-cid"');
    }
    expect(semCid('MULTIPROFISSIONAL')).toContain('id="close-cid"');
    expect(fonte('../src/app/(app)/atendimento/page.tsx')).toContain('cidPrincipal={podeInformarCidPrincipal(sessao)}');
  });

  it('atestado e pedido de exame: os dias de 1 a 365 e o código SIGTAP de 10 dígitos, com a mensagem no campo', () => {
    expect(erroDosDias('')).toBe('Informe os dias de afastamento');
    expect(erroDosDias('2,5')).toBe('Só números (de 1 a 365)');
    expect(erroDosDias('0')).toBe('Ao menos 1 dia');
    expect(erroDosDias('366')).toBe('Até 365 dias');
    expect(erroDosDias('3')).toBeNull();
    expect(errosDoExame('H', '')).toEqual({ nome: 'Informe o exame (ao menos 2 letras)', sigtap: 'Informe o código SIGTAP (ou escolha o exame na busca)' });
    expect(errosDoExame('Hemograma', '02.02.02.038')).toEqual({ sigtap: 'O código SIGTAP tem 10 dígitos (02.02.02.038-0)' });
    expect(errosDoExame('Hemograma', '02.02.02.038-0')).toEqual({});
  });
});

describe('menu por módulo', () => {
  const caminhos = (papel: Role, modulos: readonly Modulo[] = MODULOS_FASE_1) => itensDoMenu({ permissions: [...ROLE_PERMISSIONS[papel]], modulos: [...modulos] }).map((n) => n.href);

  it('o acadêmico: Início, Atendimentos, Validar documento e Minha conta (os POPs ficam fora da Fase 1)', () => {
    expect(caminhos('ACADEMICO')).toEqual(['/inicio', '/atendimentos', '/validar', '/configuracoes']);
  });

  it('a Validação é aba de Atendimentos, no mesmo módulo; quem evolui vê Atendimentos; a recepção e a gestão, Gerar atendimentos', () => {
    expect(NAV.filter((n) => n.href.startsWith('/atendimento')).map((n) => n.href)).toEqual(['/atendimentos', '/atendimentos/gerar']);
    expect(moduloDoMenu('/atendimentos')).toBe('atendimento');
    expect(moduloDoMenu('/atendimentos/validacao')).toBe('atendimento');
    expect(moduloDoMenu('/atendimentos/gerar')).toBe('atendimento');
    for (const papel of ['MEDICO', 'ENFERMAGEM', 'MULTIPROFISSIONAL'] as const) {
      expect(caminhos(papel)).toContain('/atendimentos');
      expect(caminhos(papel)).not.toContain('/atendimentos/gerar');
    }
    for (const papel of ['RECEPCAO', 'GESTOR'] as const) {
      expect(caminhos(papel)).not.toContain('/atendimentos');
      expect(caminhos(papel)).toContain('/atendimentos/gerar');
    }
    // Com o módulo desligado na instituição, sai do menu (e a Validação, que é aba dele, junto).
    expect(
      caminhos(
        'MEDICO',
        MODULOS_FASE_1.filter((m) => m !== 'atendimento'),
      ),
    ).not.toContain('/atendimentos');
  });

  it('Minha conta: o acadêmico não vê o certificado digital (a API o recusa a ele)', () => {
    expect(fonte('../src/app/(app)/configuracoes/page.tsx')).toMatch(/me\.context\.role !== 'ACADEMICO' && <CertificateCard \/>/);
  });
});
