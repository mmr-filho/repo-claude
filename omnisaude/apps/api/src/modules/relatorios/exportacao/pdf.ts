import { colunasNoPdf, cortarTextoPdf, PAGINA_PDF, recusaDoPdf, type ColunaNoPdf, type LayoutColuna, type LayoutGrupo, type ValorCelula } from '@omnisaude/shared/relatorios';
import {
  cleanText,
  degrees,
  drawImage,
  drawLinesOfText,
  lineSplit,
  PDFArray,
  PDFContentStream,
  PDFDocument,
  PDFName,
  PDFPage,
  PDFRawStream,
  PDFRef,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
  type RGB,
} from 'pdf-lib';
import { toWinAnsi } from '../../signatures/pdf';
import type { LinhaResultado, ResumoRelatorio } from '../motor';
import type { GrupoMontado } from '../resultado';
import { formatosDoResultado, textoDasPartes, textoTotal, type Formato } from './apresentacao';
import type { DadosExportacao, EscritorArquivo } from './tipos';

/**
 * PDF no `LayoutRelatorio` (pdf-lib, Helvetica com o texto passado por `toWinAnsi`): A4 retrato ou paisagem; em toda
 * página, o cabeçalho (o logotipo da instituição à esquerda, quando há, com as linhas ao lado dele recuadas;
 * instituição, título, "Gerado em", escopo, filtros e "Página X de Y", numerada na segunda passada) e o rodapé com o
 * usuário. O cabeçalho tem altura limitada (os filtros em até duas linhas; a lista que passa disso sai
 * inteira uma vez, na primeira página: no construtor, numa faixa própria entre o cabeçalho e os títulos das colunas, que
 * ficam logo acima das linhas; no relatório fixo, depois dos títulos, como o validado com o legado), para sobrar página
 * para as linhas. Os grupos vêm em pré-ordem e as linhas em lotes, na ordem do relatório: o cabeçalho do grupo pelas
 * `ParteTexto` (o `juntoAoAnterior` na mesma linha do de fora; o grupo sem valor com o `semValor` do layout ou "Não
 * informado"; "(continuação)" quando o grupo passa de página, também na página que só recebe o rodapé dele),
 * `quebraPagina`, o rodapé com os subtotais, o grupo vazio com os totais 0, o detalhe em colunas (as larguras de
 * `colunasNoPdf`, do pacote compartilhado, que o construtor também usa para avisar: pesos, com a largura mínima do valor
 * de formato fixo; título em até duas linhas, número à direita, texto cortado com reticências) ou em linhas de texto, a
 * linha do sintético e o total geral no fim.
 *
 * Memória (docs/RELATORIOS.md, decisão 101): o pdf-lib guarda o que se desenha até o `save` (uns 2 KB por texto). Aqui
 * a folha pronta vira os bytes já comprimidos (`compactar`, os mesmos que o `save` escreveria) e o texto usa uma chave
 * fixa por fonte (`escrever`): fica pouco por folha, e o maior PDF que o peso aceita (`recusaDoPdf`, conferido pelo motor
 * antes do `inicio`) cabe no orçamento de 150 MB. O conteúdo de cada folha não muda. O desenho cede a vez ao laço de
 * eventos a cada POR_VEZ linhas, grupos ou folhas (o motor aguarda cada lote).
 */

const A4 = PAGINA_PDF.a4;
const MARGEM = PAGINA_PDF.margem;
const TAM = { instituicao: 10, titulo: 13, info: 8, corpo: PAGINA_PDF.corpo, grupo: 9, total: 8, rodape: 7 } as const;
const ENTRELINHA = 1.3;
/** Linhas do título (e do "Gerado em") no cabeçalho; o que passa sai cortado com reticências. */
const LINHAS_TITULO = 2;
/** Linhas dos filtros no cabeçalho de cada página; com mais, a lista inteira sai uma vez, no corpo da primeira página. */
const LINHAS_FILTROS = 2;
const AVISO_FILTROS = ' (lista completa na 1ª página)';
const RECUO = 10;
const ESPACO_CELULA = PAGINA_PDF.espacoCelula;
/** Linhas do título de uma coluna; o que passa sai cortado com reticências. */
const LINHAS_TITULO_COLUNA = PAGINA_PDF.linhasTituloColuna;
/** Entre os totais de um rodapé ("Total de Agendados: 4     Total Sem Agenda: 0"); a linha só quebra entre um e outro. */
const SEPARADOR_TOTAIS = '     ';
/**
 * Linhas, grupos ou folhas desenhadas de uma vez: depois delas o escritor cede a vez ao laço de eventos (o desenho é
 * síncrono, e um lote de 1.000 linhas do AG02 prendia o processo por uns 0,4 s aqui; os outros pedidos esperavam).
 */
