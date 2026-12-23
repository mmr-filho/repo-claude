import {
  RECUSAS_CANCELAMENTO,
  ROLE_PERMISSIONS,
  type AcoesDoAtendimento,
  type CriticaDoProcedimento,
  type ItemSigtap,
  type LotacaoPreceptoria,
  type PainelAtendimento,
  type PreceptorOpcao,
  type RegistroResumo,
} from '@omnisaude/shared';
import { describe, expect, it } from 'vitest';
import * as r from '../src/components/atendimento/regras';

/*
 * Fase 1, entrega 3 (Atendimento), etapa TELAS-ATENDIMENTO: as regras puras das telas /atendimento, /atendimentos e
 * /atendimentos/validacao e das abas Preceptoria e CID-10 da Administração, com dados inventados. A consulta da lista e os
 * filtros rápidos, os rótulos e as marcas, o que o acadêmico vê, os desfechos de quem encerra, o que o cancelamento faz,
 * os procedimentos com a crítica, os documentos, o registro com data passada, o preceptor, a validação e os atalhos.
 */

const HOJE = '2026-12-10';
const FUSO = 'America/Sao_Paulo';
const EU = 'u-eu';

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

function registro(extra: Partial<RegistroResumo> = {}): RegistroResumo {
  return {
    id: 'n1',
    tipo: 'SOAP',
    situacao: 'RASCUNHO',
    autor: { id: EU, nome: 'Dra. Clara Inventada' },
    papel: 'MEDICO',
    cbo: '225125',
    academico: null,
    criadoEm: '2026-12-10T10:00:00.000Z',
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

const AGENDAMENTO = {
  id: 'ag-1',
  codigo: 55,
  data: HOJE,
  inicio: '2026-12-10T10:00:00.000Z',
  rotulo: '07:00',
  agenda: { id: 'a1', codigo: 3, nome: 'Clínica médica - Dra. Clara Inventada' },
  profissional: { id: EU, nome: 'Dra. Clara Inventada', ativo: true },
  tipo: { codigo: 'PRIMEIRA', rotulo: 'Primeira consulta' },
  situacao: 'CHEGOU',
  canal: 'RECEPCAO',
} as unknown as NonNullable<PainelAtendimento['agendamento']>;

function painel(extra: Partial<PainelAtendimento> = {}): PainelAtendimento {
  return {
    id: 'enc-1',
    codigo: 4321,
    tipo: 'AMBULATORIAL',
    situacao: 'EM_ATENDIMENTO',
    exibida: 'EM_ATENDIMENTO',
    inicio: '2026-12-10T10:05:00.000Z',
    paciente: { id: 'pac-1', nome: 'Joana Fictícia', cns: null, nascimento: '1980-05-01', idade: 46, sexo: 'F', falecidoEm: null, codigoLegado: null, prontuario: null },
    unidade: { id: 'un-1', cnes: '9000001', nome: 'Policlínica Inventada', externa: false },
    registradoEm: '2026-12-10T10:05:00.000Z',
    encerradoEm: null,
    encerradoPor: null,
    desfecho: null,
    realizadoEm: null,
    responsavel: { id: EU, nome: 'Dra. Clara Inventada' },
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

const parametros = (caminho: string | null) => Object.fromEntries(new URL(caminho!, 'http://x').searchParams);

describe('lista de atendimentos: filtros rápidos, consulta e anúncio', () => {
  const porSituacao = { ABERTO: 2, TRIADO: 3, EM_ATENDIMENTO: 1, AGUARDANDO_PRECEPTOR: 4, REALIZADO: 5, ENCERRADO_SEM_REGISTRO: 0, CANCELADO: 1, EVADIU: 2 };

  it('os filtros rápidos na ordem da tela, com a contagem da API ("Aguardando" junta o aberto e o classificado)', () => {
    expect(r.ORDEM_DOS_FILTROS).toEqual(['TODOS', 'AGUARDANDO', 'EM_ATENDIMENTO', 'AGUARDANDO_PRECEPTOR', 'REALIZADO', 'ENCERRADO_SEM_REGISTRO', 'CANCELADO', 'EVADIU']);
    expect(r.ORDEM_DOS_FILTROS.map((f) => r.FILTROS_RAPIDOS[f].rotulo)).toEqual(['Todos', 'Aguardando', 'Em atendimento', 'Aguardando o preceptor', 'Realizados', 'Encerrados sem registro', 'Cancelados', 'Evasão']);
    expect(r.contagemDoFiltro('TODOS', porSituacao)).toBe(18);
    expect(r.contagemDoFiltro('AGUARDANDO', porSituacao)).toBe(5);
    expect(r.contagemDoFiltro('ENCERRADO_SEM_REGISTRO', porSituacao)).toBe(0);
    expect(r.contagemDoFiltro('REALIZADO', {})).toBe(0);
    expect(r.contagemDoFiltro('TODOS', null)).toBeNull();
  });

  it('o dia: obrigatório, válido e não futuro', () => {
    expect(r.erroDaData('', HOJE)).toBe('Informe a data (dd/mm/aaaa)');
    expect(r.erroDaData('2026-02-30', HOJE)).toBe('Informe a data (dd/mm/aaaa)');
    expect(r.erroDaData('2026-12-11', HOJE)).toBe('O dia ainda não chegou');
    expect(r.erroDaData(HOJE, HOJE)).toBeNull();
    expect(r.erroDaData('2026-11-30', HOJE)).toBeNull();
  });

  it('a consulta: o dia, os abertos de antes, a situação, "Meus" (o acadêmico, os que conduz), a busca e a página', () => {
    const f = r.filtroInicial(HOJE);
    expect(f).toEqual({ data: HOJE, anteriores: false, rapido: 'TODOS', meus: false, texto: '', pagina: 1 });
    expect(r.consultaDaLista(f, { usuarioId: EU, academico: false }, HOJE)).toBe(`/atendimento/lista?data=${HOJE}`);
    const cheio = { ...f, anteriores: true, rapido: 'AGUARDANDO' as const, meus: true, texto: '  Joana ', pagina: 3 };
    expect(parametros(r.consultaDaLista(cheio, { usuarioId: EU, academico: false }, HOJE))).toEqual({ data: HOJE, abertos: 'true', situacao: 'ABERTO,TRIADO', responsavelId: EU, texto: 'Joana', pagina: '3' });
    expect(parametros(r.consultaDaLista({ ...f, meus: true }, { usuarioId: 'u-acad', academico: true }, HOJE))).toEqual({ data: HOJE, academicoId: 'u-acad' });
    expect(r.consultaDaLista({ ...f, data: '2026-12-11' }, { usuarioId: EU, academico: false }, HOJE)).toBeNull();
    expect(r.consultaDaLista({ ...f, data: '' }, { usuarioId: EU, academico: false }, HOJE)).toBeNull();
  });

  it('o anúncio depois da busca e as páginas', () => {
    expect(r.anuncioDaLista(0, 1, 1)).toBe('Nenhum atendimento.');
    expect(r.anuncioDaLista(1, 1, 1)).toBe('1 atendimento.');
    expect(r.anuncioDaLista(120, 2, 3)).toBe('120 atendimentos. Página 2 de 3.');
    expect(r.totalDePaginas(0, 50)).toBe(1);
    expect(r.totalDePaginas(101, 50)).toBe(3);
    expect(r.totalDePaginas(10, 0)).toBe(10);
  });

  it('a linha: a cor da classificação (só as do protocolo) e Assumir ou Abrir', () => {
    expect(r.corDaClassificacao('VERMELHO')).toBe('VERMELHO');
    expect(r.corDaClassificacao('AZUL')).toBe('AZUL');
    expect(r.corDaClassificacao('ROXO')).toBeNull();
    expect(r.corDaClassificacao(null)).toBeNull();
    expect(r.acaoDaLinha({ acoes: { assumir: true } })).toBe('ASSUMIR');
    expect(r.acaoDaLinha({ acoes: { assumir: false } })).toBe('ABRIR');
  });
});

describe('rótulos e marcas', () => {
  it('a hora no fuso da instituição', () => {
    expect(r.horaNoFuso('2026-12-10T10:30:00.000Z', FUSO)).toBe('07:30');
    expect(r.horaNoFuso('2026-12-10T02:05:00.000Z', FUSO)).toBe('23:05');
    expect(r.horaNoFuso(null, FUSO)).toBe('—');
    expect(r.horaNoFuso('ontem', FUSO)).toBe('—');
  });

  it('o agendamento sem repetir o profissional que já está no nome da agenda', () => {
    expect(r.rotuloDoAgendamento(AGENDAMENTO)).toBe('07:00 · Clínica médica - Dra. Clara Inventada');
    expect(r.rotuloDoAgendamento({ ...AGENDAMENTO, agenda: { ...AGENDAMENTO.agenda, nome: 'Clínica médica' } })).toBe('07:00 · Clínica médica · Dra. Clara Inventada');
    expect(r.rotuloDoAgendamento(null)).toBeNull();
  });

  it('quem conduz: o responsável, ou o acadêmico com o preceptor', () => {
    expect(r.linhaDoResponsavel({ responsavel: { nome: 'Dra. Clara Inventada' }, academico: null })).toBe('Responsável: Dra. Clara Inventada');
    expect(r.linhaDoResponsavel({ responsavel: null, academico: null })).toBe('Sem responsável ainda');
    expect(r.linhaDoResponsavel({ responsavel: { nome: 'Dr. Paulo Fictício' }, academico: { nome: 'Ana Estudante' } })).toBe('Acadêmico: Ana Estudante · Preceptor: Dr. Paulo Fictício');
    expect(r.linhaDoResponsavel({ responsavel: null, academico: { nome: 'Ana Estudante' } })).toBe('Acadêmico: Ana Estudante · Preceptor: a escolher');
    expect(r.rotuloDoTipo('DOMICILIAR')).toBe('Domiciliar');
  });

  it('as marcas do painel: registrado depois (o motivo, quem e quando), importado e a chegada desfeita', () => {
    const quando = (v: string) => `[${v.slice(0, 10)}]`;
    const m = r.marcasDoPainel(
      painel({
        dataPassada: { motivo: 'Sistema fora do ar no dia', registradoPor: { id: EU, nome: 'Dra. Clara Inventada' } },
        registradoEm: '2026-12-12T13:00:00.000Z',
        legado: { sistema: 'Sistema anterior', codigo: 'AT-77' },
        chegadaDesfeitaDe: { id: 'ag-9', codigo: 91 },
      }),
      quando,
    );
    expect(m.map((x) => x.rotulo)).toEqual(['Registrado depois', 'Importado do sistema anterior', 'Chegada desfeita']);
    expect(m[0]!.dica).toBe('Registrado em [2026-12-12] por Dra. Clara Inventada. Motivo: Sistema fora do ar no dia');
    expect(m[1]!.dica).toBe('Sistema anterior, código AT-77');
    expect(m[2]!.dica).toBe('Do agendamento nº 91');
    expect(r.marcasDoPainel(painel(), quando)).toEqual([]);
  });

  it('as trocas de preceptor: uma marca "Preceptor trocado" por troca, na ordem e depois das outras, com quando, quem, de quem para quem e o motivo', () => {
    const quando = (v: string) => `[${v.slice(0, 16)}]`;
    const m = r.marcasDoPainel(
      painel({
        legado: { sistema: 'Sistema anterior', codigo: 'AT-77' },
        trocasDePreceptor: [
          {
            em: '2026-12-12T13:15:00.000Z',
            por: { id: 'u-acad', nome: 'Ana Estudante' },
            de: { id: EU, nome: 'Dra. Clara Inventada' },
            para: { id: 'u-paulo', nome: 'Dr. Paulo Fictício' },
            motivo: 'A preceptora foi chamada para a sala de urgência',
          },
          { em: '2026-12-12T15:40:00.000Z', por: { id: 'u-gestora', nome: 'Gestora Inventada' }, de: null, para: { id: EU, nome: 'Dra. Clara Inventada' }, motivo: 'Volta da preceptora' },
        ],
      }),
      quando,
    );
    expect(m.map((x) => [x.rotulo, x.tom])).toEqual([
      ['Importado do sistema anterior', 'slate'],
      ['Preceptor trocado', 'slate'],
      ['Preceptor trocado', 'slate'],
    ]);
    expect(m[1]!.dica).toBe('Em [2026-12-12T13:15] por Ana Estudante: de Dra. Clara Inventada para Dr. Paulo Fictício. Motivo: A preceptora foi chamada para a sala de urgência');
    // Sem o preceptor de antes: "de sem preceptor".
    expect(m[2]!.dica).toBe('Em [2026-12-12T15:40] por Gestora Inventada: de sem preceptor para Dra. Clara Inventada. Motivo: Volta da preceptora');
    // Quem trocou sem nome (usuário não achado): a dica sai sem o "por".
    const semNome = r.marcasDoPainel(painel({ trocasDePreceptor: [{ em: '2026-12-12T13:15:00.000Z', por: { id: 'u-x', nome: '' }, de: null, para: null, motivo: 'Troca' }] }), quando);
    expect(semNome.map((x) => x.dica)).toEqual(['Em [2026-12-12T13:15]: de sem preceptor para sem preceptor. Motivo: Troca']);
    // O painel da API anterior (sem o campo, durante a troca de versão) não quebra a tela.
    expect(r.marcasDoPainel({ ...painel(), trocasDePreceptor: undefined as never }, quando)).toEqual([]);
  });

  it('as marcas da linha: registrado depois e aberto de um dia anterior', () => {
    const m = r.marcasDaLinha({ registradoDepois: true, abertoDesde: '2026-12-08' }, (v) => v.split('-').reverse().join('/'));
    expect(m.map((x) => x.rotulo)).toEqual(['Registrado depois', 'Aberto desde 08/12/2026']);
    expect(m[1]!.tom).toBe('red');
    expect(r.marcasDaLinha({ registradoDepois: false, abertoDesde: null }, String)).toEqual([]);
  });

  it('o CID para mostrar, do guardado (com ou sem o sistema) ao código com ponto', () => {
    expect(r.cidParaExibir('J189')).toBe('J18.9');
    expect(r.cidParaExibir('CID10:J189')).toBe('J18.9');
    expect(r.cidParaExibir('J18')).toBe('J18');
    expect(r.cidParaExibir(null)).toBe('');
  });
});

describe('o que cada um vê no atendimento', () => {
  it('o conteúdo clínico: o profissional sempre; o acadêmico só no que conduz', () => {
    const medico = { papel: 'MEDICO' as const, usuarioId: EU };
    const academico = { papel: 'ACADEMICO' as const, usuarioId: 'u-acad' };
    expect(r.lerConteudoClinico(painel(), medico)).toBe(true);
    expect(r.lerConteudoClinico(painel({ academico: null }), academico)).toBe(false);
    expect(r.lerConteudoClinico(painel({ academico: { id: 'u-acad', nome: 'Ana Estudante' } }), academico)).toBe(true);
    expect(r.lerConteudoClinico(painel({ academico: { id: 'u-outro', nome: 'Outro Estudante' } }), academico)).toBe(false);
    expect(r.lerConteudoClinico(null, medico)).toBe(false);
  });

  it('as abas: o acadêmico só tem a Evolução', () => {
    expect(r.abasDoAtendimento({ papel: 'ACADEMICO' })).toEqual(['evolucao']);
    expect(r.abasDoAtendimento({ papel: 'ENFERMAGEM' })).toEqual(['evolucao', 'prescricao', 'exames', 'encaminhamentos']);
    expect(r.ABAS_DO_ATENDIMENTO.map((a) => a.rotulo)).toEqual(['Evolução (SOAP)', 'Prescrição', 'Exames', 'Encaminhamentos']);
  });

  it('os desfechos de quem encerra: o médico, todos; a enfermagem e o acadêmico, alta e encaminhamento (a evasão quando vale)', () => {
    const medico = { papel: 'MEDICO' as const, permissoes: ROLE_PERMISSIONS.MEDICO };
    const enfermagem = { papel: 'ENFERMAGEM' as const, permissoes: ROLE_PERMISSIONS.ENFERMAGEM };
    const academico = { papel: 'ACADEMICO' as const, permissoes: ROLE_PERMISSIONS.ACADEMICO };
    expect(r.desfechosDoEncerramento(medico)).toEqual(['ALTA', 'INTERNACAO', 'ENCAMINHAMENTO', 'TRANSFERENCIA', 'OBITO']);
    expect(r.desfechosDoEncerramento(medico, true)).toEqual(['ALTA', 'INTERNACAO', 'ENCAMINHAMENTO', 'TRANSFERENCIA', 'OBITO', 'EVASAO']);
    expect(r.desfechosDoEncerramento(enfermagem)).toEqual(['ALTA', 'ENCAMINHAMENTO']);
    expect(r.desfechosDoEncerramento(enfermagem, true)).toEqual(['ALTA', 'ENCAMINHAMENTO', 'EVASAO']);
    expect(r.desfechosDoEncerramento(academico)).toEqual(['ALTA', 'ENCAMINHAMENTO']);
    expect(r.rotuloDoDesfecho('INTERNACAO')).toBe('Internação (aciona o NIR)');
    expect(r.rotuloDoDesfecho('ALTA')).toBe('Alta');
  });
});

describe('cancelar o atendimento e desfazer a chegada', () => {
  const comRascunhos = painel({
    registros: [
      registro({ id: 'n1' }),
      registro({ id: 'n2' }),
      registro({ id: 'n3', autor: { id: 'u-outro', nome: 'Enf. Rita Fictícia' }, papel: 'ENFERMAGEM' }),
      registro({ id: 'n4', situacao: 'ASSINADO', autor: { id: 'u-outro2', nome: 'Dr. Beto Inventado' } }),
    ],
    acoes: acoes({ motivos: { cancelar: RECUSAS_CANCELAMENTO.RASCUNHO_DE_OUTRO } }),
    agendamento: AGENDAMENTO,
  });

  it('o motivo de não poder, com o nome de quem tem o rascunho', () => {
    expect(r.rascunhosMeus(comRascunhos, EU)).toBe(2);
    expect(r.motivoDoCancelamento(comRascunhos, EU)).toBe(`${RECUSAS_CANCELAMENTO.RASCUNHO_DE_OUTRO} (rascunho de Enf. Rita Fictícia)`);
    expect(r.motivoDoCancelamento(painel({ acoes: acoes({ motivos: { cancelar: RECUSAS_CANCELAMENTO.PRAZO } }) }), EU)).toBe(RECUSAS_CANCELAMENTO.PRAZO);
    expect(r.motivoDoCancelamento(painel(), EU)).toBeNull();
  });

  it('o que vai acontecer: os rascunhos de quem cancela, os exames só pedidos, a classificação e o agendamento', () => {
    expect(r.consequenciasDoCancelamento({ painel: comRascunhos, usuarioId: EU, examesPendentes: 1, temClassificacao: true, modo: 'desfazer' })).toEqual([
      '2 rascunhos seus serão descartados',
      '1 pedido de exame será cancelado',
      'A classificação de risco fica registrada (o ato aconteceu)',
      'O agendamento nº 55 volta para Agendado (ou Confirmado, se a presença tinha sido confirmada), com a mesma vaga',
      'A chegada pode ser registrada de novo',
    ]);
    expect(r.consequenciasDoCancelamento({ painel: painel({ registros: [registro()] }), usuarioId: EU, examesPendentes: 3, temClassificacao: false, modo: 'cancelar' })).toEqual([
      '1 rascunho seu será descartado',
      '3 pedidos de exame serão cancelados',
      'O atendimento fica cancelado e sai dos abertos',
    ]);
  });

  it('a mensagem depois: cancelado, chegada desfeita, ou só a ligação desfeita', () => {
    const base = { atendimentoMantido: false, rascunhosDescartados: 0, examesCancelados: 0 };
    expect(r.mensagemDoCancelamento(base, 'cancelar')).toBe('Atendimento cancelado.');
    expect(r.mensagemDoCancelamento({ ...base, rascunhosDescartados: 2, examesCancelados: 1 }, 'desfazer')).toBe(
      'Chegada desfeita e atendimento cancelado. 2 rascunho(s) descartado(s); 1 pedido(s) de exame cancelado(s).',
    );
    expect(r.mensagemDoCancelamento({ ...base, atendimentoMantido: true }, 'desfazer')).toBe('Chegada desfeita. O atendimento já existia antes da chegada e continua aberto.');
  });
});

describe('registros do acadêmico', () => {
  const doAcademico = registro({ id: 'n7', situacao: 'AGUARDANDO_PRECEPTOR', autor: { id: 'u-acad', nome: 'Ana Estudante' }, papel: 'ACADEMICO', academico: { id: 'u-acad', nome: 'Ana Estudante' } });

  it('o registro do painel pelo id, a autoria e os que estão com o preceptor', () => {
    const p = painel({ registros: [registro(), doAcademico, registro({ id: 'n8', situacao: 'DEVOLVIDO', autor: { id: 'u-acad', nome: 'Ana Estudante' } })] });
    expect(r.registroDoPainel(p, 'n7')?.situacao).toBe('AGUARDANDO_PRECEPTOR');
    expect(r.registroDoPainel(p, 'nada')).toBeNull();
    expect(r.registroDoPainel(null, 'n7')).toBeNull();
    expect(r.autoriaDoRegistro(doAcademico)).toBe('Registrado por Ana Estudante');
    expect(r.autoriaDoRegistro({ ...doAcademico, validadoPor: { id: EU, nome: 'Dra. Clara Inventada' } })).toBe('Registrado por Ana Estudante; validado por Dra. Clara Inventada');
    expect(r.autoriaDoRegistro(registro())).toBeNull();
    expect(r.registrosComPreceptor(p, EU).map((x) => x.id)).toEqual(['n7', 'n8']);
  });

  it('o que falta para assinar (e enviar ou validar): a avaliação e um código', () => {
    expect(r.faltaParaAssinar({ assessment: ' ', codes: [] })).toBe('Preencha a avaliação');
    expect(r.faltaParaAssinar({ assessment: 'Pneumonia', codes: [] })).toBe('Informe ao menos um código (CID-10 ou CIAP-2)');
    expect(r.faltaParaAssinar({ assessment: 'Pneumonia', codes: [{ system: 'CID10', code: 'J189' }] })).toBeNull();
  });

  it('a validação manda só o que o preceptor mudou (a ordem dos códigos não conta)', () => {
    const original = {
      subjective: 'Tosse',
      objective: '',
      assessment: 'Pneumonia',
      plan: 'Antibiótico',
      codes: [
        { system: 'CID10' as const, code: 'J189' },
        { system: 'CIAP2' as const, code: 'R81' },
      ],
    };
    const proc = [{ codigo: '0301010072', quantidade: 1 }];
    expect(r.corpoDaValidacao(original, { ...original, codes: [...original.codes].reverse() }, { original: proc, editado: proc })).toEqual({});
    expect(r.corpoDaValidacao(original, { ...original, assessment: ' Pneumonia lobar ', plan: 'Antibiótico ' }, { original: proc, editado: proc })).toEqual({ assessment: 'Pneumonia lobar' });
    expect(r.corpoDaValidacao(original, { ...original, codes: [{ system: 'CID10', code: 'J180' }] }, { original: proc, editado: proc })).toEqual({ codes: [{ system: 'CID10', code: 'J180' }] });
    expect(r.corpoDaValidacao(original, original, { original: proc, editado: [{ codigo: '0301010072', quantidade: 2 }] })).toEqual({ procedimentos: [{ codigo: '0301010072', quantidade: 2 }] });
  });
});

describe('procedimentos (SIGTAP) e a crítica pré-glosa', () => {
  const sigtap: ItemSigtap = {
    codigo: '0301010072',
    nome: 'Consulta médica em atenção especializada',
    instrumentos: ['01'],
    instrumento: 'BPA_I',
    compativelComCbo: false,
    exigeCid: true,
    sexo: null,
    quantidadeMaxima: null,
  };

  it('o código com a máscara, o instrumento e o item escolhido na busca', () => {
    expect(r.formatarSigtap('0301010072')).toBe('03.01.01.007-2');
    expect(r.formatarSigtap('03010')).toBe('03010');
    expect(r.rotuloDoInstrumento('BPA_I')).toBe('BPA-I');
    expect(r.rotuloDoInstrumento('BPA_C')).toBe('BPA-C');
    expect(r.rotuloDoInstrumento(null)).toBe('Fora do BPA');
    const item = r.itemDaSigtap(sigtap);
    expect(item).toMatchObject({ codigo: '0301010072', quantidade: '1', cid: null, instrumento: 'BPA_I', compativelComCbo: false, exigeCid: true });
    expect(r.itemDaSigtap(sigtap).chave).not.toBe(item.chave);
  });

  it('os itens do registro: o CID sem ponto e o "exige CID" pela crítica', () => {
    const critica: CriticaDoProcedimento[] = [{ regra: 'CID_OBRIGATORIO', mensagem: 'O procedimento exige CID', bloqueia: true } as CriticaDoProcedimento];
    const [i] = r.itensDoRegistro([{ codigo: '0301010072', quantidade: 2, cid: 'J18.9', nome: 'Consulta', instrumento: 'BPA_I', critica, lancado: false }]);
    expect(i).toMatchObject({ codigo: '0301010072', quantidade: '2', cid: 'J189', exigeCid: true, compativelComCbo: null });
  });

  it('o que vai à API, os erros por campo e só os itens aceitos na crítica', () => {
    const itens = [
      { ...r.itemDaSigtap(sigtap), quantidade: '' },
      { ...r.itemDaSigtap({ ...sigtap, codigo: '0101010010' }), quantidade: '3', cid: 'J189' },
      { ...r.itemDaSigtap(sigtap), quantidade: '1' },
    ];
    const inf = r.informados(itens);
    expect(Number.isNaN(inf[0]!.quantidade)).toBe(true);
    expect(inf[1]).toEqual({ codigo: '0101010010', quantidade: 3, cid: 'J189' });
    expect(inf[2]).toEqual({ codigo: '0301010072', quantidade: 1 });
    expect(r.errosDosProcedimentos(itens)).toEqual({ 'procedimentos.0.quantidade': 'Quantidade de 1 a 999', 'procedimentos.2.codigo': 'Procedimento repetido: some a quantidade' });
    // O primeiro não vale (sem quantidade); o repetido também não entra.
    expect(r.paraCritica(itens)).toEqual([{ codigo: '0101010010', quantidade: 3, cid: 'J189' }]);
    expect(r.errosDosProcedimentos([])).toEqual({});
  });

  it('a crítica de cada código, o bloqueio e o aviso, o texto e o resumo anunciado', () => {
    const bloqueio = { regra: 'CID_OBRIGATORIO', mensagem: 'Informe o CID do procedimento', bloqueia: true } as CriticaDoProcedimento;
    const aviso = { regra: 'CBO_INCOMPATIVEL', mensagem: 'CBO incompatível', bloqueia: false } as CriticaDoProcedimento;
    const mapa = r.criticaPorCodigo([
      { codigo: '0301010072', critica: [bloqueio, aviso] },
      { codigo: '0101010010', critica: [aviso] },
    ]);
    expect(mapa.get('0301010072')).toHaveLength(2);
    expect(r.separarCritica(mapa.get('0301010072')!)).toEqual({ bloqueios: [bloqueio], avisos: [aviso] });
    expect(r.textoDaCritica(bloqueio)).toBe('Exige CID: Informe o CID do procedimento');
    expect(r.resumoDaCritica(mapa)).toBe('Crítica: 1 bloqueio e 2 avisos.');
    expect(r.resumoDaCritica(new Map())).toBe('Crítica: nenhum problema nos procedimentos.');
  });

  it('os procedimentos ficam fora da UBS; a consulta que entra sozinha pelo CBO de quem assina', () => {
    expect(r.mostrarProcedimentos('UBS')).toBe(false);
    expect(r.mostrarProcedimentos('POLICLINICA')).toBe(true);
    expect(r.linhaDaConsultaAutomatica('225125', 'AMBULATORIAL', 'POLICLINICA')).toBe('A consulta 03.01.01.007-2 entra sozinha na assinatura');
    expect(r.linhaDaConsultaAutomatica('225125', 'URGENCIA', 'UPA')).toBe('A consulta 03.01.06.006-1 entra sozinha na assinatura');
    expect(r.linhaDaConsultaAutomatica('225125', 'AMBULATORIAL', 'UBS')).toBeNull();
    expect(r.linhaDaConsultaAutomatica('', 'AMBULATORIAL', 'POLICLINICA')).toBeNull();
    // O acadêmico não assina: a consulta entra quando o preceptor (da mesma profissão) valida.
    expect(r.linhaDaConsultaAutomatica('223505', 'AMBULATORIAL', 'POLICLINICA', true)).toBe('A consulta 03.01.01.004-8 entra sozinha quando o preceptor validar');
  });

  it('as buscas: a CID-10 (o código ou 2 letras, com o sexo) e a SIGTAP (2 dígitos ou 3 letras)', () => {
    expect(r.caminhoDaBuscaCid('j')).toBeNull();
    expect(parametros(r.caminhoDaBuscaCid(' j1 ', 'F'))).toEqual({ q: 'j1', limite: '20', sexo: 'F' });
    expect(parametros(r.caminhoDaBuscaCid('pneumonia'))).toEqual({ q: 'pneumonia', limite: '20' });
    expect(r.caminhoDaBuscaSigtap('he')).toBeNull();
    expect(r.caminhoDaBuscaSigtap('0')).toBeNull();
    expect(parametros(r.caminhoDaBuscaSigtap('hem'))).toEqual({ q: 'hem', limite: '20' });
    expect(r.caminhoDaBuscaSigtap('03')?.startsWith('/atendimento/sigtap?')).toBe(true);
  });

  it('o anúncio das buscas para o leitor de tela', () => {
    const base = { qual: 'CID' as const, texto: 'pn', pode: true, carregando: false, erro: null, total: 3, tabelaCarregada: true };
    expect(r.anuncioDaBuscaDeCodigo({ ...base, texto: '' })).toBe('');
    expect(r.anuncioDaBuscaDeCodigo({ ...base, pode: false })).toBe('Digite o código (como J18) ou ao menos 2 letras da descrição.');
    expect(r.anuncioDaBuscaDeCodigo({ ...base, carregando: true })).toBe('Buscando…');
    expect(r.anuncioDaBuscaDeCodigo({ ...base, erro: 'Sem conexão' })).toBe('Não foi possível buscar: Sem conexão');
    expect(r.anuncioDaBuscaDeCodigo({ ...base, tabelaCarregada: false })).toBe('A tabela CID-10 não foi carregada: digite o código completo.');
    expect(r.anuncioDaBuscaDeCodigo({ ...base, total: 0 })).toBe('Nenhum CID encontrado.');
    expect(r.anuncioDaBuscaDeCodigo(base)).toBe('3 CID encontrados. Use as setas para escolher e Enter para confirmar.');
    expect(r.anuncioDaBuscaDeCodigo({ ...base, qual: 'SIGTAP', total: 1 })).toBe('1 procedimento encontrado. Use as setas para escolher e Enter para confirmar.');
  });
});

describe('documentos para imprimir', () => {
  it('o pedido de cada documento e a rota (a guia vai pelos encaminhamentos)', () => {
    expect(r.rotaDoDocumento('enc-1', { tipo: 'RECEITA', referenciaId: 'pr-1' })).toEqual({ caminho: '/atendimento/encounters/enc-1/documentos', corpo: { tipo: 'RECEITA', prescricaoId: 'pr-1' } });
    expect(r.rotaDoDocumento('enc-1', { tipo: 'RECEITA', referenciaId: null })).toBeNull();
    expect(r.pedidoDoDocumento({ tipo: 'PEDIDO_EXAME', referenciaId: null })).toEqual({ tipo: 'PEDIDO_EXAME' });
    expect(r.pedidoDoDocumento({ tipo: 'ATESTADO', referenciaId: 'n9' })).toEqual({ tipo: 'ATESTADO', registroId: 'n9' });
    expect(r.pedidoDoDocumento({ tipo: 'COMPROVANTE', referenciaId: null }, { acompanhante: '  Pedro Inventado ' })).toEqual({ tipo: 'COMPROVANTE', acompanhante: 'Pedro Inventado' });
    expect(r.pedidoDoDocumento({ tipo: 'COMPROVANTE', referenciaId: null }, { acompanhante: '  ' })).toEqual({ tipo: 'COMPROVANTE' });
    expect(r.rotaDoDocumento('enc-1', { tipo: 'GUIA_REFERENCIA', referenciaId: 'enc/9' })).toEqual({ caminho: '/encaminhamentos/enc%2F9/guia', corpo: null });
    expect(r.rotaDoDocumento('enc-1', { tipo: 'GUIA_REFERENCIA', referenciaId: null })).toBeNull();
  });

  it('o nome do PDF baixado e o rótulo', () => {
    expect(r.nomeDoPdf('RECEITA', 4321)).toBe('receita-atendimento-4321.pdf');
    expect(r.nomeDoPdf('PEDIDO_EXAME', 7)).toBe('pedido-de-exames-atendimento-7.pdf');
    expect(r.rotuloDoTipoDeDocumento('COMPROVANTE')).toBe('Comprovante de comparecimento');
  });
});

describe('registro com data passada', () => {
  it('de 7 dias atrás a ontem; o tipo pela ocupação (o odontológico só para a saúde bucal)', () => {
    expect(r.limitesDaDataPassada(HOJE)).toEqual({ min: '2026-12-03', max: '2026-12-09' });
    expect(r.formDataPassadaVazio(HOJE, '225125')).toEqual({ pacienteId: '', data: '2026-12-09', agendamento: '', horario: '', tipo: 'AMBULATORIAL', motivo: '' });
    expect(r.tiposDaDataPassada('225125')).toEqual(['AMBULATORIAL', 'DOMICILIAR']);
    expect(r.tiposDaDataPassada('223208')).toEqual(['ODONTOLOGICO', 'AMBULATORIAL', 'DOMICILIAR']);
    expect(r.tipoInicialDaDataPassada('223208')).toBe('ODONTOLOGICO');
  });

  it('os erros por campo: a pessoa, a data, o agendamento (ou "sem agendamento", com o horário) e o motivo', () => {
    const vazio = r.formDataPassadaVazio(HOJE, '225125');
    expect(r.validarFormDataPassada(vazio, HOJE, false)).toEqual({ pacienteId: 'Escolha a pessoa', horario: 'Informe o horário do atendimento (HH:MM)', motivo: 'Informe o motivo' });
    expect(r.validarFormDataPassada({ ...vazio, pacienteId: 'pac-1', motivo: 'Sistema fora do ar' }, HOJE, true)).toEqual({ agendamento: 'Escolha o agendamento ou "Sem agendamento"' });
    expect(r.validarFormDataPassada({ ...vazio, pacienteId: 'pac-1', agendamento: 'ag-1', motivo: 'Sistema fora do ar' }, HOJE, true)).toEqual({});
    expect(r.validarFormDataPassada({ ...vazio, pacienteId: 'pac-1', agendamento: r.SEM_AGENDAMENTO, motivo: 'Sistema fora do ar' }, HOJE, true)).toEqual({ horario: 'Informe o horário do atendimento (HH:MM)' });
    expect(r.validarFormDataPassada({ ...vazio, pacienteId: 'pac-1', data: HOJE, horario: '08:00', motivo: 'ab' }, HOJE, false)).toEqual({
      data: 'Para hoje, registre o atendimento normalmente',
      motivo: 'Escreva ao menos 3 caracteres',
    });
    expect(r.validarFormDataPassada({ ...vazio, pacienteId: 'pac-1', data: '2026-12-01', horario: '08:00', motivo: 'Sistema fora do ar' }, HOJE, false)).toEqual({ data: 'Só até 7 dias atrás' });
  });

  it('o corpo: o agendamento escolhido ou o horário, o tipo e o motivo sem espaços', () => {
    const f = { pacienteId: 'pac-1', data: '2026-12-08', agendamento: 'ag-1', horario: '09:10', tipo: 'AMBULATORIAL' as const, motivo: ' Sistema fora do ar ' };
    expect(r.corpoDaDataPassada(f)).toEqual({ pacienteId: 'pac-1', data: '2026-12-08', agendamentoId: 'ag-1', tipo: 'AMBULATORIAL', motivo: 'Sistema fora do ar' });
    expect(r.corpoDaDataPassada({ ...f, agendamento: r.SEM_AGENDAMENTO })).toEqual({ pacienteId: 'pac-1', data: '2026-12-08', horario: '09:10', tipo: 'AMBULATORIAL', motivo: 'Sistema fora do ar' });
  });
});

describe('preceptor e preceptoria', () => {
  const opcao = (id: string, nome: string, extra: Partial<PreceptorOpcao> = {}): PreceptorOpcao => ({ id, nome, cbo: '225125', profissao: 'MEDICINA', conselho: null, daAgenda: false, padrao: false, ...extra });

  it('os preceptores na ordem do diálogo: o sugerido, o da agenda, o padrão e o nome', () => {
    const lista = [opcao('p4', 'Zeca Fictício'), opcao('p3', 'Bia Inventada', { padrao: true }), opcao('p2', 'Caio Fictício', { daAgenda: true }), opcao('p1', 'Ana Fictícia'), opcao('p5', 'Duda Inventada')];
    expect(r.ordenarPreceptores(lista, 'p5').map((p) => p.id)).toEqual(['p5', 'p2', 'p3', 'p1', 'p4']);
    expect(r.ordenarPreceptores(lista, null).map((p) => p.id)).toEqual(['p2', 'p3', 'p1', 'p5', 'p4']);
    expect(r.marcasDoPreceptor(opcao('p2', 'Caio Fictício', { daAgenda: true, padrao: true }), 'p2')).toEqual(['sugerido', 'profissional da agenda', 'preceptor padrão']);
    expect(r.validarPreceptor('')).toBe('Escolha o preceptor');
    expect(r.validarPreceptor('p1')).toBeNull();
  });

  const lotacao = (id: string, nome: string, extra: Partial<LotacaoPreceptoria> = {}): LotacaoPreceptoria => ({
    id,
    usuario: { id: `u-${id}`, nome },
    papel: 'MEDICO',
    cbo: '225125',
    profissao: 'MEDICINA',
    ativa: true,
    preceptor: false,
    preceptorPadrao: null,
    ...extra,
  });
  const lista = [
    lotacao('l1', 'Dr. Paulo Fictício', { preceptor: true }),
    lotacao('l2', 'Enf. Rita Fictícia', { papel: 'ENFERMAGEM', cbo: '223505', profissao: 'ENFERMAGEM', preceptor: true }),
    lotacao('l3', 'Ana Estudante', { papel: 'ACADEMICO' }),
    lotacao('l4', 'José Recepção', { papel: 'RECEPCAO', cbo: '422105', profissao: null }),
    lotacao('l5', 'Dra. Lúcia Inativa', { preceptor: true, ativa: false }),
    lotacao('l6', 'Dr. Davi Sem Habilitação'),
  ];

  it('as lotações pelo filtro e pelo nome (sem acento)', () => {
    expect(r.filtrarLotacoes(lista, 'TODOS', '').map((l) => l.id)).toEqual(['l1', 'l2', 'l3', 'l4', 'l5', 'l6']);
    expect(r.filtrarLotacoes(lista, 'PRECEPTORES', '').map((l) => l.id)).toEqual(['l1', 'l2', 'l5', 'l6']);
    expect(r.filtrarLotacoes(lista, 'ACADEMICOS', '').map((l) => l.id)).toEqual(['l3']);
    expect(r.filtrarLotacoes(lista, 'TODOS', ' LUCIA ').map((l) => l.id)).toEqual(['l5']);
    expect(r.filtrarLotacoes(lista, 'TODOS', 'fictic').map((l) => l.id)).toEqual(['l1', 'l2']);
  });

  it('o preceptor padrão: os habilitados, ativos, da mesma profissão; "Preceptor habilitado" só no papel clínico', () => {
    expect(r.elegiveisParaAcademico(lista[2]!, lista).map((l) => l.id)).toEqual(['l1']);
    expect(r.elegiveisParaAcademico({ ...lista[2]!, cbo: '223505' }, lista).map((l) => l.id)).toEqual(['l2']);
    expect(lista.filter(r.podeSerPreceptor).map((l) => l.id)).toEqual(['l1', 'l2', 'l5', 'l6']);
    expect(r.corpoDaPreceptoria({ preceptor: false })).toEqual({ preceptor: false });
    expect(r.corpoDaPreceptoria({ preceptorPadraoId: null })).toEqual({ preceptorPadraoId: null });
    expect(r.corpoDaPreceptoria({})).toEqual({});
  });

  it('o arquivo da CID-10: o zip do DATASUS, até 10 MB', () => {
    expect(r.validarArquivoCid(null)).toBe('Escolha o arquivo CID10CSV.ZIP do DATASUS');
    expect(r.validarArquivoCid({ name: 'CID10.csv', size: 10 })).toBe('O arquivo do DATASUS é um .zip (CID10CSV.ZIP)');
    expect(r.validarArquivoCid({ name: 'CID10CSV.ZIP', size: r.TAMANHO_MAXIMO_CID + 1 })).toBe('O arquivo passa de 10 MB');
    expect(r.validarArquivoCid({ name: 'cid10csv.zip', size: 0 })).toBe('O arquivo está vazio');
    expect(r.validarArquivoCid({ name: 'CID10CSV.ZIP', size: 2_000_000 })).toBeNull();
  });

  it('a carga manda o zip cru com o nome no Content-Disposition, em ASCII (RFC 5987)', () => {
    expect(r.cabecalhosDaCargaCid('CID10CSV.ZIP')).toEqual({ 'Content-Type': 'application/zip', 'Content-Disposition': "attachment; filename*=UTF-8''CID10CSV.ZIP" });
    const h = r.cabecalhosDaCargaCid('cid 10; versão.zip')['Content-Disposition']!;
    expect(h).toBe("attachment; filename*=UTF-8''cid%2010%3B%20vers%C3%A3o.zip");
    expect(/^[\x20-\x7e]+$/.test(h)).toBe(true);
    // A API lê assim (o filename* primeiro, até o ";"): o nome volta inteiro.
    expect(decodeURIComponent(/filename\*\s*=\s*UTF-8''([^;]+)/i.exec(h)![1]!)).toBe('cid 10; versão.zip');
  });
});

describe('a fila do preceptor e os atalhos', () => {
  it('depois de validar ou devolver, o próximo (senão o anterior); J e K andam sem dar a volta', () => {
    expect(r.proximoDepoisDeSair(['a', 'b', 'c'], 'b')).toBe('c');
    expect(r.proximoDepoisDeSair(['a', 'b', 'c'], 'c')).toBe('b');
    expect(r.proximoDepoisDeSair(['a'], 'a')).toBeNull();
    expect(r.proximoDepoisDeSair(['a', 'b'], 'x')).toBe('a');
    expect(r.andarNaFila(['a', 'b', 'c'], 'a', 1)).toBe('b');
    expect(r.andarNaFila(['a', 'b', 'c'], 'c', 1)).toBe('c');
    expect(r.andarNaFila(['a', 'b', 'c'], 'a', -1)).toBe('a');
    expect(r.andarNaFila(['a', 'b', 'c'], null, 1)).toBe('a');
    expect(r.andarNaFila([], 'a', 1)).toBeNull();
  });

  it('o foco depois de abrir, validar, devolver ou voltar à fila: a conferência; sem ela, o item que ficou na fila ou o título', () => {
    // Reverificação 1 (atr1): validado o último, o foco ia para o item que acabava de sair (ainda na tela) e caía no começo da página.
    expect(r.focoDaFila('b', 'a', ['b', 'c'])).toEqual({ alvo: 'conferencia' });
    // A fila é a de depois da saída: o que saiu não recebe o foco.
    expect(r.focoDaFila(null, 'a', [])).toEqual({ alvo: 'titulo' });
    expect(r.focoDaFila(null, 'c', ['a', 'b'])).toEqual({ alvo: 'titulo' });
    // "Voltar à fila" no celular: o registro continua na fila e recebe o foco.
    expect(r.focoDaFila(null, 'a', ['a', 'b'])).toEqual({ alvo: 'item', id: 'a' });
    expect(r.focoDaFila(null, null, ['a'])).toEqual({ alvo: 'titulo' });
  });

  const tecla = (extra: Partial<Parameters<typeof r.atalhoDoAtendimento>[0]> = {}) => ({ key: '', code: '', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...extra });

  it('no atendimento: Ctrl+Enter (ou Cmd+Enter) assina, Alt+1 a Alt+4 trocam de aba; com diálogo aberto, nada', () => {
    expect(r.atalhoDoAtendimento(tecla({ key: 'Enter', ctrlKey: true }))).toEqual({ tipo: 'ASSINAR' });
    expect(r.atalhoDoAtendimento(tecla({ key: 'Enter', metaKey: true }))).toEqual({ tipo: 'ASSINAR' });
    expect(r.atalhoDoAtendimento(tecla({ key: 'Enter' }))).toBeNull();
    expect(r.atalhoDoAtendimento(tecla({ key: '¡', code: 'Digit1', altKey: true }))).toEqual({ tipo: 'ABA', indice: 0 });
    expect(r.atalhoDoAtendimento(tecla({ key: '4', code: 'Numpad4', altKey: true }))).toEqual({ tipo: 'ABA', indice: 3 });
    expect(r.atalhoDoAtendimento(tecla({ key: '5', code: 'Digit5', altKey: true }))).toBeNull();
    expect(r.atalhoDoAtendimento(tecla({ key: '!', code: 'Digit1', altKey: true, shiftKey: true }))).toBeNull();
    expect(r.atalhoDoAtendimento(tecla({ key: 'Enter', ctrlKey: true }), { dialogoAberto: true })).toBeNull();
    expect(r.atalhoDoAtendimento(tecla({ key: 'Enter', ctrlKey: true, repeat: true }))).toBeNull();
    expect(r.atalhoDoAtendimento(tecla({ key: 'Enter', ctrlKey: true, isComposing: true }))).toBeNull();
  });

  it('na fila: J, K e D fora dos campos de texto; Ctrl+Enter valida também de dentro do texto', () => {
    const campo = { tagName: 'TEXTAREA' };
    expect(r.atalhoDaFila(tecla({ key: 'j', target: { tagName: 'BUTTON' } }))).toBe('PROXIMO');
    expect(r.atalhoDaFila(tecla({ key: 'k' }))).toBe('ANTERIOR');
    expect(r.atalhoDaFila(tecla({ key: 'd' }))).toBe('DEVOLVER');
    expect(r.atalhoDaFila(tecla({ key: 'j', target: campo }))).toBeNull();
    expect(r.atalhoDaFila(tecla({ key: 'd', target: { tagName: 'INPUT', type: 'text' } }))).toBeNull();
    expect(r.atalhoDaFila(tecla({ key: 'Enter', ctrlKey: true, target: campo }))).toBe('VALIDAR');
    expect(r.atalhoDaFila(tecla({ key: 'j', ctrlKey: true }))).toBeNull();
    expect(r.atalhoDaFila(tecla({ key: 'x' }))).toBeNull();
    expect(r.atalhoDaFila(tecla({ key: 'd' }), { dialogoAberto: true })).toBeNull();
  });
});
