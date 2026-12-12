import {
  COLUNAS_ATENDIMENTOS,
  COLUNAS_ENCAMINHAMENTOS,
  ENTIDADES_MIGRACAO,
  MOTIVOS_AVISO,
  MOTIVOS_RECUSA,
  gruposDaEntidade,
  type AvisoMigracao,
  type CampoDePara,
  type ContagensMigracao,
  type DetalheMigracao,
  type EntidadeMigracao,
  type EntidadeMigracaoInfo,
  type PreviaMigracao,
  type TabelaConferencia,
} from '@omnisaude/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EtapaArquivo, EtapaEntidade, EtapaModelo } from '../src/components/migracao/etapas-envio';
import { EtapaConferencia, EtapaPrevia } from '../src/components/migracao/etapas-resultado';
import { avisoDaAplicacao, avisoDoModelo, dependenciaPendente, gravadoAteAgora, numerosDaPrevia } from '../src/components/migracao/regras';

/*
 * Fase 1, entrega 3 (migração do histórico do atendimento): as telas da migração servem aos atendimentos e aos
 * encaminhamentos. A ordem da migração termina neles, cada um depois do anterior, com o aviso antes do envio; o modelo
 * diz que o histórico não gera produção nem mensagem; a prévia traz os números e as listas próprias e o de-para da
 * situação e do tipo; a conferência compara com o legado, de início pelo total, por mês e por profissional (ou
 * destino), e os avisos da aplicação dizem o que conferir. Dados sintéticos.
 */

vi.mock('@/lib/session', () => ({
  useSession: () => ({ me: { tenant: { timeZone: 'America/Sao_Paulo' } }, can: () => true }),
}));

const ID = '0193f1f1-0000-7000-8000-0000000000b3';

const info = (entidade: 'ATENDIMENTOS' | 'ENCAMINHAMENTOS', aplicadaEm: string[]): EntidadeMigracaoInfo => ({
  entidade,
  ...ENTIDADES_MIGRACAO[entidade],
  depende: ENTIDADES_MIGRACAO[entidade].depende,
  colunas: [...(entidade === 'ATENDIMENTOS' ? COLUNAS_ATENDIMENTOS : COLUNAS_ENCAMINHAMENTOS)],
  dependenciaAplicadaEm: aplicadaEm,
});

// Os números da prévia de um arquivo de atendimentos (os da suíte da API, com o de-para escolhido).
const contagens = (c: Partial<ContagensMigracao> = {}): ContagensMigracao => ({
  linhas: 27,
  novos: 16,
  alterados: 0,
  iguais: 0,
  vinculados: 0,
  recusados: 10,
  duplicadosNoArquivo: 1,
  duplicadosNaBase: 0,
  possiveisDuplicidades: 0,
  comAviso: 5,
  motivosRecusa: { PESSOA_NAO_IMPORTADA: 2, AGENDAMENTO_NAO_IMPORTADO: 1, PROFISSIONAL_NAO_ENCONTRADO: 1 },
  motivosAviso: { AGENDAMENTO_EM_OUTRA_SITUACAO: 3, AGENDAMENTO_COM_OUTRO_ATENDIMENTO: 1, HORA_DESCONHECIDA: 1 },
  criteriosDuplicado: { CODIGO: 1 },
  criteriosVinculo: {},
  extras: { realizados: 12, semRegistro: 2, cancelados: 2, agendamentosLigados: 4, semLigacao: 4, agendamentosAtendidos: 2 },
  ...c,
});

