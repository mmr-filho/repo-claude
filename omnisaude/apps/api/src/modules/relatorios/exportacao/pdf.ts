import { chaveDaParte, type LayoutColuna, type LayoutGrupo, type ParteTexto, type ValorCelula } from '@omnisaude/shared';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { toWinAnsi } from '../../signatures/pdf';
import type { LinhaResultado, ResumoRelatorio } from '../motor';
import type { GrupoMontado } from '../resultado';
import { formatosDoResultado, textoDasPartes, textoTotal, tituloComUnidade, type Formato } from './apresentacao';
import type { DadosExportacao, EscritorArquivo } from './tipos';

/**
 * PDF no `LayoutRelatorio` (pdf-lib, Helvetica com o texto passado por `toWinAnsi`): A4 retrato ou paisagem; em toda
 * página, o cabeçalho (instituição, título, "Gerado em", escopo, filtros e "Página X de Y", numerada na segunda passada)
 * e o rodapé com o usuário. Os grupos vêm em pré-ordem e as linhas em lotes, na ordem do relatório: o cabeçalho do grupo
 * pelas `ParteTexto` (o `juntoAoAnterior` na mesma linha do de fora; "(continuação)" quando o grupo passa de página),
 * `quebraPagina`, o rodapé com os subtotais, o grupo vazio com os totais 0, o detalhe em colunas (pesos, número à
 * direita, texto cortado com reticências) ou em linhas de texto, a linha do sintético e o total geral no fim.
 */

