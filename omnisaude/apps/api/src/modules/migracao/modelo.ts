import { colunasDaEntidade, ENTIDADES_MIGRACAO, type ColunaModelo, type EntidadeMigracao } from '@omnisaude/shared';
import { strToU8, zipSync } from 'fflate';

/**
 * Modelos para baixar, por entidade: CSV (UTF-8 com BOM, ponto e vírgula, como o Excel em português abre) e XLSX.
 * Os dois trazem os cabeçalhos, uma linha de exemplo sintética (código "EXEMPLO-...": se ficar no arquivo, a linha é
 * recusada) e a explicação de cada coluna: no CSV, em linhas de comentário ("# ...") antes do cabeçalho, que a leitura
 * pula; no XLSX, na folha "Instruções". Na folha de dados do XLSX, as colunas são de texto: o Excel não come o zero à
 * esquerda do CPF nem transforma o CNS em notação científica.
 */

/** Texto para uma célula do CSV com ponto e vírgula. */
function celulaCsv(v: string): string {
  return /[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const semPontoEVirgula = (s: string) => s.replace(/;/g, ',');

export function modeloCsv(entidade: EntidadeMigracao): Buffer {
  const colunas = colunasDaEntidade(entidade);
  const info = ENTIDADES_MIGRACAO[entidade];
  const obrigatorias = colunas.filter((c) => c.obrigatoria).map((c) => c.campo);
  const comentarios = [
    `# Modelo de importação do OmniSaúde: ${info.rotulo}. As linhas que começam com # são explicações e não são lidas.`,
    `# Uma linha por registro. Colunas obrigatórias: ${obrigatorias.join(', ')}. As outras podem ficar vazias ou sair do arquivo.`,
    `# Apague a linha de exemplo (código começando com EXEMPLO-) antes de enviar. Salve como CSV UTF-8 (ou Latin-1) com ponto e vírgula.`,
    ...colunas.map((c) => semPontoEVirgula(`# ${c.campo}${c.obrigatoria ? ' (obrigatória)' : ''}: ${c.rotulo}. ${c.descricao} Formato: ${c.formato}.`)),
  ];
  const linhas = [...comentarios, colunas.map((c) => c.campo).join(';'), colunas.map((c) => celulaCsv(c.exemplo)).join(';')];
  return Buffer.from(`﻿${linhas.join('\r\n')}\r\n`, 'utf8');
}

// ─── XLSX ─────────────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "A", "B", ..., "Z", "AA"... para o índice (a partir de 0). */
function letraDaColuna(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Folha com células de texto em linha (inlineStr): estilo 1 no cabeçalho (negrito), 2 no texto com quebra. */
function folha(linhas: string[][], opcoes: { larguras: number[]; estiloColuna: number; estiloCorpo: number; congelar: boolean }): string {
  const cols = opcoes.larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1" style="${opcoes.estiloColuna}"/>`).join('');
  const rows = linhas
    .map((valores, r) => {
      const estilo = r === 0 ? 1 : opcoes.estiloCorpo;
      const cells = valores.map((v, c) => (v === '' && r > 0 ? '' : `<c r="${letraDaColuna(c)}${r + 1}" t="inlineStr" s="${estilo}"><is><t xml:space="preserve">${esc(v)}</t></is></c>`)).join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  const vista = opcoes.congelar
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${vista}<cols>${cols}</cols><sheetData>${rows}</sheetData></worksheet>`;
}

/** Estilos: 0 padrão; 1 cabeçalho em negrito e texto; 2 texto (formato @, guarda zeros à esquerda); 3 texto com quebra. */
const ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function instrucoes(colunas: readonly ColunaModelo[], rotulo: string): string[][] {
  return [
    ['Coluna', 'Nome', 'Obrigatória', 'Formato', 'Explicação', 'Exemplo'],
    ...colunas.map((c) => [c.campo, c.rotulo, c.obrigatoria ? 'Sim' : 'Não', c.formato, c.descricao, c.exemplo]),
    [],
    ['', `Modelo de importação do OmniSaúde: ${rotulo}. Preencha a folha "${rotulo}", uma linha por registro, a partir da linha 2.`],
    ['', 'Apague a linha de exemplo (código começando com EXEMPLO-) antes de enviar. As colunas não obrigatórias podem ficar vazias ou sair da planilha.'],
  ];
}

export function modeloXlsx(entidade: EntidadeMigracao): Buffer {
  const colunas = colunasDaEntidade(entidade);
  const rotulo = ENTIDADES_MIGRACAO[entidade].rotulo;
  const dados = folha([colunas.map((c) => c.campo), colunas.map((c) => c.exemplo)], {
    larguras: colunas.map((c) => Math.min(40, Math.max(14, c.campo.length + 4, c.exemplo.length + 2))),
    estiloColuna: 2,
    estiloCorpo: 2,
    congelar: true,
  });
  const ajuda = folha(instrucoes(colunas, rotulo), { larguras: [24, 30, 12, 34, 70, 26], estiloColuna: 3, estiloCorpo: 3, congelar: true });
  const arquivos: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(rotulo)}" sheetId="1" r:id="rId1"/><sheet name="Instruções" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(ESTILOS),
    'xl/worksheets/sheet1.xml': strToU8(dados),
    'xl/worksheets/sheet2.xml': strToU8(ajuda),
  };
  return Buffer.from(zipSync(arquivos, { level: 6 }));
}

export const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