const POR_VEZ = 100;
const ceder = () => new Promise<void>((r) => setImmediate(r));
/** A cor e a entrelinha (TL) que o `drawText` do pdf-lib usa sem as opções: o conteúdo de `escrever` sai igual ao dele. */
const PRETO = rgb(0, 0, 0);
const ENTRELINHA_PDFLIB = 24;
const CINZA = rgb(0.35, 0.35, 0.35);
const LINHA = rgb(0.75, 0.75, 0.75);
const FUNDO_GRUPO = rgb(0.93, 0.93, 0.93);
/**
 * O logotipo da instituição (docs/RELATORIOS.md, decisão 104), em pt: no maior tamanho que cabe em largura × altura, sem
 * deformar, no canto de cima à esquerda; o texto ao lado começa `espaco` depois dele. Toda folha o desenha com a mesma
 * chave (CHAVE_LOGO), como as fontes.
 */
const LOGO = { largura: 110, altura: 32, espaco: 8 } as const;
const CHAVE_LOGO = PDFName.of('Logotipo');

interface Coluna {
  layout: LayoutColuna;
  x: number;
  largura: number;
  alinhamento: 'esquerda' | 'centro' | 'direita';
  /** O título quebrado e limitado (até LINHAS_TITULO_COLUNA). */
  titulo: string[];
}

interface LinhaCabecalho {
  texto: string;
  fonte: PDFFont;
  tamanho: number;
  cor: RGB;
  /** Ao lado do logotipo: a largura dele mais o espaço; 0 nas outras linhas. */
  recuo: number;
}

/** O logotipo embutido e o tamanho em que sai (pt). */
interface LogoNoPdf {
  imagem: PDFImage;
  largura: number;
  altura: number;
}

interface Aberto {
  grupo: GrupoMontado;
  /** Cabeçalho do próprio grupo (null: o nível não tem cabeçalho). */
  texto: string | null;
  /** Linha impressa para o grupo (para repetir com "(continuação)"); null: sem linha própria ou ainda não impressa. */
  impresso: string | null;
}

export class EscritorPdf implements EscritorArquivo {
  readonly formato = 'pdf' as const;
  private doc!: PDFDocument;
  private regular!: PDFFont;
  private negrito!: PDFFont;
  private italico!: PDFFont;
  private largura = 0;
  private altura = 0;
  private pagina!: PDFPage;
  private y = 0;
  private corpoNaPagina = false;
  /** O cabeçalho das páginas, quebrado e limitado uma vez (no início). */
  private cabecalho: LinhaCabecalho[] = [];
  /** O logotipo da instituição (null: sem logotipo, ou o pdf-lib não o abriu). */
  private logo: LogoNoPdf | null = null;
  private filtrosCortados = false;
  /** Os títulos das colunas esperam a lista dos filtros (a primeira página do construtor com a lista longa). */
  private titulosDepoisDosFiltros = false;
  /** Altura dos títulos das colunas com os fios (0 sem colunas). */
  private alturaDosTitulos = 0;
  /** Altura do corpo de uma página nova (sem as continuações dos grupos). */
  private areaUtil = 0;
  private resumo!: ResumoRelatorio;
  private colunas: Coluna[] | null = null;
  private nivelDaLinha: number | null = null;
  private proximo = 0;
  private indice = 0;
  private readonly pilha: Aberto[] = [];
  /** Cabeçalhos abertos e ainda não impressos (saem antes do próximo conteúdo; o `juntoAoAnterior` junta no último). */
  private pendentes: { aberto: Aberto; texto: string }[] = [];
  private readonly formato_: (chave: string) => Formato | undefined;

  constructor(private readonly dados: DadosExportacao) {
    this.formato_ = formatosDoResultado(dados.colunas, dados.totalizadores);
  }

  /** O PDF pesado demais para a memória (`TETO_PESO_PDF`, `recusaDoPdf`): o motor recusa antes do `inicio`. */
  recusa(resumo: ResumoRelatorio) {
    return recusaDoPdf(this.dados.layout, resumo);
  }

