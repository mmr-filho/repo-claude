import { cnsFromBase, COLUNAS_PESSOAS, completeCpf, EXEMPLO_DOCUMENTOS, sugerirMapeamento } from '@omnisaude/shared';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { lerTabela, serialParaData, type TabelaLida } from '../src/modules/migracao/leitura';
import { modeloCsv, modeloXlsx } from '../src/modules/migracao/modelo';
import { categoriasDaLinha, lerDataDoLegado, normalizarPessoa } from '../src/modules/migracao/pessoas';
import { ClassificadorDoArquivo } from '../src/modules/migracao/processamento';

/*
 * Fase 1, entrega 1 (migração do legado): a leitura do arquivo (CSV com codificação e separador detectados, planilha
 * XLSX sem pacote novo), o modelo para baixar e a normalização das pessoas, sem banco. Dados sintéticos: CPF e CNS com
 * dígitos calculados, nomes inventados.
 */

const cpf = (n: number) => completeCpf(String(810_000_000 + n));
const cns = (n: number) => cnsFromBase(String(28_100_000_000 + n));
const linhas = (t: TabelaLida) => [...t.linhas()];
const HOJE = '2026-12-08';

/** Latin-1 (Windows-1252) de um texto com os acentos do português. */
const latin1 = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));

/** Planilha XLSX mínima com strings compartilhadas, célula de data (formato 14), número e texto em linha. */
function planilha(opcoes: { date1904?: boolean } = {}) {
  const ss = ['codigo', 'nome', 'nascimento', 'sexo', 'cpf', 'cns', 'mae', 'AP-1', 'Joana D&apos;Arc Teste', 'F'];
  const si = ss.map((t) => `<si><t>${t}</t></si>`).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c><c r="G1" t="s"><v>6</v></c></row>
<row r="2"><c r="A2" t="s"><v>7</v></c><c r="B2" t="s"><v>8</v></c><c r="C2" s="1"><v>${opcoes.date1904 ? 29645 : 31107}</v></c><c r="D2" t="s"><v>9</v></c><c r="E2"><v>${Number(cpf(1))}</v></c><c r="F2"><v>${cns(1)}</v></c><c r="G2" t="inlineStr"><is><r><t>Maria </t></r><r><t>Teste</t></r></is></c></row>
<row r="4"><c r="A4"><v>1002</v></c><c r="B4" t="str"><f>CONCAT("Rosa","")</f><v>Rosa Lima Teste</v></c><c r="C4" t="inlineStr"><is><t>02/03/1990</t></is></c><c r="D4" t="inlineStr"><is><t>M</t></is></c></row>
</sheetData></worksheet>`;
  const styles = `<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`;
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    'xl/workbook.xml': strToU8(
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${opcoes.date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets><sheet name="Leia-me" sheetId="2" r:id="rId2"/><sheet name="Dados" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="x"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml" Type="x"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(`<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${si}</sst>`),
    'xl/styles.xml': strToU8(styles),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
    'xl/worksheets/sheet2.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Instruções</t></is></c></row></sheetData></worksheet>'),
  });
}

describe('leitura do CSV', () => {
  it('UTF-8 com BOM e ponto e vírgula; aspas, aspas dobradas e quebra de linha dentro de aspas; linhas vazias puladas', () => {
    const t = lerTabela(strToU8('﻿codigo;nome;obs\r\n1;"Ana; da Silva";"disse ""oi""\nde novo"\r\n\r\n2;Bruno;\r\n'));
    expect(t).toMatchObject({ formato: 'CSV', codificacao: 'UTF8', separador: ';', linhaCabecalho: 1, cabecalhos: ['codigo', 'nome', 'obs'] });
    expect(linhas(t)).toEqual([
      { linha: 2, valores: ['1', 'Ana; da Silva', 'disse "oi"\nde novo'] },
      { linha: 5, valores: ['2', 'Bruno', ''] },
    ]);
  });

  it('Latin-1 (sem UTF-8 válido) é detectado, com aviso; a codificação escolhida no envio vale', () => {
    const bytes = latin1('codigo,nome,bairro\n7,João Conceição,São José\n');
    const t = lerTabela(bytes);
    expect(t.codificacao).toBe('LATIN1');
    expect(t.separador).toBe(',');
    expect(linhas(t)[0]!.valores).toEqual(['7', 'João Conceição', 'São José']);
    expect(t.avisos.join(' ')).toMatch(/Latin-1/);
    // Forçado como UTF-8, os bytes inválidos viram o caractere de substituição (a prévia mostra o problema).
    expect(linhas(lerTabela(bytes, { codificacao: 'UTF8' }))[0]!.valores[1]).toContain('�');
  });

  it('tabulação e barra vertical; comentários do modelo e título antes do cabeçalho são pulados', () => {
    const tab = lerTabela(strToU8('# comentário; com separador\nRelatório de pessoas\ncodigo\tnome\n9\tCarla\n'));
    expect(tab).toMatchObject({ separador: '\t', linhaCabecalho: 3, cabecalhos: ['codigo', 'nome'] });
    expect(linhas(tab)).toEqual([{ linha: 4, valores: ['9', 'Carla'] }]);
    expect(tab.avisos.join(' ')).toMatch(/1 linha\(s\) antes do cabeçalho/);
    expect(lerTabela(strToU8('a|b|c\n1|2|3')).separador).toBe('|');
  });

  it('o caractere nulo e os de controle saem do valor; UTF-16 com marca é lido', () => {
    expect(linhas(lerTabela(strToU8('a;b\n1\u0000;x\u0007y\n')))[0]!.valores).toEqual(['1', 'xy']);
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...'a\tb\r\n1\t2\r\n'].flatMap((c) => [c.charCodeAt(0), 0])]);
    const t = lerTabela(utf16);
    expect(t.codificacao).toBe('UTF16');
    expect(linhas(t)[0]!.valores).toEqual(['1', '2']);
  });

  it('recusa o arquivo sem cabeçalho, a planilha antiga (.xls) e o PDF', () => {
    expect(() => lerTabela(strToU8('só uma coluna\n'))).toThrow(/cabeçalho/);
    expect(() => lerTabela(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]))).toThrow(/\.xls/);
    expect(() => lerTabela(strToU8('%PDF-1.7 ...'))).toThrow(/PDF/);
  });
});

describe('leitura da planilha XLSX', () => {
  it('pula a folha de instruções; strings compartilhadas, entidades, data com formato, número inteiro, texto em linha e fórmula', () => {
    const t = lerTabela(planilha());
    expect(t).toMatchObject({ formato: 'XLSX', planilha: 'Dados', planilhas: ['Leia-me', 'Dados'], cabecalhos: ['codigo', 'nome', 'nascimento', 'sexo', 'cpf', 'cns', 'mae'] });
    const [a, b] = linhas(t);
    // 31107 é 01/03/1985 na base 1900; o CPF e o CNS guardados como número saem com todos os dígitos.
    expect(a).toEqual({ linha: 2, valores: ['AP-1', "Joana D'Arc Teste", '1985-03-01', 'F', cpf(1), cns(1), 'Maria Teste'] });
    expect(b).toEqual({ linha: 4, valores: ['1002', 'Rosa Lima Teste', '02/03/1990', 'M'] });
  });

  it('base de datas 1904 (Mac) e o dia 60 da base 1900 (29/02/1900, que não existe)', () => {
    expect(linhas(lerTabela(planilha({ date1904: true })))[0]!.valores[2]).toBe('1985-03-01');
    expect(serialParaData(60, false)).toBeNull();
    expect(serialParaData(59, false)).toBe('1900-02-28');
    expect(serialParaData(61, false)).toBe('1900-03-01');
    expect(serialParaData(45999, false)).toBe('2025-12-08');
  });

  it('zip que não é planilha é recusado com mensagem', () => {
    expect(() => lerTabela(zipSync({ 'a.txt': strToU8('x') }))).toThrow(/pasta de trabalho/);
  });

  it('planilha salva pelo LibreOffice: o formato padrão gravado como "General" personalizado não é data; o de data continua data', () => {
    // O LibreOffice grava o formato padrão como formato personalizado (numFmt 164 "General") e o usa no primeiro estilo, o
    // de toda célula sem formatação; a data vem como outro formato personalizado. Também: texto (@), o "General" com cor
    // na parte negativa, a notação científica, o número com texto entre aspas e a data com o código do idioma.
    const formatos = ['General', 'DD/MM/YYYY', '@', 'General;[Red]\\-General', '0.00E+00', '#,##0.00\\ "reais"', '[$-416]D/M/YYYY'];
    const estilos =
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `<numFmts count="${formatos.length}">${formatos.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${f.replace(/"/g, '&quot;')}"/>`).join('')}</numFmts>` +
      `<cellXfs count="${formatos.length}">${formatos.map((_, i) => `<xf numFmtId="${164 + i}" fontId="0" fillId="0" borderId="0" xfId="0" applyFont="false"/>`).join('')}</cellXfs></styleSheet>`;
    const cab = ['codigo_legado', 'nome', 'data_nascimento', 'numero', 'municipio_ibge', 'cep', 'raca_cor', 'peso', 'valor', 'data_obito'];
    const celula = (col: number, s: number, v: number) => `<c r="${'ABCDEFGHIJ'[col]}2" s="${s}" t="n"><v>${v}</v></c>`;
    const sheet =
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      `<row r="1">${cab.map((c, i) => `<c r="${'ABCDEFGHIJ'[i]}1" s="0" t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>` +
      `<row r="2">${celula(0, 0, 12345)}<c r="B2" s="0" t="inlineStr"><is><t>Pessoa Planilha Libre Teste</t></is></c>${celula(2, 1, 33003)}${celula(3, 0, 123)}${celula(4, 3, 1709500)}${celula(5, 2, 77400000)}${celula(6, 0, 3)}${celula(7, 4, 70)}${celula(8, 5, 10)}${celula(9, 6, 45999)}</row>` +
      '</sheetData></worksheet>';
    const xlsx = zipSync({
      'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="Planilha1" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/styles.xml': strToU8(estilos),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    });
    const t = lerTabela(xlsx);
    expect(t.cabecalhos).toEqual(cab);
    expect(linhas(t)[0]!.valores).toEqual(['12345', 'Pessoa Planilha Libre Teste', '1990-05-10', '123', '1709500', '77400000', '3', '70', '10', '2025-12-08']);
  });
});

describe('modelo para baixar', () => {
  it('CSV: BOM, comentários com a explicação de cada coluna, cabeçalho e a linha de exemplo; lido de volta, o exemplo é recusado', () => {
    const csv = modeloCsv('PESSOAS');
    expect(csv.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const texto = csv.toString('utf8');
    for (const c of COLUNAS_PESSOAS) expect(texto).toContain(`# ${c.campo}`);
    const t = lerTabela(new Uint8Array(csv));
    expect(t.cabecalhos).toEqual(COLUNAS_PESSOAS.map((c) => c.campo));
    const [exemplo] = linhas(t);
    expect(exemplo!.valores[0]).toBe('EXEMPLO-0001');
    const { mapeamento } = sugerirMapeamento(COLUNAS_PESSOAS, t.cabecalhos);
    expect(Object.values(mapeamento).every((i) => i !== null)).toBe(true);
    const valores = Object.fromEntries(Object.entries(mapeamento).map(([campo, i]) => [campo, exemplo!.valores[i!]!]));
    expect(normalizarPessoa(valores, { hoje: HOJE, planilha: false }).recusas.map((r) => r.motivo)).toEqual(['LINHA_EXEMPLO']);
    // Sem a marca de exemplo, a linha do modelo é uma pessoa válida (o CPF e o CNS do exemplo têm dígitos certos).
    const valida = normalizarPessoa({ ...valores, codigo_legado: 'AP-77' }, { hoje: HOJE, planilha: false });
    expect(valida.recusas).toEqual([]);
    expect(valida.pessoa).toMatchObject({ cpf: EXEMPLO_DOCUMENTOS.cpf, cns: EXEMPLO_DOCUMENTOS.cns, data_nascimento: '1985-03-15', sexo: 'F', telefone_celular: '63999990000' });
  });

  it('XLSX: folha de dados com as colunas de texto e a folha de instruções; a leitura acha a folha de dados', () => {
    const t = lerTabela(new Uint8Array(modeloXlsx('PESSOAS')));
    expect(t).toMatchObject({ formato: 'XLSX', planilha: 'Pessoas', planilhas: ['Pessoas', 'Instruções'] });
    expect(t.cabecalhos).toEqual(COLUNAS_PESSOAS.map((c) => c.campo));
    expect(linhas(t)[0]!.valores.slice(0, 5)).toEqual(['EXEMPLO-0001', 'Maria Exemplo da Silva', '', '15/03/1985', 'F']);
  });
});