describe('telas do envio dos atendimentos e dos encaminhamentos', () => {
  it('entidade: a ordem termina nos atendimentos e nos encaminhamentos, cada um depois do anterior', () => {
    const entidades = (Object.keys(ENTIDADES_MIGRACAO) as EntidadeMigracao[]).map((e) => ({ entidade: e, ...ENTIDADES_MIGRACAO[e], colunas: [] }) as EntidadeMigracaoInfo);
    const html = renderToStaticMarkup(createElement(EtapaEntidade, { entidades, valor: 'ATENDIMENTOS', onEscolher: () => {}, onContinuar: () => {} }));
    expect(html).toContain('A ordem é pessoas, agendas (e as cotas do dia, se houver), agendamentos, atendimentos e encaminhamentos: cada parte acha os códigos do sistema anterior nas importadas antes.');
    expect(html).toContain('Depois de: Agendamentos');
    expect(html).toContain('Depois de: Atendimentos');
    expect(html).not.toContain('disabled=""');
    expect(html).toContain('name="entidade" checked="" value="ATENDIMENTOS"');
    expect(html.match(/checked=""/g)).toHaveLength(1);
  });

  it('modelo: os grupos e as colunas da entidade, e o aviso do histórico (sem produção nem mensagem)', () => {
    for (const [entidade, colunas] of [
      ['ATENDIMENTOS', COLUNAS_ATENDIMENTOS],
      ['ENCAMINHAMENTOS', COLUNAS_ENCAMINHAMENTOS],
    ] as const) {
      const html = renderToStaticMarkup(createElement(EtapaModelo, { info: info(entidade, []), onVoltar: () => {}, onContinuar: () => {} }));
      for (const g of gruposDaEntidade(colunas)) expect(html).toContain(`>${g}</h3>`);
      for (const c of colunas) expect(html).toContain(`>${c.campo}</code>`);
      expect(html).toContain(avisoDoModelo(entidade));
      expect(html).not.toContain('tela Pessoa');
      expect(html).not.toContain('relatórios da agenda');
    }
    expect(avisoDoModelo('ATENDIMENTOS')).toContain('A situação e o tipo de lá são ligados aos do OmniSaúde no de-para da prévia');
    expect(avisoDoModelo('ATENDIMENTOS')).toContain('O histórico importado não gera produção nem mensagem para a pessoa.');
    expect(avisoDoModelo('ENCAMINHAMENTOS')).toContain('o destino que faltar é cadastrado antes, no catálogo de destinos dos encaminhamentos');
    expect(avisoDoModelo('ENCAMINHAMENTOS')).toContain('Cada encaminhamento ganha o protocolo do OmniSaúde, sem mensagem para a pessoa.');
    // As outras entidades continuam com o aviso delas.
    expect(avisoDoModelo('PESSOAS')).toContain('prints da tela Pessoa');
    expect(avisoDoModelo('AGENDAMENTOS')).toContain('relatórios da agenda');
  });

  it('arquivo: antes do envio, avisa que faltam os agendamentos (nos atendimentos) ou os atendimentos (nos encaminhamentos)', () => {
    expect(dependenciaPendente(info('ATENDIMENTOS', []), 'ASSESSOR_PUBLICO')).toBe(
      'Ainda não há importação de agendamentos aplicada do Assessor Público. Aplique a de agendamentos antes: atendimentos acham os códigos do sistema anterior nela, e o arquivo é recusado até lá.',
    );
    expect(dependenciaPendente(info('ENCAMINHAMENTOS', []), 'ASSESSOR_PUBLICO')).toBe(
      'Ainda não há importação de atendimentos aplicada do Assessor Público. Aplique a de atendimentos antes: encaminhamentos acham os códigos do sistema anterior nela, e o arquivo é recusado até lá.',
    );
    expect(dependenciaPendente(info('ATENDIMENTOS', ['ASSESSOR_PUBLICO']), 'ASSESSOR_PUBLICO')).toBeNull();
    expect(dependenciaPendente(info('ENCAMINHAMENTOS', ['ASSESSOR_PUBLICO']), 'OUTRO')).toMatch(/^Ainda não há importação de atendimentos aplicada do Outro sistema/);
    const props = { entidade: 'ENCAMINHAMENTOS' as const, descartada: null, onVoltar: () => {}, onRecebido: () => {} };
    const falta = renderToStaticMarkup(createElement(EtapaArquivo, { ...props, info: info('ENCAMINHAMENTOS', []) }));
    expect(falta).toContain('Falta uma importação antes desta');
    expect(falta).toContain('Ainda não há importação de atendimentos aplicada do Assessor Público');
    expect(renderToStaticMarkup(createElement(EtapaArquivo, { ...props, info: info('ENCAMINHAMENTOS', ['ASSESSOR_PUBLICO']) }))).not.toContain('Falta uma importação antes desta');
  });
});

