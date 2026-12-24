import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ArquivoInvalido, lerCnefe } from '../src/modules/territorio/leitor-malha';
import { lerCnefeReferencia, RecusaDaReferencia } from './helpers/cnefe-referencia';

/**
 * O leitor do CNEFE em fluxo da correção 7.1 contra o da entrega 7 com as quatro regras novas (helpers/
 * cnefe-referencia.ts), em CSVs e zips pequenos sintéticos, montados ao acaso com uma semente fixa (critério 7 da
 * correção; a medida dele comparou 90 mil arquivos assim). Os dois leitores dão o mesmo resultado inteiro (NaN e -0
 * marcados) ou a mesma recusa, com a mesma mensagem.
 */
const casos = 4000;
let semente = 20261224;
const rnd = () => {
  // xorshift32
  semente ^= semente << 13;
  semente ^= semente >>> 17;
  semente ^= semente << 5;
  return (semente >>> 0) / 4294967296;
};
const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
const chance = (p: number) => rnd() < p;
const b = (s: string) => Buffer.from(s, 'utf8');

const TODAS = [
  'COD_UNICO_ENDERECO',
  'COD_UF',
  'COD_MUNICIPIO',
  'COD_SETOR',
  'NUM_QUADRA',
  'NUM_FACE',
  'CEP',
  'DSC_LOCALIDADE',
  'NOM_TIPO_SEGLOGR',
  'NOM_TITULO_SEGLOGR',
  'NOM_SEGLOGR',
  'NUM_ENDERECO',
  'DSC_MODIFICADOR',
  'NOM_COMP_ELEM1',
  'VAL_COMP_ELEM1',
  'NOM_COMP_ELEM2',
  'VAL_COMP_ELEM2',
  'NOM_COMP_ELEM5',
  'VAL_COMP_ELEM5',
  'LATITUDE',
  'LONGITUDE',
  'NV_GEO_COORD',
  'COD_ESPECIE',
  'DSC_ESTABELECIMENTO',
  'EXTRA',
];
const OBRIGATORIAS = ['COD_UNICO_ENDERECO', 'LATITUDE', 'LONGITUDE', 'NOM_SEGLOGR', 'NV_GEO_COORD'];
// Pedaços dos campos: texto comum, aspas, separadores, CR, TAB, "€", emoji, a marca do UTF-8 no meio e UTF-8 inválido
// (truncado, sobrelongo, surrogate, continuação solta, acima de U+10FFFF).
const INVALIDOS = [[0xc3], [0xe2, 0x82], [0xf0, 0x9f], [0xf0, 0x9f, 0x98], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0x80], [0xbf], [0xff], [0xfe], [0xf4, 0x90, 0x80, 0x80], [0xe0, 0x80, 0x80], [0xc2]];
const TEXTOS = [
  '',
  'A',
  'RUA',
  'QUADRA 12',
  'LOTE 7',
  'Q 3',
  'L 9',
  ' X ',
  'SN',
  'S/N',
  '0',
  '00',
  '12',
  '1500',
  '-11.7298',
  '-49.0686',
  '1',
  '2',
  '7',
  'abc',
  'Ç',
  'é',
  '€',
  '"',
  '""',
  ';',
  '";"',
  '"a;b"',
  '"a""b"',
  '\r',
  '\t',
  ' ',
  '1,5',
  'DR',
  'DOUTOR',
  '77400-000',
  'Á É',
  '\\',
  '\ufeff',
  '😀',
  '\u00a0',
  '\u2028',
];
const pedaco = () => (rnd() < 0.04 ? Buffer.from(pick(INVALIDOS)) : b(pick(TEXTOS)));
function campo(): Buffer {
  const partes: Buffer[] = [];
  for (let i = Math.floor(rnd() * 3); i > 0; i--) partes.push(pedaco());
  return Buffer.concat(partes);
}
const espacos = (s: string) => (chance(0.1) ? pick([' ', '  ', '\t']) + s + pick(['', ' ', '\t']) : s);
function id(): string {
  const r = rnd();
  if (r < 0.55) return String(Math.floor(rnd() * 12)); // curtos, com repetidos
  if (r < 0.65) return '';
  // Na borda dos 40 caracteres: de 38 a 42, às vezes com "€" (1 caractere de 3 bytes) ou um emoji (2 caracteres).
  const tam = 38 + Math.floor(rnd() * 5);
  const corpo = String(Math.floor(rnd() * 1e9)).padStart(tam, '0');
  const ch = rnd();
  return ch < 0.3 ? '€' + corpo.slice(1) : ch < 0.4 ? '😀' + corpo.slice(2) : corpo;
}
const municipio = (distintos: string[]) =>
  rnd() < 0.94 ? pick(distintos) : pick(['', '17095', '170950', '17095000', '170950A', '1709 500', '１７０９５００', ' 1709500 ', 'M1709500', '0000000', '9999999', '1709500.0', '+1709500', '-170950']);
