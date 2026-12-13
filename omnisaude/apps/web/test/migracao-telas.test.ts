import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COLUNAS_PESSOAS, ENTIDADES_MIGRACAO, ROLE_PERMISSIONS, type ContagensMigracao, type DetalheMigracao, type EntidadeMigracao, type EntidadeMigracaoInfo, type LinhaConferencia } from '@omnisaude/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IndicadorDeEtapas } from '../src/components/migracao/assistente';
import { EtapaEntidade, EtapaMapeamento } from '../src/components/migracao/etapas-envio';
import { EtapaAplicacao } from '../src/components/migracao/etapas-resultado';
import {
  anuncioDaImportacao,
  colunasNaoLidas,
  conferirArquivoMigracao,
  consultaDoEnvio,
  descricaoDoArquivo,
  errosDaApiNoMapeamento,
  etapaDaImportacao,
  etapasNavegaveis,
  explicacaoDaLinha,
  gravadoAteAgora,
  letraDaColuna,
  motivosContados,
  numerosDaPrevia,
  percentual,
  rotuloDaColuna,
  situacaoDaImportacao,
} from '../src/components/migracao/regras';
import { itensDoMenu } from '../src/lib/nav';

/*
 * Fase 1, entrega 1 (migração do legado): a tela Administração > Migração do legado. O assistente mostra a etapa de cada
 * situação da importação, confere o arquivo e o mapeamento no próprio campo, resume a prévia e explica a conferência;
 * o indicador de etapas e os campos são acessíveis; a aba e o menu aparecem só para quem importa (a gestão).
 */

const fonte = (caminho: string) => readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), 'utf8');

const contagens = (c: Partial<ContagensMigracao> = {}): ContagensMigracao => ({
  linhas: 14,
  novos: 4,
  alterados: 1,
  iguais: 2,
  vinculados: 2,
  recusados: 3,
  duplicadosNoArquivo: 2,
  duplicadosNaBase: 1,
  possiveisDuplicidades: 1,
  comAviso: 1,
  motivosRecusa: { CPF_INVALIDO: 1, SEM_NOME: 2 },
  motivosAviso: { TELEFONE_INVALIDO: 1 },
  criteriosDuplicado: {},
  criteriosVinculo: {},
  ...c,
});

const estrutura = {
  formato: 'CSV' as const,
  codificacao: 'LATIN1' as const,
  separador: ',',
  planilha: null,
  planilhas: [],
  linhaCabecalho: 1,
  colunas: [
    { indice: 0, cabecalho: 'Cód. Paciente', exemplos: ['AP-1', 'AP-2'] },
    { indice: 1, cabecalho: 'Nome', exemplos: ['Ana Teste'] },
    { indice: 2, cabecalho: 'Nascimento', exemplos: [] },
    { indice: 3, cabecalho: 'Sexo', exemplos: ['F'] },
    { indice: 4, cabecalho: 'Observação', exemplos: [] },
  ],
  avisos: [],
};

