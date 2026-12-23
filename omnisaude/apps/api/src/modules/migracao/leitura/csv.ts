import { isUtf8 } from 'node:buffer';
import { LIMITE_LINHAS_MIGRACAO, ROTULO_SEPARADOR, type CodificacaoMigracao } from '@omnisaude/shared';
import { decodificarCp1252 } from '../../vigilancia/importacao/codepages';
import { ErroArquivo, limparValor, MAX_COLUNAS, pareceCabecalho, type LinhaTabela, type TabelaLida } from './tabela';

/**
 * Leitor de CSV (e TXT com separador) do legado. Codificação: a marca do começo (BOM) do UTF-8 ou do UTF-16; sem marca,
 * UTF-8 quando os bytes são UTF-8 válidos e, se não, Latin-1 no padrão do Windows (Windows-1252, o das exportações do
 * Excel e dos sistemas antigos), com aviso. A codificação escolhida no envio vale sobre a detectada. Separador: o que
 * mais aparece fora de aspas nos 64 KB do começo da linha do cabeçalho (ponto e vírgula, vírgula, tabulação ou barra
 * vertical; empate, ponto e vírgula). Aspas com aspas dobradas, quebra de linha dentro de aspas e CRLF. As linhas de
 * comentário do modelo ("# ...") e as linhas soltas antes do cabeçalho (título do relatório, mesmo com uma aspa que não
 * fecha) são puladas.
 */

function decodificar(bytes: Uint8Array, forcada: CodificacaoMigracao | undefined): { texto: string; codificacao: CodificacaoMigracao; aviso: string | null } {
  const bomUtf8 = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const bomUtf16le = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe;
  const bomUtf16be = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff;
  const codificacao: CodificacaoMigracao = forcada ?? (bomUtf16le || bomUtf16be ? 'UTF16' : bomUtf8 || isUtf8(bytes) ? 'UTF8' : 'LATIN1');
  if (codificacao === 'UTF16') {
    const texto = new TextDecoder(bomUtf16be ? 'utf-16be' : 'utf-16le').decode(bytes);
    return { texto: texto.replace(/^﻿/, ''), codificacao, aviso: null };
  }
  if (codificacao === 'UTF8') {
    // fatal: false (a escolhida no envio pode não bater): o byte inválido vira U+FFFD, e a prévia mostra.
    const texto = new TextDecoder('utf-8').decode(bytes);
    return { texto: texto.replace(/^﻿+/, ''), codificacao, aviso: null };
  }
  const aviso = forcada ? null : 'O arquivo não está em UTF-8: foi lido como Latin-1 (Windows-1252). Se os acentos aparecerem trocados, envie de novo escolhendo a codificação.';
  return { texto: decodificarCp1252(bytes), codificacao, aviso };
}

/** Quanto do começo da linha é medido para achar o separador: um cabeçalho de 200 colunas de 30 letras tem 6 KB. */
const MAX_MEDIDA_SEPARADOR = 64 * 1024;

/**
 * Separador pela linha do cabeçalho: o mais frequente fora de aspas nos MAX_MEDIDA_SEPARADOR primeiros caracteres
 * (empate: ponto e vírgula, vírgula, tabulação, barra vertical). A busca do cabeçalho mede até 200 linhas: medida a
 * linha inteira, letra a letra, 199 linhas de 300 mil separadores (57 MB) seguravam o processo por uns 5 s.
 */
function separadorDe(linha: string): string {
  let pontoEVirgula = 0;
  let virgula = 0;
  let tabulacao = 0;
  let barra = 0;
  let fora = true;
  for (let i = 0, fim = Math.min(linha.length, MAX_MEDIDA_SEPARADOR); i < fim; i++) {
    const c = linha.charCodeAt(i);
    if (c === 0x22) fora = !fora;
    else if (!fora) continue;
    else if (c === 0x3b) pontoEVirgula++;
    else if (c === 0x2c) virgula++;
    else if (c === 0x09) tabulacao++;
    else if (c === 0x7c) barra++;
  }
  const maior = Math.max(pontoEVirgula, virgula, tabulacao, barra);
  return pontoEVirgula === maior ? ';' : virgula === maior ? ',' : tabulacao === maior ? '\t' : '|';
}