describe('mapeamento automático', () => {
  it('pelo cabeçalho do modelo ou por sinônimo, sem acento nem caixa; uma coluna vai para um campo só; o salvo vale primeiro', () => {
    const cab = ['Cód. Paciente', 'Nome Completo', 'Data de Nascimento', 'SEXO', 'Nº do Cartão SUS', 'Celular', 'Telefone'];
    const auto = sugerirMapeamento(COLUNAS_PESSOAS, cab);
    expect(auto.origem).toBe('AUTOMATICO');
    expect(auto.mapeamento).toMatchObject({ codigo_legado: 0, nome: 1, data_nascimento: 2, sexo: 3, telefone_celular: 5, telefone_fixo: null });
    expect(auto.mapeamento.cns).toBeNull();
    const salvo = sugerirMapeamento(COLUNAS_PESSOAS, cab, { mapeamento: { cns: 'no_do_cartao_sus', telefone_fixo: 'telefone', telefone_celular: null, data_obito: null }, cabecalhos: cab });
    expect(salvo.origem).toBe('MISTO');
    expect(salvo.mapeamento).toMatchObject({ cns: 4, telefone_fixo: 6, telefone_celular: null });
    // O "nenhuma coluna" salvo não esconde a coluna que o arquivo em que foi salvo não tinha.
    const novo = sugerirMapeamento(COLUNAS_PESSOAS, [...cab, 'Data do Óbito'], { mapeamento: { telefone_celular: null, data_obito: null }, cabecalhos: cab });
    expect(novo.mapeamento).toMatchObject({ telefone_celular: null, data_obito: 7 });
  });
});