describe('etapas do assistente', () => {
  it('a etapa vem da situação da importação; antes do envio, da escolha da pessoa', () => {
    expect(etapaDaImportacao(null, 'MODELO')).toBe('MODELO');
    expect((['RECEBIDA', 'PROCESSANDO', 'PREVIA', 'APLICANDO', 'APLICADA', 'DESCARTADA'] as const).map((status) => etapaDaImportacao({ status }, 'ENTIDADE'))).toEqual([
      'MAPEAMENTO',
      'PREVIA',
      'PREVIA',
      'APLICACAO',
      'CONFERENCIA',
      'ARQUIVO',
    ]);
    expect(etapasNavegaveis(null)).toEqual(['ENTIDADE', 'MODELO', 'ARQUIVO']);
    expect(etapasNavegaveis({ status: 'PREVIA', processamento: null })).toEqual(['MAPEAMENTO', 'PREVIA']);
    expect(etapasNavegaveis({ status: 'APLICANDO', processamento: null })).toEqual([]);
  });

  it('indicador: lista ordenada com a etapa atual marcada, o estado em texto e só as etapas que abrem como botão', () => {
    const html = renderToStaticMarkup(createElement(IndicadorDeEtapas, { atual: 'ARQUIVO', navegaveis: ['ENTIDADE', 'MODELO', 'ARQUIVO'], onAbrir: () => {} }));
    expect(html).toContain('aria-label="Etapas da migração"');
    expect(html).toContain('<ol');
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain('Arquivo<span class="sr-only">, etapa 3 de 7, atual</span>');
    expect(html).toContain('Entidade<span class="sr-only">, etapa 1 de 7, concluída</span>');
    expect(html).toContain('Prévia<span class="sr-only">, etapa 5 de 7, a fazer</span>');
    // Entidade e Modelo abrem (botão); a atual e as que faltam, não.
    expect(html.match(/<button/g)).toHaveLength(2);
  });

  it('situação no histórico: interrompida, aplicada com diferença na conferência, expirada', () => {
    expect(situacaoDaImportacao({ status: 'APLICANDO', processamento: null, expirada: false, confere: null })).toEqual({ rotulo: 'Aplicação interrompida', tom: 'amber' });
    expect(situacaoDaImportacao({ status: 'APLICADA', processamento: null, expirada: false, confere: false }).tom).toBe('red');
    expect(situacaoDaImportacao({ status: 'APLICADA', processamento: null, expirada: false, confere: true })).toEqual({ rotulo: 'Aplicada', tom: 'green' });
    expect(situacaoDaImportacao({ status: 'DESCARTADA', processamento: null, expirada: true, confere: null }).rotulo).toBe('Expirada');
    // A aplicação parada que foi encerrada (descartada depois de começar): o que foi gravado ficou.
    expect(situacaoDaImportacao({ status: 'DESCARTADA', processamento: null, expirada: false, confere: null, aplicacaoIniciadaEm: '2026-12-08T12:00:00.000Z' })).toEqual({
      rotulo: 'Aplicação encerrada no meio',
      tom: 'amber',
    });
    expect(situacaoDaImportacao({ status: 'DESCARTADA', processamento: null, expirada: false, confere: null, aplicacaoIniciadaEm: null }).rotulo).toBe('Descartada');
  });

  it('aplicação parada: retomar ou encerrar sem terminar (o que foi gravado fica), com o que já entrou na confirmação', () => {
    const imp = {
      id: '0193f1f1-0000-7000-8000-000000000002',
      entidade: 'PESSOAS',
      status: 'APLICANDO',
      processamento: null,
      progresso: { processados: 4, total: 6 },
      resultado: { ...contagens({ novos: 3, alterados: 1, vinculados: 0, recusados: 0 }), recusadosNaAplicacao: [], lotes: 2 },
      erro: { codigo: 'ERRO_INTERNO', mensagem: 'Erro interno durante a aplicação. Retome: ela continua de onde parou, sem repetir o que já foi gravado.' },
    } as unknown as DetalheMigracao;
    const html = renderToStaticMarkup(createElement(EtapaAplicacao, { imp, onResposta: () => {} }));
    expect(html).toContain('A aplicação parou no meio');
    expect(html).toContain('Retomar a aplicação');
    expect(html).toContain('Encerrar sem terminar');
    expect(html).toContain('encerre a aplicação');
    // Em andamento, nem retomar nem encerrar.
    const andamento = renderToStaticMarkup(createElement(EtapaAplicacao, { imp: { ...imp, processamento: { etapa: 'APLICANDO', desde: '', atualizadoEm: '' } }, onResposta: () => {} }));
    expect(andamento).not.toContain('Encerrar sem terminar');
    expect(andamento).not.toContain('Retomar a aplicação');
    expect(gravadoAteAgora({ novos: 3, alterados: 1, vinculados: 0 })).toBe('3 novos, 1 alterado e 0 vinculados');
    expect(gravadoAteAgora({ novos: 0, alterados: 0, vinculados: 0 })).toBe('nenhum cadastro novo, alterado ou vinculado até aqui');
    expect(gravadoAteAgora(null)).toBe('nenhum cadastro novo, alterado ou vinculado até aqui');
  });
});

