import { celulaCsv, montarCsv, textoCsv } from '@omnisaude/shared/relatorios';
import type { LinhaResultado, ResumoRelatorio } from '../motor';
import { tituloComUnidade } from './apresentacao';
import type { DadosExportacao, EscritorArquivo } from './tipos';

/**
 * CSV para o Excel em português (`montarCsv`: BOM, ";" e CRLF; `celulaCsv`: número com vírgula, o resto como a tela
 * mostra, protegido contra fórmula). Uma linha de títulos e as linhas, em lotes, sem título, filtros ou totais no meio;
 * no sintético sem grupo, a única linha é o total geral.
 */
export class EscritorCsv implements EscritorArquivo {
  readonly formato = 'csv' as const;
  private readonly partes: Buffer[] = [];

  constructor(private readonly dados: DadosExportacao) {}

  inicio(resumo: ResumoRelatorio) {
    const { spec, colunas } = this.dados;
    this.partes.push(Buffer.from(montarCsv([colunas.map((c) => textoCsv(tituloComUnidade(c.rotulo, c, { percentual: true })))]), 'utf8'));
    if (spec.modo === 'sintetico' && spec.agrupamentos.length === 0 && resumo.totalGeral) this.linhas([resumo.totalGeral]);
  }

  linhas(lote: LinhaResultado[]) {
    const { colunas } = this.dados;
    let texto = '';
    for (const l of lote) texto += `${colunas.map((c) => celulaCsv(l[c.chave] ?? null, c)).join(';')}\r\n`;
    this.partes.push(Buffer.from(texto, 'utf8'));
  }

  arquivo(): Buffer {
    return Buffer.concat(this.partes);
  }
}