describe('prévia, conferência e avisos dos atendimentos e dos encaminhamentos', () => {
  it('números da prévia: os próprios do atendimento e do encaminhamento, com a falta da ligação em destaque', () => {
    const n = numerosDaPrevia(contagens(), 'ATENDIMENTOS');
    expect(n.map((x) => x.chave)).toEqual([
      'linhas',
      'novos',
      'alterados',
      'iguais',
      'vinculados',
      'recusados',
      'duplicados',
      'avisos',
      'realizados',
      'semRegistro',
      'cancelados',
      'agendamentosLigados',
      'agendamentosAtendidos',
      'semLigacao',
    ]);
    expect(n.find((x) => x.chave === 'semLigacao')).toMatchObject({ rotulo: 'Sem a ligação com o agendamento', valor: 4, tom: 'warn' });
    expect(n.find((x) => x.chave === 'agendamentosLigados')).toMatchObject({ rotulo: 'Ligados ao agendamento', valor: 4, tom: 'default' });
    expect(n.find((x) => x.chave === 'avisos')).toMatchObject({ valor: 5, tom: 'warn' });
    const e = numerosDaPrevia(contagens({ extras: { cancelados: 1, atendimentosLigados: 5, paraAcompanhar: 4 } }), 'ENCAMINHAMENTOS');
    expect(e.slice(8).map((x) => [x.chave, x.valor, x.tom])).toEqual([
      ['cancelados', 1, 'default'],
      ['atendimentosLigados', 5, 'default'],
      ['paraAcompanhar', 4, 'default'],
    ]);
    expect(gravadoAteAgora({ novos: 16, alterados: 1, vinculados: 0 }, 'ATENDIMENTOS')).toBe('16 novos, 1 alterado e 0 vinculados');
    expect(gravadoAteAgora(null, 'ENCAMINHAMENTOS')).toBe('nada novo, alterado ou vinculado até aqui');
  });

  it('avisos da aplicação: o que conferir em cada entidade', () => {
    expect(avisoDaAplicacao('ATENDIMENTOS')).toBe(
      'Entraram com ressalva: o atendimento sem a ligação com o agendamento conta como "Sem Agenda" (confira o agendamento no sistema anterior), e o que o OmniSaúde mudou depois da importação ficou como estava. Também estão no CSV das pendências.',
    );
    expect(avisoDaAplicacao('ENCAMINHAMENTOS')).toBe(
      'Entraram com ressalva: quem encaminhou sem usuário no OmniSaúde fica guardado no encaminhamento (o nome e o CPF), e o que o OmniSaúde acompanhou depois da importação ficou como estava. Também estão no CSV das pendências.',
    );
    expect(avisoDaAplicacao('AGENDAMENTOS')).toBe('Entraram com ressalva: confira na agenda (os conflitos aparecem nos afetados). Também estão no CSV das pendências.');
  });

  it('prévia dos atendimentos: os números, os motivos, o de-para da situação e do tipo e as listas próprias', () => {
    const dePara: CampoDePara[] = [
      {
        campo: 'situacao',
        rotulo: 'Situação',
        opcoes: [
          { codigo: 'REALIZADO', rotulo: 'Atendido (encerrado e realizado)' },
          { codigo: 'ENCERRADO_SEM_REGISTRO', rotulo: 'Encerrado sem registro (não conta como realizado)' },
          { codigo: 'NAO_COMPARECEU', rotulo: 'Não compareceu (entra cancelado e o agendamento fica como está)' },
        ],
        valores: [
          { chave: 'ATENDIDO', exemplo: 'Atendido', linhas: 11, codigo: 'REALIZADO', automatico: true },
          { chave: '7', exemplo: '7', linhas: 1, codigo: null, automatico: false },
        ],
      },
      {
        campo: 'tipo',
        rotulo: 'Tipo',
        opcoes: [
          { codigo: 'AMBULATORIAL', rotulo: 'Ambulatorial' },
          { codigo: 'ODONTOLOGICO', rotulo: 'Odontológico' },
        ],
        valores: [{ chave: '', exemplo: '(vazio)', linhas: 20, codigo: 'AMBULATORIAL', automatico: true }],
      },
    ];
    const previa: PreviaMigracao = {
      novos: [],
      alterados: [],
      vinculados: [],
      possiveisDuplicidades: [],
      recusados: [{ linha: 6, codigo: 'AT-005', motivo: 'AGENDAMENTO_NAO_IMPORTADO', campo: 'codigo_agendamento', mensagem: MOTIVOS_RECUSA.AGENDAMENTO_NAO_IMPORTADO, valor: 'A-999' }],
      duplicados: [{ linha: 27, codigo: 'AT-001', criterio: 'CODIGO', onde: 'ARQUIVO', linhaOriginal: 2, codigoOriginal: 'AT-001', dadosDiferentes: false }],
      avisos: [{ linha: 9, codigo: 'AT-008', motivo: 'AGENDAMENTO_EM_OUTRA_SITUACAO', campo: 'codigo_agendamento', valor: 'A-004: Faltou em 02/12/2026' }],
      cortadas: false,
      listas: [
        {
          chave: 'atendimentosNovos',
          rotulo: 'Atendimentos novos',
          descricao: 'Os atendimentos que a importação cria (amostra).',
          colunas: ['Código no sistema anterior', 'Início', 'Profissional', 'Situação', 'Agendamento'],
          itens: [
            { linha: 2, codigo: 'AT-001', valores: ['AT-001', '01/12/2026 08:00', 'Dra. Teste Sintética', 'Atendido', 'A-001'] },
            { linha: 9, codigo: 'AT-008', valores: ['AT-008', '02/12/2026 08:30', 'Dra. Teste Sintética', 'Atendido', 'A-004 (sem a ligação)'] },
          ],
          total: 16,
        },
        {
          chave: 'atendimentosAlterados',
          rotulo: 'Atendimentos que mudam',
          descricao: 'Atendimentos já importados que mudaram no sistema anterior: o que mudou é atualizado.',
          colunas: ['Código no sistema anterior', 'Código no OmniSaúde', 'O que muda'],
          itens: [],
          total: 0,
        },
        {
          chave: 'agendamentosAtendidos',
          rotulo: 'Agendamentos que mudam de situação',
          descricao: 'Agendados ou confirmados até hoje que a ligação com o atendimento marca como atendidos.',
          colunas: ['Código do agendamento no OmniSaúde', 'Situação no OmniSaúde', 'Passa a', 'Atendimento no sistema anterior'],
          itens: [{ linha: 3, codigo: 'AT-002', valores: [2, 'Agendado', 'Chegou', 'AT-002'] }],
          total: 2,
        },
      ],
      dePara,
    };
    const imp = {
      id: ID,
      entidade: 'ATENDIMENTOS',
      status: 'PREVIA',
      processamento: null,
      contagens: contagens(),
      previa,
      previaEm: '2026-12-10T12:00:00.000Z',
      expiraEm: null,
      mapeamento: { codigo_atendimento: 0 },
      avisos: ['1 valor(es) do arquivo sem correspondência no de-para: escolha o que cada um é no OmniSaúde e gere a prévia de novo (senão as linhas com eles ficam de fora).'],
      erro: null,
    } as unknown as DetalheMigracao;
    const html = renderToStaticMarkup(createElement(EtapaPrevia, { imp, onResposta: () => {}, onRemapear: () => {}, onRecomecar: () => {} }));
    // Os números próprios, sem as possíveis duplicidades das pessoas.
    expect(html).toContain('Sem a ligação com o agendamento');
    expect(html).toContain('Agendamentos que passam a atendidos');
    expect(html).toContain('Encerrados sem registro');
    expect(html).not.toContain('Possíveis duplicidades');
    // Os motivos, com o texto e a ressalva das entidades que não são pessoas.
    expect(html).toContain(MOTIVOS_AVISO.AGENDAMENTO_EM_OUTRA_SITUACAO);
    expect(html).toContain(MOTIVOS_RECUSA.PROFISSIONAL_NAO_ENCONTRADO);
    expect(html).toContain('A linha entra, com a ressalva (fica nas pendências).');
    // O de-para da situação e do tipo: o valor vazio tem rótulo próprio; o sem correspondência pede a escolha.
    expect(html).toContain('<label for="mig-depara-situacao-7" class="font-medium text-slate-900">7</label>');
    expect(html).toContain('<label for="mig-depara-tipo-" class="font-medium text-slate-900">(vazio)</label>');
    expect(html.match(/Reconhecido/g)).toHaveLength(2);
    expect(html).toContain('1 valor(es) sem correspondência');
    // As listas da entidade no lugar das de pessoas; a aba aberta é a dos recusados, com o motivo e o valor do arquivo.
    expect(html).toContain('Atendimentos novos (16)');
    expect(html).toContain('Atendimentos que mudam (0)');
    expect(html).toContain('Agendamentos que mudam de situação (2)');
    expect(html).not.toContain('Já cadastrados (');
    expect(html).toContain(MOTIVOS_RECUSA.AGENDAMENTO_NAO_IMPORTADO);
    expect(html).toContain('A-999');
  });

  it('conferência: as tabelas por mês e por profissional (ou destino) comparam, de início, o total; os avisos da aplicação dizem o que conferir', () => {
    const linha = (categoria: string, rotulo: string, origem: number, destino: number, recusados: number) => ({
      categoria,
      rotulo,
      origem,
      recusados,
      duplicados: 0,
      unificados: 0,
      saldoOutraCategoria: 0,
      destino,
      diferenca: origem - destino,
      naoExplicada: 0,
    });
    const conferencia = (entidade: 'ATENDIMENTOS' | 'ENCAMINHAMENTOS', tabelas: TabelaConferencia[], avisos: AvisoMigracao[]) => {
      const plural = entidade === 'ATENDIMENTOS' ? 'Atendimentos' : 'Encaminhamentos';
      const [origem, destino, recusados] = entidade === 'ATENDIMENTOS' ? [27, 16, 10] : [18, 8, 9];
      const imp = {
        id: ID,
        entidade,
        status: 'APLICADA',
        processamento: null,
        ultimaAplicada: true,
        aplicadoPor: 'Gestora Teste',
        concluidoEm: '2026-12-10T12:10:00.000Z',
        resultado: { ...contagens(), lotes: 1, recusadosNaAplicacao: [], avisosNaAplicacao: avisos },
        conferencia: {
          geradaEm: '2026-12-10T12:10:00.000Z',
          referencia: '2026-12-10',
          totais: { origem, recusados, duplicados: 1, aceitos: destino, unificados: 0, semDestino: 0, destino, diferenca: origem - destino, naoExplicada: 0, confere: true },
          quebras: [{ dimensao: 'MES', rotulo: 'Mês', linhas: [linha('2026-11', 'nov/2026', origem, destino, recusados)] }],
          rotulos: { origem: `${plural} no arquivo`, destino: `${plural} no OmniSaúde ligados ao arquivo` },
          tabelas,
        },
      } as unknown as DetalheMigracao;
      return renderToStaticMarkup(createElement(EtapaConferencia, { imp, onAtualizada: () => {}, onRecomecar: () => {} }));
    };

    const colunasAt = [
      { chave: 'REALIZADOS', rotulo: 'Realizados' },
      { chave: 'SEM_REGISTRO', rotulo: 'Encerrados sem registro' },
      { chave: 'EVASAO', rotulo: 'Evasão' },
      { chave: 'CANCELADOS', rotulo: 'Cancelados', dica: 'Também os de quem não compareceu: ficam fora das contagens de atendimento' },
      { chave: 'TOTAL', rotulo: 'Atendimentos', dica: 'Todos, sem os cancelados' },
      { chave: 'EXECUTADOS', rotulo: 'Executados (AG07)', dica: 'Realizados ligados a um agendamento' },
      { chave: 'SEM_AGENDA', rotulo: 'Sem Agenda (AG09)', dica: 'Sem agendamento, fora os cancelados' },
    ];
    const at = conferencia(
      'ATENDIMENTOS',
      [
        {
          chave: 'ATENDIMENTOS_POR_MES',
          titulo: 'Atendimentos por mês',
          descricao: 'Os atendimentos desta importação no OmniSaúde, pela data do início.',
          rotuloLinha: 'Mês',
          colunas: colunasAt,
          linhas: [{ chave: '2026-11', rotulo: 'nov/2026', valores: [12, 1, 1, 2, 14, 4, 10] }],
          total: [12, 1, 1, 2, 14, 4, 10],
        },
        {
          chave: 'ATENDIMENTOS_POR_PROFISSIONAL',
          titulo: 'Atendimentos por mês e profissional',
          descricao: 'Os mesmos atendimentos por mês e profissional.',
          rotuloLinha: 'Mês e profissional',
          colunas: colunasAt,
          linhas: [{ chave: '2026-11|u1', rotulo: 'nov/2026 · Dra. Teste Sintética', valores: [12, 1, 1, 2, 14, 4, 10] }],
          total: [12, 1, 1, 2, 14, 4, 10],
        },
      ],
      [{ linha: 9, codigo: 'AT-008', motivo: 'AGENDAMENTO_COM_OUTRO_ATENDIMENTO', campo: 'codigo_agendamento', valor: 'A-007' }],
    );
    expect(at).toContain('Atendimentos no arquivo: 27. Atendimentos no OmniSaúde ligados ao arquivo: 16.');
    expect(at).toContain('Atendimentos por mês e profissional');
    // A comparação começa pelo total (sem os cancelados), nas duas tabelas.
    expect(at.match(/<option value="TOTAL" selected="">Atendimentos<\/option>/g)).toHaveLength(2);
    expect(at).toContain('aria-label="Atendimentos no legado, nov/2026"');
    expect(at).toContain('aria-label="Atendimentos no legado, nov/2026 · Dra. Teste Sintética"');
    expect(at).toContain('<span class="font-medium">Sem Agenda (AG09):</span> Sem agendamento, fora os cancelados.');
    expect(at).toContain('Avisos da aplicação (1)');
    expect(at).toContain('o que o OmniSaúde mudou depois da importação ficou como estava');
    expect(at).toContain(MOTIVOS_AVISO.AGENDAMENTO_COM_OUTRO_ATENDIMENTO);

    const en = conferencia(
      'ENCAMINHAMENTOS',
      [
        {
          chave: 'ENCAMINHAMENTOS_POR_DESTINO',
          titulo: 'Encaminhamentos por mês e destino',
          descricao: 'Os mesmos encaminhamentos por mês e destino.',
          rotuloLinha: 'Mês e destino',
          colunas: [
            { chave: 'PENDENTES', rotulo: 'Pendentes' },
            { chave: 'AGENDADOS', rotulo: 'Agendados' },
            { chave: 'REALIZADOS', rotulo: 'Realizados' },
            { chave: 'CONTRARREFERENCIA', rotulo: 'Com contrarreferência' },
            { chave: 'CANCELADOS', rotulo: 'Cancelados' },
            { chave: 'TOTAL', rotulo: 'Encaminhamentos', dica: 'Todos, também os cancelados' },
          ],
          linhas: [{ chave: '2026-11|ORTOPEDIA', rotulo: 'nov/2026 · Ortopedia', valores: [2, 2, 2, 1, 1, 8] }],
          total: [2, 2, 2, 1, 1, 8],
        },
      ],
      [{ linha: 5, codigo: 'E-004', motivo: 'SOLICITANTE_NAO_ENCONTRADO', campo: 'cpf_solicitante', valor: 'Enfermeira Sintética' }],
    );
    expect(en).toContain('Encaminhamentos no arquivo: 18. Encaminhamentos no OmniSaúde ligados ao arquivo: 8.');
    expect(en).toContain('<option value="TOTAL" selected="">Encaminhamentos</option>');
    expect(en).toContain('aria-label="Encaminhamentos no legado, nov/2026 · Ortopedia"');
    expect(en).toContain('quem encaminhou sem usuário no OmniSaúde fica guardado no encaminhamento (o nome e o CPF)');
    expect(en).toContain(MOTIVOS_AVISO.SOLICITANTE_NAO_ENCONTRADO);
    expect(en).not.toContain('confira na agenda');
  });
});
