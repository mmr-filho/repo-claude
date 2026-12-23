import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { constants, crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../src/core/errors';
import { lerTabela, type TabelaLida } from '../src/modules/migracao/leitura';
import { MAX_COLUNAS } from '../src/modules/migracao/leitura/tabela';
import { MENSAGEM_COMPACTACAO, MENSAGEM_PARTE_MAIOR } from '../src/modules/migracao/leitura/zip';

/*
 * F1VMIG-09 (PENDENCIAS-68): o leitor de zip da planilha da migração (zip.ts) e os tetos da leitura da folha. Os zips
 * são montados à mão: o fflate não grava tamanho declarado falso, zip64, descritor de dados com o cabeçalho local
 * zerado nem fluxo deflate que acaba em lixo. O lixo depois do excesso é a prova de que a leitura parou: quem
 * descompacta a parte inteira chega a ele e dá o erro de arquivo corrompido. Dados sintéticos.
 */

const linhas = (t: TabelaLida) => [...t.linhas()];
const MB = 1024 * 1024;

interface Parte {
  nome: string;
  /** O conteúdo descompactado (gravado com deflate, ou como está com `guardada`). */
  texto?: string;
  /** Os bytes gravados no zip no lugar do deflate do texto (o fluxo montado à mão). */
  fluxo?: Uint8Array;
  /** O tamanho descompactado declarado (sem ele, o do texto). */
  tamanho?: number;
  guardada?: boolean;
  /** Nome em UTF-8 com a flag 0x800; sem ela, o nome vai em Latin-1. */
  utf8?: boolean;
  /** Os tamanhos só no descritor de dados, depois dos bytes (o cabeçalho local vai com zero). */
  descritor?: boolean;
  /** 0xFFFFFFFF no diretório central (tamanhos e posição do cabeçalho local) e os valores no extra 0x0001. */
  zip64?: boolean;
}

/** O zip das partes, na ordem dada; `fim64` põe o registro zip64 do fim (e o fim do diretório com 0xFFFF e 0xFFFFFFFF). */
function zipar(partes: Parte[], fim64 = false): Uint8Array {
  const locais: Buffer[] = [];
  const centrais: Buffer[] = [];
  let pos = 0;
  for (const p of partes) {
    const texto = Buffer.from(p.texto ?? '', 'utf8');
    const dados = p.fluxo ? Buffer.from(p.fluxo) : p.guardada ? texto : deflateRawSync(texto);
    const tamanho = p.tamanho ?? texto.length;
    const nome = Buffer.from(p.nome, p.utf8 ? 'utf8' : 'latin1');
    const flags = (p.utf8 ? 0x800 : 0) | (p.descritor ? 0x8 : 0);
    const metodo = p.guardada ? 0 : 8;
    const crc = crc32(texto);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(p.zip64 ? 45 : 20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(metodo, 8);
    if (!p.descritor) {
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(p.zip64 ? 0xffffffff : dados.length, 18);
      local.writeUInt32LE(p.zip64 ? 0xffffffff : tamanho, 22);
    }
    // O extra zip64 do cabeçalho local tem 20 bytes e o do diretório central, 28: os dados começam pelo local.
    const extraLocal = Buffer.alloc(p.zip64 ? 20 : 0);
    if (p.zip64) {
      extraLocal.writeUInt16LE(1, 0);
      extraLocal.writeUInt16LE(16, 2);
      if (!p.descritor) {
        extraLocal.writeBigUInt64LE(BigInt(tamanho), 4);
        extraLocal.writeBigUInt64LE(BigInt(dados.length), 12);
      }
    }
    local.writeUInt16LE(nome.length, 26);
    local.writeUInt16LE(extraLocal.length, 28);
    const descritor = Buffer.alloc(p.descritor ? (p.zip64 ? 24 : 16) : 0);
    if (p.descritor) {
      descritor.writeUInt32LE(0x08074b50, 0);
      descritor.writeUInt32LE(crc, 4);
      if (p.zip64) {
        descritor.writeBigUInt64LE(BigInt(dados.length), 8);
        descritor.writeBigUInt64LE(BigInt(tamanho), 16);
      } else {
        descritor.writeUInt32LE(dados.length, 8);
        descritor.writeUInt32LE(tamanho, 12);
      }
    }
    // Extra 0x0001 do diretório central: descompactado, compactado e posição do cabeçalho local, nesta ordem.
    const extra = Buffer.alloc(p.zip64 ? 28 : 0);
    if (p.zip64) {
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(tamanho), 4);
      extra.writeBigUInt64LE(BigInt(dados.length), 12);
      extra.writeBigUInt64LE(BigInt(pos), 20);
    }
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(p.zip64 ? 45 : 20, 4);
    central.writeUInt16LE(p.zip64 ? 45 : 20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(metodo, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(p.zip64 ? 0xffffffff : dados.length, 20);
    central.writeUInt32LE(p.zip64 ? 0xffffffff : tamanho, 24);
    central.writeUInt16LE(nome.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(p.zip64 ? 0xffffffff : pos, 42);
    locais.push(local, nome, extraLocal, dados, descritor);
    centrais.push(central, nome, extra);
    pos += local.length + nome.length + extraLocal.length + dados.length + descritor.length;
  }
  const cd = Buffer.concat(centrais);
  const finais: Buffer[] = [];
  if (fim64) {
    const registro = Buffer.alloc(56);
    registro.writeUInt32LE(0x06064b50, 0);
    registro.writeBigUInt64LE(44n, 4);
    registro.writeUInt16LE(45, 12);
    registro.writeUInt16LE(45, 14);
    registro.writeBigUInt64LE(BigInt(partes.length), 24);
    registro.writeBigUInt64LE(BigInt(partes.length), 32);
    registro.writeBigUInt64LE(BigInt(cd.length), 40);
    registro.writeBigUInt64LE(BigInt(pos), 48);
    const localizador = Buffer.alloc(20);
    localizador.writeUInt32LE(0x07064b50, 0);
    localizador.writeBigUInt64LE(BigInt(pos + cd.length), 8);
    localizador.writeUInt32LE(1, 16);
    finais.push(registro, localizador);
  }
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(fim64 ? 0xffff : partes.length, 8);
  fim.writeUInt16LE(fim64 ? 0xffff : partes.length, 10);
  fim.writeUInt32LE(fim64 ? 0xffffffff : cd.length, 12);
  fim.writeUInt32LE(fim64 ? 0xffffffff : pos, 16);
  return new Uint8Array(Buffer.concat([...locais, cd, ...finais, fim]));
}

/** O fluxo deflate do texto sem o bloco final, seguido de bytes inválidos (0xFF começa um bloco de tipo reservado). */
const comLixo = (texto: string) => Buffer.concat([deflateRawSync(Buffer.from(texto), { finishFlush: constants.Z_SYNC_FLUSH }), Buffer.alloc(16, 0xff)]);

const WORKBOOK = '<workbook xmlns:r="r"><sheets><sheet name="Dados" sheetId="1" r:id="rId1"/></sheets></workbook>';
const rels = (alvo = 'sheet1.xml'): Parte => ({ nome: 'xl/_rels/workbook.xml.rels', texto: `<Relationships><Relationship Id="rId1" Target="worksheets/${alvo}"/></Relationships>` });
const CABECALHO = '<row r="1"><c r="A1" t="inlineStr"><is><t>codigo</t></is></c><c r="B1" t="inlineStr"><is><t>nome</t></is></c></row>';
const dado = (n: number) => `<row r="${n}"><c r="A${n}"><v>${n}</v></c><c r="B${n}" t="inlineStr"><is><t>Pessoa Teste ${n}</t></is></c></row>`;
const dados = (de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => dado(de + i)).join('');
const folhaCom = (xml: string) => `<worksheet><sheetData>${xml}</sheetData></worksheet>`;
/** 0 → A, 25 → Z, 26 → AA, 199 → GR. */
const coluna = (i: number) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));

/** Planilha com a pasta de trabalho, as relações e a folha; as `outras` entram depois e trocam as de mesmo nome. */
function planilha(folha: Omit<Parte, 'nome'> & { nome?: string }, outras: Parte[] = [], fim64 = false): Uint8Array {
  const trocadas = new Set(outras.map((p) => p.nome));
  const base: Parte[] = [{ nome: 'xl/workbook.xml', texto: WORKBOOK }, rels()];
  return zipar([...base.filter((p) => !trocadas.has(p.nome)), ...outras, { nome: 'xl/worksheets/sheet1.xml', ...folha }], fim64);
}

describe('leitor de zip da planilha da migração', () => {
  it('a parte que descompacta mais do que declara é recusada com um byte a mais, sem descompactar o resto do fluxo', () => {
    const folha = folhaCom(CABECALHO + dados(2, 2001));
    expect(linhas(lerTabela(planilha({ texto: folha })))).toHaveLength(2000);
    // Um byte além do declarado já recusa: a folha (lida em pedaços) e o XML pequeno (lido inteiro), deflate ou guardados.
    expect(() => linhas(lerTabela(planilha({ texto: folha, tamanho: folha.length - 1 })))).toThrow(MENSAGEM_PARTE_MAIOR);
    expect(() => linhas(lerTabela(planilha({ texto: folha, tamanho: folha.length - 1, guardada: true })))).toThrow(MENSAGEM_PARTE_MAIOR);
    expect(() => lerTabela(planilha({ texto: folha }, [{ nome: 'xl/workbook.xml', texto: WORKBOOK, tamanho: WORKBOOK.length - 1 }]))).toThrow(MENSAGEM_PARTE_MAIOR);
    expect(() => lerTabela(planilha({ texto: folha }, [{ nome: 'xl/workbook.xml', texto: WORKBOOK, tamanho: WORKBOOK.length - 1, guardada: true }]))).toThrow(MENSAGEM_PARTE_MAIOR);

    // O fluxo segue válido muito além do declarado e acaba em lixo: com o tamanho de verdade, a leitura chega ao lixo
    // (o erro de arquivo corrompido); declarando menos, para no declarado e dá "descompacta mais".
    const fluxo = comLixo(folha);
    expect(() => linhas(lerTabela(planilha({ fluxo, tamanho: folha.length })))).toThrow('Não foi possível abrir a folha da planilha.');
    expect(() => linhas(lerTabela(planilha({ fluxo, tamanho: 1000 })))).toThrow(MENSAGEM_PARTE_MAIOR);
    const pasta = `${WORKBOOK}<!-- ${'pasta de trabalho '.repeat(3000)}-->`;
    const pastaComLixo = (tamanho: number) => planilha({ texto: folha }, [{ nome: 'xl/workbook.xml', fluxo: comLixo(pasta), tamanho }]);
    expect(() => lerTabela(pastaComLixo(pasta.length))).toThrow('o arquivo XLSX está corrompido');
    expect(() => lerTabela(pastaComLixo(1000))).toThrow(MENSAGEM_PARTE_MAIOR);
  });

  it('a soma declarada acima de 400 MB e o XML pequeno acima de 32 MB recusam antes de descompactar qualquer parte', () => {
    // As partes recusadas são lixo: descompactar qualquer uma daria o erro de arquivo corrompido.
    const lixo = Buffer.alloc(16, 0xff);
    const folha = folhaCom(CABECALHO + dados(2, 3));
    // A pasta de trabalho (lixo) vem antes das strings que declaram 400 MB: a soma recusa antes de abrir a pasta.
    const pastaELixo: Parte[] = [
      { nome: 'xl/workbook.xml', fluxo: lixo, tamanho: 1000 },
      { nome: 'xl/sharedStrings.xml', fluxo: lixo, tamanho: 400 * MB },
    ];
    expect(() => lerTabela(planilha({ texto: folha }, pastaELixo))).toThrow('A planilha passa de 400 MB descompactada');
    // A soma com a folha: 300 MB das strings e 101 MB da folha, as duas de lixo.
    expect(() => lerTabela(planilha({ fluxo: lixo, tamanho: 101 * MB }, [{ nome: 'xl/sharedStrings.xml', fluxo: lixo, tamanho: 300 * MB }]))).toThrow('A planilha passa de 400 MB descompactada');
    expect(() => lerTabela(planilha({ texto: folha }, [{ nome: 'xl/styles.xml', fluxo: lixo, tamanho: 32 * MB + 1 }]))).toThrow('a parte xl/styles.xml passa de 32 MB descompactada');
    // Abaixo dos tetos, a parte que declara mais do que tem continua lida, como antes.
    expect(linhas(lerTabela(planilha({ texto: folha, tamanho: 399 * MB })))).toHaveLength(2);
  });

  it('a parte gravada sem compressão dentro do deflate (blocos guardados, nível 0) é lida inteira, também no fluxo que troca de nível no meio', () => {
    // O bloco guardado do deflate (tipo 0) tem até 65.535 bytes e só sai inteiro: a leitura em pedaços não pode tomar a
    // espera por ele como o fim do fluxo (é o que gravam o zipfile do Python com compresslevel=0 e o ZipOutputStream do
    // Java com setLevel(0)).
    const N = 2000;
    const sst = `<sst><si><t>codigo</t></si><si><t>nome</t></si>${Array.from({ length: N }, (_, i) => `<si><t>Pessoa Teste ${i + 2}</t></si>`).join('')}</sst>`;
    const celulas = (n: number) => `<c r="A${n}"><v>${n}</v></c><c r="B${n}" t="s"><v>${n}</v></c>`;
    const folha = folhaCom(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>${Array.from({ length: N }, (_, i) => `<row r="${i + 2}">${celulas(i + 2)}</row>`).join('')}`);
    const nivel0 = (s: string) => deflateRawSync(Buffer.from(s), { level: 0 });
    // Metade com o nível 6 (acaba num flush de sincronização, sem o bloco final) e metade com o nível 0: um fluxo só.
    const misto = (s: string) => {
      const b = Buffer.from(s);
      return Buffer.concat([deflateRawSync(b.subarray(0, b.length >> 1), { level: 6, finishFlush: constants.Z_SYNC_FLUSH }), deflateRawSync(b.subarray(b.length >> 1), { level: 0 })]);
    };
    const comSst = (fluxoFolha: Uint8Array, fluxoSst: Uint8Array) => planilha({ fluxo: fluxoFolha, tamanho: folha.length }, [{ nome: 'xl/sharedStrings.xml', fluxo: fluxoSst, tamanho: sst.length }]);
    const esperado = Array.from({ length: N }, (_, i) => ({ linha: i + 2, valores: [String(i + 2), `Pessoa Teste ${i + 2}`] }));
    expect(linhas(lerTabela(comSst(nivel0(folha), nivel0(sst))))).toEqual(esperado);
    expect(linhas(lerTabela(comSst(misto(folha), misto(sst))))).toEqual(esperado);
    // O fluxo guardado cortado no meio de um bloco dá o erro de arquivo corrompido, e não um fim calado sem as linhas.
    expect(() => linhas(lerTabela(comSst(nivel0(folha).subarray(0, 100_000), nivel0(sst))))).toThrow('Não foi possível abrir a folha da planilha.');
    // A sobra depois do fim do fluxo (8 MB de zeros) continua de fora, como antes, sem ser juntada a cada pedaço.
    const inicio = performance.now();
    expect(linhas(lerTabela(comSst(Buffer.concat([deflateRawSync(Buffer.from(folha)), Buffer.alloc(8 * MB)]), nivel0(sst))))).toEqual(esperado);
    expect(performance.now() - inicio).toBeLessThan(1000);
  });

  it('zip64 (0xFFFFFFFF no diretório central e os valores no extra 0x0001), com e sem o registro zip64 do fim; nome UTF-8 pela flag 0x800 e Latin-1 sem ela; descritor de dados', () => {
    const folha = folhaCom(CABECALHO + dados(2, 4));
    const esperado = [2, 3, 4].map((n) => ({ linha: n, valores: [String(n), `Pessoa Teste ${n}`] }));
    // A folha com nome em UTF-8 (flag 0x800), zip64 e descritor de dados (o cabeçalho local zerado).
    const utf8 = (tamanho?: number, fim64 = false) => planilha({ nome: 'xl/worksheets/Pacientes ção.xml', texto: folha, tamanho, utf8: true, zip64: true, descritor: true }, [rels('Pacientes ção.xml')], fim64);
    expect(linhas(lerTabela(utf8()))).toEqual(esperado);
    expect(linhas(lerTabela(utf8(undefined, true)))).toEqual(esperado);
    // O tamanho que vale é o do extra: declarando 100 bytes, a folha descompacta mais do que declara.
    expect(() => linhas(lerTabela(utf8(100)))).toThrow(MENSAGEM_PARTE_MAIOR);
    // O nome em Latin-1, sem a flag (o "ú" é o byte 0xFA).
    expect(linhas(lerTabela(planilha({ nome: 'xl/worksheets/Saúde.xml', texto: folha, zip64: true }, [rels('Saúde.xml')], true)))).toEqual(esperado);
  });
});

describe('tetos da leitura da folha', () => {
  it('toda <row> conta para o teto de 1.048.576 linhas, a vazia também, e a numerada acima dele recusa; a leitura para no teto', () => {
    const teto = /A folha "Dados" passa de 1\.048\.576 linhas, o máximo do Excel/;
    // 2 milhões de <row/> depois do cabeçalho, com o tamanho declarado verdadeiro e lixo no fim do fluxo: a recusa vem
    // no teto, sem ler o resto (lendo até o fim, seria o erro de arquivo corrompido). No meio do percurso das linhas,
    // fora da leitura do cabeçalho, a recusa é um 422 ARQUIVO_RECUSADO, e não um erro 500.
    const vazias = folhaCom(CABECALHO + '<row/>'.repeat(2_000_000));
    const t = lerTabela(planilha({ fluxo: comLixo(vazias), tamanho: vazias.length }));
    let erro: unknown;
    try {
      linhas(t);
    } catch (e) {
      erro = e;
    }
    expect(erro).toBeInstanceOf(DomainError);
    expect(erro).toMatchObject({ code: 'ARQUIVO_RECUSADO', status: 422, message: expect.stringMatching(teto) });
    // O cabeçalho depois das linhas vazias: na linha 1.048.576 ainda é lido; na 1.048.577, a procura para no teto.
    const cabecalhoSemNumero = '<row><c t="inlineStr"><is><t>codigo</t></is></c><c t="inlineStr"><is><t>nome</t></is></c></row>';
    expect(lerTabela(planilha({ texto: folhaCom('<row/>'.repeat(1_048_575) + cabecalhoSemNumero) })).linhaCabecalho).toBe(1_048_576);
    expect(() => lerTabela(planilha({ texto: folhaCom('<row/>'.repeat(1_048_576) + cabecalhoSemNumero) }))).toThrow(teto);
    // A linha numerada acima do teto, mesmo sozinha.
    expect(() => linhas(lerTabela(planilha({ texto: folhaCom(CABECALHO + dado(1_048_577)) })))).toThrow(teto);
  });

  it('as strings compartilhadas são decodificadas só até a maior usada; textos vazios repetidos são recusados pela compactação, sem ler o resto', () => {
    // 2 milhões de <si> vazias (26 MB, o tamanho declarado é o verdadeiro) e lixo no fim do fluxo: ler a parte inteira
    // daria o erro de arquivo corrompido.
    const sst = `<sst><si><t>codigo</t></si><si><t>nome</t></si>${'<si><t/></si>'.repeat(2_000_000)}</sst>`;
    const comSst = (usada: number) =>
      planilha({ texto: folhaCom(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>${usada}</v></c></row>${dados(2, 3)}`) }, [{ nome: 'xl/sharedStrings.xml', fluxo: comLixo(sst), tamanho: sst.length }]);
    const t = lerTabela(comSst(1));
    expect(t.cabecalhos).toEqual(['codigo', 'nome']);
    expect(linhas(t)).toHaveLength(2);
    // O cabeçalho que usa a última: decodificar até ela passa da razão de 100 vezes depois de 8 MB, e a leitura para ali.
    expect(() => lerTabela(comSst(2_000_001))).toThrow(MENSAGEM_COMPACTACAO);
  });

  it('as strings compartilhadas passam de 4.194.304 textos: a célula que usa a última dentro do teto é lida, e a seguinte recusa a planilha', () => {
    // 4.194.305 textos curtos e diferentes (razão abaixo de 100), montados aos pedaços: o cabeçalho usa os dois primeiros.
    const pedacosSst: Buffer[] = [Buffer.from('<sst><si><t>codigo</t></si><si><t>nome</t></si>')];
    const total = 4_194_305;
    for (let de = 2; de < total; de += 100_000) {
      const ate = Math.min(total, de + 100_000);
      pedacosSst.push(Buffer.from(Array.from({ length: ate - de }, (_, k) => `<si><t>t${(de + k).toString(36)}</t></si>`).join('')));
    }
    pedacosSst.push(Buffer.from('</sst>'));
    const sst = Buffer.concat(pedacosSst);
    const folha = folhaCom(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        `<row r="2"><c r="A2"><v>2</v></c><c r="B2" t="s"><v>${total - 2}</v></c></row>` +
        `<row r="3"><c r="A3"><v>3</v></c><c r="B3" t="s"><v>${total - 1}</v></c></row>`,
    );
    const t = lerTabela(planilha({ texto: folha }, [{ nome: 'xl/sharedStrings.xml', fluxo: deflateRawSync(sst, { level: 1 }), tamanho: sst.length }]));
    const percurso = t.linhas();
    expect(percurso.next().value).toEqual({ linha: 2, valores: ['2', `t${(total - 2).toString(36)}`] });
    const demais = 'A planilha tem mais de 4.194.304 textos (strings compartilhadas): salve de novo como "Pasta de Trabalho do Excel (.xlsx)"';
    expect(() => percurso.next()).toThrow(demais);
    // A recusa fica guardada: a passada seguinte recebe a mesma, sem ler a parte de novo.
    expect(() => linhas(t)).toThrow(demais);
  });

  it('as strings compartilhadas passam de 128 MB de texto: recusa, sem guardar os textos como strings do JavaScript', () => {
    // 16 textos de quase 8 MB (o teto de um texto) cabem nos 128 MB; o seguinte, de 300 bytes, passa. Cada texto repete
    // um trecho com um contador (razão perto de 10). A folha usa o 16º na linha 2 e o seguinte na linha 3.
    const tamanhoTexto = 8 * MB - '<si><t></t></si>'.length;
    const grande = (k: number) => {
      const b = Buffer.alloc(tamanhoTexto, 'Pessoa Sintetica de Teste com um texto comprido e repetido, numero ');
      for (let i = 0; i + 16 <= b.length; i += 128) b.write(`${k}-${i}`.padStart(16, '0'), i, 'latin1');
      return b;
    };
    const sst = Buffer.concat([
      Buffer.from('<sst><si><t>codigo</t></si><si><t>nome</t></si>'),
      ...Array.from({ length: 16 }, (_, k) => Buffer.concat([Buffer.from('<si><t>'), grande(k), Buffer.from('</t></si>')])),
      Buffer.from(`<si><t>${'x'.repeat(300)}</t></si></sst>`),
    ]);
    const folha = folhaCom(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c><c r="B2" t="s"><v>17</v></c></row>' +
        '<row r="3"><c r="A3"><v>3</v></c><c r="B3" t="s"><v>18</v></c></row>',
    );
    const t = lerTabela(planilha({ texto: folha }, [{ nome: 'xl/sharedStrings.xml', fluxo: deflateRawSync(sst, { level: 1 }), tamanho: sst.length }]));
    const percurso = t.linhas();
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    gc();
    const heapAntes = process.memoryUsage().heapUsed;
    const linha2 = percurso.next().value as { valores: string[] };
    expect(linha2.valores[1]).toBe(grande(15).toString('latin1'));
    expect(() => percurso.next()).toThrow('A planilha tem mais de 128 MB de textos (strings compartilhadas)');
    // Com a leitura ainda viva, só o texto da linha 2 (8 MB) fica no heap: os 128 MB guardados ficam fora dele (como
    // strings do JavaScript, passariam de 128 MB no heap).
    gc();
    expect(process.memoryUsage().heapUsed - heapAntes).toBeLessThan(32 * MB);
    expect(t.cabecalhos).toEqual(['codigo', 'nome']);
  });

  it('as células de uma linha são lidas só até MAX_COLUNAS, pela contagem e pela coluna: a célula depois do teto nem é lida', () => {
    // As strings compartilhadas acabam em lixo: ler a célula que usa a de número 999.999 daria o erro de arquivo corrompido.
    const sst = `<sst><si><t>codigo</t></si><si><t>nome</t></si>${Array.from({ length: 20_000 }, (_, i) => `<si><t>texto ${i}</t></si>`).join('')}</sst>`;
    const alem = (r: string) => `<c${r ? ` r="${r}"` : ''} t="s"><v>999999</v></c>`;
    const texto = (i: number, r: string) => `<c${r ? ` r="${r}"` : ''} t="inlineStr"><is><t>x${i}</t></is></c>`;
    const celulas = (r: (i: number) => string) => Array.from({ length: MAX_COLUNAS }, (_, i) => texto(i, r(i))).join('');
    const xml =
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
      `<row r="2">${celulas((i) => `${coluna(i)}2`)}${alem(`${coluna(MAX_COLUNAS)}2`)}</row>` +
      `<row r="3">${celulas(() => '')}${alem('')}</row>` +
      `<row r="4">${celulas(() => 'A4')}${alem('A4')}</row>` +
      `<row r="5">${texto(0, 'A5')}${alem(`${coluna(MAX_COLUNAS)}5`)}</row>`;
    const t = lerTabela(planilha({ texto: folhaCom(xml) }, [{ nome: 'xl/sharedStrings.xml', fluxo: comLixo(sst), tamanho: sst.length }]));
    const [l2, l3, l4, l5] = linhas(t);
    // Pela contagem: 200 células lidas (com a coluna, sem ela ou todas na coluna A) e a seguinte fica de fora.
    expect(l2!.valores).toEqual(Array.from({ length: MAX_COLUNAS }, (_, i) => `x${i}`));
    expect(l3!.valores).toEqual(Array.from({ length: MAX_COLUNAS }, (_, i) => `x${i}`));
    expect(l4!.valores).toEqual([`x${MAX_COLUNAS - 1}`]);
    // Pela coluna: a segunda célula já está além da coluna 200.
    expect(l5!.valores).toEqual(['x0']);
  });

  it('o valor lido é uma string própria: guardar o cabeçalho e um valor de cada linha não segura as linhas de 2 MB de onde eles saíram', () => {
    // Cada linha tem os valores (texto, número de 15 dígitos, resultado de fórmula, data fora do calendário e string
    // compartilhada) e um enchimento de 2 MB numa célula depois da coluna 200, que nem é lida. Como fatia da linha,
    // cada valor de 13 caracteres ou mais seguraria os 2 MB dela enquanto vivesse (nos exemplos do envio, nas chaves da
    // prévia).
    const enchimento = (k: number) => {
      const b = Buffer.alloc(2 * MB, 'enchimento sintetico da linha, que nao e lido pela migracao, numero ');
      for (let i = 0; i + 16 <= b.length; i += 128) b.write(`${k}-${i}`.padStart(16, '0'), i, 'latin1');
      return b.toString('latin1');
    };
    const sst = `<sst>${Array.from({ length: 17 }, (_, k) => `<si><t>compartilhada-${String(k).padStart(8, '0')}</t></si>`).join('')}</sst>`;
    const estilos = '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>';
    const celulas = (r: number) =>
      `<c r="A${r}" t="inlineStr"><is><t>texto-${String(r).padStart(10, '0')}</t></is></c><c r="B${r}"><v>${700000000000000 + r}</v></c>` +
      `<c r="C${r}" t="str"><f>A${r}</f><v>formula-${String(r).padStart(10, '0')}</v></c><c r="D${r}" s="1"><v>${99999999999990 + r}</v></c>` +
      `<c r="E${r}" t="s"><v>${r - 1}</v></c><c r="HA${r}" t="inlineStr"><is><t>${enchimento(r)}</t></is></c>`;
    const cabecalho = `<row r="1">${['codigo_legado', 'cns_do_paciente', 'resultado_da_formula', 'data_de_nascimento', 'nome_compartilhado'].map((n, i) => `<c r="${'ABCDE'[i]}1" t="inlineStr"><is><t>${n}</t></is></c>`).join('')}<c r="HA1" t="inlineStr"><is><t>${enchimento(1)}</t></is></c></row>`;
    const folha = Buffer.from(folhaCom(cabecalho + Array.from({ length: 16 }, (_, k) => `<row r="${k + 2}">${celulas(k + 2)}</row>`).join('')));
    const xlsx = planilha({ fluxo: deflateRawSync(folha, { level: 1 }), tamanho: folha.length }, [
      { nome: 'xl/sharedStrings.xml', texto: sst },
      { nome: 'xl/styles.xml', texto: estilos },
    ]);
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    gc();
    const heapAntes = process.memoryUsage().heapUsed;
    const t = lerTabela(xlsx);
    const guardados = linhas(t).map((l) => l.valores);
    gc();
    const retido = process.memoryUsage().heapUsed - heapAntes;
    expect(t.cabecalhos).toEqual(['codigo_legado', 'cns_do_paciente', 'resultado_da_formula', 'data_de_nascimento', 'nome_compartilhado']);
    expect(guardados).toHaveLength(16);
    expect(guardados[0]).toEqual(['texto-0000000002', '700000000000002', 'formula-0000000002', '99999999999992', 'compartilhada-00000001']);
    // As 17 linhas somam 34 MB: guardadas como fatias, ficariam todas no heap.
    expect(retido).toBeLessThan(8 * MB);
  });

  it('a célula sem conteúdo (`<c .../>`) é vazia e só conta a coluna dela, com ou sem referência, com ou sem tipo', () => {
    const sst = '<sst><si><t>compartilhada</t></si></sst>';
    const linha2 =
      '<row r="2"><c r="A2" t="inlineStr"><is><t>um</t></is></c><c r="B2" s="1"/><c/><c r="D2" t="s"><v>0</v></c>' +
      '<c s="1" t="inlineStr"/><c t="inlineStr"><is><t>fim</t></is></c><c r="H2" t="s"/><c r="I2"><v>9</v></c></row>';
    const vazia = '<row r="3"><c r="A3" s="1"/><c r="B3" t="s"/></row>';
    const t = lerTabela(planilha({ texto: folhaCom(CABECALHO + linha2 + vazia + dado(4)) }, [{ nome: 'xl/sharedStrings.xml', texto: sst }]));
    expect(linhas(t)).toEqual([
      { linha: 2, valores: ['um', '', '', 'compartilhada', '', 'fim', '', '', '9'] },
      { linha: 4, valores: ['4', 'Pessoa Teste 4'] },
    ]);
  });

  it('os nomes das folhas: cortados em 31 caracteres (sem partir o emoji), e só os 50 primeiros na lista; o aviso dá o total', () => {
    // 10 mil folhas de nome comprido (um zip de uns 136 KB com 30 MB de pasta de trabalho): antes, todos os nomes iam
    // inteiros para a estrutura gravada e devolvida em cada detalhe (uns 30 MB).
    const nomes = ['Dados', `${'x'.repeat(30)}\u{1F415}resto`, ...Array.from({ length: 9_998 }, (_, k) => `F${k + 2}-${'N'.repeat(3_000)}`)];
    const workbook = `<workbook xmlns:r="r"><sheets>${nomes.map((n, k) => `<sheet name="${n}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets></workbook>`;
    const t = lerTabela(planilha({ texto: folhaCom(CABECALHO + dados(2, 3)) }, [{ nome: 'xl/workbook.xml', texto: workbook }]));
    expect(t.planilha).toBe('Dados');
    expect(t.planilhas).toHaveLength(50);
    expect(t.planilhas.slice(0, 3)).toEqual(['Dados', 'x'.repeat(30), `F2-${'N'.repeat(28)}`]);
    expect(t.planilhas.every((n) => n.length <= 31)).toBe(true);
    expect(t.avisos).toContain('A planilha tem 10000 folhas: foi lida a "Dados".');
    expect(JSON.stringify(t.planilhas).length).toBeLessThan(2_000);
    expect(linhas(t)).toHaveLength(2);
  });

  it('a parte que descompacta mais de 100 vezes o compactado só é recusada depois de 8 MB', () => {
    const folha = (espacos: number) => folhaCom(CABECALHO + ' '.repeat(espacos) + dados(2, 3));
    expect(linhas(lerTabela(planilha({ texto: folha(7 * MB) })))).toHaveLength(2);
    expect(() => linhas(lerTabela(planilha({ texto: folha(9 * MB) })))).toThrow(MENSAGEM_COMPACTACAO);
  });

  it('sem expressão que volte atrás no texto: células e textos sem fechamento, formato com colchetes e 2 milhões de estilos em menos de 2 s', () => {
    // No leitor de antes, cada uma destas partes levava segundos (o tempo crescia com o quadrado do tamanho).
    const sst = `<sst><si><t>codigo</t></si><si><t>nome</t></si><si>${'<t>'.repeat(50_000)}</si><si>${'<rPh sb="0">'.repeat(50_000)}<t>ok</t></si></sst>`;
    const estilos = `<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="${'['.repeat(100_000)}"/></numFmts><cellXfs>${'<xf/>'.repeat(2_000_000)}</cellXfs></styleSheet>`;
    const xml =
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
      `<row r="2"><c r="A2"><v>1</v></c>${'<c r="B2">'.repeat(50_000)}</row>` +
      '<row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3" t="s"><v>3</v></c></row>';
    const xlsx = planilha({ texto: folhaCom(xml) }, [
      { nome: 'xl/sharedStrings.xml', texto: sst },
      { nome: 'xl/styles.xml', texto: estilos },
    ]);
    const inicio = performance.now();
    const lidas = linhas(lerTabela(xlsx));
    const ms = performance.now() - inicio;
    expect(lidas).toEqual([
      { linha: 2, valores: ['1'] },
      { linha: 3, valores: ['', 'ok'] },
    ]);
    expect(ms).toBeLessThan(2000);
  });
});
