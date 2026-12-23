import { LIMITE_LINHAS_MIGRACAO, normalizarCabecalho } from '@omnisaude/shared';
import { ErroArquivo, limparValor, MAX_COLUNAS, pareceCabecalho, type LinhaTabela, type TabelaLida } from './tabela';
import { descompactar, partesDoZip, pedacos, type ParteZip } from './zip';

/**
 * Leitor de planilha XLSX (Excel, LibreOffice, Google Planilhas), sem pacote novo. O zip é lido pelo leitor da migração
 * (zip.ts), que para a parte logo depois do tamanho que ela declara. O XML é percorrido direto nos bytes, sem
 * montar a árvore e sem expressão que volte atrás no texto (o tempo cresce com o tamanho, nunca com o quadrado): os XML
 * pequenos (pasta de trabalho, relações, estilos) inteiros, até 32 MB cada; a folha e as strings compartilhadas em
 * pedaços, sem ficar inteiras na memória (a folha de uma base grande passa de 100 MB descompactada).
 *
 * Tetos contra a planilha montada para prender o processo (F1VMIG-09): a folha com mais de 1.048.576 linhas (o máximo do
 * Excel, contando as vazias) ou com linha numerada acima disso é recusada; a linha ou o texto com mais de 8 MB também;
 * as células de cada linha são lidas só até MAX_COLUNAS; as strings compartilhadas são decodificadas sob demanda, só até
 * a maior usada, e no máximo 4.194.304 textos e 128 MB; a parte que descompacta mais de 100 vezes o compactado (zip.ts)
 * é recusada. Cada valor sai numa string própria (`propria`), que não segura a linha de onde saiu.
 *
 * Lê a primeira folha da pasta de trabalho que não é de instruções ("Instruções", "Leia-me", a do nosso modelo). A
 * célula de data (número com formato de data) vira AAAA-MM-DD, nas duas bases do Excel (1900 e 1904); o número sai como
 * foi gravado (o CNS de 15 dígitos não perde nada); a fórmula vale pelo resultado guardado.
 */

/** Teto da soma dos tamanhos declarados das partes lidas (zip bomb, e a memória do container de 1 GiB). */
const MAX_DESCOMPACTADO = 400 * 1024 * 1024;
/** Teto de cada XML pequeno (pasta de trabalho, relações, estilos), que é lido inteiro. */
const MAX_PARTE_XML = 32 * 1024 * 1024;
/** O máximo de linhas de uma folha do Excel. */
const MAX_LINHAS_FOLHA = 1_048_576;
/** Teto de uma linha (`<row>`) ou de um texto (`<si>`), que são lidos inteiros. */
const MAX_ELEMENTO = 8 * 1024 * 1024;
/**
 * Tetos das strings compartilhadas decodificadas, em quantidade e em bytes de texto (UTF-8). A quantidade supõe 10
 * textos por linha nas 400.000 linhas da migração (o Excel e o LibreOffice gravam cada texto repetido uma vez só; o
 * gerador que grava um `<si>` por célula passa disso com mais de 10 colunas de texto). Os textos ficam num Buffer só,
 * fora do heap (com 4 milhões de strings do JavaScript, o heap de 512 MB da produção acabava): os 128 MB cabem nas 400
 * mil linhas com uns 13 textos diferentes de 25 caracteres em cada. A célula que usa uma string depois de um dos tetos
 * recusa a planilha, sem ler o resto da parte.
 */
const MAX_COMPARTILHADAS = 4_194_304;
const MAX_BYTES_COMPARTILHADAS = 128 * 1024 * 1024;
/** Folhas (o máximo do LibreOffice); formatos de número e estilos de célula lidos (o Excel vai até 64.000). */
const MAX_FOLHAS = 10_000;
/**
 * O nome de folha mais longo que o Excel aceita (o maior, de outro programa ou montado à mão, é cortado) e quantos
 * nomes ficam na estrutura (o aviso dá o total). Sem eles, as 10 mil folhas de nome comprido de um zip de 136 KB
 * viravam uns 30 MB na estrutura gravada e devolvida em cada detalhe.
 */
const MAX_NOME_FOLHA = 31;
export const MAX_NOMES_FOLHAS = 50;
const MAX_FORMATOS = 65_536;
const MAX_ESTILOS = 1_048_576;