describe('normalização da pessoa', () => {
  const ctx = { hoje: HOJE, planilha: false };
  const base = { codigo_legado: 'AP-1', nome: 'MARIA DA  SILVA TESTE', data_nascimento: '01/02/1990', sexo: 'Feminino' };

  it('datas do legado: dd/mm/aaaa, aaaa-mm-dd, aaaammdd, ddmmaaaa e com hora; ano de 2 dígitos não', () => {
    expect(['01/02/1990', '1/2/1990', '01-02-1990', '1990-02-01', '1990/02/01', '19900201', '01021990', '01/02/1990 00:00:00', '1990-02-01T03:00:00Z'].map((d) => lerDataDoLegado(d, false))).toEqual(
      Array(9).fill('1990-02-01'),
    );
    expect(lerDataDoLegado('01/02/90', false)).toBeNull();
    expect(lerDataDoLegado('31/02/1990', false)).toBeNull();
    expect(lerDataDoLegado('32874', false)).toBeNull();
    expect(lerDataDoLegado('32874', true)).toBe('1990-01-01');
  });

  it('recusas com o motivo e o campo: sem nome, data inválida e futura, sexo, CPF e CNS inválidos, notação científica, óbito inválido', () => {
    const motivos = (v: Record<string, string>) => normalizarPessoa(v, ctx).recusas.map((r) => `${r.motivo}:${r.campo}`);
    expect(motivos({ ...base, nome: ' ' })).toEqual(['SEM_NOME:nome']);
    expect(motivos({ ...base, nome: 'Jo' })).toEqual(['NOME_INVALIDO:nome']);
    expect(motivos({ ...base, data_nascimento: '30/02/1990' })).toEqual(['NASCIMENTO_INVALIDO:data_nascimento']);
    expect(motivos({ ...base, data_nascimento: '01/01/2030' })).toEqual(['NASCIMENTO_FUTURO:data_nascimento']);
    expect(motivos({ ...base, data_nascimento: '' })).toEqual(['SEM_NASCIMENTO:data_nascimento']);
    expect(motivos({ ...base, sexo: 'I' })).toEqual(['SEXO_INVALIDO:sexo']);
    expect(motivos({ ...base, cpf: '123.456.789-00' })).toEqual(['CPF_INVALIDO:cpf']);
    expect(motivos({ ...base, cns: '123456789012345' })).toEqual(['CNS_INVALIDO:cns']);
    expect(motivos({ ...base, cns: '7,00123E+14' })).toEqual(['NOTACAO_CIENTIFICA:cns']);
    expect(motivos({ ...base, data_obito: '01/01/1980' })).toEqual(['OBITO_INVALIDO:data_obito']);
    expect(motivos({ ...base, codigo_legado: '' })).toEqual(['SEM_CODIGO:codigo_legado']);
    // Mais de um motivo na mesma linha: todos vão para a lista (a linha conta uma vez).
    expect(motivos({ ...base, cpf: '11111111111', sexo: 'X' })).toEqual(['SEXO_INVALIDO:sexo', 'CPF_INVALIDO:cpf']);
  });

  it('normaliza nome, documentos (zeros do legado são "sem"; CPF sem o zero à esquerda volta), telefones, CEP, UF por extenso e códigos', () => {
    const cpfComZero = completeCpf('012345678');
    const n = normalizarPessoa(
      {
        ...base,
        cpf: String(Number(cpfComZero)),
        cns: '000000000000000',
        raca_cor: 'parda',
        nacionalidade: 'Brasileira',
        telefone_celular: '+55 (63) 99999-1234',
        telefone_fixo: '0',
        cep: '7740000',
        uf: 'Tocantins',
        situacao: 'N',
        motivo_inativacao: 'Mudou de cidade',
        responsavel_nome: 'joana teste',
        responsavel_vinculo: 'Mãe',
      },
      ctx,
    );
    expect(n.recusas).toEqual([]);
    expect(n.pessoa).toMatchObject({
      nome: 'Maria da Silva Teste',
      data_nascimento: '1990-02-01',
      sexo: 'F',
      cpf: cpfComZero,
      cns: null,
      raca_cor: '03',
      nacionalidade: '010',
      telefone_celular: '63999991234',
      telefone_fixo: null,
      cep: '07740000',
      uf: 'TO',
      situacao: 'INATIVO',
      motivo_inativacao: 'Mudou de cidade',
      responsavel_nome: 'Joana Teste',
      responsavel_vinculo: 'MAE',
    });
  });

  it('avisos: o campo inválido fica vazio e a linha entra; o texto longo é cortado; etnia só com indígena', () => {
    const n = normalizarPessoa({ ...base, telefone_celular: '9999-0000', cep: '123', email: 'sem arroba', nis: '12', uf: 'XX', raca_cor: 'verde', etnia: '1234', logradouro: 'R'.repeat(170) }, ctx);
    expect(n.recusas).toEqual([]);
    expect(n.avisos.map((a) => a.motivo)).toEqual(['RACA_COR_INVALIDA', 'ETNIA_INVALIDA', 'TELEFONE_INVALIDO', 'EMAIL_INVALIDO', 'CEP_INVALIDO', 'TEXTO_CORTADO', 'UF_INVALIDA', 'NIS_INVALIDO']);
    expect(n.pessoa).toMatchObject({ telefone_celular: null, cep: null, email: null, nis: null, uf: null, raca_cor: '99', etnia: null });
    expect(n.pessoa!.logradouro).toHaveLength(150);
    // Só os campos que vieram ficam na pessoa: o que não veio não apaga nada no destino.
    expect(Object.keys(normalizarPessoa(base, ctx).pessoa!).sort()).toEqual(['codigo_legado', 'data_nascimento', 'nome', 'sexo']);
  });

  it('categorias da linha recusada: sexo e faixa pelo texto, documento inválido como categoria própria', () => {
    const c = categoriasDaLinha({ ...base, cpf: '123', municipio: 'gurupi', bairro: '' }, HOJE, false);
    expect(c).toMatchObject({ SEXO: { chave: 'F' }, FAIXA_ETARIA: { chave: '30-39' }, CPF: { chave: 'INVALIDO' }, CNS: { chave: 'SEM' }, MUNICIPIO: { chave: 'GURUPI' }, BAIRRO: { chave: 'NAO_INFORMADO' } });
  });
});