const nivel = () => (rnd() < 0.7 ? String(Math.floor(rnd() * 13)) : pick(['', ' 3 ', '-1', '-0', '9.0', '10', '1e1', '1.5', 'x', '0x7', '09', '+9', 'Infinity']));

/** Um arquivo ao acaso: o nome (CSV, zip ou outro) e os bytes. */
function arquivo(): { nome: string; dados: Buffer; csv: Buffer } {
  const cols = [...TODAS].sort(() => rnd() - 0.5).slice(0, 4 + Math.floor(rnd() * 20));
  if (chance(0.93)) for (const c of OBRIGATORIAS) if (!cols.includes(c)) cols.splice(Math.floor(rnd() * (cols.length + 1)), 0, c);
  if (chance(0.9) && !cols.includes('COD_MUNICIPIO')) cols.splice(Math.floor(rnd() * (cols.length + 1)), 0, 'COD_MUNICIPIO');
  // Os municípios do arquivo: quase sempre de 1 a 3; às vezes de 98 a 103 distintos, nas bordas do teto de 100.
  const muitos = chance(0.04);
  const distintos = muitos ? Array.from({ length: 98 + Math.floor(rnd() * 6) }, (_, i) => String(1700000 + i)) : Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => String(1000000 + Math.floor(rnd() * 8999999)));
  const nl = muitos ? distintos.length + Math.floor(rnd() * 4) : Math.floor(rnd() * 14);
  const sep = chance(0.97) ? ';' : ',';
  const cab = cols.map((c) => (chance(0.05) ? c.toLowerCase() : chance(0.05) ? ` ${c} ` : chance(0.03) ? `"${c}"` : c)).join(sep);
  const fimLinha = () => (chance(0.6) ? '\r\n' : chance(0.9) ? '\n' : '\r\r\n');
  const partes: Buffer[] = [];
  for (let i = chance(0.25) ? 1 + Math.floor(rnd() * 3) : 0; i > 0; i--) partes.push(Buffer.from([0xef, 0xbb, 0xbf]));
  partes.push(b(cab));
  for (let i = 0; i < nl; i++) {
    partes.push(b(fimLinha()));
    if (!muitos && rnd() < 0.06) {
      partes.push(b(pick(['', ' ', '\t', '\r', ' ; ', ';;;'])));
      continue;
    }
    const valores: Buffer[] = cols.map((c) => {
      if (muitos) {
        if (c === 'COD_MUNICIPIO') return b(distintos[i % distintos.length]!);
        if (c === 'COD_UNICO_ENDERECO') return b(String(1000 + i));
        if (c === 'NV_GEO_COORD') return b(String(Math.floor(rnd() * 10)));
        if (c === 'LATITUDE' || c === 'LONGITUDE') return b(c === 'LATITUDE' ? '-11.7' : '-49.0');
        return b(pick(['', 'A', 'RUA', '12', 'Q 3', 'LOTE 7', '€', 'S/N']));
      }
      if (chance(0.85)) {
        if (c === 'COD_UNICO_ENDERECO') return b(espacos(id()));
        if (c === 'COD_MUNICIPIO') return b(espacos(municipio(distintos)));
        if (c === 'NV_GEO_COORD') return b(espacos(nivel()));
        if (c === 'LATITUDE') return b(pick(['-11.7298', '-11,73', '-11.7', '0', '', 'x', '"-11.5"', ' -11.8 ', '1e1', '-0']));
        if (c === 'LONGITUDE') return b(pick(['-49.0686', '-49,1', '-49', '', '"-49"', 'NaN']));
        if (c === 'COD_ESPECIE') return b(pick(['1', '2', '', 'x', '7 ', '1.5']));
      }
      return campo();
    });
    if (!muitos && chance(0.15)) valores.push(campo());
    if (!muitos && chance(0.1)) valores.pop();
    valores.forEach((v, k) => {
      if (k) partes.push(b(sep === ',' && chance(0.5) ? ',' : ';'));
      partes.push(v);
    });
  }
  const fimArquivo = rnd();
  if (fimArquivo < 0.45) partes.push(b(fimLinha()));
  else if (fimArquivo < 0.5) partes.push(b('\r'));
  else if (fimArquivo < 0.53) partes.push(b('\n\r'));
  // Raro: uma linha perto do teto de 4.096 bytes (às vezes passando dele), às vezes com um caractere de controle.
  if (chance(0.01)) {
    const longa = Buffer.alloc(4090 + Math.floor(rnd() * 12), 'A');
    if (chance(0.5)) longa[Math.floor(rnd() * longa.length)] = 0x01;
    partes.push(b('\n'), longa);
  }
  let csv = Buffer.concat(partes);
  // Raro: um caractere de controle num ponto qualquer do arquivo, inclusive no cabeçalho.
  if (chance(0.03)) {
    const k = Math.floor(rnd() * (csv.length + 1));
    csv = Buffer.concat([csv.subarray(0, k), Buffer.from([pick([0x00, 0x01, 0x08, 0x0b, 0x0c, 0x0e, 0x1b, 0x1f, 0x7f])]), csv.subarray(k)]);
  }
  const tipo = rnd();
  if (tipo < 0.4) {
    const arquivos: Record<string, Uint8Array> = { [pick(['1709500.csv', 'X.CSV', 'pasta/c.csv'])]: csv };
    if (chance(0.05)) arquivos['outro.csv'] = b('COD_UNICO_ENDERECO;LATITUDE;LONGITUDE;NOM_SEGLOGR;NV_GEO_COORD\n1;-11.7;-49.0;R;1');
    if (chance(0.03)) arquivos['__MACOSX/._c.csv'] = b('lixo');
    if (chance(0.02)) delete arquivos[Object.keys(arquivos)[0]!];
    return { nome: pick(['cnefe.zip', 'CNEFE.ZIP']), dados: Buffer.from(zipSync(arquivos)), csv };
  }
  return { nome: tipo < 0.42 ? pick(['cnefe.txt', 'cnefe']) : tipo < 0.45 ? 'CNEFE.CSV' : 'cnefe.csv', dados: csv, csv };
}