/**
 * Teto de cada registro (a linha, ou as linhas com quebra dentro de aspas), em caracteres desde o começo dele,
 * conferido antes de montar o valor: o mesmo do maior elemento do XLSX. Sem ele, um CSV abaixo do teto do arquivo (60
 * MB) com uma linha de 59 milhões de separadores, um valor entre aspas com 59 MB de aspas dobradas ou um cabeçalho de
 * 59 milhões de colunas derrubava o processo da API, de todas as instituições.
 */
export const MAX_REGISTRO = 8 * 1024 * 1024;

const registroGrande = (linha: number) =>
  new ErroArquivo(`O registro da linha ${linha.toLocaleString('pt-BR')} passa de 8 Mi caracteres (uns 8 MB): confira se falta a aspa que fecha um valor (sem ela, o resto do arquivo vira um valor só).`);

/**
 * Registros do texto a partir de `inicio` (posição) e `linhaInicial` (número da linha física): cada registro com a
 * linha em que começa, os valores das MAX_COLUNAS primeiras colunas e quantas colunas ele tem. Quebra de linha dentro
 * de aspas fica no valor. Cada valor é recortado do texto de uma vez (as aspas dobradas viram uma no fim); depois da
 * coluna MAX_COLUNAS, os valores só são contados; o registro de mais de MAX_REGISTRO caracteres lança `ErroArquivo`.
 */
function* registros(texto: string, sep: string, inicio: number, linhaInicial: number): Generator<{ linha: number; valores: string[]; colunas: number }> {
  const n = texto.length;
  const codigoSep = sep.charCodeAt(0);
  let i = inicio;
  let linha = linhaInicial;
  while (i < n) {
    const comeco = linha;
    const fimMaximo = i + MAX_REGISTRO;
    const valores: string[] = [];
    let colunas = 0;
    for (;;) {
      const guardar = ++colunas <= MAX_COLUNAS;
      let valor = '';
      if (texto.charCodeAt(i) === 0x22) {
        // Valor entre aspas: até a aspa que fecha (aspas dobradas viram uma); o que vier depois dela, até o separador,
        // fica junto (arquivo malformado, mas sem perder o texto).
        const ini = i + 1;
        let q = texto.indexOf('"', ini);
        let dobradas = false;
        while (q >= 0 && q <= fimMaximo && texto.charCodeAt(q + 1) === 0x22) {
          dobradas = true;
          q = texto.indexOf('"', q + 2);
        }
        const fim = q < 0 ? n : q;
        if (fim > fimMaximo) throw registroGrande(comeco);
        // O recorte não copia o texto; as quebras de linha contam só dentro dele.
        const bruto = texto.slice(ini, fim);
        for (let k = bruto.indexOf('\n'); k >= 0; k = bruto.indexOf('\n', k + 1)) linha++;
        if (guardar) valor = dobradas ? bruto.split('""').join('"') : bruto;
        i = q < 0 ? n : q + 1;
      }
      let j = i;
      while (j < n && j <= fimMaximo && texto.charCodeAt(j) !== codigoSep && texto.charCodeAt(j) !== 0x0a && texto.charCodeAt(j) !== 0x0d) j++;
      if (j > fimMaximo) throw registroGrande(comeco);
      if (guardar) valores.push(j > i ? valor + texto.slice(i, j) : valor);
      i = j;
      if (i >= n) break;
      if (texto.charCodeAt(i) === codigoSep) {
        i++;
        continue;
      }
      // Fim da linha (CRLF, LF ou CR).
      i += texto.charCodeAt(i) === 0x0d && texto.charCodeAt(i + 1) === 0x0a ? 2 : 1;
      linha++;
      break;
    }
    yield { linha: comeco, valores, colunas };
  }
}