const fmt = (n: number) => n.toLocaleString('pt-BR');
const SALVE_DE_NOVO = 'Salve de novo como "Pasta de Trabalho do Excel (.xlsx)" e envie.';
const JUNTE_OU_SEPARE = 'salve de novo como "Pasta de Trabalho do Excel (.xlsx)", que grava uma vez só cada texto repetido, ou separe em arquivos menores.';
const TEXTOS_DEMAIS = `A planilha tem mais de ${fmt(MAX_COMPARTILHADAS)} textos (strings compartilhadas): ${JUNTE_OU_SEPARE}`;
const TEXTOS_GRANDES = `A planilha tem mais de ${fmt(MAX_BYTES_COMPARTILHADAS / 1024 / 1024)} MB de textos (strings compartilhadas): ${JUNTE_OU_SEPARE}`;
const CORROMPIDA = 'Não foi possível abrir a planilha: o arquivo XLSX está corrompido ou não é uma planilha do Excel.';
const FOLHA_FALHOU = 'Não foi possível abrir a folha da planilha.';
const GRANDE = 'A planilha passa de 400 MB descompactada: separe em arquivos menores.';

/** Entidades do XML (as cinco nomeadas e as numéricas). */
function decodificarXml(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e as 'amp']!;
  });
}

const ehPalavra = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f;
/** Byte (ou caractere) depois do nome que fecha o nome da tag ("<row" não casa com "<rowBreaks"). */
const separaNome = (c: number | undefined) => c === 0x20 || c === 0x3e || c === 0x2f || c === 0x09 || c === 0x0a || c === 0x0d;

/** O texto entre a primeira `abre` e a primeira `fecha` depois dela (undefined sem uma das duas). */
function entre(s: string, abre: string, fecha: string): string | undefined {
  const a = s.indexOf(abre);
  if (a < 0) return undefined;
  const f = s.indexOf(fecha, a + abre.length);
  return f < 0 ? undefined : s.slice(a + abre.length, f);
}

/** O trecho sem as leituras fonéticas (`<rPh ...>...</rPh>`); a que não fecha fica. */
function semFonetica(s: string): string {
  let k = s.indexOf('<rPh');
  if (k < 0) return s;
  let out = '';
  let de = 0;
  while (k >= 0) {
    if (ehPalavra(s.charCodeAt(k + 4))) {
      k = s.indexOf('<rPh', k + 4);
      continue;
    }
    const f = s.indexOf('</rPh>', k + 4);
    if (f < 0) break;
    out += s.slice(de, k);
    de = f + 6;
    k = s.indexOf('<rPh', de);
  }
  return out + s.slice(de);
}

/** Texto de um `<si>` ou `<is>`: os `<t>` em sequência (texto com formatação em partes), sem a leitura fonética (`<rPh>`). */
function textoRico(trecho: string): string {
  const s = semFonetica(trecho);
  let out = '';
  for (let k = s.indexOf('<t'); k >= 0; ) {
    if (!separaNome(s.charCodeAt(k + 2))) {
      k = s.indexOf('<t', k + 2);
      continue;
    }
    const g = s.indexOf('>', k + 2);
    if (g < 0) break;
    if (s.charCodeAt(g - 1) === 0x2f) {
      k = s.indexOf('<t', g + 1);
      continue;
    }
    const f = s.indexOf('</t>', g + 1);
    if (f < 0) break;
    out += s.slice(g + 1, f);
    k = s.indexOf('<t', f + 4);
  }
  return decodificarXml(out);
}

/**
 * Posição de `alvo` em `b` a partir de `de` (−1 se não houver). Perto (o próximo elemento, a `<si>` curta), um laço acha
 * antes do custo fixo da busca nativa (medido: 70 ns por chamada); longe, a busca nativa.
 */
function acharBytes(b: Buffer, alvo: Buffer, de: number): number {
  const ultimo = b.length - alvo.length;
  const perto = Math.min(ultimo, de + 64);
  for (let i = de; i <= perto; i++) {
    if (b[i] !== alvo[0]) continue;
    let k = 1;
    while (k < alvo.length && b[i + k] === alvo[k]) k++;
    if (k === alvo.length) return i;
  }
  return perto >= ultimo ? -1 : b.indexOf(alvo, perto + 1);
}

