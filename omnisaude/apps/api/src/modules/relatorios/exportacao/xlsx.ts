import { chaveDoGrupo, formatarValor, type ColunaResultado, type LayoutGrupo, type ValorCelula } from '@omnisaude/shared/relatorios';
import { strToU8, Zip, ZipDeflate } from 'fflate';
import type { LinhaResultado, ResumoRelatorio } from '../motor';
import { formatosDoResultado, textoDasPartes, tituloComUnidade } from './apresentacao';
import type { DadosExportacao, EscritorArquivo } from './tipos';

/**
 * XLSX com o fflate (sem dependência nova), no jeito de apps/api/src/modules/migracao/modelo.ts (XML escrito à mão),
 * mas em fluxo: a folha Dados é comprimida lote a lote, sem montar o XML inteiro na memória. Três folhas: **Dados** (a
 * tabela com tipos: número como número, data e data e hora como data com formato, texto em `inlineStr`, que nunca vira
 * fórmula; títulos em negrito, primeira linha congelada, filtro automático, largura pelo tipo), **Totais** (os grupos
 * com o nível, os valores, as linhas e os totais, e o total geral; o grupo sem valor com o `semValor` do layout, como no
 * PDF) e **Filtros** (o cabeçalho do relatório).
 */

const esc = (s: string) =>
  s
    // Fora do XML 1.0: os caracteres de controle (menos tabulação e quebras) não podem ir para a célula.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** "A", "B", ..., "Z", "AA"... para o índice (a partir de 0). */
export function letraDaColuna(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Estilos (cellXfs): 0 padrão; 1 título em negrito; 2 data; 3 data e hora; 4 mês; 5 a 9 número com 0 a 4 casas; 10 ano. */
const ESTILO = { titulo: 1, data: 2, dataHora: 3, mes: 4, numero: 5, ano: 10 } as const;
const ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="6"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm"/><numFmt numFmtId="166" formatCode="mm/yyyy"/><numFmt numFmtId="167" formatCode="#,##0.0"/><numFmt numFmtId="168" formatCode="#,##0.000"/><numFmt numFmtId="169" formatCode="#,##0.0000"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="169" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const DIA_ZERO = Date.UTC(1899, 11, 30);

/** AAAA-MM-DD (e AAAA-MM-DDTHH:MM) → número de série do Excel (base 1900). */
function serial(texto: string): number | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?(?:T(\d{2}):(\d{2}))?$/.exec(texto);
  if (!m) return null;
  const dias = (Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? 1)) - DIA_ZERO) / 86_400_000;
  return m[4] ? dias + (Number(m[4]) * 60 + Number(m[5])) / 1440 : dias;
}

/** O Excel guarda até 32.767 caracteres por célula: o texto maior sai cortado com reticências (como no PDF). */
const MAXIMO_CELULA_XLSX = 32_767;
function cortarCelula(valor: string): string {
  if (valor.length <= MAXIMO_CELULA_XLSX) return valor;
  // Sem partir ao meio um caractere de dois códigos (um emoji, por exemplo).
  const fim = /[\uD800-\uDBFF]/.test(valor[MAXIMO_CELULA_XLSX - 2] ?? '') ? MAXIMO_CELULA_XLSX - 2 : MAXIMO_CELULA_XLSX - 1;
  return `${valor.slice(0, fim)}…`;
}

/**
 * O texto do grupo sem valor na folha Totais: o `semValor` do layout (o mesmo do PDF) sem o texto fixo do começo do
 * cabeçalho, que a coluna já tem no título ("Profissional: Sem profissional" → "Sem profissional"). null: sem `semValor`.
 */
function textoDoSemValor(g: LayoutGrupo | undefined): string | null {
  if (!g?.semValor) return null;
  const partes = g.cabecalho ?? [];
  const fim = partes.findIndex((p) => !('texto' in p));
  const rotulo = (fim < 0 ? partes : partes.slice(0, fim)).map((p) => ('texto' in p ? p.texto : '')).join('');
  return rotulo && g.semValor.startsWith(rotulo) && g.semValor.length > rotulo.length ? g.semValor.slice(rotulo.length) : g.semValor;
}

const texto = (ref: string, valor: string, estilo = 0) => (valor === '' ? '' : `<c r="${ref}" t="inlineStr"${estilo ? ` s="${estilo}"` : ''}><is><t xml:space="preserve">${esc(cortarCelula(valor))}</t></is></c>`);
const numero = (ref: string, valor: number, estilo: number) => (Number.isFinite(valor) ? `<c r="${ref}" s="${estilo}"><v>${valor}</v></c>` : '');