/** Início da linha física `n` (1 = primeira) no texto. */
function posicaoDaLinha(texto: string, alvo: number): number {
  let pos = 0;
  for (let l = 1; l < alvo; l++) {
    const q = texto.indexOf('\n', pos);
    if (q < 0) return texto.length;
    pos = q + 1;
  }
  return pos;
}

export function lerCsv(bytes: Uint8Array, opcoes: { codificacao?: CodificacaoMigracao } = {}): TabelaLida {
  const { texto, codificacao, aviso } = decodificar(bytes, opcoes.codificacao);
  if (!texto.trim()) throw new ErroArquivo('O arquivo está vazio.');
  const avisos: string[] = aviso ? [aviso] : [];

  // Cabeçalho: a primeira linha com duas células ou mais que não é comentário. Antes dela, comentários do modelo e
  // linhas soltas (título do relatório) são pulados.
  let cabecalho: { linha: number; valores: string[]; colunas: number; sep: string } | null = null;
  let puladas = 0;
  let linhaFisica = 1;
  let pos = 0;
  while (pos < texto.length && !cabecalho) {
    const q = texto.indexOf('\n', pos);
    const bruta = texto.slice(pos, q < 0 ? texto.length : q).replace(/\r$/, '');
    if (bruta.trim() !== '' && !bruta.trim().startsWith('#')) {
      // O separador sai do começo da linha (no arquivo só com CR, a linha física é o arquivo inteiro).
      const sep = separadorDe(bruta);
      let primeiro: { linha: number; valores: string[]; colunas: number } | undefined;
      try {
        [primeiro] = registros(texto, sep, pos, linhaFisica);
      } catch (e) {
        // A linha dentro do teto cujo registro passa dele tem uma aspa que não fecha (o título com aspa, por exemplo):
        // não é o cabeçalho e é pulada, como antes do teto. A linha que sozinha passa do teto continua recusada.
        if (!(e instanceof ErroArquivo) || bruta.length > MAX_REGISTRO) throw e;
      }
      if (primeiro && pareceCabecalho(primeiro.valores)) cabecalho = { linha: linhaFisica, valores: primeiro.valores, colunas: primeiro.colunas, sep };
      else puladas++;
    }
    if (!cabecalho) {
      if (q < 0) break;
      pos = q + 1;
      linhaFisica++;
    }
    if (linhaFisica > 200 && !cabecalho) break;
  }
  if (!cabecalho) throw new ErroArquivo('Não achei o cabeçalho: a primeira linha do arquivo deve ter os nomes das colunas, separados por ponto e vírgula, vírgula ou tabulação.');
  if (puladas) avisos.push(`${puladas} linha(s) antes do cabeçalho foram ignoradas (título ou comentário).`);
  const cabecalhos = cabecalho.valores.map((v) => limparValor(v).trim());
  if (cabecalho.colunas > MAX_COLUNAS) avisos.push(`O arquivo tem ${cabecalho.colunas} colunas: só as ${MAX_COLUNAS} primeiras são lidas.`);
  const sep = cabecalho.sep;
  const inicioDados = posicaoDaLinha(texto, cabecalho.linha);
  const linhaCabecalho = cabecalho.linha;

  return {
    formato: 'CSV',
    codificacao,
    separador: sep,
    planilha: null,
    planilhas: [],
    linhaCabecalho,
    cabecalhos,
    avisos: [...avisos, ...(sep !== ';' ? [`Separador detectado: ${ROTULO_SEPARADOR[sep] ?? sep}.`] : [])],
    *linhas(): Generator<LinhaTabela> {
      let primeiro = true;
      let n = 0;
      for (const r of registros(texto, sep, inicioDados, linhaCabecalho)) {
        if (primeiro) {
          primeiro = false;
          continue;
        }
        if (r.valores.every((v) => v.trim() === '')) continue;
        if (++n > LIMITE_LINHAS_MIGRACAO) throw new ErroArquivo(`O arquivo passa de ${LIMITE_LINHAS_MIGRACAO.toLocaleString('pt-BR')} linhas: separe em arquivos menores.`);
        yield { linha: r.linha, valores: r.valores.map(limparValor) };
      }
    },
  };
}