/**
 * Os elementos `<tag ...>...</tag>` (ou `<tag .../>`) em sequência nos pedaços da parte, cada um decodificado sozinho,
 * com as regras de quando a parte ficava inteira na memória: a tag seguida de espaço, ">" ou "/"; o primeiro ">" fecha a
 * abertura; o primeiro fechamento depois dela fecha o elemento; sem ">" ou sem fechamento, o percurso acaba. Os pedaços
 * passam por uma janela que só guarda o que ainda não foi entregue (e dobra quando um elemento atravessa pedaços); o
 * elemento com mais de MAX_ELEMENTO bytes lança `ErroArquivo(grande)`.
 */
function* elementosEmPedacos(fonte: Iterable<Uint8Array>, tag: string, grande: string): Generator<string> {
  const abre = Buffer.from(`<${tag}`, 'latin1');
  const fecha = Buffer.from(`</${tag}>`, 'latin1');
  let janela = Buffer.allocUnsafe(64 * 1024);
  let ini = 0; // o que ainda não foi entregue começa aqui (no elemento em montagem, é o "<" dele)
  let fim = 0;
  let estado = 0; // 0: procura a tag; 1: procura o ">" da abertura; 2: procura o fechamento
  let busca = 0; // onde retomar a busca nos estados 1 e 2, a partir de `ini`
  for (const pedaco of fonte) {
    const resta = fim - ini;
    if (fim + pedaco.length > janela.length) {
      if (resta + pedaco.length <= janela.length >> 1) janela.copyWithin(0, ini, fim);
      else {
        const maior = Buffer.allocUnsafe(Math.max(janela.length * 2, resta + pedaco.length));
        janela.copy(maior, 0, ini, fim);
        janela = maior;
      }
      ini = 0;
      fim = resta;
    }
    janela.set(pedaco, fim);
    fim += pedaco.length;
    const b = janela.subarray(0, fim);
    let i = ini;
    for (;;) {
      if (estado === 0) {
        const k = acharBytes(b, abre, i);
        if (k < 0) {
          i = Math.max(i, fim - abre.length + 1); // o fim pode ser o começo de "<tag"
          break;
        }
        if (k + abre.length >= fim) {
          i = k; // falta o byte que diz se o nome acabou
          break;
        }
        if (!separaNome(b[k + abre.length])) {
          i = k + 1;
          continue;
        }
        i = k;
        busca = abre.length;
        estado = 1;
      }
      if (estado === 1) {
        const g = b.indexOf(0x3e, i + busca);
        if (g < 0) {
          busca = fim - i;
          break;
        }
        if (b[g - 1] === 0x2f) {
          if (g + 1 - i > MAX_ELEMENTO) throw new ErroArquivo(grande);
          const el = b.toString('utf8', i, g + 1);
          i = g + 1;
          estado = 0;
          yield el;
          continue;
        }
        busca = g - i;
        estado = 2;
      }
      const f = acharBytes(b, fecha, i + busca);
      if (f < 0) {
        busca = Math.max(busca, fim - i - fecha.length + 1);
        break;
      }
      if (f + fecha.length - i > MAX_ELEMENTO) throw new ErroArquivo(grande);
      const el = b.toString('utf8', i, f + fecha.length);
      i = f + fecha.length;
      estado = 0;
      yield el;
    }
    if (estado !== 0 && fim - i > MAX_ELEMENTO) throw new ErroArquivo(grande);
    ini = i;
  }
}

// --- XML pequeno (pasta de trabalho, relações, estilos): as tags pedidas, nos bytes, numa passada só ---

/** Byte de nome de tag ou de atributo: letra, número, "_", "-", ".", ":" e os do UTF-8 acima de 0x7f. */
const ehNome = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x3a) || c === 0x5f || c === 0x2d || c === 0x2e || c >= 0x80;
const ehEspaco = (c: number | undefined) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;

/** Os bytes `b[ini..fim)` são o texto ASCII `s`? */
function iguais(b: Uint8Array, ini: number, fim: number, s: string): boolean {
  if (fim - ini !== s.length) return false;
  for (let k = 0; k < s.length; k++) if (b[ini + k] !== s.charCodeAt(k)) return false;
  return true;
}

/** O ">" que fecha a tag, pulando o que vem entre aspas (o valor do atributo pode ter ">"); −1 se a tag não fecha. */
function fimDaTag(b: Uint8Array, k: number): number {
  for (const n = b.length; k < n; k++) {
    const c = b[k];
    if (c === 0x3e) return k;
    if (c === 0x22 || c === 0x27) {
      k = b.indexOf(c, k + 1);
      if (k < 0) return -1;
    }
  }
  return -1;
}

