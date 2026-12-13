import { chaveDaParte, type LayoutColuna, type LayoutGrupo, type MascaraCampo, type ParteTexto, type ValorCelula } from '@omnisaude/shared/relatorios';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import { toWinAnsi } from '../../signatures/pdf';
import type { LinhaResultado, ResumoRelatorio } from '../motor';
import type { GrupoMontado } from '../resultado';
import { formatosDoResultado, textoDasPartes, textoTotal, tituloComUnidade, type Formato } from './apresentacao';
import type { DadosExportacao, EscritorArquivo } from './tipos';

/**
 * PDF no `LayoutRelatorio` (pdf-lib, Helvetica com o texto passado por `toWinAnsi`): A4 retrato ou paisagem; em toda
 * página, o cabeçalho (instituição, título, "Gerado em", escopo, filtros e "Página X de Y", numerada na segunda passada)
 * e o rodapé com o usuário. O cabeçalho tem altura limitada (os filtros em até duas linhas; a lista que passa disso sai
 * inteira uma vez, no corpo da primeira página), para sobrar página para as linhas. Os grupos vêm em pré-ordem e as
 * linhas em lotes, na ordem do relatório: o cabeçalho do grupo pelas `ParteTexto` (o `juntoAoAnterior` na mesma linha
 * do de fora; o grupo sem valor com o `semValor` do layout ou "Não informado"; "(continuação)" quando o grupo passa de
 * página, também na página que só recebe o rodapé dele),
 * `quebraPagina`, o rodapé com os subtotais, o grupo vazio com os totais 0, o detalhe em colunas (pesos, com a largura
 * mínima do valor de formato fixo, título em até duas linhas, número à direita, texto cortado com reticências) ou em
 * linhas de texto, a linha do sintético e o total geral no fim.
 */

const A4 = { menor: 595.28, maior: 841.89 } as const;
const MARGEM = 36;
const TAM = { instituicao: 10, titulo: 13, info: 8, corpo: 8, grupo: 9, total: 8, rodape: 7 } as const;
const ENTRELINHA = 1.3;
/** Linhas do título (e do "Gerado em") no cabeçalho; o que passa sai cortado com reticências. */
const LINHAS_TITULO = 2;
/** Linhas dos filtros no cabeçalho de cada página; com mais, a lista inteira sai uma vez, no corpo da primeira página. */
const LINHAS_FILTROS = 2;
const AVISO_FILTROS = ' (lista completa na 1ª página)';
/**
 * Menor avanço de um caractere das fontes padrão, em fração do tamanho (o do apóstrofo seguido de espaço, com o ajuste
 * do par, é 0,152): o texto com mais caracteres do que cabem com esse avanço não cabe, e o corte nem mede o resto.
 */
