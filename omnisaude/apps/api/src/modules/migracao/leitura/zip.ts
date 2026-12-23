import { inflateRawSync } from 'node:zlib';
import { Inflate } from 'fflate';
import { ErroArquivo } from './tabela';

/**
 * Leitor de zip da migração (a planilha XLSX), sem pacote novo, que para a parte logo depois do tamanho que o próprio
 * zip declara (F1VMIG-09: antes, uma parte que declarava 1.000 bytes e descompactava 1 GiB prendia o processo).
 *
 * As partes vêm do diretório central, como no fflate que lia a planilha antes: o zip64 (o registro do fim e o extra
 * 0x0001 de cada entrada, só com os campos que vêm com 0xFFFFFFFF, na ordem do formato); o nome em UTF-8 com a flag 0x800
 * e em Latin-1 sem ela; o último de nomes repetidos vale; e os tamanhos do diretório central, que não dependem do
 * descritor de dados (o cabeçalho local pode vir com os tamanhos zerados).
 *
 * Duas formas de descompactar, as duas paradas logo depois do declarado: `descompactar` (a parte inteira, com o zlib e
 * `maxOutputLength`, para as partes pequenas: pasta de trabalho, relações e estilos) e `pedacos` (em pedaços, com o
 * Inflate do fflate, para a folha e as strings compartilhadas, que podem ter centenas de MB e são lidas sem ficar
 * inteiras na memória; o zlib do Node não descompacta em pedaços de forma síncrona).
 */

/** A parte descompacta mais do que o zip declara: o texto do 422 ARQUIVO_RECUSADO. */
export const MENSAGEM_PARTE_MAIOR = 'A planilha está corrompida: uma parte dela descompacta mais do que o próprio arquivo declara. Salve de novo como "Pasta de Trabalho do Excel (.xlsx)" e envie.';
/** A parte grande descompacta mais de RAZAO_MAXIMA vezes o que foi lido dela. */
export const MENSAGEM_COMPACTACAO =
  'A planilha descompacta mais de 100 vezes o tamanho compactado, o que uma planilha de dados não faz (arquivo corrompido ou montado para travar a leitura). Salve de novo como "Pasta de Trabalho do Excel (.xlsx)" ou como CSV e envie.';

/** Uma parte do zip, como o diretório central a descreve. */
export interface ParteZip {
  nome: string;
  /** 0 = guardada sem compressão; 8 = deflate. */
  metodo: number;
  flags: number;
  /** Tamanho compactado. */
  compactado: number;
  /** Tamanho descompactado declarado. */
  tamanho: number;
  /** Posição do cabeçalho local. */
  local: number;
}

/** Bytes compactados empurrados por vez para o inflate em pedaços (medido: o mais rápido entre 4 KB e 256 KB). */
const PASSO_DEFLATE = 16 * 1024;
/** O máximo que um byte compactado dá no deflate: 4 cópias de 258 bytes (códigos de 1 bit). */
const EXPANSAO_MAXIMA = 1032;
/** Tamanho que cada pedaço descompactado procura ter: a parte muito compactada não sai em pedaços de 16 MB. */
const ALVO_PEDACO = 1024 * 1024;
/**
 * Bytes compactados seguidos sem nenhum byte descompactado: passado isso, o fluxo acabou e o resto é sobra (que o zlib
 * e o fflate de antes ignoravam; sem o limite, o fflate juntaria a sobra toda a cada pedaço). O bloco guardado (tipo 0,
 * o deflate do nível 0) só sai inteiro: até 65.535 bytes e 5 de cabeçalho sem saída; o passo a mais cobre os blocos
 * vazios antes dele (o flush de sincronização grava um). O cabeçalho do bloco dinâmico não passa de uns 300 bytes.
 */
const MAX_SEM_SAIDA = 65_535 + 5 + PASSO_DEFLATE;
/**
 * Passo máximo enquanto não sai nada: perto do declarado o passo vai a 1 byte, e o bloco guardado ou a sobra seriam
 * empurrados byte a byte (cada empurrão do fflate copia a janela de 32 KB e o que está à espera). Sem saída, o passo
 * dobra até 1 KB, que dá no máximo ~1 MB: é o máximo que a leitura passa do declarado antes de parar.
 */
const PASSO_SEM_SAIDA = 1024;
/** Pedaço da parte guardada sem compressão (fatia do arquivo, sem cópia). */
const PASSO_GUARDADO = 64 * 1024;
/**
 * Razão máxima entre o descompactado e o compactado lido, conferida depois de RAZAO_DEPOIS_DE bytes descompactados.
 * Medido com o deflate nos níveis 1, 6 e 9: a folha de 77 MiB de dados do desenho compacta 8 vezes; a de números em
 * sequência, 6; a de células vazias formatadas (com r e s), de 8 a 12; a de linhas só com o número, 23; a montada com
 * linhas, células ou textos vazios repetidos, de 400 a 1.000. Só a de linhas todas iguais e sem o número (sem dado de
 * verdade) passa de 100 (144 a 294). Sem a razão, um zip de 1 MB que declara 400 MB faria descompactar e percorrer os
 * 400 MB a cada passada (medido: 25 s na prévia).
 */