interface TagXml {
  /** Índice do nome na lista pedida. */
  qual: number;
  fecha: boolean;
  /** `<tag .../>`. */
  vazia: boolean;
  /** Posições do "<" e do ">". */
  ini: number;
  fim: number;
}

/**
 * As tags cujo nome local (sem o prefixo de namespace, como fazia o `removeNSPrefix` do fast-xml-parser de antes) está
 * em `nomes`, em ordem. Comentário, CDATA, instrução e declaração são pulados; a tag que não fecha encerra o percurso.
 */
function* tagsXml(b: Buffer, nomes: readonly string[]): Generator<TagXml> {
  for (let i = b.indexOf(0x3c); i >= 0; ) {
    const c = b[i + 1];
    if (c === 0x21 || c === 0x3f) {
      const ate = c === 0x3f ? '?>' : b[i + 2] === 0x2d && b[i + 3] === 0x2d ? '-->' : b[i + 2] === 0x5b ? ']]>' : '>';
      const f = b.indexOf(ate, i + 2);
      if (f < 0) return;
      i = b.indexOf(0x3c, f + ate.length);
      continue;
    }
    const fecha = c === 0x2f;
    let k = fecha ? i + 2 : i + 1;
    let local = k;
    const n0 = k;
    while (k < b.length && ehNome(b[k]!)) {
      if (b[k] === 0x3a) local = k + 1;
      k++;
    }
    const qual = k > n0 ? nomes.findIndex((nome) => iguais(b, local, k, nome)) : -1;
    if (qual < 0) {
      i = b.indexOf(0x3c, Math.max(k, i + 1));
      continue;
    }
    const g = fimDaTag(b, k);
    if (g < 0) return;
    yield { qual, fecha, vazia: b[g - 1] === 0x2f, ini: i, fim: g };
    i = b.indexOf(0x3c, g + 1);
  }
}

/** Os atributos pedidos (pelo nome local) da tag, com as entidades decodificadas e sem espaço nas pontas; o último repetido vale. */
function atributosXml(b: Buffer, t: TagXml, nomes: readonly string[]): (string | undefined)[] {
  const out: (string | undefined)[] = nomes.map(() => undefined);
  let k = t.ini + 1;
  while (k < t.fim && ehNome(b[k]!)) k++;
  for (;;) {
    while (k < t.fim && !ehNome(b[k]!)) k++;
    if (k >= t.fim) break;
    let local = k;
    while (k < t.fim && ehNome(b[k]!)) {
      if (b[k] === 0x3a) local = k + 1;
      k++;
    }
    const fimNome = k;
    while (ehEspaco(b[k])) k++;
    if (b[k] !== 0x3d) continue;
    k++;
    while (ehEspaco(b[k])) k++;
    const aspa = b[k];
    if (aspa !== 0x22 && aspa !== 0x27) continue;
    let f = k + 1;
    while (f < t.fim && b[f] !== aspa) f++;
    if (f >= t.fim) break;
    const q = nomes.findIndex((nome) => iguais(b, local, fimNome, nome));
    if (q >= 0) out[q] = decodificarXml(b.toString('utf8', k + 1, f)).trim();
    k = f + 1;
  }
  return out;
}

/**
 * O texto numa string própria. A fatia de 13 caracteres ou mais de uma string do V8 é uma referência que segura a
 * string inteira de onde saiu: o valor tirado da `<row>` seguraria a linha toda (até 8 MB) enquanto ele vivesse, nos
 * exemplos do envio, nas chaves da prévia (o CNS de cada linha) e nas listas de pendências (medido: 50 linhas de 8 MB
 * nos exemplos deixavam 422 MB presos, e agora 30 MB; 400 mil CNS de uma folha comum, 136 MB, e agora 42 MB). A cópia
 * passa por uma concatenação, que o `slice` achata numa string nova, sem custo medido na leitura.
 */
const propria = (s: string): string => (s.length < 13 ? s : (' ' + s).slice(1));

/** "AB12" → 27 (coluna, a partir de 0). */
function indiceDaColuna(ref: string): number {
  let n = 0;
  for (const c of ref) {
    const k = c.charCodeAt(0);
    if (k < 65 || k > 90) break;
    n = n * 26 + (k - 64);
  }
  return n - 1;
}

/** Formatos internos do Excel que são data (com ou sem hora); 18 a 21 e 45 a 47 são só hora. */
const FORMATOS_DATA = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