/** Célula com o tipo da coluna: número, data (dia, mês, ano), data e hora; o resto como texto, formatado como na tela. */
function celula(ref: string, valor: ValorCelula, coluna: ColunaResultado): string {
  if (valor === null || valor === '') return '';
  if (typeof valor === 'number' && coluna.tipo === 'numero') {
    const casas = coluna.casasDecimais ?? (Number.isInteger(valor) ? 0 : 2);
    return numero(ref, valor, ESTILO.numero + Math.min(4, Math.max(0, casas)));
  }
  if (typeof valor === 'string' && (coluna.tipo === 'data' || coluna.tipo === 'data_hora')) {
    if (coluna.granularidade === 'ano' && /^\d{4}$/.test(valor)) return numero(ref, Number(valor), ESTILO.ano);
    const s = serial(valor);
    if (s !== null && s >= 61) return numero(ref, s, coluna.granularidade === 'mes' ? ESTILO.mes : valor.includes('T') ? ESTILO.dataHora : ESTILO.data);
  }
  return texto(ref, formatarValor(valor, coluna));
}

const LARGURA: Record<ColunaResultado['tipo'], number> = { texto: 32, numero: 12, data: 12, data_hora: 17, hora: 8, booleano: 8, enumeracao: 18, referencia: 30, codigo: 18 };