describe('arquivo e mapeamento', () => {
  it('confere o arquivo no campo: obrigatório, .xls antigo, extensão, vazio e tamanho', () => {
    expect(conferirArquivoMigracao(null)).toMatch(/Escolha o arquivo/);
    expect(conferirArquivoMigracao({ name: 'base.xls', size: 10 })).toMatch(/\.xls/);
    expect(conferirArquivoMigracao({ name: 'base.pdf', size: 10 })).toMatch(/CSV, TXT ou XLSX/);
    expect(conferirArquivoMigracao({ name: 'base.csv', size: 0 })).toMatch(/vazio/);
    expect(conferirArquivoMigracao({ name: 'base.xlsx', size: 61 * 1024 * 1024 })).toMatch(/60 MB/);
    expect(conferirArquivoMigracao({ name: 'BASE.CSV', size: 10 })).toBeNull();
  });

  it('consulta do envio, letra e rótulo da coluna, colunas não lidas e a descrição do arquivo', () => {
    expect(consultaDoEnvio({ entidade: 'PESSOAS', nome: 'base de pessoas.csv', sistema: 'ASSESSOR_PUBLICO', codificacao: '' })).toBe('?entidade=PESSOAS&nome=base+de+pessoas.csv&sistema=ASSESSOR_PUBLICO');
    expect(consultaDoEnvio({ entidade: 'PESSOAS', nome: 'a.csv', sistema: 'OUTRO', codificacao: 'LATIN1' })).toContain('&codificacao=LATIN1');
    expect([0, 25, 26, 27, 51, 52].map(letraDaColuna)).toEqual(['A', 'Z', 'AA', 'AB', 'AZ', 'BA']);
    expect(rotuloDaColuna(estrutura.colunas[0]!)).toBe('A · Cód. Paciente (ex.: AP-1, AP-2)');
    expect(rotuloDaColuna(estrutura.colunas[2]!)).toBe('C · Nascimento');
    expect(colunasNaoLidas(estrutura, { codigo_legado: 0, nome: 1, data_nascimento: 2, sexo: 3, cpf: null })).toEqual(['Observação']);
    expect(descricaoDoArquivo(estrutura)).toBe('CSV · Latin-1 (Windows-1252) · separador vírgula · 5 coluna(s) · cabeçalho na linha 1');
  });

  it('erros do mapeamento devolvidos pela API vão para o campo', () => {
    expect(
      errosDaApiNoMapeamento([
        { path: 'mapeamento.nome', message: 'Escolha a coluna' },
        { path: 'outro', message: 'x' },
      ]),
    ).toEqual({ nome: 'Escolha a coluna' });
    expect(errosDaApiNoMapeamento(null)).toEqual({});
  });

  it('etapa do mapeamento: um seletor rotulado por campo, obrigatórios marcados, a coluna repetida com erro no próprio campo', () => {
    const imp = {
      id: '0193f1f1-0000-7000-8000-000000000001',
      arquivo: 'base.csv',
      tamanhoBytes: 2048,
      estrutura,
      mapeamento: { codigo_legado: 0, nome: 1, data_nascimento: 2, sexo: 3, nome_social: 1 },
      origemMapeamento: 'AUTOMATICO',
      avisos: [],
      erro: null,
    } as unknown as DetalheMigracao;
    const html = renderToStaticMarkup(createElement(EtapaMapeamento, { imp, colunas: [...COLUNAS_PESSOAS], onResposta: () => {}, onRecomecar: () => {} }));
    expect(html.match(/<select/g)).toHaveLength(COLUNAS_PESSOAS.length);
    expect(html).toContain('<label class="text-sm font-medium text-slate-700" for="mig-map-nome">Nome civil');
    expect(html.match(/aria-required="true"/g)).toHaveLength(COLUNAS_PESSOAS.filter((c) => c.obrigatoria).length);
    expect(html).toContain('— Nenhuma coluna —');
    expect(html).toContain('A · Cód. Paciente (ex.: AP-1, AP-2)');
    // A mesma coluna em dois campos aparece na hora, no campo que a repete.
    expect(html).toContain('id="mig-map-nome_social-erro"');
    expect(html).toMatch(/A mesma coluna já está em &quot;Nome civil&quot;/);
    expect(html).toContain('Colunas do arquivo que não serão lidas:</span> Observação.');
    expect(html).toContain('Reconhecido pelos nomes das colunas');
  });

  it('etapa da entidade: escolha por rádio; a entidade de uma entrega que ainda não chegou aparece travada, com a entrega', () => {
    const entidades: EntidadeMigracaoInfo[] = (Object.keys(ENTIDADES_MIGRACAO) as EntidadeMigracao[]).map((e) => ({ entidade: e, ...ENTIDADES_MIGRACAO[e], colunas: [] }));
    // Pessoas (entrega 1), as agendas, as cotas do dia e os agendamentos (entrega 2), os atendimentos e os encaminhamentos (entrega 3): todas abertas.
    const abertas = renderToStaticMarkup(createElement(EtapaEntidade, { entidades, valor: 'PESSOAS', onEscolher: () => {}, onContinuar: () => {} }));
    expect(abertas.match(/type="radio"/g)).toHaveLength(6);
    expect(abertas).not.toContain('disabled=""');
    expect(abertas).toContain('<legend');
    // A que a API ainda não oferecer fica travada, com a entrega em que chega e sem o "Depois de".
    const futura = entidades.map((e) => (e.entidade === 'ENCAMINHAMENTOS' ? { ...e, disponivel: false } : e));
    const html = renderToStaticMarkup(createElement(EtapaEntidade, { entidades: futura, valor: 'PESSOAS', onEscolher: () => {}, onContinuar: () => {} }));
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toContain('Entrega 3');
    expect(html).not.toContain('Depois de: Atendimentos');
  });
});