/** O texto sem os trechos `[...]` (como `replace(/\[[^\]]*\]/g, '')`, mas sem voltar atrás: "[[[[" não fica quadrático). */
function semColchetes(s: string): string {
  let out = '';
  let de = 0;
  for (let a = s.indexOf('['); a >= 0; a = s.indexOf('[', de)) {
    const f = s.indexOf(']', a + 1);
    if (f < 0) break;
    out += s.slice(de, a);
    de = f + 1;
  }
  return out + s.slice(de);
}

/**
 * O código de formato é de data: tem dia ou ano fora de texto entre aspas, de [cor]/[condição], do caractere escapado e
 * do de preenchimento ou espaço (`*x`, `_x`). O "General" (o formato padrão, que o LibreOffice grava como formato
 * personalizado no estilo de toda célula sem formatação) e o "@" (texto) saem antes: o "e" de "General" não é o ano da
 * era, que só conta junto de outro código de data.
 */
function formatoEhData(codigo: string): boolean {
  const limpo = semColchetes(codigo.replace(/"[^"]*"/g, ''))
    .replace(/\\./g, '')
    .replace(/[_*]./g, '')
    .replace(/general/gi, '')
    .replace(/@/g, '');
  return /[dy]/i.test(limpo) || (/e/.test(limpo) && /[mhs]/i.test(limpo));
}

/** Número de série do Excel → AAAA-MM-DD (null fora do calendário). Base 1900: o dia 60 é o 29/02/1900, que não existe. */
export function serialParaData(serial: number, base1904: boolean): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const dias = Math.floor(serial);
  let ms: number;
  if (base1904) ms = Date.UTC(1904, 0, 1) + dias * 86_400_000;
  else if (dias === 60) return null;
  else ms = (dias < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30)) + dias * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Número gravado na célula como texto: o inteiro sai como está; o da notação científica, por extenso, se for inteiro. */
function numeroComoTexto(v: string): string {
  if (/^-?\d+$/.test(v)) return v;
  if (/e/i.test(v)) {
    const n = Number(v);
    if (Number.isFinite(n) && Number.isInteger(n) && Math.abs(n) < 1e21) return BigInt(n).toString();
  }
  return v;
}

/** O nome da folha com até MAX_NOME_FOLHA caracteres, numa string própria, sem deixar meio par de substitutos no fim. */
function nomeDaFolha(nome: string): string {
  if (nome.length <= MAX_NOME_FOLHA) return nome;
  const ultimo = nome.charCodeAt(MAX_NOME_FOLHA - 1);
  return propria(nome.slice(0, ultimo >= 0xd800 && ultimo <= 0xdbff ? MAX_NOME_FOLHA - 1 : MAX_NOME_FOLHA));
}

/** A pasta de trabalho: a base das datas e as folhas (nome, cortado em MAX_NOME_FOLHA, e relação), na ordem. */
function lerPastaDeTrabalho(b: Buffer): { base1904: boolean; folhas: { nome: string; rid: string }[] } {
  let base1904: boolean | null = null;
  let emFolhas = false;
  const folhas: { nome: string; rid: string }[] = [];
  for (const t of tagsXml(b, ['workbookPr', 'sheets', 'sheet'])) {
    if (t.qual === 0) {
      if (!t.fecha && base1904 === null) base1904 = ['1', 'true'].includes(atributosXml(b, t, ['date1904'])[0] ?? '');
    } else if (t.qual === 1) emFolhas = !t.fecha && !t.vazia;
    else if (!t.fecha && emFolhas) {
      if (folhas.length >= MAX_FOLHAS) throw new ErroArquivo(`A planilha tem mais de ${fmt(MAX_FOLHAS)} folhas: separe em arquivos menores.`);
      const [nome, rid] = atributosXml(b, t, ['name', 'id']);
      folhas.push({ nome: nomeDaFolha(nome ?? ''), rid: rid ?? '' });
    }
  }
  return { base1904: base1904 ?? false, folhas };
}

/** O alvo da relação `rid` (o último de Ids repetidos vale). */
function alvoDaRelacao(b: Buffer | null, rid: string): string {
  let alvo = '';
  if (b)
    for (const t of tagsXml(b, ['Relationship'])) {
      if (t.fecha) continue;
      const [id, destino] = atributosXml(b, t, ['Id', 'Target']);
      if ((id ?? '') === rid) alvo = destino ?? '';
    }
  return alvo;
}