describe('duplicidade dentro do arquivo', () => {
  const ctx = { hoje: HOJE, planilha: false };
  const pessoa = (codigo: string, extra: Record<string, string> = {}) => ({ codigo_legado: codigo, nome: 'Ana Souza Teste', data_nascimento: '10/10/2000', sexo: 'F', ...extra });

  it('a primeira linha vale; código repetido, mesmo CPF da mesma pessoa e mesmo nome, nascimento e mãe são duplicados; CPF de outra pessoa é recusado', () => {
    const c = new ClassificadorDoArquivo(ctx, HOJE);
    const tipos = [
      c.classificar(2, 0, pessoa('A', { cpf: cpf(10), nome_mae: 'Rita Teste' })),
      c.classificar(3, 1, pessoa('A', { cpf: cpf(10), nome_mae: 'Rita Teste', telefone_celular: '63999990000' })),
      c.classificar(4, 2, pessoa('B', { cpf: cpf(10) })),
      c.classificar(5, 3, pessoa('C', { nome_mae: 'RITA TESTE' })),
      c.classificar(6, 4, { ...pessoa('D', { cpf: cpf(10) }), nome: 'Outra Pessoa Teste', data_nascimento: '01/01/1950' }),
      c.classificar(7, 5, pessoa('E')),
    ].map((x) =>
      x.tipo === 'DUPLICADA'
        ? `DUPLICADA:${x.duplicada.criterio}:${x.duplicada.linhaOriginal}${x.duplicada.dadosDiferentes ? ':diferente' : ''}`
        : x.tipo === 'RECUSADA'
          ? `RECUSADA:${x.recusas[0]!.motivo}:${x.recusas[0]!.linhaOutra}`
          : `VALIDA:${x.valida.parecidaCom ?? '-'}`,
    );
    expect(tipos).toEqual([
      'VALIDA:-',
      'DUPLICADA:CODIGO:2:diferente',
      'DUPLICADA:CPF:2',
      'DUPLICADA:NOME_NASCIMENTO_MAE:2',
      'RECUSADA:CPF_DE_OUTRA_PESSOA_NO_ARQUIVO:2',
      // Mesmo nome e nascimento, sem a mãe: entra, como possível duplicidade da linha 2.
      'VALIDA:2',
    ]);
  });

  it('o código da linha duplicada que volta (a exportação repete a linha) é "mesmo código" dela, e não outra duplicada pelo CPF', () => {
    const c = new ClassificadorDoArquivo(ctx, HOJE);
    const tipos = [
      c.classificar(2, 0, pessoa('A', { cpf: cpf(20) })),
      c.classificar(3, 1, pessoa('B', { cpf: cpf(20) })),
      c.classificar(4, 2, pessoa('B', { cpf: cpf(20) })),
      c.classificar(5, 3, pessoa('B', { cpf: cpf(21) })),
      // O código da linha recusada não conta: a mesma pessoa com o documento corrigido entra.
      c.classificar(6, 4, { ...pessoa('C', { cpf: cpf(20) }), nome: 'Outra Pessoa Teste', data_nascimento: '01/01/1950' }),
      c.classificar(7, 5, { ...pessoa('C', { cpf: cpf(22) }), nome: 'Outra Pessoa Teste', data_nascimento: '01/01/1950' }),
    ].map((x) =>
      x.tipo === 'DUPLICADA'
        ? `DUPLICADA:${x.duplicada.criterio}:${x.duplicada.linhaOriginal}:${x.duplicada.codigoOriginal}${x.duplicada.dadosDiferentes ? ':diferente' : ''}`
        : x.tipo === 'RECUSADA'
          ? `RECUSADA:${x.recusas[0]!.motivo}`
          : 'VALIDA',
    );
    expect(tipos).toEqual(['VALIDA', 'DUPLICADA:CPF:2:A', 'DUPLICADA:CODIGO:3:B', 'DUPLICADA:CODIGO:3:B:diferente', 'RECUSADA:CPF_DE_OUTRA_PESSOA_NO_ARQUIVO', 'VALIDA']);
  });
});