const MENOR_AVANCO = 0.15;
const RECUO = 10;
const ESPACO_CELULA = 3;
/** Linhas do título de uma coluna; o que passa sai cortado com reticências. */
const LINHAS_TITULO_COLUNA = 2;
/** Largura mínima de uma coluna de texto livre (o começo do texto, com as reticências, ainda aparece). */
const PISO_COLUNA = 20;
/** Folga na largura mínima do valor de formato fixo (a medida é a da amostra, e o par de letras com ajuste varia um pouco). */
const FOLGA_AMOSTRA = 0.5;
/** O maior texto do valor com máscara (para a coluna não cortá-lo). */
const AMOSTRA_MASCARA: Record<MascaraCampo, string> = { cpf: '000.000.000-00', cns: '000 0000 0000 0000', telefone: '(00) 00000-0000', cep: '00000-000' };
/** Entre os totais de um rodapé ("Total de Agendados: 4     Total Sem Agenda: 0"); a linha só quebra entre um e outro. */
const SEPARADOR_TOTAIS = '     ';
const CINZA = rgb(0.35, 0.35, 0.35);
const LINHA = rgb(0.75, 0.75, 0.75);
const FUNDO_GRUPO = rgb(0.93, 0.93, 0.93);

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
  private filtrosCortados = false;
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
    [this.largura, this.altura] = layout.orientacao === 'paisagem' ? [A4.maior, A4.menor] : [A4.menor, A4.maior];

    const sintetico = spec.modo === 'sintetico';
    const niveis = spec.agrupamentos.length;
    this.nivelDaLinha = sintetico ? niveis : null;
    const colunas = layout.detalhe.modo === 'colunas' ? layout.detalhe.colunas : sintetico && niveis > 0 ? (layout.grupos[niveis - 1]?.linha ?? this.colunasDoResultado()) : null;
    if (colunas?.length) {
      const titulos = colunas.map((c) => this.titulo(c));
      const larguras = this.larguras(colunas, titulos, this.largura - 2 * MARGEM);
      let x = MARGEM;
      this.colunas = colunas.map((c, i) => {
        const largura = larguras[i]!;
        const max = largura - 2 * ESPACO_CELULA;
        const titulo = this.limitar(this.quebrar(titulos[i]!, this.negrito, TAM.corpo, max), LINHAS_TITULO_COLUNA, this.negrito, TAM.corpo, max);
        const coluna: Coluna = { layout: c, x, largura, alinhamento: this.alinhamento(c), titulo };
        x += largura;
        return coluna;
      });
    }
    this.montarCabecalho();
    this.novaPagina();
    if (this.filtrosCortados) {
      // Os filtros que não cabem no cabeçalho saem inteiros aqui, uma vez (as páginas mostram o começo deles).
      this.texto('Filtros', { fonte: this.negrito, tamanho: TAM.info });
      for (const f of this.dados.filtrosDescritos) this.texto(f, { fonte: this.regular, tamanho: TAM.info, quebrar: true });
      this.y -= 4;
      this.corpoNaPagina = false;
    }
  }

  linhas(lote: LinhaResultado[]) {
    for (const linha of lote) {
      this.gruposAte(this.indice);
      this.detalhe(linha);
      this.indice++;
    }
  }

  async arquivo(): Promise<Buffer> {
    const { spec, layout } = this.dados;
    this.gruposAte(Number.POSITIVE_INFINITY);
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

    // Segunda passada: "Página X de Y".
    const paginas = this.doc.getPages();
    paginas.forEach((p, i) => {
      const t = toWinAnsi(`Página ${i + 1} de ${paginas.length}`);
      const w = this.regular.widthOfTextAtSize(t, TAM.info);
      p.drawText(t, { x: this.largura - MARGEM - w, y: this.altura - MARGEM - TAM.instituicao, size: TAM.info, font: this.regular, color: CINZA });
    });
    return Buffer.from(await this.doc.save());
  }

  // ─── Grupos ─────────────────────────────────────────────────────────────────

  /** Abre (e fecha) os grupos que começam até a linha `indice`, como a tela: o de fora antes dos de dentro. */
  private gruposAte(indice: number) {
    const grupos = this.resumo.grupos;
    while (this.proximo < grupos.length && grupos[this.proximo]!.inicio <= indice) {
      const g = grupos[this.proximo++]!;
      while (this.pilha.length && this.pilha[this.pilha.length - 1]!.grupo.nivel >= g.nivel) this.fechar();
      this.abrir(g);
    }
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
    this.pagina.drawText(this.cortar(texto, this.negrito, tamanho, this.largura - MARGEM - x - 4), { x: x + 3, y: this.y - tamanho * 1.1, size: tamanho, font: this.negrito });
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
      textos.forEach((t, i) => this.pagina.drawText(this.cortar(t, this.regular, TAM.corpo, this.largura - 2 * MARGEM), { x: MARGEM, y: this.y - TAM.corpo * (1 + i * ENTRELINHA), size: TAM.corpo, font: this.regular }));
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
    this.pagina.drawText(t, { x: this.xNaColuna(c, fonte.widthOfTextAtSize(t, TAM.corpo)), y: this.y - TAM.corpo, size: TAM.corpo, font: fonte });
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
   * em" em até LINHAS_TITULO e os filtros em até LINHAS_FILTROS, cortados com reticências.
   */
  private montarCabecalho() {
    const { dados } = this;
    const util = this.largura - 2 * MARGEM;
    const linhas: LinhaCabecalho[] = [];
    const juntar = (textos: string[], fonte: PDFFont, tamanho: number, cor: RGB) => linhas.push(...textos.map((texto) => ({ texto, fonte, tamanho, cor })));
    const preto = rgb(0, 0, 0);
    juntar(this.limitar(this.quebrar(dados.instituicao, this.negrito, TAM.instituicao, util - 90), 1, this.negrito, TAM.instituicao, util - 90), this.negrito, TAM.instituicao, preto);
    juntar(this.limitar(this.quebrar(dados.titulo, this.negrito, TAM.titulo, util), LINHAS_TITULO, this.negrito, TAM.titulo, util), this.negrito, TAM.titulo, preto);
    const gerado = `Gerado em ${dados.geradoEm}  ·  ${dados.escopo}`;
    juntar(this.limitar(this.quebrar(gerado, this.regular, TAM.info, util), LINHAS_TITULO, this.regular, TAM.info, util), this.regular, TAM.info, CINZA);
    if (dados.layout.filtrosNoCabecalho && dados.filtrosDescritos.length) {
      const filtros = this.quebrar(dados.filtrosDescritos.join('  ·  '), this.regular, TAM.info, util);
      this.filtrosCortados = filtros.length > LINHAS_FILTROS;
      juntar(this.limitar(filtros, LINHAS_FILTROS, this.regular, TAM.info, util, AVISO_FILTROS), this.regular, TAM.info, CINZA);
    }
    this.cabecalho = linhas;
  }

  /** As `n` primeiras linhas; havendo mais, a última termina em reticências (e no `aviso`). */
  private limitar(linhas: string[], n: number, fonte: PDFFont, tamanho: number, max: number, aviso = ''): string[] {
    if (linhas.length <= n) return linhas;
    const fim = toWinAnsi(aviso);
    const ultima = this.cortar(`${linhas[n - 1]} ${linhas[n]}`, fonte, tamanho, max - fonte.widthOfTextAtSize(fim, tamanho));
    return [...linhas.slice(0, n - 1), `${ultima}${fim}`];
  }

  private novaPagina() {
    this.pagina = this.doc.addPage([this.largura, this.altura]);
    this.corpoNaPagina = false;
    const { dados } = this;
    let y = this.altura - MARGEM;
    for (const l of this.cabecalho) {
      this.pagina.drawText(l.texto, { x: MARGEM, y: y - l.tamanho, size: l.tamanho, font: l.fonte, color: l.cor });
      y -= l.tamanho * ENTRELINHA;
    }
    y -= 3;
    this.pagina.drawLine({ start: { x: MARGEM, y }, end: { x: this.largura - MARGEM, y }, thickness: 0.8, color: CINZA });
    y -= 4;
    if (this.colunas) {
      // Os títulos coluna a coluna, alinhados pelo topo (o de duas linhas desce mais).
      for (const c of this.colunas)
        c.titulo.forEach((t, i) => this.pagina.drawText(t, { x: this.xNaColuna(c, this.negrito.widthOfTextAtSize(t, TAM.corpo)), y: y - TAM.corpo - i * TAM.corpo * ENTRELINHA, size: TAM.corpo, font: this.negrito }));
      y -= Math.max(1, ...this.colunas.map((c) => c.titulo.length)) * TAM.corpo * ENTRELINHA + 2;
      this.pagina.drawLine({ start: { x: MARGEM, y: y + 1 }, end: { x: this.largura - MARGEM, y: y + 1 }, thickness: 0.4, color: LINHA });
      y -= 2;
    }
    const usuario = toWinAnsi(`Usuário: ${dados.usuario}`);
    this.pagina.drawText(usuario, { x: MARGEM, y: MARGEM - TAM.rodape, size: TAM.rodape, font: this.regular, color: CINZA });
    this.y = y;
    this.areaUtil = y - (MARGEM + TAM.rodape * 2.5);
    // Os grupos abertos (já impressos) continuam nesta página, sem pedir espaço: com o cabeçalho limitado, sempre cabem
    // (pedir espaço aqui abriria outra página, e outra, sem fim).
    for (const a of this.pilha) if (a.impresso) this.faixaDeGrupo(`${a.impresso} (continuação)`, a.grupo.nivel);
    this.corpoNaPagina = false;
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
      this.pagina.drawText(l, { x, y: this.y - o.tamanho, size: o.tamanho, font: o.fonte });
      this.y -= passo;
    });
    this.corpoNaPagina = true;
  }

  // ─── Texto ──────────────────────────────────────────────────────────────────

  /**
   * Corta com reticências o que não cabe (como o legado): o maior começo que cabe com as reticências, por busca binária
   * no comprimento, medindo no máximo o que cabe com o MENOR_AVANCO (um texto de 20.000 letras custa umas dez medidas
   * curtas, e não uma medida do texto inteiro por letra tirada).
   */
  private cortar(texto: string, fonte: PDFFont, tamanho: number, max: number): string {
    const teto = Math.max(0, Math.floor(max / (MENOR_AVANCO * tamanho))) + 1;
    const t = toWinAnsi(texto.length > 2 * teto ? texto.slice(0, 2 * teto) : texto).replace(/\n/g, ' ');
    if (t.length <= teto && fonte.widthOfTextAtSize(t, tamanho) <= max) return t;
    let cabe = 0;
    let naoCabe = Math.min(t.length, teto) + 1;
    while (naoCabe - cabe > 1) {
      const meio = Math.floor((cabe + naoCabe) / 2);
      if (fonte.widthOfTextAtSize(`${t.slice(0, meio)}…`, tamanho) <= max) cabe = meio;
      else naoCabe = meio;
    }
    return cabe > 0 ? `${t.slice(0, cabe).trimEnd()}…` : '';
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

  private quebrar(texto: string, fonte: PDFFont, tamanho: number, max: number): string[] {
    const linhas: string[] = [];
    for (const paragrafo of toWinAnsi(texto).split('\n')) {
      let atual = '';
      for (const palavra of paragrafo.split(/ +/)) {
        const candidata = atual ? `${atual} ${palavra}` : palavra;
        if (fonte.widthOfTextAtSize(candidata, tamanho) <= max) atual = candidata;
        else {
          if (atual) linhas.push(atual);
          atual = fonte.widthOfTextAtSize(palavra, tamanho) <= max ? palavra : this.cortar(palavra, fonte, tamanho, max);
        }
      }
      linhas.push(atual);
    }
    return linhas;
  }

  // ─── Colunas ────────────────────────────────────────────────────────────────

  /**
   * Largura de cada coluna pelos pesos, com a mínima de cada uma: a do valor de formato fixo (data, data e hora, hora,
   * sim ou não, número e máscara nunca saem cortados) e a do título inteiro em duas linhas; a do texto livre sem título
   * que conte é PISO_COLUNA. A coluna que pelo peso fica abaixo da mínima fica na mínima, e o resto se divide pelos pesos
   * entre as outras. Se as mínimas com o título não cabem na página, valem só as do valor (o título corta com
   * reticências na segunda linha); se nem essas cabem (colunas demais), só os pesos.
   */
  private larguras(colunas: readonly LayoutColuna[], titulos: readonly string[], util: number): number[] {
    const pesos = colunas.map((c) => Math.max(0.1, c.largura));
    for (const comTitulo of [true, false]) {
      const minimas = colunas.map((c, i) => this.larguraMinima(c, titulos[i]!, comTitulo));
      if (minimas.reduce((s, m) => s + m, 0) > util) continue;
      const fixas = new Set<number>();
      for (;;) {
        const livre = util - [...fixas].reduce((s, i) => s + minimas[i]!, 0);
        const soma = pesos.reduce((s, p, i) => (fixas.has(i) ? s : s + p), 0);
        const abaixo = pesos.flatMap((p, i) => (!fixas.has(i) && (livre * p) / soma < minimas[i]! ? [i] : []));
        if (!abaixo.length) return pesos.map((p, i) => (fixas.has(i) ? minimas[i]! : (livre * p) / soma));
        for (const i of abaixo) fixas.add(i);
      }
    }
    const soma = pesos.reduce((s, p) => s + p, 0);
    return pesos.map((p) => (util * p) / soma);
  }

  private larguraMinima(c: LayoutColuna, titulo: string, comTitulo: boolean): number {
    const unica = c.partes.length === 1 ? c.partes[0] : undefined;
    const parte = unica && !('texto' in unica) ? unica : undefined;
    const chave = this.chaveUnica(c);
    const amostras = parte && chave ? amostrasDoValor(this.formato_(chave)) : [];
    const valor = Math.max(0, ...amostras.map((a) => this.regular.widthOfTextAtSize(toWinAnsi(`${parte?.prefixo ?? ''}${a}${parte?.sufixo ?? ''}`), TAM.corpo)));
    const w = Math.max(valor, comTitulo ? this.larguraDoTitulo(titulo) : 0);
    return w > 0 ? Math.max(PISO_COLUNA, w + 2 * ESPACO_CELULA + FOLGA_AMOSTRA) : PISO_COLUNA;
  }

  /** A menor largura em que o título cabe inteiro em duas linhas (LINHAS_TITULO_COLUNA), quebrando entre as palavras. */
  private larguraDoTitulo(titulo: string): number {
    const palavras = toWinAnsi(titulo).split(/ +/).filter(Boolean);
    const medir = (ps: string[]) => this.negrito.widthOfTextAtSize(ps.join(' '), TAM.corpo);
    let menor = medir(palavras);
    for (let k = 1; k < palavras.length; k++) menor = Math.min(menor, Math.max(medir(palavras.slice(0, k)), medir(palavras.slice(k))));
    return menor;
  }

  private colunasDoResultado(): LayoutColuna[] {
    return this.dados.colunas.map((c) => ({ titulo: c.rotulo, partes: [c.origem === 'totalizador' ? { totalizador: c.chave } : { campo: c.chave }], largura: 1 }));
  }

  private chaveUnica(c: LayoutColuna): string | null {
    const unica: ParteTexto | undefined = c.partes.length === 1 ? c.partes[0] : undefined;
    return unica ? chaveDaParte(unica, this.dados.spec, this.nivelDaLinha) : null;
  }

  private alinhamento(c: LayoutColuna): Coluna['alinhamento'] {
    if (c.alinhamento) return c.alinhamento;
    const chave = this.chaveUnica(c);
    return chave && this.formato_(chave)?.tipo === 'numero' ? 'direita' : 'esquerda';
  }

  private titulo(c: LayoutColuna): string {
    const chave = this.chaveUnica(c);
    return chave ? tituloComUnidade(c.titulo, this.formato_(chave)) : c.titulo;
  }
}

/**
 * O maior texto do valor de formato fixo (as datas pela granularidade do grupo; o número até 99.999, com as casas e o
 * "%"); o texto livre (nome, enumeração, código sem máscara) não tem: a coluna dele segue o peso e corta com reticências.
 */
function amostrasDoValor(f: Formato | undefined): string[] {
  if (!f) return [];
  const data = f.granularidade === 'ano' ? '0000' : f.granularidade === 'mes' ? '00/0000' : '00/00/0000';
  switch (f.tipo) {
    case 'data':
      return [data];
    case 'data_hora':
      return [f.granularidade ? data : `${data} 00:00`];
    case 'hora':
      return ['00:00'];
    case 'booleano':
      return ['Sim', 'Não'];
    case 'numero': {
      const casas = f.casasDecimais ?? 0;
      return [`00.000${casas > 0 ? `,${'0'.repeat(casas)}` : ''}${f.unidadeMedida === '%' ? '%' : ''}`];
    }
    default:
      return f.mascara ? [AMOSTRA_MASCARA[f.mascara]] : [];
  }
}
