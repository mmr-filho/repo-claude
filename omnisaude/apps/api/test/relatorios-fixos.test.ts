import { localDateString } from '@omnisaude/shared';
import { AG02, CATALOGO_RELATORIOS, ERROS_RELATORIO, RELATORIOS_FIXOS, type CampoFormulario, type DefinicaoRelatorioFixo } from '@omnisaude/shared/relatorios';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RegistroRelatoriosFixos } from '../src/modules/relatorios/fixos';
import { pgAvailable, startTestApp, type TestApp } from './harness';
import { criarDados, FUSO, UNIDADE_A, UNIDADE_B } from './helpers/relatorios';

/**
 * O registro dos relatórios fixos e as rotas que não dependem do desenho de cada um: o registro começa com
 * RELATORIOS_FIXOS (os AG02 a AG09 da entrega 4, conferidos em relatorios-ag.test.ts, com os grupos, as colunas, os
 * totais e os arquivos de cada um) e recusa a definição inválida; a lista e o detalhe só com as que o papel vê, com a
 * situação de cada uma (a permissão a mais da definição e o campo pendente, nas definições de teste daqui); o
 * formulário inválido.
 */

const enabled = await pgAvailable();

const MARCO = { de: '2031-03-10', ate: '2031-03-14' };
const SETE = ['AG02', 'AG03', 'AG04', 'AG05', 'AG07', 'AG08', 'AG09'];
const periodo = (campo: string, rotulo: string, padrao = 'hoje'): CampoFormulario => ({ chave: 'periodo', rotulo, tipo: 'periodo', campo, obrigatorio: true, padrao });
const colunas = (...campos: string[]) => campos.map((campo) => ({ campo }));
const teste = (d: Omit<DefinicaoRelatorioFixo, 'descricao' | 'categoria' | 'palavrasChave' | 'permissoes'> & Partial<DefinicaoRelatorioFixo>): DefinicaoRelatorioFixo => ({
  descricao: `${d.titulo}.`,
  categoria: 'Teste',
  palavrasChave: [],
  permissoes: [],
  ...d,
});

/** Só para quem regula (permissão a mais na definição). */
const REGULACAO = teste({
  id: 'TESTE_REGULACAO',
  codigo: 'T10',
  titulo: 'Encaminhamentos do período (teste)',
  permissoes: ['regulacao.regular'],
  especificacao: { v: 1, fonte: 'encaminhamentos', colunas: colunas('protocolo', 'paciente', 'situacao') },
  formulario: [periodo('solicitado_em', 'Período')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Encaminhamentos do período (teste)',
    filtrosNoCabecalho: true,
    grupos: [],
    detalhe: { modo: 'colunas', colunas: [{ titulo: 'Protocolo', partes: [{ campo: 'protocolo' }], largura: 1 }] },
    totaisGerais: [],
  },
});

/**
 * Usa um campo pendente (fora dos opcionais): visível e indisponível até a entrega dele. Desde a entrega 4 nenhum campo
 * do catálogo está pendente: o teste marca o código do atendimento dos agendamentos só enquanto o arquivo roda (nenhum
 * AG usa esse campo).
 */
const PENDENCIA_TESTE = { entrega: 5, motivo: 'O dado ainda não existe no modelo (teste).' };
const campoPendente = CATALOGO_RELATORIOS.find((f) => f.chave === 'agendamentos')!.campos.find((c) => c.chave === 'atendimento_codigo')!;
const PENDENTE = teste({
  id: 'TESTE_PENDENTE',
  codigo: 'T11',
  titulo: 'Agendamentos com o código do atendimento (teste)',
  especificacao: { v: 1, fonte: 'agendamentos', colunas: colunas('paciente', 'atendimento_codigo') },
  formulario: [periodo('data_agendada', 'Período')],
  layout: {
    orientacao: 'retrato',
    titulo: 'Agendamentos com o código do atendimento (teste)',
    filtrosNoCabecalho: true,
    grupos: [],
    detalhe: { modo: 'colunas', colunas: [{ titulo: 'Paciente', partes: [{ campo: 'paciente' }], largura: 1 }] },
    totaisGerais: [],
  },
});