  async inicio(resumo: ResumoRelatorio) {
    this.resumo = resumo;
    const { layout, spec } = this.dados;
    this.doc = await PDFDocument.create();
    this.doc.setTitle(toWinAnsi(this.dados.titulo), { showInWindowTitleBar: true });
    this.doc.setLanguage('pt-BR');
    this.doc.setSubject(toWinAnsi(this.dados.instituicao));
    this.doc.setCreator('OmniSaúde');
    this.doc.setProducer('OmniSaúde');
    this.regular = await this.doc.embedFont(StandardFonts.Helvetica);
    this.negrito = await this.doc.embedFont(StandardFonts.HelveticaBold);
    this.italico = await this.doc.embedFont(StandardFonts.HelveticaOblique);
    this.logo = await this.embutirLogotipo();
    [this.largura, this.altura] = layout.orientacao === 'paisagem' ? [A4.maior, A4.menor] : [A4.menor, A4.maior];

    this.nivelDaLinha = spec.modo === 'sintetico' ? spec.agrupamentos.length : null;
    // As larguras pela conta do pacote compartilhado, com a medida do próprio pdf-lib (o mesmo número da tabela de lá).
    const medir = (texto: string, fonte: 'regular' | 'negrito', tamanho: number) => (fonte === 'negrito' ? this.negrito : this.regular).widthOfTextAtSize(texto, tamanho);
    const noPdf = colunasNoPdf(spec, { layout, colunas: this.dados.colunas, totalizadores: this.dados.totalizadores, medir });
    if (noPdf) {
      let x = MARGEM;
      this.colunas = noPdf.colunas.map((c) => {
        const max = c.largura - 2 * ESPACO_CELULA;
        const titulo = this.limitar(this.quebrar(c.titulo, this.negrito, TAM.corpo, max), LINHAS_TITULO_COLUNA, this.negrito, TAM.corpo, max);
        const coluna: Coluna = { layout: c.layout, x, largura: c.largura, alinhamento: this.alinhamento(c), titulo };
        x += c.largura;
        return coluna;
      });
      this.alturaDosTitulos = Math.max(1, ...this.colunas.map((c) => c.titulo.length)) * TAM.corpo * ENTRELINHA + 4;
    }
    this.montarCabecalho();
    // Os filtros que não cabem no cabeçalho saem inteiros na primeira página, uma vez (as páginas mostram o começo deles).
    if (this.filtrosCortados && !this.dados.fixo) {
      this.primeiraPaginaComOsFiltros();
      return;
    }
    this.novaPagina();
    if (this.filtrosCortados) {
      // O relatório fixo fica como o validado com o legado: a lista depois dos títulos das colunas.
      this.listaDosFiltros();
      this.y -= 4;
      this.corpoNaPagina = false;
    }
  }

  /**
   * A primeira página do construtor com a lista longa: a lista inteira numa faixa própria, logo abaixo do cabeçalho, e
   * os títulos das colunas depois dela, logo acima das linhas. A faixa e os títulos só trocam de lugar (as linhas começam
   * onde começavam); a lista que passa da página segue na seguinte, ainda sem os títulos.
   */
  private primeiraPaginaComOsFiltros() {
    this.titulosDepoisDosFiltros = true;
    this.novaPagina();
    this.listaDosFiltros();
    this.titulosDepoisDosFiltros = false;
    if (this.colunas) {
      // Os títulos e ao menos uma linha juntos; sem espaço, a página seguinte já vem com eles.
      const pagina = this.pagina;
      this.espaco(4 + this.alturaDosTitulos + TAM.corpo * ENTRELINHA);
      if (this.pagina === pagina) {
        this.y -= 2;
        this.pagina.drawLine({ start: { x: MARGEM, y: this.y }, end: { x: this.largura - MARGEM, y: this.y }, thickness: 0.4, color: LINHA });
        this.y = this.titulosDasColunas(this.colunas, this.y - 2);
      }
    } else this.y -= 4;
    this.corpoNaPagina = false;
  }

  /** A lista inteira dos filtros descritos, com o título. */
  private listaDosFiltros() {
    this.texto('Filtros', { fonte: this.negrito, tamanho: TAM.info });
    for (const f of this.dados.filtrosDescritos) this.texto(f, { fonte: this.regular, tamanho: TAM.info, quebrar: true });
  }

  async linhas(lote: LinhaResultado[]) {
    for (const linha of lote) {
      while (this.gruposAte(this.indice, POR_VEZ)) await ceder();
      this.detalhe(linha);
      if (++this.indice % POR_VEZ === 0) await ceder();
    }
  }