/** Índice do estilo da célula (s) → é data: o `numFmtId` de cada `<xf>` de `<cellXfs>`, pelos formatos de `<numFmts>`. */
function lerEstilos(b: Buffer | null): boolean[] {
  if (!b) return [];
  const formatos = new Map<number, boolean>();
  const ids: number[] = [];
  let em = -1;
  percurso: for (const t of tagsXml(b, ['numFmts', 'numFmt', 'cellXfs', 'xf'])) {
    switch (t.qual) {
      case 0:
      case 2:
        if (t.fecha) em = em === t.qual ? -1 : em;
        else if (!t.vazia) em = t.qual;
        break;
      case 1:
        if (!t.fecha && em === 0) {
          const [id, codigo] = atributosXml(b, t, ['numFmtId', 'formatCode']);
          const n = Number(id);
          if (formatos.size < MAX_FORMATOS || formatos.has(n)) formatos.set(n, formatoEhData(codigo ?? ''));
        }
        break;
      default:
        if (!t.fecha && em === 2) {
          if (ids.length >= MAX_ESTILOS) break percurso;
          ids.push(Number(atributosXml(b, t, ['numFmtId'])[0] ?? 0));
        }
    }
  }
  return ids.map((id) => FORMATOS_DATA.has(id) || formatos.get(id) === true);
}

/**
 * As strings compartilhadas decodificadas, em ordem: os textos em UTF-8 num Buffer só, fora do heap, e onde cada um
 * acaba num Uint32Array (4 bytes por texto). A consulta decodifica o texto de novo, numa string nova que não segura o
 * `<si>` de onde ele saiu. Passar de MAX_COMPARTILHADAS textos ou de MAX_BYTES_COMPARTILHADAS bytes lança
 * `ErroArquivo`.
 */
class TextosCompartilhados {
  private bytes = Buffer.allocUnsafe(64 * 1024);
  private fim = 0;
  /** O texto i vai de `fins[i]` a `fins[i + 1]` (fins[0] = 0). */
  private fins = new Uint32Array(4096);
  quantos = 0;

  guardar(texto: string): void {
    if (this.quantos >= MAX_COMPARTILHADAS) throw new ErroArquivo(TEXTOS_DEMAIS);
    const n = Buffer.byteLength(texto, 'utf8');
    if (this.fim + n > MAX_BYTES_COMPARTILHADAS) throw new ErroArquivo(TEXTOS_GRANDES);
    if (this.fim + n > this.bytes.length) {
      const maior = Buffer.allocUnsafe(Math.min(MAX_BYTES_COMPARTILHADAS, Math.max(this.bytes.length * 2, this.fim + n)));
      this.bytes.copy(maior, 0, 0, this.fim);
      this.bytes = maior;
    }
    this.fim += this.bytes.write(texto, this.fim, 'utf8');
    if (this.quantos + 1 >= this.fins.length) {
      const maior = new Uint32Array(Math.min(MAX_COMPARTILHADAS + 1, this.fins.length * 2));
      maior.set(this.fins);
      this.fins = maior;
    }
    this.fins[++this.quantos] = this.fim;
  }

  texto(i: number): string {
    return this.bytes.toString('utf8', this.fins[i]!, this.fins[i + 1]!);
  }
}

const ehInstrucoes = (nome: string) => /^(instruc|leia|colunas|ajuda|dicionario)/.test(normalizarCabecalho(nome));

const PARTES = ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/sharedStrings.xml'];