describe('prévia, aplicação e conferência', () => {
  it('números da prévia na ordem da tela, com os duplicados no arquivo e na base', () => {
    const n = numerosDaPrevia(contagens());
    expect(n.map((x) => x.chave)).toEqual(['linhas', 'novos', 'alterados', 'iguais', 'vinculados', 'recusados', 'duplicados', 'possiveis', 'avisos']);
    expect(n.find((x) => x.chave === 'duplicados')).toMatchObject({ valor: 3, dica: '2 no arquivo, 1 na base', tom: 'warn' });
    expect(n.find((x) => x.chave === 'recusados')!.tom).toBe('bad');
    expect(numerosDaPrevia(contagens({ recusados: 0 })).find((x) => x.chave === 'recusados')!.tom).toBe('default');
  });

  it('motivos com o texto, do mais frequente ao menos', () => {
    const m = motivosContados(contagens());
    expect(m.recusa).toEqual([
      { motivo: 'SEM_NOME', texto: 'Sem o nome', quantidade: 2 },
      { motivo: 'CPF_INVALIDO', texto: 'CPF inválido', quantidade: 1 },
    ]);
    expect(m.aviso[0]).toMatchObject({ motivo: 'TELEFONE_INVALIDO', quantidade: 1 });
  });

  it('percentual da aplicação e a explicação de cada categoria da conferência', () => {
    expect(percentual(null)).toBe(0);
    expect(percentual({ processados: 6, total: 10 })).toBe(60);
    expect(percentual({ processados: 0, total: 0 })).toBe(0);
    const linha = (l: Partial<LinhaConferencia>): LinhaConferencia => ({
      categoria: 'F',
      rotulo: 'Feminino',
      origem: 10,
      recusados: 0,
      duplicados: 0,
      unificados: 0,
      saldoOutraCategoria: 0,
      destino: 10,
      diferenca: 0,
      naoExplicada: 0,
      ...l,
    });
    expect(explicacaoDaLinha(linha({}))).toBe('Sem diferença');
    expect(explicacaoDaLinha(linha({ destino: 5, diferenca: 5, recusados: 2, duplicados: 1, unificados: 1, saldoOutraCategoria: 1 }))).toBe(
      '2 recusada(s), 1 duplicada(s), 1 unificada(s) depois, 1 em outra categoria no OmniSaúde',
    );
    expect(explicacaoDaLinha(linha({ destino: 11, diferenca: -1, saldoOutraCategoria: -1 }))).toBe('1 vinda(s) de outra categoria');
    expect(explicacaoDaLinha(linha({ destino: 9, diferenca: 1, naoExplicada: 1 }))).toBe('1 sem explicação');
  });

  it('anúncio para o leitor de tela a cada mudança de situação', () => {
    const base = { contagens: contagens(), resultado: null, progresso: { processados: 3, total: 12 }, processamento: null, erro: null, conferencia: null };
    expect(anuncioDaImportacao({ ...base, status: 'PREVIA' })).toBe('Prévia pronta: 4 novos, 1 alterados, 3 recusados.');
    expect(anuncioDaImportacao({ ...base, status: 'APLICANDO', processamento: { etapa: 'APLICANDO', desde: '', atualizadoEm: '' } })).toBe('Aplicando: 25%.');
    expect(anuncioDaImportacao({ ...base, status: 'APLICANDO', erro: { codigo: 'APLICACAO_INTERROMPIDA', mensagem: 'A aplicação foi interrompida.' } })).toBe('A aplicação foi interrompida.');
    expect(anuncioDaImportacao({ ...base, status: 'DESCARTADA' })).toBe('Importação descartada.');
    expect(anuncioDaImportacao({ ...base, status: 'DESCARTADA', aplicacaoIniciadaEm: '2026-12-08T12:00:00.000Z' })).toBe('Aplicação encerrada no meio: o que já foi gravado ficou.');
  });
});

describe('acesso: só a gestão importa', () => {
  it('o item Administração aparece para quem só importa; a recepção não vê', () => {
    const sessao = (permissions: string[]) => ({ permissions, modulos: undefined }) as unknown as Parameters<typeof itensDoMenu>[0];
    expect(itensDoMenu(sessao(['migracao.importar'])).map((i) => i.href)).toContain('/administracao');
    expect(itensDoMenu(sessao([...ROLE_PERMISSIONS.RECEPCAO])).map((i) => i.href)).not.toContain('/administracao');
    expect(ROLE_PERMISSIONS.GESTOR).toContain('migracao.importar');
    for (const papel of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]) if (papel !== 'GESTOR') expect(ROLE_PERMISSIONS[papel], papel).not.toContain('migracao.importar');
  });

  it('a aba "Migração do legado" da Administração depende da permissão', () => {
    const pagina = fonte('../src/app/(app)/administracao/page.tsx');
    expect(pagina).toContain("session.can('migracao.importar') ? [{ value: 'migracao', label: 'Migração do legado' }]");
    expect(pagina).toContain('<MigracaoLegado />');
  });
});