const A4 = { menor: 595.28, maior: 841.89 } as const;
const MARGEM = 36;
const TAM = { instituicao: 10, titulo: 13, info: 8, corpo: 8, grupo: 9, total: 8, rodape: 7 } as const;
const ENTRELINHA = 1.3;
const RECUO = 10;
const ESPACO_CELULA = 3;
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
  titulo: string;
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
      const util = this.largura - 2 * MARGEM;
      const soma = colunas.reduce((s, c) => s + Math.max(0.1, c.largura), 0);
      let x = MARGEM;
      this.colunas = colunas.map((c) => {
        const largura = (util * Math.max(0.1, c.largura)) / soma;
        const coluna: Coluna = { layout: c, x, largura, alinhamento: this.alinhamento(c), titulo: this.titulo(c) };
        x += largura;
        return coluna;
      });
    }
    this.novaPagina();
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
    aberto.texto = partes.temValor ? partes.texto : `${partes.texto}Não informado`;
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
    const tamanho = TAM.grupo;
    const altura = tamanho * ENTRELINHA * 1.4;
    this.espaco(altura);
    const x = MARGEM + (nivel - 1) * RECUO;
    this.pagina.drawRectangle({ x, y: this.y - altura + 2, width: this.largura - MARGEM - x, height: altura - 1, color: FUNDO_GRUPO });
    this.pagina.drawText(this.cortar(texto, this.negrito, tamanho, this.largura - MARGEM - x - 4), { x: x + 3, y: this.y - tamanho * 1.1, size: tamanho, font: this.negrito });
    this.y -= altura;
    this.corpoNaPagina = true;
  }

  private fechar() {
    const aberto = this.pilha.pop();
    if (!aberto) return;
    this.imprimirPendentes();
    const g = aberto.grupo;
    const rodape = this.layoutDoNivel(g.nivel)?.rodape ?? [];
    if (!rodape.length) return;
    const itens = rodape.map((t) => `${t.rotulo}: ${textoTotal(g.totais[t.totalizador] ?? null, this.formato_(t.totalizador))}`);
    this.texto(itens, { fonte: this.negrito, tamanho: TAM.total, recuo: (g.nivel - 1) * RECUO, linhaAcima: true });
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
    const max = c.largura - 2 * ESPACO_CELULA;
    const t = this.cortar(texto, fonte, TAM.corpo, max);
    const w = fonte.widthOfTextAtSize(t, TAM.corpo);
    const x = c.alinhamento === 'direita' ? c.x + c.largura - ESPACO_CELULA - w : c.alinhamento === 'centro' ? c.x + (c.largura - w) / 2 : c.x + ESPACO_CELULA;
    this.pagina.drawText(t, { x, y: this.y - TAM.corpo, size: TAM.corpo, font: fonte });
  }

  // ─── Página ─────────────────────────────────────────────────────────────────

  /** Garante `altura` livre na página; senão, página nova (com os grupos abertos repetidos como continuação). */
  private espaco(altura: number) {
    if (this.y - altura >= MARGEM + TAM.rodape * 2.5) return;
    this.novaPagina();
  }

  private novaPagina() {
    this.pagina = this.doc.addPage([this.largura, this.altura]);
    this.corpoNaPagina = false;
    const { dados } = this;
    let y = this.altura - MARGEM;
    const linha = (texto: string, fonte: PDFFont, tamanho: number, cor = rgb(0, 0, 0)) => {
      for (const l of this.quebrar(texto, fonte, tamanho, this.largura - 2 * MARGEM - (y > this.altura - MARGEM - 20 ? 90 : 0))) {
        this.pagina.drawText(l, { x: MARGEM, y: y - tamanho, size: tamanho, font: fonte, color: cor });
        y -= tamanho * ENTRELINHA;
      }
    };
    linha(dados.instituicao, this.negrito, TAM.instituicao);
    linha(dados.titulo, this.negrito, TAM.titulo);
    linha(`Gerado em ${dados.geradoEm}  ·  ${dados.escopo}`, this.regular, TAM.info, CINZA);
    if (dados.layout.filtrosNoCabecalho && dados.filtrosDescritos.length) linha(dados.filtrosDescritos.join('  ·  '), this.regular, TAM.info, CINZA);
    y -= 3;
    this.pagina.drawLine({ start: { x: MARGEM, y }, end: { x: this.largura - MARGEM, y }, thickness: 0.8, color: CINZA });
    y -= 4;
    if (this.colunas) {
      for (const c of this.colunas) {
        const t = this.cortar(c.titulo, this.negrito, TAM.corpo, c.largura - 2 * ESPACO_CELULA);
        const w = this.negrito.widthOfTextAtSize(t, TAM.corpo);
        const x = c.alinhamento === 'direita' ? c.x + c.largura - ESPACO_CELULA - w : c.alinhamento === 'centro' ? c.x + (c.largura - w) / 2 : c.x + ESPACO_CELULA;
        this.pagina.drawText(t, { x, y: y - TAM.corpo, size: TAM.corpo, font: this.negrito });
      }
      y -= TAM.corpo * ENTRELINHA + 2;
      this.pagina.drawLine({ start: { x: MARGEM, y: y + 1 }, end: { x: this.largura - MARGEM, y: y + 1 }, thickness: 0.4, color: LINHA });
      y -= 2;
    }
    const usuario = toWinAnsi(`Usuário: ${dados.usuario}`);
    this.pagina.drawText(usuario, { x: MARGEM, y: MARGEM - TAM.rodape, size: TAM.rodape, font: this.regular, color: CINZA });
    this.y = y;
    // Os grupos abertos (já impressos) continuam nesta página.
    for (const a of this.pilha) if (a.impresso) this.cabecalhoDeGrupo(`${a.impresso} (continuação)`, a.grupo.nivel);
    this.corpoNaPagina = false;
  }

  /**
   * Texto solto no corpo (rodapé de grupo, total geral, observações), quebrado em linhas quando pedido. Uma lista são os
   * totais de um rodapé: na mesma linha, separados, com a quebra só entre um total e outro.
   */
  private texto(texto: string | string[], o: { fonte: PDFFont; tamanho: number; recuo?: number; quebrar?: boolean; antes?: number; linhaAcima?: boolean }) {
    const x = MARGEM + (o.recuo ?? 0);
    const max = this.largura - MARGEM - x;
    const linhas = Array.isArray(texto)
      ? this.quebrarItens(texto, o.fonte, o.tamanho, max)
      : o.quebrar
        ? this.quebrar(texto, o.fonte, o.tamanho, max)
        : [this.cortar(texto, o.fonte, o.tamanho, max)];
    const altura = linhas.length * o.tamanho * ENTRELINHA + (o.antes ?? 0) + (o.linhaAcima ? 2 : 0);
    this.espaco(altura);
    this.y -= o.antes ?? 0;
    if (o.linhaAcima) {
      this.pagina.drawLine({ start: { x, y: this.y }, end: { x: this.largura - MARGEM, y: this.y }, thickness: 0.4, color: LINHA });
      this.y -= 2;
    }
    for (const l of linhas) {
      this.pagina.drawText(l, { x, y: this.y - o.tamanho, size: o.tamanho, font: o.fonte });
      this.y -= o.tamanho * ENTRELINHA;
    }
    this.corpoNaPagina = true;
  }

  // ─── Texto ──────────────────────────────────────────────────────────────────

  /** Corta com reticências o que não cabe (como o legado). */
  private cortar(texto: string, fonte: PDFFont, tamanho: number, max: number): string {
    const t = toWinAnsi(texto).replace(/\n/g, ' ');
    if (fonte.widthOfTextAtSize(t, tamanho) <= max) return t;
    let fim = t.length;
    while (fim > 0 && fonte.widthOfTextAtSize(`${t.slice(0, fim)}…`, tamanho) > max) fim--;
    return fim > 0 ? `${t.slice(0, fim).trimEnd()}…` : '';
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
