import { HttpStatus } from '@nestjs/common';
import type { CodificacaoMigracao, FormatoArquivoMigracao } from '@omnisaude/shared';
import { DomainError } from '../../../core/errors';

/**
 * Leitura do arquivo do legado como uma tabela: cabeçalho e linhas de texto. É o ponto de troca da fonte: o CSV e a
 * planilha XLSX são os leitores desta entrega; outra fonte (cópia do banco, outro layout, DBF) entra como um leitor
 * novo que entrega a mesma `TabelaLida`, e o resto da migração (mapeamento, normalização, prévia, aplicação e
 * conferência) não muda.
 */

/** Uma linha de dados: o número da linha no arquivo (para o usuário achar e corrigir) e os valores por coluna. */
export interface LinhaTabela {
  linha: number;
  valores: string[];
}

export interface TabelaLida {
  formato: FormatoArquivoMigracao;
  codificacao: CodificacaoMigracao | null;
  separador: string | null;
  planilha: string | null;
  planilhas: string[];
  /** Linha do cabeçalho no arquivo (1 = primeira). */
  linhaCabecalho: number;
  cabecalhos: string[];
  avisos: string[];
  /**
   * As linhas de dados, em ordem, sem as vazias. Lê do arquivo a cada chamada (pode ser percorrida de novo, e nenhuma
   * cópia das linhas fica na memória). Lança `ErroArquivo` quando passa do teto de linhas e, na planilha, também quando
   * a leitura chega a um defeito ou a um teto da folha (zip.ts e xlsx.ts).
   */
  linhas(): Generator<LinhaTabela>;
}

/**
 * Arquivo que não dá para ler como tabela (a mensagem vai para a tela): 422 ARQUIVO_RECUSADO. É um DomainError porque as
 * linhas são lidas sob demanda: a recusa pode sair no meio de um percurso (o teto de linhas da folha, a parte que
 * descompacta mais do que declara, o fluxo cortado), também fora do `lerTabela`, como no percurso dos exemplos do envio.
 */
export class ErroArquivo extends DomainError {
  constructor(message: string) {
    super('ARQUIVO_RECUSADO', message, HttpStatus.UNPROCESSABLE_ENTITY);
  }
}

/** Teto de colunas lidas por linha (o modelo de pessoas tem 36). */
export const MAX_COLUNAS = 200;

/** Caracteres de controle que não cabem num texto do banco (o NUL) nem fazem sentido num valor; a tabulação fica. */
const CONTROLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export const limparValor = (v: string): string => (CONTROLE.test(v) ? v.replace(CONTROLE, '') : v);

/** A linha é o cabeçalho: ao menos duas células preenchidas e não é comentário do modelo ("# ..."). */
export function pareceCabecalho(valores: readonly string[]): boolean {
  const cheias = valores.filter((v) => v.trim() !== '');
  return cheias.length >= 2 && !cheias[0]!.trim().startsWith('#');
}