export function lerXlsx(bytes: Uint8Array): TabelaLida {
  let partes: Map<string, ParteZip>;
  try {
    partes = partesDoZip(bytes, (n) => PARTES.includes(n));
  } catch {
    throw new ErroArquivo(CORROMPIDA);
  }
  // A soma declarada é conferida antes de descompactar (e de novo com a folha).
  let total = 0;
  for (const p of partes.values()) total += p.tamanho;
  if (total > MAX_DESCOMPACTADO) throw new ErroArquivo(GRANDE);
  const xmlPequeno = (nome: string): Buffer | null => {
    const p = partes.get(nome);
    if (!p) return null;
    if (p.tamanho > MAX_PARTE_XML) throw new ErroArquivo(`A planilha está corrompida: a parte ${nome} passa de ${fmt(MAX_PARTE_XML / 1024 / 1024)} MB descompactada. ${SALVE_DE_NOVO}`);
    try {
      const d = descompactar(bytes, p);
      return Buffer.from(d.buffer, d.byteOffset, d.length);
    } catch (e) {
      if (e instanceof ErroArquivo) throw e;
      throw new ErroArquivo(CORROMPIDA);
    }
  };
  const workbookXml = xmlPequeno('xl/workbook.xml');
  if (!workbookXml) throw new ErroArquivo('A planilha não tem a pasta de trabalho (xl/workbook.xml). Salve de novo como "Pasta de Trabalho do Excel (.xlsx)".');
  const { base1904, folhas } = lerPastaDeTrabalho(workbookXml);
  if (!folhas.length) throw new ErroArquivo('A planilha não tem folhas.');
  const escolhida = folhas.find((f) => !ehInstrucoes(f.nome)) ?? folhas[0]!;
  const alvo = alvoDaRelacao(xmlPequeno('xl/_rels/workbook.xml.rels'), escolhida.rid);
  const caminhoFolha = alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, '')}`;
  const estilos = lerEstilos(xmlPequeno('xl/styles.xml'));

  let folha: ParteZip | undefined;
  try {
    folha = partesDoZip(bytes, (n) => n === caminhoFolha).get(caminhoFolha);
  } catch {
    throw new ErroArquivo(FOLHA_FALHOU);
  }
  if (!folha) throw new ErroArquivo(`A folha "${escolhida.nome}" não foi encontrada no arquivo.`);
  if (total + folha.tamanho > MAX_DESCOMPACTADO) throw new ErroArquivo(GRANDE);
  const parteFolha = folha;

  // As strings compartilhadas, decodificadas em ordem só até a maior usada (a primeira passada vai enchendo; as outras
  // reaproveitam). O erro no meio fica guardado: a passada seguinte recebe o mesmo.
  const sst = partes.get('xl/sharedStrings.xml');
  const textos = new TextosCompartilhados();
  let fonteSst: Iterator<string> | null = sst
    ? elementosEmPedacos(pedacos(bytes, sst, CORROMPIDA), 'si', `A planilha tem um texto com mais de 8 MB: o arquivo está corrompido. ${SALVE_DE_NOVO}`)[Symbol.iterator]()
    : null;
  let erroSst: unknown = null;
  const compartilhada = (i: number): string => {
    if (i < textos.quantos) return textos.texto(i);
    if (erroSst) throw erroSst;
    try {
      while (fonteSst && textos.quantos <= i) {
        const r = fonteSst.next();
        if (r.done) fonteSst = null;
        else textos.guardar(limparValor(textoRico(r.value)));
      }
    } catch (e) {
      erroSst = e;
      fonteSst = null;
      throw e;
    }
    return i < textos.quantos ? textos.texto(i) : '';
  };

  /** O valor da célula, numa string própria (`propria`): a string compartilhada já sai nova do Buffer. */
  const valorDaCelula = (atributos: string, conteudo: string): string => {
    const tipo = /\bt="([^"]*)"/.exec(atributos)?.[1] ?? 'n';
    const estilo = Number(/\bs="(\d+)"/.exec(atributos)?.[1] ?? 0);
    if (tipo === 'inlineStr') return propria(textoRico(entre(conteudo, '<is>', '</is>') ?? ''));
    const v = entre(conteudo, '<v>', '</v>');
    if (v === undefined) return '';
    if (tipo === 's') {
      const n = Number(v);
      return Number.isInteger(n) && n >= 0 ? compartilhada(n) : '';
    }
    if (tipo === 'str') return propria(decodificarXml(v));
    if (tipo === 'b') return v === '1' ? 'VERDADEIRO' : 'FALSO';
    if (tipo === 'e') return '';
    if (tipo === 'd') return v.slice(0, 10);
    if (estilos[estilo]) return serialParaData(Number(v), base1904) ?? propria(v);
    return propria(numeroComoTexto(v));
  };

  const linhasDemais = `A folha "${escolhida.nome}" passa de ${fmt(MAX_LINHAS_FOLHA)} linhas, o máximo do Excel: o arquivo está corrompido. ${SALVE_DE_NOVO}`;
  const linhaGrande = `A folha "${escolhida.nome}" tem uma linha com mais de 8 MB: o arquivo está corrompido. ${SALVE_DE_NOVO}`;

  /**
   * As linhas da folha, lida do começo a cada chamada: número da linha e valores por coluna (até MAX_COLUNAS). Toda
   * `<row>` conta para o teto de linhas, a vazia também; as células de uma linha são lidas até MAX_COLUNAS.
   */
  function* linhasDaFolha(): Generator<{ linha: number; valores: string[] }> {
    let anterior = 0;
    let n = 0;
    for (const row of elementosEmPedacos(pedacos(bytes, parteFolha, FOLHA_FALHOU), 'row', linhaGrande)) {
      if (++n > MAX_LINHAS_FOLHA) throw new ErroArquivo(linhasDemais);
      const fimTag = row.indexOf('>');
      const r = Number(/\sr="(\d+)"/.exec(row.slice(0, fimTag))?.[1] ?? anterior + 1);
      if (r > MAX_LINHAS_FOLHA) throw new ErroArquivo(linhasDemais);
      anterior = r;
      const valores: string[] = [];
      // Sem nenhum "</c>", só há células vazias (`<c .../>`): a linha é vazia, e quem lê pula a linha vazia.
      if (row.indexOf('</c>', fimTag) < 0) {
        yield { linha: r, valores };
        continue;
      }
      let seguinte = 0;
      let lidas = 0;
      for (let k = row.indexOf('<c', fimTag); k >= 0 && lidas < MAX_COLUNAS; ) {
        if (!separaNome(row.charCodeAt(k + 2))) {
          k = row.indexOf('<c', k + 2);
          continue;
        }
        const g = row.indexOf('>', k + 2);
        if (g < 0) break;
        let atributos: string;
        // A célula sem conteúdo (`<c r="B2" s="3"/>`) é vazia: só a coluna dela conta (a linha larga de células vazias
        // levava 17 s por passada em 400 mil linhas de 200 células; sem ler o valor, 10 s).
        let conteudo: string | null = null;
        let depois: number;
        if (row.charCodeAt(g - 1) === 0x2f) {
          atributos = row.slice(k + 2, g - 1);
          depois = g + 1;
        } else {
          const f = row.indexOf('</c>', g + 1);
          if (f < 0) break;
          atributos = row.slice(k + 2, g);
          conteudo = row.slice(g + 1, f);
          depois = f + 4;
        }
        lidas++;
        const ref = /\br="([A-Z]+)\d*"/.exec(atributos)?.[1];
        const col = ref ? indiceDaColuna(ref) : seguinte;
        seguinte = col + 1;
        if (col >= MAX_COLUNAS) break;
        while (valores.length < col) valores.push('');
        valores[col] = conteudo === null ? '' : limparValor(valorDaCelula(atributos, conteudo));
        k = row.indexOf('<c', depois);
      }
      yield { linha: r, valores };
    }
  }

  let cabecalho: { linha: number; valores: string[] } | null = null;
  let puladas = 0;
  for (const l of linhasDaFolha()) {
    if (l.valores.every((v) => v.trim() === '')) continue;
    if (pareceCabecalho(l.valores)) {
      cabecalho = l;
      break;
    }
    if (++puladas > 200) break;
  }
  if (!cabecalho) throw new ErroArquivo(`A folha "${escolhida.nome}" não tem cabeçalho: a primeira linha deve ter os nomes das colunas.`);
  const cabecalhos = cabecalho.valores.map((v) => v.trim());
  while (cabecalhos.length && cabecalhos[cabecalhos.length - 1] === '') cabecalhos.pop();
  const linhaCabecalho = cabecalho.linha;
  const avisos: string[] = [];
  if (puladas) avisos.push(`${puladas} linha(s) antes do cabeçalho foram ignoradas (título ou comentário).`);
  if (folhas.length > 1) avisos.push(`A planilha tem ${folhas.length} folhas: foi lida a "${escolhida.nome}".`);

  return {
    formato: 'XLSX',
    codificacao: null,
    separador: null,
    planilha: escolhida.nome,
    planilhas: folhas.slice(0, MAX_NOMES_FOLHAS).map((f) => f.nome),
    linhaCabecalho,
    cabecalhos,
    avisos,
    *linhas(): Generator<LinhaTabela> {
      let n = 0;
      for (const l of linhasDaFolha()) {
        if (l.linha <= linhaCabecalho) continue;
        if (l.valores.every((v) => v.trim() === '')) continue;
        if (++n > LIMITE_LINHAS_MIGRACAO) throw new ErroArquivo(`A planilha passa de ${fmt(LIMITE_LINHAS_MIGRACAO)} linhas: separe em arquivos menores.`);
        yield l;
      }
    },
  };
}