const RAZAO_MAXIMA = 100;
const RAZAO_DEPOIS_DE = 8 * 1024 * 1024;

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 2 ** 32;

const utf8 = new TextDecoder('utf-8');
/** Latin-1 de verdade (ISO-8859-1, byte = código), como o fflate; o TextDecoder('latin1') seria o Windows-1252. */
const latin1 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.length).toString('latin1');

/** Fim do diretório central (com o zip64, se houver): onde começa e quantas entradas declara. */
function diretorio(b: Uint8Array): { inicio: number; entradas: number } {
  const piso = Math.max(0, b.length - 22 - 0xffff);
  let p = -1;
  for (let i = b.length - 22; i >= piso; i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) {
      p = i;
      break;
    }
  }
  if (p < 0) throw new Error('zip sem o fim do diretório central');
  let entradas = u16(b, p + 10);
  let inicio = u32(b, p + 16);
  if (entradas === 0xffff || inicio === 0xffffffff) {
    // Zip64: o localizador fica logo antes do fim do diretório e aponta para o registro do zip64. Sem ele, valem os
    // campos de 16 e 32 bits (como no fflate).
    const loc = p - 20;
    if (loc >= 0 && u32(b, loc) === 0x07064b50) {
      const z = u64(b, loc + 8);
      if (z + 56 > b.length || u32(b, z) !== 0x06064b50) throw new Error('zip64 sem o registro do fim do diretório');
      entradas = u64(b, z + 32);
      inicio = u64(b, z + 48);
    }
  }
  if (inicio > b.length) throw new Error('diretório central fora do arquivo');
  return { inicio, entradas };
}

/**
 * As partes pedidas do zip (por nome), pelo diretório central, sem montar a lista das outras. Estrutura fora do arquivo
 * lança `Error` (quem chama dá a mensagem da tela).
 */
export function partesDoZip(b: Uint8Array, quer: (nome: string) => boolean): Map<string, ParteZip> {
  const { inicio, entradas } = diretorio(b);
  const out = new Map<string, ParteZip>();
  let q = inicio;
  // Cada entrada tem pelo menos 46 bytes: o laço para no fim do arquivo, qualquer que seja o número declarado.
  for (let k = 0; k < entradas; k++) {
    if (q + 46 > b.length || u32(b, q) !== 0x02014b50) throw new Error('diretório central corrompido');
    const flags = u16(b, q + 8);
    const n = u16(b, q + 28);
    const m = u16(b, q + 30);
    const c = u16(b, q + 32);
    if (q + 46 + n + m + c > b.length) throw new Error('diretório central corrompido');
    const bytesNome = b.subarray(q + 46, q + 46 + n);
    const nome = flags & 0x800 ? utf8.decode(bytesNome) : latin1(bytesNome);
    if (quer(nome)) {
      let compactado = u32(b, q + 20);
      let tamanho = u32(b, q + 24);
      let local = u32(b, q + 42);
      // Zip64: os campos com 0xFFFFFFFF vêm no extra 0x0001, nesta ordem (descompactado, compactado, cabeçalho local).
      if (compactado === 0xffffffff || tamanho === 0xffffffff || local === 0xffffffff) {
        for (let x = q + 46 + n; x + 4 <= q + 46 + n + m; ) {
          const id = u16(b, x);
          const t = u16(b, x + 2);
          if (id === 0x0001) {
            let y = x + 4;
            const fim = Math.min(x + 4 + t, q + 46 + n + m);
            if (tamanho === 0xffffffff && y + 8 <= fim) ((tamanho = u64(b, y)), (y += 8));
            if (compactado === 0xffffffff && y + 8 <= fim) ((compactado = u64(b, y)), (y += 8));
            if (local === 0xffffffff && y + 8 <= fim) local = u64(b, y);
            break;
          }
          x += 4 + t;
        }
      }
      out.set(nome, { nome, metodo: u16(b, q + 10), flags, compactado, tamanho, local });
    }
    q += 46 + n + m + c;
  }
  return out;
}

/** Os bytes compactados da parte (fatia do arquivo, sem cópia), conferido o cabeçalho local. Fora do lugar: `Error`. */
function dadosDaParte(b: Uint8Array, p: ParteZip): Uint8Array {
  if (p.flags & 0x1) throw new Error(`${p.nome} protegido por senha`);
  if (p.metodo !== 0 && p.metodo !== 8) throw new Error(`${p.nome} com compressão que não é lida (método ${p.metodo})`);
  // Do cabeçalho local, só os tamanhos do nome e do extra (os tamanhos da parte podem vir zerados, com o descritor de
  // dados depois dos bytes).
  if (p.local + 30 > b.length || u32(b, p.local) !== 0x04034b50) throw new Error(`cabeçalho local de ${p.nome} fora do lugar`);
  const inicio = p.local + 30 + u16(b, p.local + 26) + u16(b, p.local + 28);
  if (inicio + p.compactado > b.length) throw new Error(`${p.nome} cortado`);
  return b.subarray(inicio, inicio + p.compactado);
}