const marca = (_: string, v: unknown) => (typeof v === 'number' ? (Object.is(v, -0) ? '«-0»' : Number.isNaN(v) ? '«NaN»' : !Number.isFinite(v) ? `«${v}»` : v) : v);
/** O resultado em texto, ou a recusa (as classes de recusa dos dois leitores valem como a mesma). */
function ler(f: () => unknown) {
  try {
    return JSON.stringify(f(), marca);
  } catch (e) {
    return `${e instanceof ArquivoInvalido || e instanceof RecusaDaReferencia ? 'recusa' : `erro ${(e as Error).constructor.name}`}: ${(e as Error).message}`;
  }
}

describe('leitor do CNEFE em fluxo contra o da entrega 7 com as regras novas', () => {
  it(`dá o mesmo resultado ou a mesma recusa em ${casos.toLocaleString('pt-BR')} arquivos sintéticos ao acaso`, () => {
    const diferentes: { nome: string; csv: string; referencia: string; novo: string }[] = [];
    let quantosDiferentes = 0;
    let mudaramComAsRegras = 0;
    let recusas = 0;
    for (let i = 0; i < casos; i++) {
      const { nome, dados, csv } = arquivo();
      const referencia = ler(() => lerCnefeReferencia(nome, dados, true));
      const novo = ler(() => lerCnefe(nome, dados));
      if (referencia !== ler(() => lerCnefeReferencia(nome, dados, false))) mudaramComAsRegras++;
      if (referencia.startsWith('recusa')) recusas++;
      if (novo === referencia) continue;
      if (++quantosDiferentes <= 3) diferentes.push({ nome, csv: JSON.stringify(csv.toString('latin1')).slice(0, 300), referencia: referencia.slice(0, 300), novo: novo.slice(0, 300) });
    }
    console.log('[leitor do CNEFE contra a referência]', JSON.stringify({ casos, quantosDiferentes, mudaramComAsRegras, recusas }));
    expect({ quantosDiferentes, diferentes }).toEqual({ quantosDiferentes: 0, diferentes: [] });
    // A amostra passa pelas regras novas (casos em que elas mudam o resultado do leitor da entrega 7) e pelas recusas.
    expect(mudaramComAsRegras).toBeGreaterThan(casos / 20);
    expect(recusas).toBeGreaterThan(casos / 20);
  }, 120_000);
});
