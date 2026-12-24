import { unzipSync } from 'fflate';
import { normalizarLogradouro, normalizarNumero, quadraLote } from '@omnisaude/shared';
import type { EnderecoCnefe } from '../../src/modules/territorio/leitor-malha';

/**
 * O leitor do CNEFE da entrega 7 (o lerCnefe de apps/api/src/modules/territorio/leitor-malha.ts no commit 618d720: o
 * texto inteiro na memória, quebrado em linhas com split), copiado para a comparação com o leitor em fluxo da correção
 * 7.1 (cnefe-leitor-equivalencia.test.ts). Com `regras`, mais as quatro regras novas da 7.1, escritas de outro jeito
 * que no leitor novo: caractere de controle numa linha (recusa), código acima de 40 caracteres ou nível fora de 0 a 9
 * (a linha fica de fora), código do município fora dos 7 algarismos (recusa) e mais de 100 municípios (recusa).
 */
export class RecusaDaReferencia extends Error {}

const MAX_DESCOMPACTADO = 150 * 1024 * 1024;
const MAX_BYTES_CSV = 40 * 1024 * 1024;
const MAX_BYTES_LINHA = 4096;
const MAX_LINHAS = 250_000;
const MAX_COLUNAS = 100;

function descompactar(dados: Buffer, util: RegExp): Record<string, Uint8Array> {
  let total = 0;
  let grande = false;
  let arquivos: Record<string, Uint8Array>;
  try {
    arquivos = unzipSync(new Uint8Array(dados), {
      filter: (f) => {
        if (f.name.startsWith('__MACOSX/') || !util.test(f.name)) return false;
        total += f.originalSize;
        if (total > MAX_DESCOMPACTADO) grande = true;
        return !grande;
      },
    });
  } catch {
    throw new RecusaDaReferencia('Não foi possível abrir o zip');
  }
  if (grande) throw new RecusaDaReferencia('O conteúdo do zip passa de 150 MB descompactado: recorte a camada do município');
  return arquivos;
}

function conferirLinhas(dados: Uint8Array, regras: boolean) {
  const bytes = Buffer.from(dados.buffer, dados.byteOffset, dados.byteLength);
  if (bytes.length > MAX_BYTES_CSV) throw new RecusaDaReferencia(`O CSV passa de ${MAX_BYTES_CSV / 1048576} MB: a prévia lê o CNEFE de um município de até uns 200 mil endereços.`);
  let quebras = 0;
  for (let de = 0, i = bytes.indexOf(0x0a); ; de = i + 1, i = bytes.indexOf(0x0a, de)) {
    const fim = i < 0 ? bytes.length : i;
    if (fim - de - (fim > de && bytes[fim - 1] === 0x0d ? 1 : 0) > MAX_BYTES_LINHA) {
      throw new RecusaDaReferencia(
        `A linha ${(quebras + 1).toLocaleString('pt-BR')} do CSV passa de ${MAX_BYTES_LINHA.toLocaleString('pt-BR')} bytes: confira se o arquivo é o CSV do CNEFE do município (uma linha por endereço).`,
      );
    }
    // Regra nova: um caractere de controle na linha, procurado com uma expressão no texto latin1 dela.
    if (regras && /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(bytes.toString('latin1', de, fim))) {
      throw new RecusaDaReferencia(`A linha ${(quebras + 1).toLocaleString('pt-BR')} do CSV tem um caractere de controle: confira se o arquivo é o CSV do CNEFE do município, em UTF-8.`);
    }
    if (i < 0) break;
    if (++quebras > MAX_LINHAS) throw new RecusaDaReferencia(`O CSV passa de ${MAX_LINHAS.toLocaleString('pt-BR')} linhas: a prévia lê o CNEFE de um município de até uns 200 mil endereços.`);
  }
}

function campos(linha: string, limite?: number): string[] {
  if (!linha.includes('"')) return linha.split(';', limite);
  const out: string[] = [];
  let pedacos: string[] = [];
  let de = 0;
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha.charCodeAt(i);
    if (aspas) {
      if (c !== 0x22) continue;
      pedacos.push(linha.slice(de, i));
      if (linha.charCodeAt(i + 1) === 0x22) de = ++i;
      else {
        aspas = false;
        de = i + 1;
      }
    } else if (c === 0x22) {
      pedacos.push(linha.slice(de, i));
      aspas = true;
      de = i + 1;
    } else if (c === 0x3b) {
      pedacos.push(linha.slice(de, i));
      out.push(pedacos.join(''));
      if (out.length === limite) return out;
      pedacos = [];
      de = i + 1;
    }
  }
  pedacos.push(linha.slice(de));
  out.push(pedacos.join(''));
  return out;
}