/**
 * A parte inteira, sem passar do tamanho declarado: no deflate, o zlib com `maxOutputLength` igual ao declarado para no
 * primeiro byte a mais (`ERR_BUFFER_TOO_LARGE`), e o `chunkSize` do declarado mais 1 dá um buffer só, do tamanho
 * declarado, sem o Buffer.concat que dobraria o pico. Guardada sem compressão, devolve a fatia, sem cópia. A parte
 * maior que o declarado lança `ErroArquivo` (MENSAGEM_PARTE_MAIOR); o fluxo cortado ou inválido, `Error`. A que
 * descompacta menos do que declara é aceita, como antes; o fluxo vazio (0 bytes) é a parte vazia, como no fflate.
 */
export function descompactar(b: Uint8Array, p: ParteZip): Uint8Array {
  const dados = dadosDaParte(b, p);
  if (p.metodo === 0) {
    if (dados.length > p.tamanho) throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
    return dados;
  }
  if (!dados.length) return new Uint8Array(0);
  let r: Buffer;
  try {
    r = inflateRawSync(dados, { maxOutputLength: Math.max(1, p.tamanho), chunkSize: Math.max(64, p.tamanho + 1) });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
    throw e;
  }
  // O teto do zlib é de pelo menos 1 byte: a parte declarada vazia que tem 1 byte cai aqui.
  if (r.length > p.tamanho) throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
  return new Uint8Array(r.buffer, r.byteOffset, r.length);
}

/**
 * A parte em pedaços, sem nunca ficar inteira na memória: o Inflate do fflate recebe até 16 KB compactados por vez, e
 * cada pedaço descompactado é entregue antes do próximo. O passo encolhe quando a parte compacta muito (cada pedaço
 * fica perto de 1 MB) e perto do tamanho declarado (cada byte compactado dá no máximo 1.032; sem saída, volta a crescer
 * até 1 KB), e a leitura para no primeiro empurrão que passa do declarado (`ErroArquivo`, MENSAGEM_PARTE_MAIOR), sem
 * descompactar o resto do fluxo: passa dele no máximo 1.032 bytes, ou ~1 MB logo depois de um trecho sem saída.
 * Passados 8 MB descompactados, a parte que descompacta mais de 100 vezes o que foi lido dela é recusada
 * (MENSAGEM_COMPACTACAO). O fluxo cortado ou inválido e a estrutura fora do lugar lançam `ErroArquivo(seFalhar)`; o fim
 * do fluxo antes do fim dos bytes encerra a leitura (a sobra fica de fora, MAX_SEM_SAIDA). Guardada sem compressão
 * (método 0), sai em fatias do arquivo, sem cópia; o deflate sem compressão (blocos guardados) passa pelo Inflate.
 */
export function* pedacos(b: Uint8Array, p: ParteZip, seFalhar: string): Generator<Uint8Array> {
  let dados: Uint8Array;
  try {
    dados = dadosDaParte(b, p);
  } catch {
    throw new ErroArquivo(seFalhar);
  }
  if (p.metodo === 0) {
    if (dados.length > p.tamanho) throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
    for (let i = 0; i < dados.length; i += PASSO_GUARDADO) yield dados.subarray(i, i + PASSO_GUARDADO);
    return;
  }
  let saida = 0;
  let pronto: Uint8Array | null = null;
  const inflate = new Inflate((pedaco) => {
    if (!pedaco.length) return;
    saida += pedaco.length;
    if (saida > p.tamanho) throw new ErroArquivo(MENSAGEM_PARTE_MAIOR);
    pronto = pedaco;
  });
  // O primeiro passo é pequeno: a parte muito compactada já começa em pedaços de ~1 MB.
  let passo = 1024;
  let semSaida = 0;
  for (let i = 0; i < dados.length; ) {
    const n = Math.max(1, Math.min(passo, Math.floor((p.tamanho - saida) / EXPANSAO_MAXIMA)), Math.min(semSaida, PASSO_SEM_SAIDA));
    const fim = Math.min(dados.length, i + n);
    try {
      inflate.push(dados.subarray(i, fim), fim >= dados.length);
    } catch (e) {
      if (e instanceof ErroArquivo) throw e;
      throw new ErroArquivo(seFalhar);
    }
    i = fim;
    if (saida > RAZAO_DEPOIS_DE && saida > RAZAO_MAXIMA * i) throw new ErroArquivo(MENSAGEM_COMPACTACAO);
    // O pronto é gravado pelo ondata, dentro do push (o TypeScript não vê a gravação na função).
    const pedaco = pronto as Uint8Array | null;
    pronto = null;
    if (!pedaco) {
      // Sem saída, o fflate guarda os bytes e junta com os próximos: parar aqui também evita juntar a sobra toda.
      if ((semSaida += n) > MAX_SEM_SAIDA) return;
      continue;
    }
    semSaida = 0;
    passo = Math.min(PASSO_DEFLATE, Math.max(64, Math.floor((n * ALVO_PEDACO) / pedaco.length)));
    yield pedaco;
  }
}
