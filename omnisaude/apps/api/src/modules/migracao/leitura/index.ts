import type { CodificacaoMigracao } from '@omnisaude/shared';
import { lerCsv } from './csv';
import { ErroArquivo, type TabelaLida } from './tabela';
import { lerXlsx } from './xlsx';

export { ErroArquivo, type LinhaTabela, type TabelaLida } from './tabela';
export { serialParaData } from './xlsx';

/**
 * Lê o arquivo enviado como tabela, pelo conteúdo (não pelo nome): zip é planilha XLSX; o resto, texto com separador
 * (CSV). A planilha antiga do Excel (.xls, formato binário) é recusada com o que fazer.
 */
export function lerTabela(bytes: Uint8Array, opcoes: { codificacao?: CodificacaoMigracao } = {}): TabelaLida {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return lerXlsx(bytes);
  if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)
    throw new ErroArquivo('Planilha do Excel no formato antigo (.xls): abra no Excel e salve como "Pasta de Trabalho do Excel (.xlsx)" ou como CSV.');
  if (bytes.length >= 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-') throw new ErroArquivo('O arquivo é um PDF: a migração precisa da planilha (CSV ou XLSX) com uma linha por registro.');
  return lerCsv(bytes, opcoes);
}