function folha(conteudo: { titulos: string[]; larguras: number[]; congelar: boolean }): { inicio: string; fim: (linhas: number) => string } {
  const cols = conteudo.larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const vista = conteudo.congelar
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const titulos = `<row r="1">${conteudo.titulos.map((t, i) => texto(`${letraDaColuna(i)}1`, t, ESTILO.titulo)).join('')}</row>`;
  const ultima = letraDaColuna(Math.max(0, conteudo.titulos.length - 1));
  return {
    inicio: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${vista}${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${titulos}`,
    fim: (linhas) => `</sheetData>${conteudo.congelar && conteudo.titulos.length ? `<autoFilter ref="A1:${ultima}${linhas + 1}"/>` : ''}</worksheet>`,
  };
}

export class EscritorXlsx implements EscritorArquivo {
  readonly formato = 'xlsx' as const;
  private readonly partes: Uint8Array[] = [];
  private readonly zip: Zip;
  private dados?: ZipDeflate;
  private fimDados?: (linhas: number) => string;
  private escritas = 0;
  private erro: Error | null = null;
  private pronto = false;

  constructor(private readonly info: DadosExportacao) {
    this.zip = new Zip((err, parte, final) => {
      if (err) this.erro = err;
      else this.partes.push(parte);
      if (final) this.pronto = true;
    });
  }

  private arquivoFixo(nome: string, conteudo: string) {
    const f = new ZipDeflate(nome, { level: 6 });
    this.zip.add(f);
    f.push(strToU8(conteudo), true);
  }

  inicio(resumo: ResumoRelatorio) {
    const { colunas, spec } = this.info;
    const temTotais = resumo.grupos.length > 0 || resumo.totalGeral !== null;
    const folhas = [{ nome: 'Dados', arquivo: 'sheet1.xml' }, ...(temTotais ? [{ nome: 'Totais', arquivo: 'sheet2.xml' }] : []), { nome: 'Filtros', arquivo: 'sheet3.xml' }];
    this.arquivoFixo(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${folhas.map((f) => `<Override PartName="/xl/worksheets/${f.arquivo}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    );
    this.arquivoFixo(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    );
    this.arquivoFixo(
      'docProps/core.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(this.info.titulo)}</dc:title><dc:creator>OmniSaúde</dc:creator><dc:language>pt-BR</dc:language></cp:coreProperties>`,
    );
    this.arquivoFixo(
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${folhas.map((f, i) => `<sheet name="${f.nome}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    );
    this.arquivoFixo(
      'xl/_rels/workbook.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${folhas.map((f, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/${f.arquivo}"/>`).join('')}<Relationship Id="rId${folhas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    );
    this.arquivoFixo('xl/styles.xml', ESTILOS);
    if (temTotais) this.arquivoFixo('xl/worksheets/sheet2.xml', this.folhaTotais(resumo));
    this.arquivoFixo('xl/worksheets/sheet3.xml', this.folhaFiltros(resumo));

    const f = folha({ titulos: colunas.map((c) => tituloComUnidade(c.rotulo, c, { percentual: true })), larguras: colunas.map((c) => LARGURA[c.tipo]), congelar: true });
    this.dados = new ZipDeflate('xl/worksheets/sheet1.xml', { level: 6 });
    this.zip.add(this.dados);
    this.dados.push(strToU8(f.inicio));
    this.fimDados = f.fim;
    if (spec.modo === 'sintetico' && spec.agrupamentos.length === 0 && resumo.totalGeral) this.linhas([resumo.totalGeral]);
  }

  linhas(lote: LinhaResultado[]) {
    const { colunas } = this.info;
    let xml = '';
    for (const l of lote) {
      const r = ++this.escritas + 1;
      xml += `<row r="${r}">${colunas.map((c, i) => celula(`${letraDaColuna(i)}${r}`, l[c.chave] ?? null, c)).join('')}</row>`;
    }
    this.dados!.push(strToU8(xml));
  }

  private folhaTotais(resumo: ResumoRelatorio): string {
    const { colunas, totalizadores, spec, layout } = this.info;
    // Os campos dos grupos (com os exibidos), mesmo os que também são colunas do detalhe.
    const deGrupo = [...new Set(spec.agrupamentos.flatMap((g) => [chaveDoGrupo(g), ...g.exibir]))].flatMap((k) => colunas.filter((c) => c.chave === k));
    const titulos = ['Nível', ...deGrupo.map((c) => c.rotulo), 'Linhas', ...totalizadores.map((t) => tituloComUnidade(t.rotulo, t, { percentual: true }))];
    const f = folha({ titulos, larguras: [10, ...deGrupo.map((c) => LARGURA[c.tipo]), 10, ...totalizadores.map(() => 14)], congelar: true });
    const formato = formatosDoResultado(colunas, totalizadores);
    // O grupo sem valor pelo critério do PDF (nenhum campo do cabeçalho do nível com valor): o texto do `semValor` na
    // coluna do campo do nível, na linha do grupo e nas dos grupos de dentro dele (o código fica vazio).
    const semValor = (nivel: number, valores: Record<string, ValorCelula>) => {
      const textos = new Map<string, string>();
      for (let n = 1; n <= nivel; n++) {
        const g = layout.grupos[n - 1];
        const t = textoDoSemValor(g);
        const agrupamento = spec.agrupamentos[n - 1];
        if (t && g?.cabecalho && agrupamento && !textoDasPartes(g.cabecalho, spec, n, (k) => valores[k], formato).temValor) textos.set(chaveDoGrupo(agrupamento), t);
      }
      return textos;
    };
    const linhas: string[] = [];
    const linha = (nivel: string | number, valores: Record<string, ValorCelula>, quantas: number | null, totais: Record<string, ValorCelula>) => {
      const r = linhas.length + 2;
      const textos = typeof nivel === 'number' ? semValor(nivel, valores) : new Map<string, string>();
      const celulas = [
        typeof nivel === 'number' ? numero(`A${r}`, nivel, ESTILO.numero) : texto(`A${r}`, nivel, ESTILO.titulo),
        ...deGrupo.map((c, i) => {
          const ref = `${letraDaColuna(i + 1)}${r}`;
          const valor = valores[c.chave] ?? null;
          const t = textos.get(c.chave);
          return t && (valor === null || valor === '') ? texto(ref, t) : celula(ref, valor, c);
        }),
        quantas === null ? '' : numero(`${letraDaColuna(deGrupo.length + 1)}${r}`, quantas, ESTILO.numero),
        ...totalizadores.map((t, i) => celula(`${letraDaColuna(deGrupo.length + 2 + i)}${r}`, totais[t.chave] ?? null, t)),
      ];
      linhas.push(`<row r="${r}">${celulas.join('')}</row>`);
    };
    for (const g of resumo.grupos) linha(g.nivel, g.valores, g.linhas, g.totais);
    if (resumo.totalGeral) linha('Total geral', {}, resumo.totalLinhas, resumo.totalGeral);
    return `${f.inicio}${linhas.join('')}${f.fim(linhas.length)}`;
  }

  private folhaFiltros(resumo: ResumoRelatorio): string {
    const i = this.info;
    const itens: [string, string | number][] = [
      ['Instituição', i.instituicao],
      ['Título', i.titulo],
      ...(i.filtrosDescritos.length ? i.filtrosDescritos.map((d, k): [string, string] => [k === 0 ? 'Filtros' : '', d]) : [['Filtros', 'Nenhum'] as [string, string]]),
      ['Escopo', i.escopo],
      ['Gerado em', i.geradoEm],
      ['Usuário', i.usuario],
      ['Linhas', resumo.totalLinhas],
    ];
    const f = folha({ titulos: ['Item', 'Valor'], larguras: [16, 90], congelar: false });
    const linhas = itens.map(([rotulo, valor], k) => {
      const r = k + 2;
      return `<row r="${r}">${texto(`A${r}`, rotulo, ESTILO.titulo)}${typeof valor === 'number' ? numero(`B${r}`, valor, ESTILO.numero) : texto(`B${r}`, valor)}</row>`;
    });
    return `${f.inicio}${linhas.join('')}${f.fim(linhas.length)}`;
  }

  arquivo(): Buffer {
    if (!this.dados || !this.fimDados) throw new Error('XLSX sem início.');
    this.dados.push(strToU8(this.fimDados(this.escritas)), true);
    this.zip.end();
    if (this.erro) throw this.erro;
    if (!this.pronto) throw new Error('XLSX incompleto.');
    return Buffer.concat(this.partes);
  }
}
