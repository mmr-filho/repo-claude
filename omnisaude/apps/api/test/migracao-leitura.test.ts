import { cnsFromBase, COLUNAS_PESSOAS, completeCpf, EXEMPLO_DOCUMENTOS, formatCns, formatCpf, isValidCpf, sugerirMapeamento } from '@omnisaude/shared';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { lerTabela, serialParaData, type TabelaLida } from '../src/modules/migracao/leitura';
import { modeloCsv, modeloXlsx } from '../src/modules/migracao/modelo';
import { cabecalhoDaColuna, categoriasDaLinha, esconderDocumentos, exemploDaColuna, exemplosDasColunas, lerDataDoLegado, normalizarPessoa } from '../src/modules/migracao/pessoas';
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

  it('mais de 200 colunas: o aviso conta todas, e só as 200 primeiras são guardadas, no cabeçalho e nas linhas', () => {
    const nomes = Array.from({ length: 250 }, (_, i) => `coluna_${i + 1}`);
    const valores = Array.from({ length: 250 }, (_, i) => `"valor ""${i + 1}"""`);
    const t = lerTabela(strToU8(`${nomes.join(';')}\n${valores.join(';')}\n`));
    expect(t.cabecalhos).toEqual(nomes.slice(0, 200));
    expect(t.avisos).toContain('O arquivo tem 250 colunas: só as 200 primeiras são lidas.');
    const [linha] = linhas(t);
    expect(linha!.valores).toHaveLength(200);
    expect(linha!.valores[199]).toBe('valor "200"');
    // A linha com um milhão de separadores (1 MB, dentro do teto do registro) fica com as 200 primeiras colunas.
    const larga = lerTabela(strToU8(`nome;cpf\nPessoa Sintetica;${';'.repeat(1_000_000)}x\n`));
    expect(linhas(larga)).toEqual([{ linha: 2, valores: ['Pessoa Sintetica', ...Array<string>(199).fill('')] }]);
  });

  it('o registro de mais de 8 MB é recusado antes de montar os valores: separadores, aspas dobradas, a aspa que não fecha e o cabeçalho', () => {
    const MB = 1024 * 1024;
    const grande = 'O registro da linha 2 passa de 8 Mi caracteres (uns 8 MB): confira se falta a aspa que fecha um valor (sem ela, o resto do arquivo vira um valor só).';
    const csv = (...partes: string[]) => lerTabela(strToU8(partes.join('')));
    // 8 MB do começo do registro ao fim do último valor passam; um caractere a mais, não.
    const noTeto = csv('nome;obs\n', 'x;', 'y'.repeat(8 * MB - 2), '\nfim;ok\n');
    expect(linhas(noTeto).map((l) => [l.linha, l.valores[1]!.length])).toEqual([
      [2, 8 * MB - 2],
      [3, 2],
    ]);
    expect(() => linhas(csv('nome;obs\n', 'x;', 'y'.repeat(8 * MB - 1), '\nfim;ok\n'))).toThrow(grande);
    expect(() => linhas(csv('nome;obs\n', ';'.repeat(9 * MB), '\n'))).toThrow(grande);
    // As aspas dobradas viram uma só depois de achada a que fecha: o registro de quase 8 MB delas é lido; o de 9 MB,
    // recusado.
    const aspas = linhas(csv('nome;obs\n', '"', '"'.repeat(8 * MB - 4), '";x\n'));
    expect(aspas[0]!.valores).toHaveLength(2);
    expect(aspas[0]!.valores[0]!.length).toBe(4 * MB - 2);
    expect(aspas[0]!.valores[0]!.replaceAll('"', '')).toBe('');
    expect(() => linhas(csv('nome;obs\n', '"', '"'.repeat(9 * MB), '";x\n'))).toThrow(grande);
    // A aspa que não fecha junta o resto do arquivo num valor só: com mais de 8 MB depois dela, recusa.
    expect(linhas(csv('nome;obs\n', '"aberta;', 'z'.repeat(100), '\nsegunda;linha\n'))).toEqual([{ linha: 2, valores: ['aberta;' + 'z'.repeat(100) + '\nsegunda;linha\n'] }]);
    expect(() => linhas(csv('nome;obs\n', '"aberta;x\n', 'nome;obs\n'.repeat(MB)))).toThrow(grande);
    // No cabeçalho, já na leitura do arquivo.
    expect(() => csv('nome;cpf', ';'.repeat(9 * MB), '\nA;1\n')).toThrow('O registro da linha 1 passa de 8 Mi caracteres');
  });

  it('o título com aspa que não fecha, antes do cabeçalho e de mais de 8 MB de dados, é pulado como antes do teto', () => {
    const MB = 1024 * 1024;
    const linha = 'Pessoa Inventada Silva;00000000191;01/02/1980\n';
    const n = Math.ceil((9 * MB) / linha.length);
    const t = lerTabela(strToU8('"Relatório de pacientes do sistema antigo\nnome;cpf;nascimento\n' + linha.repeat(n)));
    expect(t).toMatchObject({ separador: ';', linhaCabecalho: 2, cabecalhos: ['nome', 'cpf', 'nascimento'] });
    expect(t.avisos).toEqual(['1 linha(s) antes do cabeçalho foram ignoradas (título ou comentário).']);
    let lidas = 0;
    let ultima: unknown = null;
    for (const l of t.linhas()) {
      lidas++;
      ultima = l;
    }
    expect(lidas).toBe(n);
    expect(ultima).toEqual({ linha: n + 2, valores: ['Pessoa Inventada Silva', '00000000191', '01/02/1980'] });
    // A linha que sozinha passa do teto continua recusada, mesmo depois do título pulado.
    expect(() => lerTabela(strToU8('"Relatório\nnome;cpf' + ';'.repeat(9 * MB) + '\nA;1\n'))).toThrow('O registro da linha 2 passa de 8 Mi caracteres');
  });

  it('o separador sai dos 64 KB do começo da linha: o que vem depois não conta', () => {
    // Depois dos 64 KB, dez vírgulas: medida a linha inteira, a vírgula ganhava, e o cabeçalho virava um valor só.
    const t = lerTabela(strToU8(`nome;cpf;obs${' '.repeat(64 * 1024)}${','.repeat(10)}\nAna Sintetica;${cpf(1)};x\n`));
    expect(t).toMatchObject({ separador: ';', linhaCabecalho: 1, avisos: [] });
    expect(t.cabecalhos).toEqual(['nome', 'cpf', 'obs' + ' '.repeat(64 * 1024) + ','.repeat(10)]);
    expect(linhas(t)).toEqual([{ linha: 2, valores: ['Ana Sintetica', cpf(1), 'x'] }]);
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

describe('documentos escondidos nos exemplos e nos cabeçalhos (F1VMIG-08)', () => {
  /** Como a prévia mostra o documento: "•" no lugar dos dígitos e os 2 últimos (o CPF sem o zero, com 11 posições). */
  const oculto = (digitos: string) => `${'•'.repeat(Math.max(digitos.length, 11) - 2)}${digitos.slice(-2)}`;
  // CPF que começa com zero, como a planilha guarda em número (sem o zero) e o legado exporta.
  const comUmZero = completeCpf('012345678');
  const comDoisZeros = completeCpf('001234567');

  it('pela forma: 11 ou 15 dígitos, com ou sem máscara, e 9 ou 10 dígitos que fecham um CPF válido', () => {
    expect(esconderDocumentos(cpf(1))).toBe(oculto(cpf(1)));
    expect(esconderDocumentos(formatCpf(cpf(1)))).toBe(oculto(cpf(1)));
    expect(esconderDocumentos(cns(1))).toBe(oculto(cns(1)));
    expect(esconderDocumentos(formatCns(cns(1)))).toBe(oculto(cns(1)));
    expect(oculto(cns(1))).toHaveLength(15);
    // O CPF sem os zeros à esquerda aparece com 11 posições; o número que não fecha um CPF fica.
    expect(esconderDocumentos(comUmZero.slice(1))).toBe(oculto(comUmZero));
    expect(esconderDocumentos(comDoisZeros.slice(2))).toBe(oculto(comDoisZeros));
    const naoFecha = `${comUmZero.slice(1, 10)}${(Number(comUmZero[10]) + 1) % 10}`;
    expect(isValidCpf(`0${naoFecha}`)).toBe(false);
    expect(esconderDocumentos(naoFecha)).toBe(naoFecha);
    // O CPF inválido também tem a forma (o exemplo mostra o que o arquivo traz, não o que vale).
    expect(esconderDocumentos('123.456.789-00')).toBe(oculto('12345678900'));
    // O CPF que perdeu o zero e ganhou a máscara: o importador o lê como CPF (os zeros à esquerda completam).
    const semZeroComMascara = `${comUmZero.slice(1, 3)}.${comUmZero.slice(3, 6)}.${comUmZero.slice(6, 9)}-${comUmZero.slice(9)}`;
    expect(semZeroComMascara).toMatch(/^\d{2}\.\d{3}\.\d{3}-\d{2}$/);
    expect(esconderDocumentos(semZeroComMascara)).toBe(oculto(comUmZero));
    const lida = normalizarPessoa({ codigo_legado: 'Z-1', nome: 'Zelia Zero Teste', data_nascimento: '01/01/1990', sexo: 'F', cpf: semZeroComMascara }, { hoje: HOJE, planilha: false });
    expect(lida.pessoa?.cpf).toBe(comUmZero);
    // O número exportado como decimal (o ".0" de quem leu a coluna como número) e o CPF completado com zeros pela
    // largura da coluna; os 14 dígitos com zeros na frente que não terminam num CPF ficam.
    expect(esconderDocumentos(`${cpf(1)}.0`)).toBe(`${oculto(cpf(1))}.0`);
    expect(esconderDocumentos(`${cns(1)}.0`)).toBe(`${oculto(cns(1))}.0`);
    expect(esconderDocumentos(`000${cpf(1)}`)).toBe(oculto(`000${cpf(1)}`));
    expect(esconderDocumentos(`00${comUmZero}`)).toBe(oculto(`00${comUmZero}`));
    const cpfErrado = `${cpf(1).slice(0, 10)}${(Number(cpf(1)[10]) + 1) % 10}`;
    expect(isValidCpf(cpfErrado)).toBe(false);
    expect(esconderDocumentos(`000${cpfErrado}`)).toBe(`000${cpfErrado}`);
  });

  it('no meio do texto, junto da data, de outro CPF ou do CNS em grupos; o resto do texto fica', () => {
    const [a, b] = [cpf(2), cpf(3)];
    expect(esconderDocumentos(`CPF ${formatCpf(a)}, tel (63) 99999-0001`)).toBe(`CPF ${oculto(a)}, tel (63) 99999-0001`);
    expect(esconderDocumentos(`10/05/1990 ${formatCpf(a)}`)).toBe(`10/05/1990 ${oculto(a)}`);
    expect(esconderDocumentos(`${formatCpf(a)} / ${formatCpf(b)}`)).toBe(`${oculto(a)} / ${oculto(b)}`);
    expect(esconderDocumentos(`${formatCpf(a)}/${b}`)).toBe(`${oculto(a)}/${oculto(b)}`);
    expect(esconderDocumentos(`${formatCpf(a)} ${formatCns(cns(4))}`)).toBe(`${oculto(a)} ${oculto(cns(4))}`);
    expect(esconderDocumentos(`Mãe: Rosa Teste; CNS ${formatCns(cns(5))}.`)).toBe(`Mãe: Rosa Teste; CNS ${oculto(cns(5))}.`);
    // O CPF em grupos com espaço junto de outro número (também o que perdeu o zero) e dois CPFs ligados por hífen.
    const grupos = (d: string) => `${d.slice(0, -8)} ${d.slice(-8, -5)} ${d.slice(-5, -2)} ${d.slice(-2)}`;
    expect(grupos(a)).toMatch(/^\d{3} \d{3} \d{3} \d{2}$/);
    expect(esconderDocumentos(`${grupos(a)} 10/05/1990`)).toBe(`${oculto(a)} 10/05/1990`);
    expect(esconderDocumentos(`${grupos(comUmZero.slice(1))} 10/05/1990`)).toBe(`${oculto(comUmZero)} 10/05/1990`);
    expect(esconderDocumentos(`${a}-${b}`)).toBe(`${oculto(a)}-${oculto(b)}`);
    expect(esconderDocumentos(`${formatCpf(a)}-${formatCpf(b)}`)).toBe(`${oculto(a)}-${oculto(b)}`);
    // O mapeamento guardado antes da máscara, com a data e o CPF numa célula: o "_" volta a ser espaço na leitura.
    expect(esconderDocumentos(`10 05 1990 ${grupos(a)}`)).toBe(`10 05 1990 ${oculto(a)}`);
  });

  it('o que não tem a forma fica como está; a data com hora e o telefone que fecham um CPF por acaso saem escondidos', () => {
    // Os dígitos destes trechos (9 ou 10) fecham um CPF com os zeros à esquerda: pela forma, saem escondidos, como o
    // CPF que perdeu o zero (o falso positivo aceito na decisão: só o exemplo muda, o valor importado não).
    expect(['00104202408', '02024010814', '00999990055'].map(isValidCpf)).toEqual([true, true, true]);
    expect(['01/04/2024 08:30', '2024-01-08 14:30:00', '(63) 99999-0055'].map(esconderDocumentos)).toEqual(['•••••••••08:30', '•••••••••14:30:00', '(63) •••••••••55']);
    // O telefone com o DDD entre parênteses que o importador leria como CPF (os 11 dígitos do celular; os 10 do fixo,
    // o CPF que perdeu o zero) sai escondido inteiro: sem saber a coluna, não há como separá-lo do CPF com a máscara.
    const [celular, fixo] = [completeCpf('639999900'), completeCpf('063321500').slice(1)];
    for (const v of [`(${celular.slice(0, 2)}) ${celular.slice(2, 7)}-${celular.slice(7)}`, `(${fixo.slice(0, 2)}) ${fixo.slice(2, 6)}-${fixo.slice(6)}`]) {
      const lida = normalizarPessoa({ codigo_legado: 'T-1', nome: 'Telma Telefone Teste', data_nascimento: '01/01/1990', sexo: 'F', cpf: v }, { hoje: HOJE, planilha: false });
      expect(lida.pessoa?.cpf).toBe(v.replace(/\D/g, '').padStart(11, '0'));
      expect(esconderDocumentos(v)).toBe(oculto(lida.pessoa!.cpf!));
    }
    // Os mesmos formatos, com dígitos que não fecham um CPF, ficam.
    expect(['00104202409', '02024010815', '00999990001'].map(isValidCpf)).toEqual([false, false, false]);
    const ficam = ['01/04/2024 09:30', '2024-01-08 15:30:00', '(63) 99999-0001', '9999-0000', '(63) 3215-0000', 'AP-0001', 'Ana Teste Migracao', 'Rua 10, nº 1.234, apto 56', '12.345.678/0001-90', '10/05/1990', ''];
    expect(ficam.map(esconderDocumentos)).toEqual(ficam);
  });

  it('os separadores que o importador aceita e o trecho não junta (parênteses e "+") e os de fora da máscara dele: vírgula, ponto e vírgula, barra vertical, asterisco, sublinhado, barra invertida, os traços do Unicode e os invisíveis', () => {
    const c = cpf(20);
    const [a, b, d, e] = [c.slice(0, 3), c.slice(3, 6), c.slice(6, 9), c.slice(9)];
    // O valor inteiro que o importador lê como CPF (a máscara dele aceita os parênteses e o "+") sai escondido inteiro.
    for (const v of [`(${a})${b}${d}-${e}`, `${a}+${b}+${d}+${e}`]) {
      const lida = normalizarPessoa({ codigo_legado: 'S-1', nome: 'Silvia Separador Teste', data_nascimento: '01/01/1990', sexo: 'F', cpf: v }, { hoje: HOJE, planilha: false });
      expect(lida.pessoa?.cpf).toBe(c);
      expect(esconderDocumentos(v)).toBe(oculto(c));
    }
    // Os separadores de fora da máscara do importador, no valor inteiro e junto da data.
    const separados = [
      `${c.slice(0, 2)},${c.slice(2, 5)},${c.slice(5, 8)},${c.slice(8)}`, // o milhar no formato inglês
      `${a},${b},${d}-${e}`,
      ...['_', ';', '|', '*', '\\'].map((s) => [a, b, d, e].join(s)),
      `${a}.${b}.${d}\u2013${e}`, // o traço médio
      `${a}.${b}.${d}\u2212${e}`, // o sinal de menos
      [...c].join('\u00ad'), // o hífen suave
      [...c].join('\u200b'), // o espaço de largura zero
    ];
    for (const v of separados) {
      expect(esconderDocumentos(v)).toBe(oculto(c));
      expect(esconderDocumentos(`10/05/1990 ${v}`)).toBe(`10/05/1990 ${oculto(c)}`);
    }
    // O CNS com o traço médio e o CPF com 5 zeros à esquerda (16 dígitos): a regra dos zeros vale acima de 11.
    const n = cns(20);
    expect(esconderDocumentos([n.slice(0, 3), n.slice(3, 7), n.slice(7, 11), n.slice(11)].join('\u2013'))).toBe(oculto(n));
    expect(esconderDocumentos(`00000${c}`)).toBe(oculto(`00000${c}`));
    // Uma lista de CPFs: o separador da ponta do pedaço fica fora da máscara.
    expect(esconderDocumentos(`${c}, ${cpf(21)}; ${cpf(22)}`)).toBe(`${oculto(c)}, ${oculto(cpf(21))}; ${oculto(cpf(22))}`);
    // O que não tem a forma fica: as listas curtas, o valor com vírgula decimal e os telefones numa célula.
    const ficam = ['Lotes 12, 345, 678 e 90', '1,5; 2,5; 3,5', 'R$ 1.234,56', '3215-0000, 3215-0001', '(63) 99999-0001; (63) 3215-0000'];
    expect(ficam.map(esconderDocumentos)).toEqual(ficam);
    for (const v of [...separados, `(${a})${b}${d}-${e}`, `00000${c}`]) expect(esconderDocumentos(esconderDocumentos(v))).toBe(esconderDocumentos(v));
  });

  it('o documento colado a outro número por vírgula, "+", "_", traço ou espaço de largura zero: cada parte é conferida, e a segunda vez não muda nada', () => {
    const [c, p] = [cpf(30), cpf(31)];
    const nove = `${c.slice(0, 9)}-${c.slice(9)}`; // o CPF sem os pontos: "123456789-09"
    const outroComZero = completeCpf('087654321');
    const [z10, w10] = [comUmZero.slice(1), outroComZero.slice(1)]; // o CPF que perdeu o zero (10 dígitos)
    const zComMascara = `${z10.slice(0, 2)}.${z10.slice(2, 5)}.${z10.slice(5, 8)}-${z10.slice(8)}`;
    const n = cns(30);
    const casos: [string, string][] = [
      [`${nove},10/05/1990`, `${oculto(c)},10/05/1990`],
      [`${nove},5`, `${oculto(c)},5`],
      [`${nove},1234567 SSP`, `${oculto(c)},1234567 SSP`],
      ...['+', '_', '\u2013', '-'].map((s): [string, string] => [`${nove}${s}10/05/1990`, `${oculto(c)}${s}10/05/1990`]),
      [`${z10},00`, `${oculto(comUmZero)},00`], // o número exportado com os centavos
      [`${formatCpf(p)},${nove}`, `${oculto(p)},${oculto(c)}`],
      [`${p},${z10}`, `${oculto(p)},${oculto(comUmZero)}`],
      [`${z10}\u201355`, `${oculto(comUmZero)}\u201355`],
      [`${z10}\u200b${w10}`, `${oculto(comUmZero)}\u200b${oculto(outroComZero)}`],
      [`${nove};${z10}`, `${oculto(c)};${oculto(comUmZero)}`], // o pedaço corta no ponto e vírgula
      // O CPF sem o zero (ou sem os dois) ligado por hífen: os 9 ou mais dígitos seguidos são conferidos.
      [`10/05/1990-${z10}`, `10/05/1990-${oculto(comUmZero)}`],
      [`${comDoisZeros.slice(2)}-5`, `${oculto(comDoisZeros)}-5`],
      // O CPF sem o zero ("12345678-90") ou sem os dois ("1234567-89"), com o hífen só antes dos 2 últimos, ligado por
      // hífen a outro número: o CPF sem pontos é achado também com 8 e 7 dígitos antes do hífen.
      [`${z10.slice(0, 8)}-${z10.slice(8)}-10/05/1990`, `${oculto(comUmZero)}-10/05/1990`],
      [`${comDoisZeros.slice(2, 9)}-${comDoisZeros.slice(9)}-10/05/1990`, `${oculto(comDoisZeros)}-10/05/1990`],
      // O CPF em grupos fora do comum ("4817-3620-571") colado por vírgula, "+", "_", traço médio, espaço de largura
      // zero ou ponto e vírgula: a parte inteira tem a forma, e nenhum grupo sozinho tem.
      ...[',', '+', '_', '\u2013', '\u200b', ';'].map((s): [string, string] => [`${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}${s}5`, `${oculto(c)}${s}5`]),
      // O CNS em grupos com traço médio, junto de outro número: só o CNS em grupos o acha (as partes cortam no traço).
      [`${[n.slice(0, 3), n.slice(3, 7), n.slice(7, 11), n.slice(11)].join('\u2013')},5`, `${oculto(n)},5`],
      // O CPF sem pontos que não fecha ("19373426-12") não gasta os dígitos do CPF em grupos que vem depois.
      [`19373426-${zComMascara}`, `19373426-${oculto(comUmZero)}`],
    ];
    expect(isValidCpf(`019373426${z10.slice(0, 2)}`)).toBe(false);
    for (const [v, esperado] of casos) {
      expect(esconderDocumentos(v)).toBe(esperado);
      expect(cabecalhoDaColuna(v)).toBe(esperado);
      expect(esconderDocumentos(esperado)).toBe(esperado);
    }
  });

  it('a lista (", ", ";", "|") não é conferida inteira: o endereço com o número e o CEP, as pressões e os números que somam 11 ou 15 dígitos ficam', () => {
    const listas = ['Rua das Flores, 123, 77400-000', '940, 775, 973, 593, 166', '845; 12; 805; 24; 56; 697', '150/87, 136/77, 152/80', '107/101, 159/84', '12 | 345 | 678 | 901'];
    expect(listas.map((v) => v.replace(/\D/g, '').length)).toEqual([11, 15, 15, 15, 11, 11]);
    expect(listas.map(esconderDocumentos)).toEqual(listas);
    // A vírgula sem espaço não separa a lista (é também o milhar no formato inglês, "48,173,620,571"): com 11 ou 15
    // dígitos no total, a lista sai escondida inteira, como o documento.
    expect(esconderDocumentos('120/80,130/85,140/90')).toBe(`${'•'.repeat(13)}90`);
    expect(esconderDocumentos('48,173,620,571')).toBe(`${'•'.repeat(9)}71`);
    // O documento dentro da lista ainda sai escondido.
    expect(esconderDocumentos(`Rua das Flores, 123, ${formatCpf(cpf(32))}`)).toBe(`Rua das Flores, 123, ${oculto(cpf(32))}`);
  });

  it('aplicar de novo não muda nada', () => {
    const c = cpf(6);
    const emGrupos = `${c.slice(0, 3)} ${c.slice(3, 6)} ${c.slice(6, 9)} ${c.slice(9)}`;
    // Uma data que, com os 2 dígitos à mostra do CPF escondido, fecha um CPF (10 dígitos): os 2 dígitos não começam
    // trecho, e a segunda vez não a esconde.
    const datas = Array.from({ length: 28 * 12 }, (_, k) => `${String((k % 28) + 1).padStart(2, '0')}/${String(Math.floor(k / 28) + 1).padStart(2, '0')}/1990`);
    const data = datas.find((d) => isValidCpf(`0${c.slice(-2)}${d.replace(/\D/g, '')}`));
    expect(data).toBeDefined();
    const valores = [formatCpf(c), `10/05/1990 ${formatCpf(c)}`, comUmZero.slice(1), formatCns(cns(6)), `${c}/${cpf(7)}`, `${c}.0`, `000${c}`, `${c}-${cpf(7)}`, '01/04/2024 08:30', `${emGrupos} ${data}`];
    expect(esconderDocumentos(`${emGrupos} ${data}`)).toBe(`${oculto(c)} ${data}`);
    for (const v of valores) {
      const uma = esconderDocumentos(v);
      expect(uma).not.toBe(v);
      expect(esconderDocumentos(uma)).toBe(uma);
    }
  });

  it('o exemplo da coluna esconde antes do corte em 60 caracteres: não sobra meio documento', () => {
    // O CPF começa na posição 50: cortado antes, os 6 primeiros dígitos apareceriam.
    const v = `${'a'.repeat(50)}${formatCpf(cpf(8))} e mais texto depois do documento`;
    expect(exemploDaColuna(v)).toBe(`${'a'.repeat(50)}${'•'.repeat(7)}...`);
    expect(exemploDaColuna(formatCpf(cpf(8)))).toBe(oculto(cpf(8)));
    // A célula enorme: só o começo é lido; o exemplo tem 60 caracteres.
    expect(exemploDaColuna(`${formatCpf(cpf(8))} ${'x'.repeat(2_000_000)}`)).toBe(`${oculto(cpf(8))} ${'x'.repeat(45)}...`);
    expect(exemploDaColuna('Ana Teste Migracao')).toBe('Ana Teste Migracao');
  });

  it('os exemplos das colunas: até 3 distintos nas 200 primeiras linhas; a coluna com o valor longo repetido para cedo', () => {
    const linha = (...valores: string[]) => ({ valores });
    const linhas = [
      ...Array.from({ length: 15 }, () => linha('L'.repeat(1000), 'F', '', '')),
      linha('Outro valor', 'M', formatCpf(cpf(10)), ''),
      ...Array.from({ length: 183 }, (_, i) => linha(`depois ${i}`, 'I', `mais ${i}`, '')),
      linha('fora', 'fora', 'fora', 'só na linha 200'),
      linha('fora', 'fora', 'fora', 'na linha 201'),
    ];
    const ex = exemplosDasColunas(4, linhas);
    // O valor de 1.000 caracteres repetido: a máscara custa pelo tamanho, e 10 leituras esgotam a coluna (a linha 16
    // não entra). O valor curto repetido não esgota: o segundo distinto entra na linha 16 e o terceiro na 17.
    expect(ex[0]).toEqual([`${'L'.repeat(57)}...`]);
    expect(ex[1]).toEqual(['F', 'M', 'I']);
    expect(ex[2]).toEqual([oculto(cpf(10)), 'mais 0', 'mais 1']);
    // Só as 200 primeiras linhas contam.
    expect(ex[3]).toEqual(['só na linha 200']);
  });

  it('o cabeçalho (a primeira linha de dados, no arquivo sem cabeçalho) esconde o documento e é cortado em 200 caracteres depois', () => {
    expect(cabecalhoDaColuna('Cód. Paciente')).toBe('Cód. Paciente');
    expect(cabecalhoDaColuna(formatCpf(cpf(9)))).toBe(oculto(cpf(9)));
    // A célula enorme na linha do cabeçalho: o documento no corte sai escondido, e só o começo da célula é lido.
    const enorme = cabecalhoDaColuna(`${'c'.repeat(190)}${formatCpf(cpf(9))} ${'x'.repeat(8_000_000)}`);
    expect(enorme).toBe(`${'c'.repeat(190)}${'•'.repeat(7)}...`);
    expect(enorme).toHaveLength(200);
    expect(cabecalhoDaColuna(enorme)).toBe(enorme);
  });
});