export function lerCnefeReferencia(nomeArquivo: string, dados: Buffer, regras: boolean): { enderecos: EnderecoCnefe[]; municipios: string[]; ignorados: number } {
  let texto: string;
  if (/\.zip$/i.test(nomeArquivo)) {
    const arquivos = descompactar(dados, /\.csv$/i);
    const csv = Object.keys(arquivos).find((n) => /\.csv$/i.test(n));
    if (!csv) throw new RecusaDaReferencia('O zip não tem o CSV do CNEFE');
    conferirLinhas(arquivos[csv]!, regras);
    texto = new TextDecoder().decode(arquivos[csv]);
  } else if (/\.csv$/i.test(nomeArquivo)) {
    conferirLinhas(dados, regras);
    texto = dados.toString('utf8');
  } else throw new RecusaDaReferencia('Envie o CSV do CNEFE do município (ou o zip baixado do IBGE)');
  const linhas = texto.replace(/^\ufeff/, '').split(/\r?\n/);
  const cab = campos(linhas[0] ?? '').map((c) => c.trim().toUpperCase());
  if (cab.length > MAX_COLUNAS) throw new RecusaDaReferencia(`O cabeçalho do CSV tem ${cab.length.toLocaleString('pt-BR')} colunas: o do CNEFE 2022 tem 34.`);
  const col = (...nomes: string[]) => nomes.map((n) => cab.indexOf(n)).find((i) => i >= 0) ?? -1;
  const ix = {
    id: col('COD_UNICO_ENDERECO'),
    mun: col('COD_MUNICIPIO'),
    setor: col('COD_SETOR'),
    quadra: col('NUM_QUADRA'),
    face: col('NUM_FACE'),
    cep: col('CEP'),
    loc: col('DSC_LOCALIDADE'),
    tipo: col('NOM_TIPO_SEGLOGR'),
    titulo: col('NOM_TITULO_SEGLOGR'),
    nome: col('NOM_SEGLOGR'),
    num: col('NUM_ENDERECO'),
    mod: col('DSC_MODIFICADOR'),
    lat: col('LATITUDE'),
    lng: col('LONGITUDE'),
    nivel: col('NV_GEO_COORD'),
    especie: col('COD_ESPECIE'),
  };
  if (ix.id < 0 || ix.lat < 0 || ix.lng < 0 || ix.nome < 0 || ix.nivel < 0)
    throw new RecusaDaReferencia('O CSV não está no layout do CNEFE 2022 (faltam COD_UNICO_ENDERECO, NOM_SEGLOGR, LATITUDE, LONGITUDE ou NV_GEO_COORD)');
  const compl = [1, 2, 3, 4, 5].map((n) => ({ nom: cab.indexOf(`NOM_COMP_ELEM${n}`), val: cab.indexOf(`VAL_COMP_ELEM${n}`) }));
  const enderecos: EnderecoCnefe[] = [];
  const vistos = new Set<string>();
  const municipios = new Set<string>();
  let ignorados = 0;
  const num = (s: string | undefined) => Number((s ?? '').trim().replace(',', '.'));
  for (let k = 1; k < linhas.length; k++) {
    const linha = linhas[k]!;
    if (!linha.trim()) continue;
    const c = campos(linha, cab.length);
    const v = (i: number) => (i >= 0 ? (c[i] ?? '').trim() : '');
    const id = v(ix.id);
    const lat = num(c[ix.lat]);
    const lng = num(c[ix.lng]);
    const nivel = Number(v(ix.nivel));
    // Regra nova: o código acima de 40 caracteres (UTF-16) e o nível fora de 0 a 9 deixam a linha de fora.
    const foraDasRegras = regras && (id.length > 40 || !(nivel >= 0 && nivel <= 9));
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || !Number.isInteger(nivel) || foraDasRegras) {
      ignorados++;
      continue;
    }
    if (vistos.has(id)) continue;
    vistos.add(id);
    const complementos = compl
      .map(({ nom, val }) => [v(nom), v(val)].filter(Boolean).join(' '))
      .filter(Boolean)
      .join(' ');
    const ql = quadraLote(complementos);
    const rua = [v(ix.tipo), v(ix.titulo), v(ix.nome)].filter(Boolean).join(' ');
    const sn = /^S\/?N$/i.test(v(ix.mod)) || /^0*$/.test(v(ix.num));
    const mun = v(ix.mun);
    if (mun) {
      // Regras novas: o código do município com 7 algarismos e até 100 municípios no arquivo.
      if (regras && !/^[0-9]{7}$/.test(mun)) {
        throw new RecusaDaReferencia(`A linha ${(k + 1).toLocaleString('pt-BR')} do CSV tem o código do município fora do formato do IBGE (7 algarismos): confira se o arquivo é o CSV do CNEFE.`);
      }
      if (regras && !municipios.has(mun) && municipios.size === 100) throw new RecusaDaReferencia('O CSV tem endereços de mais de 100 municípios: envie o CNEFE do município, como o IBGE publica.');
      municipios.add(mun);
    }
    enderecos.push({
      externalId: id,
      ibgeCode: mun.slice(0, 7),
      sector: v(ix.setor) || null,
      quadra: v(ix.quadra) || null,
      face: v(ix.face) || null,
      cep: v(ix.cep).replace(/\D/g, '').slice(0, 8) || null,
      locality: v(ix.loc) || null,
      street: rua,
      streetKey: normalizarLogradouro(rua),
      number: sn ? null : normalizarNumero(v(ix.num)),
      complement: complementos || null,
      quadraKey: ql.quadra,
      loteKey: ql.lote,
      latitude: Math.round(lat * 1e6) / 1e6,
      longitude: Math.round(lng * 1e6) / 1e6,
      level: nivel,
      species: v(ix.especie) ? Number(v(ix.especie)) : null,
    });
  }
  return { enderecos, municipios: [...municipios], ignorados };
}