  async arquivo(): Promise<Buffer> {
    const { spec, layout } = this.dados;
    while (this.gruposAte(Number.POSITIVE_INFINITY, POR_VEZ)) await ceder();
    while (this.pilha.length) this.fechar();
    this.imprimirPendentes();
    const semGrupo = spec.modo === 'sintetico' && spec.agrupamentos.length === 0;
    if (this.resumo.totalLinhas === 0 && this.resumo.grupos.length === 0 && !semGrupo) this.texto('Nenhum registro encontrado.', { fonte: this.italico, tamanho: TAM.corpo });
    if (this.resumo.totalGeral && layout.totaisGerais.length) {
      this.espaco(TAM.grupo * ENTRELINHA + TAM.total * ENTRELINHA + 10);
      this.texto('Total geral', { fonte: this.negrito, tamanho: TAM.grupo, antes: 6, linhaAcima: true });
      const itens = layout.totaisGerais.map((t) => `${t.rotulo}: ${textoTotal(this.resumo.totalGeral?.[t.totalizador] ?? null, this.formato_(t.totalizador))}`);
      this.texto(itens, { fonte: this.negrito, tamanho: TAM.total });
    }
    for (const obs of layout.observacoes ?? []) this.texto(obs, { fonte: this.italico, tamanho: TAM.info, quebrar: true, antes: 4 });
    this.compactar(this.pagina);

    // Segunda passada: "Página X de Y", num conteúdo novo depois do da folha, desenhado num invólucro só desta passada
    // (como em `novaPagina`: o do documento não guarda os operadores). Pequeno, sai sem compressão, que custaria uma
    // compressão a mais por folha.
    const paginas = this.doc.getPages();
    for (const [i, p] of paginas.entries()) {
      const t = toWinAnsi(`Página ${i + 1} de ${paginas.length}`);
      const w = this.regular.widthOfTextAtSize(t, TAM.info);
      const folha = PDFPage.of(p.node, p.ref, this.doc);
      this.escrever(t, { x: this.largura - MARGEM - w, y: this.altura - MARGEM - TAM.instituicao, size: TAM.info, font: this.regular, color: CINZA }, folha);
      this.compactar(folha, false);
      if ((i + 1) % POR_VEZ === 0) await ceder();
    }
    // O Buffer em cima dos bytes do `save` (que são só deste arquivo), sem copiar: no maior PDF, 12 MB a menos no pico.
    const bytes = await this.doc.save();
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  // ─── Grupos ─────────────────────────────────────────────────────────────────

  /**
   * Abre (e fecha) até `maximo` grupos que começam até a linha `indice`, como a tela: o de fora antes dos de dentro.
   * Devolve true quando parou no máximo (pode haver mais): quem chama cede a vez e chama de novo (os grupos sem linhas
   * em sequência podem ser milhares, como os dias de agenda do AG09).
   */
  private gruposAte(indice: number, maximo: number): boolean {
    const grupos = this.resumo.grupos;
    for (let n = 0; this.proximo < grupos.length && grupos[this.proximo]!.inicio <= indice; n++) {
      if (n === maximo) return true;
      const g = grupos[this.proximo++]!;
      while (this.pilha.length && this.pilha[this.pilha.length - 1]!.grupo.nivel >= g.nivel) this.fechar();
      this.abrir(g);
    }
    return false;
  }

  private layoutDoNivel(nivel: number): LayoutGrupo | undefined {
    return this.dados.layout.grupos[nivel - 1];
  }

  private abrir(g: GrupoMontado) {
    const layout = this.layoutDoNivel(g.nivel);
    const aberto: Aberto = { grupo: g, texto: null, impresso: null };
    if (layout?.quebraPagina && this.corpoNaPagina) this.novaPagina();
    const pai = this.pilha[this.pilha.length - 1];
    this.pilha.push(aberto);
    if (!layout?.cabecalho) return;
    const partes = textoDasPartes(layout.cabecalho, this.dados.spec, g.nivel, (k) => g.valores[k], this.formato_);
    aberto.texto = partes.temValor ? partes.texto : (layout.semValor ?? `${partes.texto}Não informado`);
    if (layout.juntoAoAnterior && pai?.texto) {
      // Na mesma linha do grupo de fora: na primeira vez, no lugar da linha dele (que ainda não saiu).
      const ultimo = this.pendentes[this.pendentes.length - 1];
      if (ultimo?.aberto === pai) ultimo.texto = '';
      this.pendentes.push({ aberto, texto: `${pai.texto}  ·  ${aberto.texto}` });
      return;
    }
    this.pendentes.push({ aberto, texto: aberto.texto });
  }

  private imprimirPendentes() {
    if (!this.pendentes.length) return;
    const pendentes = this.pendentes;
    this.pendentes = [];
    const visiveis = pendentes.filter((p) => p.texto);
    // O cabeçalho não fica sozinho no pé da página: ele e uma linha.
    this.espaco(visiveis.length * TAM.grupo * ENTRELINHA * 1.4 + TAM.corpo * ENTRELINHA);
    for (const p of pendentes) {
      if (!p.texto) {
        p.aberto.impresso = null;
        continue;
      }
      this.cabecalhoDeGrupo(p.texto, p.aberto.grupo.nivel);
      p.aberto.impresso = p.texto;
    }
  }

  private cabecalhoDeGrupo(texto: string, nivel: number) {
    this.espaco(TAM.grupo * ENTRELINHA * 1.4);
    this.faixaDeGrupo(texto, nivel);
  }

  /** A faixa do cabeçalho do grupo onde a página está (quem chama garante o espaço). */
  private faixaDeGrupo(texto: string, nivel: number) {
    const tamanho = TAM.grupo;
    const altura = tamanho * ENTRELINHA * 1.4;
    const x = MARGEM + (nivel - 1) * RECUO;
    this.pagina.drawRectangle({ x, y: this.y - altura + 2, width: this.largura - MARGEM - x, height: altura - 1, color: FUNDO_GRUPO });
    this.escrever(this.cortar(texto, this.negrito, tamanho, this.largura - MARGEM - x - 4), { x: x + 3, y: this.y - tamanho * 1.1, size: tamanho, font: this.negrito });
    this.y -= altura;
    this.corpoNaPagina = true;
  }

  private fechar() {
    const aberto = this.pilha[this.pilha.length - 1];
    if (!aberto) return;
    this.imprimirPendentes();
    const g = aberto.grupo;
    const rodape = this.layoutDoNivel(g.nivel)?.rodape ?? [];
    if (rodape.length) {
      // Com o grupo ainda na pilha: o rodapé que passa para a página seguinte sai depois do cabeçalho dele (continuação).
      const itens = rodape.map((t) => `${t.rotulo}: ${textoTotal(g.totais[t.totalizador] ?? null, this.formato_(t.totalizador))}`);
      this.texto(itens, { fonte: this.negrito, tamanho: TAM.total, recuo: (g.nivel - 1) * RECUO, linhaAcima: true });
    }
    this.pilha.pop();
  }

  // ─── Linhas ─────────────────────────────────────────────────────────────────

  private detalhe(linha: LinhaResultado) {
    this.imprimirPendentes();
    const { layout, spec } = this.dados;
    const ler = (k: string): ValorCelula | undefined => linha[k];
    if (layout.detalhe.modo === 'linhas') {
      const textos = layout.detalhe.linhas.map((l) => textoDasPartes(l, spec, null, ler, this.formato_).texto).filter(Boolean);
      const altura = Math.max(1, textos.length) * TAM.corpo * ENTRELINHA + 3;
      this.espaco(altura);
      textos.forEach((t, i) => this.escrever(this.cortar(t, this.regular, TAM.corpo, this.largura - 2 * MARGEM), { x: MARGEM, y: this.y - TAM.corpo * (1 + i * ENTRELINHA), size: TAM.corpo, font: this.regular }));
      this.y -= altura;
      this.pagina.drawLine({ start: { x: MARGEM, y: this.y + 1.5 }, end: { x: this.largura - MARGEM, y: this.y + 1.5 }, thickness: 0.3, color: LINHA });
      this.corpoNaPagina = true;
      return;
    }
    if (!this.colunas) return;
    const altura = TAM.corpo * ENTRELINHA;
    this.espaco(altura);
    for (const c of this.colunas) {
      const texto = textoDasPartes(c.layout.partes, spec, this.nivelDaLinha, ler, this.formato_).texto;
      this.celula(c, texto, this.regular);
    }
    this.y -= altura;
    this.corpoNaPagina = true;
  }

  private celula(c: Coluna, texto: string, fonte: PDFFont) {
    if (!texto) return;
    const t = this.cortar(texto, fonte, TAM.corpo, c.largura - 2 * ESPACO_CELULA);
    this.escrever(t, { x: this.xNaColuna(c, fonte.widthOfTextAtSize(t, TAM.corpo)), y: this.y - TAM.corpo, size: TAM.corpo, font: fonte });
  }

  /** Onde começa, na coluna, um texto de largura `w` (pelo alinhamento dela). */
  private xNaColuna(c: Coluna, w: number): number {
    return c.alinhamento === 'direita' ? c.x + c.largura - ESPACO_CELULA - w : c.alinhamento === 'centro' ? c.x + (c.largura - w) / 2 : c.x + ESPACO_CELULA;
  }

  // ─── Página ─────────────────────────────────────────────────────────────────

  /** Garante `altura` livre na página; senão, página nova (com os grupos abertos repetidos como continuação). */
  private espaco(altura: number) {
    if (this.y - altura >= MARGEM + TAM.rodape * 2.5) return;
    this.novaPagina();
  }

  /**
   * O cabeçalho das páginas, uma vez: a instituição numa linha (com lugar para o "Página X de Y"), o título e o "Gerado
   * em" em até LINHAS_TITULO e os filtros em até LINHAS_FILTROS, cortados com reticências. Com o logotipo, só a linha
   * que começa acima da base dele fica ao lado dele, recuada e mais estreita; as de baixo (os filtros, sempre) quebram
   * com a largura toda.
   */
  private montarCabecalho() {
    const { dados } = this;
    const util = this.largura - 2 * MARGEM;
    const linhas: LinhaCabecalho[] = [];
    /** Do alto do cabeçalho ao começo da próxima linha (cada linha desce o tamanho × ENTRELINHA). */
    let topo = 0;
    const recuoEm = (t: number) => (this.logo && t < this.logo.altura ? this.logo.largura + LOGO.espaco : 0);
    /** Quebra o texto em até `max` linhas, cada uma com a largura do lugar onde começa; devolve quantas daria sem o limite. */
    const juntar = (texto: string, fonte: PDFFont, tamanho: number, cor: RGB, max: number, o: { reserva?: number; aviso?: string } = {}) => {
      const passo = tamanho * ENTRELINHA;
      const larguraDa = (i: number) => util - (o.reserva ?? 0) - recuoEm(topo + i * passo);
      const todas = this.quebrar(texto, fonte, tamanho, larguraDa);
      for (const t of this.limitar(todas, max, fonte, tamanho, larguraDa(max - 1), o.aviso)) {
        linhas.push({ texto: t, fonte, tamanho, cor, recuo: recuoEm(topo) });
        topo += passo;
      }
      return todas.length;
    };
    const preto = rgb(0, 0, 0);
    juntar(dados.instituicao, this.negrito, TAM.instituicao, preto, 1, { reserva: 90 });
    juntar(dados.titulo, this.negrito, TAM.titulo, preto, LINHAS_TITULO);
    juntar(`Gerado em ${dados.geradoEm}  ·  ${dados.escopo}`, this.regular, TAM.info, CINZA, LINHAS_TITULO);
    if (dados.layout.filtrosNoCabecalho && dados.filtrosDescritos.length)
      this.filtrosCortados = juntar(dados.filtrosDescritos.join('  ·  '), this.regular, TAM.info, CINZA, LINHAS_FILTROS, { aviso: AVISO_FILTROS }) > LINHAS_FILTROS;
    this.cabecalho = linhas;
  }

  /**
   * O logotipo da instituição (`dados.logotipo`), embutido uma vez (o PNG é aberto aqui; o JPEG entra como veio), no
   * maior tamanho que cabe em LOGO.largura × LOGO.altura, sem deformar. O arquivo foi conferido no envio; se o pdf-lib
   * não o abre, o PDF sai sem ele, e `aoFalhar` registra o aviso.
   */
  private async embutirLogotipo(): Promise<LogoNoPdf | null> {
    const l = this.dados.logotipo;
    if (!l) return null;
    try {
      // Cópia num ArrayBuffer só dela: o leitor de JPEG do pdf-lib lê o `buffer` desde o começo, sem o deslocamento.
      const copia = new Uint8Array(l.conteudo);
      const imagem = l.tipo === 'image/png' ? await this.doc.embedPng(copia) : await this.doc.embedJpg(copia);
      const escala = Math.min(LOGO.largura / imagem.width, LOGO.altura / imagem.height);
      return { imagem, largura: imagem.width * escala, altura: imagem.height * escala };
    } catch (e) {
      l.aoFalhar?.(e);
      return null;
    }
  }

  /** As `n` primeiras linhas; havendo mais, a última termina em reticências (e no `aviso`). */
  private limitar(linhas: string[], n: number, fonte: PDFFont, tamanho: number, max: number, aviso = ''): string[] {
    if (linhas.length <= n) return linhas;
    const fim = toWinAnsi(aviso);
    const ultima = this.cortar(`${linhas[n - 1]} ${linhas[n]}`, fonte, tamanho, max - fonte.widthOfTextAtSize(fim, tamanho));
    return [...linhas.slice(0, n - 1), `${ultima}${fim}`];
  }

  private novaPagina() {
    if (this.pagina) this.compactar(this.pagina);
    const folha = this.doc.addPage([this.largura, this.altura]);
    // O desenho vai num invólucro só desta folha (o do documento fica sem conteúdo guardado): quando a folha fica pronta,
    // `compactar` troca o conteúdo pelos bytes comprimidos e os operadores saem da memória com o invólucro.
    this.pagina = PDFPage.of(folha.node, folha.ref, this.doc);
    for (const fonte of [this.regular, this.negrito, this.italico]) folha.node.setFontDictionary(PDFName.of(fonte.name), fonte.ref);
    if (this.logo) folha.node.setXObject(CHAVE_LOGO, this.logo.imagem.ref);
    this.corpoNaPagina = false;
    const { dados } = this;
    let y = this.altura - MARGEM;
    if (this.logo) {
      const { largura, altura } = this.logo;
      this.pagina.pushOperators(...drawImage(CHAVE_LOGO, { x: MARGEM, y: y - altura, width: largura, height: altura, rotate: degrees(0), xSkew: degrees(0), ySkew: degrees(0) }));
    }
    for (const l of this.cabecalho) {
      this.escrever(l.texto, { x: MARGEM + l.recuo, y: y - l.tamanho, size: l.tamanho, font: l.fonte, color: l.cor });
      y -= l.tamanho * ENTRELINHA;
    }
    // O fio fica abaixo do logotipo também se o texto do cabeçalho for mais baixo que ele.
    if (this.logo) y = Math.min(y, this.altura - MARGEM - this.logo.altura - 2);
    y -= 3;
    this.pagina.drawLine({ start: { x: MARGEM, y }, end: { x: this.largura - MARGEM, y }, thickness: 0.8, color: CINZA });
    y -= 4;
    if (this.colunas && !this.titulosDepoisDosFiltros) y = this.titulosDasColunas(this.colunas, y);
    const usuario = toWinAnsi(`Usuário: ${dados.usuario}`);
    this.escrever(usuario, { x: MARGEM, y: MARGEM - TAM.rodape, size: TAM.rodape, font: this.regular, color: CINZA });
    this.y = y;
    // A área de uma página com os títulos (a da lista dos filtros também: eles vêm depois dela).
    this.areaUtil = (this.titulosDepoisDosFiltros ? y - this.alturaDosTitulos : y) - (MARGEM + TAM.rodape * 2.5);
    // Os grupos abertos (já impressos) continuam nesta página, sem pedir espaço: com o cabeçalho limitado, sempre cabem
    // (pedir espaço aqui abriria outra página, e outra, sem fim).
    for (const a of this.pilha) if (a.impresso) this.faixaDeGrupo(`${a.impresso} (continuação)`, a.grupo.nivel);
    this.corpoNaPagina = false;
  }

  /**
   * A folha pronta: o conteúdo desenhado nela (os operadores do pdf-lib, uns 2 KB por texto, guardados até o `save`)
   * vira os bytes já comprimidos, os mesmos que o `save` escreveria (ou, com `comprimir` false, os bytes sem
   * compressão). O desenho da folha não muda. Nada mais se desenha no invólucro dela: o que se desenhasse iria para o
   * conteúdo trocado e se perderia (a segunda passada desenha num invólucro novo, num conteúdo novo).
   */
  private compactar(folha: PDFPage, comprimir = true) {
    const conteudo = folha.node.Contents();
    if (!(conteudo instanceof PDFArray)) return;
    for (const ref of conteudo.asArray()) {
      const fluxo = ref instanceof PDFRef ? this.doc.context.lookup(ref) : undefined;
      if (!(ref instanceof PDFRef && fluxo instanceof PDFContentStream)) continue;
      if (!comprimir) fluxo.dict.delete(PDFName.of('Filter'));
      this.doc.context.assign(ref, PDFRawStream.of(fluxo.dict, comprimir ? fluxo.getContents() : fluxo.getUnencodedContents()));
    }
  }

  /** Os títulos coluna a coluna a partir de `y`, alinhados pelo topo (o de duas linhas desce mais), e o fio embaixo; devolve onde as linhas começam. */
  private titulosDasColunas(colunas: Coluna[], y: number): number {
    for (const c of colunas)
      c.titulo.forEach((t, i) => this.escrever(t, { x: this.xNaColuna(c, this.negrito.widthOfTextAtSize(t, TAM.corpo)), y: y - TAM.corpo - i * TAM.corpo * ENTRELINHA, size: TAM.corpo, font: this.negrito }));
    y -= Math.max(1, ...colunas.map((c) => c.titulo.length)) * TAM.corpo * ENTRELINHA + 2;
    this.pagina.drawLine({ start: { x: MARGEM, y: y + 1 }, end: { x: this.largura - MARGEM, y: y + 1 }, thickness: 0.4, color: LINHA });
    return y - 2;
  }

  /**
   * Texto solto no corpo (rodapé de grupo, total geral, observações, a lista dos filtros), quebrado em linhas quando
   * pedido. Uma lista são os totais de um rodapé: na mesma linha, separados, com a quebra só entre um total e outro. O
   * bloco fica junto numa página quando cabe numa; maior que isso, segue linha a linha pelas páginas.
   */
  private texto(texto: string | string[], o: { fonte: PDFFont; tamanho: number; recuo?: number; quebrar?: boolean; antes?: number; linhaAcima?: boolean }) {
    const x = MARGEM + (o.recuo ?? 0);
    const max = this.largura - MARGEM - x;
    const linhas = Array.isArray(texto) ? this.quebrarItens(texto, o.fonte, o.tamanho, max) : o.quebrar ? this.quebrar(texto, o.fonte, o.tamanho, max) : [this.cortar(texto, o.fonte, o.tamanho, max)];
    const passo = o.tamanho * ENTRELINHA;
    const antes = (o.antes ?? 0) + (o.linhaAcima ? 2 : 0);
    const junto = antes + linhas.length * passo <= this.areaUtil;
    this.espaco(antes + (junto ? linhas.length : 1) * passo);
    this.y -= o.antes ?? 0;
    if (o.linhaAcima) {
      this.pagina.drawLine({ start: { x, y: this.y }, end: { x: this.largura - MARGEM, y: this.y }, thickness: 0.4, color: LINHA });
      this.y -= 2;
    }
    linhas.forEach((l, i) => {
      if (!junto && i > 0) this.espaco(passo);
      this.escrever(l, { x, y: this.y - o.tamanho, size: o.tamanho, font: o.fonte });
      this.y -= passo;
    });
    this.corpoNaPagina = true;
  }

  // ─── Texto ──────────────────────────────────────────────────────────────────

  /**
   * Texto na folha, com os operadores do `drawText` do pdf-lib (o conteúdo sai igual ao dele) e a chave fixa da fonte (o
   * nome dela, registrado em toda folha em `novaPagina`). O `drawText` com `font` cria uma chave nova a cada texto: uma
   * entrada nos recursos da folha e um nome no cache de nomes do pdf-lib, que nunca é limpo (uns 100 bytes por texto do
   * maior PDF que o processo já gerou).
   */
  private escrever(texto: string, o: { x: number; y: number; size: number; font: PDFFont; color?: RGB }, folha = this.pagina) {
    const linhas = lineSplit(cleanText(texto)).map((l) => o.font.encodeText(l));
    const opcoes = { color: o.color ?? PRETO, font: PDFName.of(o.font.name), size: o.size, x: o.x, y: o.y, lineHeight: ENTRELINHA_PDFLIB };
    folha.pushOperators(...drawLinesOfText(linhas, { ...opcoes, rotate: degrees(0), xSkew: degrees(0), ySkew: degrees(0) }));
  }

  /**
   * Corta com reticências o que não cabe (como o legado), com a conta do pacote compartilhado (`cortarTextoPdf`, a mesma
   * que o construtor usa para avisar quando dois valores saem iguais): o maior começo que cabe com as reticências.
   */
  private cortar(texto: string, fonte: PDFFont, tamanho: number, max: number): string {
    return cortarTextoPdf(texto, max, (t) => fonte.widthOfTextAtSize(t, tamanho), tamanho);
  }

  /** Os itens em linhas, com SEPARADOR_TOTAIS entre eles; o item que não cabe sozinho numa linha é cortado. */
  private quebrarItens(itens: readonly string[], fonte: PDFFont, tamanho: number, max: number): string[] {
    const linhas: string[] = [];
    let atual = '';
    for (const item of itens.map((i) => toWinAnsi(i))) {
      const candidata = atual ? `${atual}${SEPARADOR_TOTAIS}${item}` : item;
      if (fonte.widthOfTextAtSize(candidata, tamanho) <= max) atual = candidata;
      else {
        if (atual) linhas.push(atual);
        atual = fonte.widthOfTextAtSize(item, tamanho) <= max ? item : this.cortar(item, fonte, tamanho, max);
      }
    }
    if (atual) linhas.push(atual);
    return linhas;
  }

  /** As linhas do texto (os parágrafos e, neles, as palavras); `max`: a largura das linhas, ou a de cada linha pela posição dela. */
  private quebrar(texto: string, fonte: PDFFont, tamanho: number, max: number | ((linha: number) => number)): string[] {
    const larguraDa = typeof max === 'number' ? () => max : max;
    const linhas: string[] = [];
    for (const paragrafo of toWinAnsi(texto).split('\n')) {
      let atual = '';
      for (const palavra of paragrafo.split(/ +/)) {
        const candidata = atual ? `${atual} ${palavra}` : palavra;
        if (fonte.widthOfTextAtSize(candidata, tamanho) <= larguraDa(linhas.length)) atual = candidata;
        else {
          if (atual) linhas.push(atual);
          const m = larguraDa(linhas.length);
          atual = fonte.widthOfTextAtSize(palavra, tamanho) <= m ? palavra : this.cortar(palavra, fonte, tamanho, m);
        }
      }
      linhas.push(atual);
    }
    return linhas;
  }

  // ─── Colunas ────────────────────────────────────────────────────────────────

  private alinhamento(c: ColunaNoPdf): Coluna['alinhamento'] {
    if (c.layout.alinhamento) return c.layout.alinhamento;
    return c.chave && this.formato_(c.chave)?.tipo === 'numero' ? 'direita' : 'esquerda';
  }
}