describe.runIf(enabled)('relatórios fixos (o registro, a lista, o detalhe e o formulário)', () => {
  let t: TestApp;
  let gestora: string;
  let recepcao: string;
  let recepcaoB: string;
  const auth = (token: string) => ({ authorization: `Bearer ${token}` });
  const executar = (token: string, id: string, valores: Record<string, unknown>) => t.http().post(`/api/relatorios/fixos/${id}/executar`).set(auth(token)).send({ valores });
  const hoje = () => localDateString(new Date(), FUSO);

  beforeAll(async () => {
    campoPendente.pendencia = PENDENCIA_TESTE;
    t = await startTestApp('relatorios_fixos');
    await criarDados(t);
    const registro = t.app.get(RegistroRelatoriosFixos);
    for (const def of [REGULACAO, PENDENTE]) registro.registrar(def);
    gestora = await t.login('gestora', UNIDADE_A, 'GESTOR');
    recepcao = await t.login('recepcao', UNIDADE_A, 'RECEPCAO');
    recepcaoB = await t.login('recepcao', UNIDADE_B, 'RECEPCAO');
  }, 240_000);
  afterAll(async () => {
    delete campoPendente.pendencia;
    await t?.close();
  });

  it('o registro começa com os AG e recusa a definição inválida; a lista mostra só as que o papel vê, com a situação de cada uma', async () => {
    const registro = t.app.get(RegistroRelatoriosFixos);
    expect(RELATORIOS_FIXOS.map((d) => d.id)).toEqual(SETE);
    for (const id of SETE) expect(registro.buscar(id)).toBe(RELATORIOS_FIXOS.find((d) => d.id === id));
    expect(() => registro.registrar({ ...AG02, id: 'TESTE_RUIM', especificacao: { ...AG02.especificacao, colunas: colunas('nao_existe') } })).toThrow(/nao_existe/);
    expect(registro.buscar('TESTE_RUIM')).toBeUndefined();

    // Pela categoria (Agenda antes de Teste) e pelo código.
    const g = await t.http().get('/api/relatorios/fixos').set(auth(gestora)).expect(200);
    expect(g.body.itens.map((i: { id: string; disponivel: boolean }) => `${i.id}:${i.disponivel}`)).toEqual([...SETE.map((id) => `${id}:true`), 'TESTE_REGULACAO:true', 'TESTE_PENDENTE:false']);
    const pendente = g.body.itens.find((i: { id: string }) => i.id === 'TESTE_PENDENTE');
    expect(pendente).toMatchObject({ codigo: 'T11', categoria: 'Teste', fonte: 'agendamentos', orientacao: 'retrato', motivos: ['Código do atendimento: previsto na entrega 5.'] });
    expect((await t.http().get('/api/relatorios/fixos?busca=conferencia').set(auth(gestora)).expect(200)).body.itens.map((i: { id: string }) => i.id)).toEqual(['AG09']);
    expect((await t.http().get('/api/relatorios/fixos?busca=teste%20agendamentos').set(auth(gestora)).expect(200)).body.itens.map((i: { id: string }) => i.id)).toEqual(['TESTE_PENDENTE']);

    // A recepção não regula: o relatório da regulação nem aparece (404 no detalhe e na execução).
    for (const token of [recepcao, recepcaoB]) {
      const r = await t.http().get('/api/relatorios/fixos').set(auth(token)).expect(200);
      expect(r.body.itens.map((i: { id: string }) => i.id)).toEqual([...SETE, 'TESTE_PENDENTE']);
      // O CPF de quem marcou é opcional no AG02: continua disponível para ela.
      expect(r.body.itens[0]).toMatchObject({ id: 'AG02', disponivel: true, motivos: [] });
    }
    const invisivel = await t.http().get('/api/relatorios/fixos/TESTE_REGULACAO').set(auth(recepcao)).expect(404);
    expect(invisivel.body).toMatchObject({ code: 'RELATORIO_NAO_ENCONTRADO', message: ERROS_RELATORIO.RELATORIO_NAO_ENCONTRADO.mensagem });
    await executar(recepcao, 'TESTE_REGULACAO', { periodo: MARCO }).expect(404);
    await t.http().get('/api/relatorios/fixos/NAO_EXISTE').set(auth(gestora)).expect(404);

    const detalhe = await t.http().get('/api/relatorios/fixos/AG02').set(auth(gestora)).expect(200);
    expect(detalhe.body).toMatchObject({
      id: 'AG02',
      orientacao: 'paisagem',
      disponivel: true,
      valoresIniciais: { periodo: { de: hoje(), ate: hoje() }, digitacao: { de: null, ate: null }, situacao: ['AGENDADO', 'CONFIRMADO'] },
    });
    expect(detalhe.body.formulario.map((f: { chave: string }) => f.chave)).toEqual(['periodo', 'digitacao', 'situacao']);
    expect(detalhe.body.layout.grupos).toHaveLength(4);
    expect(detalhe.body.especificacao).toEqual(AG02.especificacao);
    // O detalhe do pendente: visível, indisponível, com o motivo.
    const indisponivel = await t.http().get('/api/relatorios/fixos/TESTE_PENDENTE').set(auth(recepcao)).expect(200);
    expect(indisponivel.body).toMatchObject({ disponivel: false, motivos: ['Código do atendimento: previsto na entrega 5.'] });
  });

  it('formulário inválido: 400 FORMULARIO_INVALIDO por campo; o campo pendente: 400 com CAMPO_INDISPONIVEL', async () => {
    const sem = await executar(gestora, 'AG02', {}).expect(400);
    expect(sem.body).toMatchObject({ code: 'FORMULARIO_INVALIDO', message: ERROS_RELATORIO.FORMULARIO_INVALIDO.mensagem });
    expect(sem.body.details.map((e: { campo: string }) => e.campo)).toEqual(['periodo']);
    const data = await executar(gestora, 'AG02', { periodo: MARCO, digitacao: { de: '2031-02-30' } }).expect(400);
    expect(data.body.details.map((e: { campo: string }) => e.campo)).toEqual(['digitacao']);
    const situacao = await executar(gestora, 'AG03', { periodo: MARCO, situacao: ['AGENDADO', 'NAO_EXISTE'] }).expect(400);
    expect(situacao.body.details.map((e: { campo: string }) => e.campo)).toEqual(['situacao']);
    const pendente = await executar(gestora, 'TESTE_PENDENTE', { periodo: MARCO }).expect(400);
    expect(pendente.body.code).toBe('ESPECIFICACAO_INVALIDA');
    expect(pendente.body.details.map((e: { codigo: string }) => e.codigo)).toEqual(['CAMPO_INDISPONIVEL']);
  });
});
