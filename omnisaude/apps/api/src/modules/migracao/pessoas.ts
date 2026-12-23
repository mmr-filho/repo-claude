import { createHash } from 'node:crypto';
import {
  chaveDeCategoria,
  COLUNAS_PESSOAS,
  dataCivilValida,
  faixaEtaria,
  FAIXAS_ETARIAS,
  isValidCns,
  isValidCpf,
  mascaraTelefone,
  NACIONALIDADE_BRASILEIRA,
  NAO_INFORMADO,
  normalizarTelefone,
  normalizePersonName,
  personNameKey,
  PREFIXO_EXEMPLO,
  RACA_COR,
  SEM_DATA_VALIDA,
  UFS,
  VINCULO_RESPONSAVEL,
  type DimensaoConferencia,
  type MotivoAviso,
  type MotivoRecusa,
} from '@omnisaude/shared';
import { canonicalJson } from '@omnisaude/database';
import { serialParaData } from './leitura';

/**
 * Pessoas do legado: a linha do arquivo (campo → texto, só as colunas mapeadas) vira a pessoa normalizada nas regras do
 * cadastro do OmniSaúde (as mesmas da tela e da API de pacientes), com as recusas (a linha não entra) e os avisos (a
 * linha entra sem o campo, ou com ele cortado). A pessoa normalizada tem só os campos que vieram no arquivo: o campo
 * que não veio não apaga nada no destino. Aqui também ficam as chaves da duplicidade, o hash do registro, as categorias
 * da conferência e a tradução para as colunas de patients.
 */

/** Campo → valor normalizado (texto; datas em AAAA-MM-DD; documentos e telefones só com dígitos). */
export type Pessoa = Record<string, string | null>;

export interface Pendencia<M> {
  motivo: M;
  campo: string | null;
  valor?: string | null;
}

export interface PessoaNormalizada {
  pessoa: Pessoa | null;
  recusas: Pendencia<MotivoRecusa>[];
  avisos: Pendencia<MotivoAviso>[];
}

export interface ContextoNormalizacao {
  /** Hoje no fuso da instituição (AAAA-MM-DD). */
  hoje: string;
  /** O arquivo é planilha: o número puro numa coluna de data é a data do Excel (número de série). */
  planilha: boolean;
}

export const ROTULO_CAMPO: Record<string, string> = Object.fromEntries(COLUNAS_PESSOAS.map((c) => [c.campo, c.rotulo]));

/** Tamanho máximo de cada texto livre (os mesmos da tela do cadastro). */
const MAXIMO: Record<string, number> = {
  nome_social: 150,
  nome_mae: 150,
  nome_pai: 150,
  contato_recado: 80,
  logradouro: 150,
  numero: 20,
  complemento: 100,
  bairro: 100,
  municipio: 100,
  ponto_referencia: 200,
  rg: 20,
  rg_orgao_emissor: 20,
  motivo_inativacao: 300,
};

const NOTACAO_CIENTIFICA = /^\d+(?:[.,]\d+)?e[+-]?\d+$/i;
/** Máscara aceita em documentos e telefones (ponto, traço, barra, espaço, parênteses e "+"). */
const MASCARA = /[\s.\-/()+]/g;
const espacos = (s: string) => s.replace(/\s+/g, ' ').trim();
const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

/** Só dígitos depois de tirar a máscara; null se sobrar letra ou outro sinal. */
function digitosDe(v: string): string | null {
  const s = v.replace(MASCARA, '');
  return /^\d*$/.test(s) ? s : null;
}

/** Valor que quer dizer "sem informação" nos sistemas antigos (zeros, traço). */
const vazioDoLegado = (d: string) => /^0+$/.test(d);

/**
 * Data do legado → AAAA-MM-DD: dd/mm/aaaa (barra, traço ou ponto), aaaa-mm-dd, aaaa/mm/dd, aaaammdd e ddmmaaaa, com a
 * hora que vier junto ignorada; na planilha, também o número de série do Excel. O ano com 2 dígitos é recusado (não dá
 * para saber o século). null: não é data válida.
 */
export function lerDataDoLegado(texto: string, planilha: boolean): string | null {
  const t = texto.trim().replace(/[T ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/, '');
  let iso: string | null = null;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  else if ((m = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(t))) iso = `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  else if (/^\d{8}$/.test(t)) {
    const aaaammdd = `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}`;
    iso = dataCivilValida(aaaammdd) ? aaaammdd : `${t.slice(4, 8)}-${t.slice(2, 4)}-${t.slice(0, 2)}`;
  } else if (planilha && /^\d{1,7}(\.\d+)?$/.test(t)) iso = serialParaData(Number(t), false);
  return iso && dataCivilValida(iso) ? iso : null;
}

/** Sexo: M ou F (aceita as palavras); null para o resto. */
export function lerSexo(texto: string): 'M' | 'F' | null {
  const s = semAcento(texto);
  if (['M', 'MASC', 'MASCULINO', 'HOMEM'].includes(s)) return 'M';
  if (['F', 'FEM', 'FEMININO', 'MULHER'].includes(s)) return 'F';
  return null;
}

const RACA_POR_NOME: Record<string, string> = {
  BRANCA: '01',
  BRANCO: '01',
  PRETA: '02',
  PRETO: '02',
  PARDA: '03',
  PARDO: '03',
  AMARELA: '04',
  AMARELO: '04',
  INDIGENA: '05',
  'SEM INFORMACAO': '99',
  'NAO INFORMADO': '99',
  'NAO INFORMADA': '99',
  IGNORADO: '99',
  IGNORADA: '99',
};

const NACIONALIDADE_POR_NOME = new Set(['BRASILEIRA', 'BRASILEIRO', 'BRASIL', 'BR', 'BRA']);

const UF_POR_NOME: Record<string, string> = {
  ACRE: 'AC',
  ALAGOAS: 'AL',
  AMAZONAS: 'AM',
  AMAPA: 'AP',
  BAHIA: 'BA',
  CEARA: 'CE',
  'DISTRITO FEDERAL': 'DF',
  'ESPIRITO SANTO': 'ES',
  GOIAS: 'GO',
  MARANHAO: 'MA',
  'MINAS GERAIS': 'MG',
  'MATO GROSSO DO SUL': 'MS',
  'MATO GROSSO': 'MT',
  PARA: 'PA',
  PARAIBA: 'PB',
  PERNAMBUCO: 'PE',
  PIAUI: 'PI',
  PARANA: 'PR',
  'RIO DE JANEIRO': 'RJ',
  'RIO GRANDE DO NORTE': 'RN',
  RONDONIA: 'RO',
  RORAIMA: 'RR',
  'RIO GRANDE DO SUL': 'RS',
  'SANTA CATARINA': 'SC',
  SERGIPE: 'SE',
  'SAO PAULO': 'SP',
  TOCANTINS: 'TO',
};

const VINCULO_POR_NOME: Record<string, string> = {
  MAE: 'MAE',
  PAI: 'PAI',
  AVO: 'AVO',
  AVOS: 'AVO',
  IRMA: 'IRMAO',
  IRMAO: 'IRMAO',
  TIA: 'TIO',
  TIO: 'TIO',
  TUTOR: 'TUTOR',
  TUTORA: 'TUTOR',
  CURADOR: 'CURADOR',
  CURADORA: 'CURADOR',
  GUARDA: 'GUARDA_JUDICIAL',
  'GUARDA JUDICIAL': 'GUARDA_JUDICIAL',
  GUARDIAO: 'GUARDA_JUDICIAL',
  GUARDIA: 'GUARDA_JUDICIAL',
  OUTRO: 'OUTRO',
  OUTRA: 'OUTRO',
};

const SITUACAO_ATIVA = new Set(['ATIVO', 'ATIVA', 'A', 'S', 'SIM', '1', 'VERDADEIRO', 'TRUE']);
const SITUACAO_INATIVA = new Set(['INATIVO', 'INATIVA', 'I', 'N', 'NAO', '0', 'FALSO', 'FALSE']);

export const MOTIVO_INATIVO_PADRAO = 'Inativo no sistema anterior';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/**
 * Os primeiros `max` caracteres (unidades UTF-16) sem partir um emoji ou outro caractere fora do plano básico: a metade
 * solta do par não entra no jsonb do Postgres (o envio respondia 500 e a aplicação parava em APLICANDO).
 */
export function cortarTexto(v: string, max: number): string {
  if (v.length <= max) return v;
  const ultimo = v.charCodeAt(max - 1);
  return v.slice(0, ultimo >= 0xd800 && ultimo <= 0xdbff ? max - 1 : max);
}

/** Valor mostrado na lista de pendências: curto e nunca o documento (CPF e CNS não saem na prévia nem no CSV). */
const valorCurto = (v: string) => (v.length > 60 ? `${cortarTexto(v, 57)}...` : v);

export function normalizarPessoa(valores: Record<string, string>, ctx: ContextoNormalizacao): PessoaNormalizada {
  const recusas: Pendencia<MotivoRecusa>[] = [];
  const avisos: Pendencia<MotivoAviso>[] = [];
  const p: Pessoa = {};
  const veio = (campo: string) => campo in valores;
  const bruto = (campo: string) => (valores[campo] ?? '').trim();

  /** Texto livre: espaços juntados; vazio é null; maior que o campo, cortado com aviso. */
  const texto = (campo: string) => {
    if (!veio(campo)) return;
    const v = espacos(valores[campo] ?? '');
    const max = MAXIMO[campo] ?? 150;
    if (v.length > max) avisos.push({ motivo: 'TEXTO_CORTADO', campo, valor: valorCurto(v) });
    p[campo] = v ? cortarTexto(v, max).trim() : null;
  };
  const nomeProprio = (campo: string) => {
    texto(campo);
    if (p[campo]) p[campo] = normalizePersonName(p[campo]!);
  };

  // Código do sistema anterior: a chave da migração.
  const codigo = bruto('codigo_legado');
  if (!codigo) recusas.push({ motivo: 'SEM_CODIGO', campo: 'codigo_legado' });
  else if (codigo.toUpperCase().startsWith(PREFIXO_EXEMPLO)) recusas.push({ motivo: 'LINHA_EXEMPLO', campo: 'codigo_legado', valor: codigo });
  else if (codigo.length > 40) recusas.push({ motivo: 'CODIGO_LONGO', campo: 'codigo_legado', valor: valorCurto(codigo) });
  p.codigo_legado = codigo || null;

  const nome = espacos(valores.nome ?? '');
  if (!nome) recusas.push({ motivo: 'SEM_NOME', campo: 'nome' });
  else if (personNameKey(nome).replace(/ /g, '').length < 3 || nome.length > 150) recusas.push({ motivo: 'NOME_INVALIDO', campo: 'nome', valor: valorCurto(nome) });
  p.nome = nome ? normalizePersonName(nome) : null;

  const nascimentoBruto = bruto('data_nascimento');
  const nascimento = nascimentoBruto ? lerDataDoLegado(nascimentoBruto, ctx.planilha) : null;
  if (!nascimentoBruto) recusas.push({ motivo: 'SEM_NASCIMENTO', campo: 'data_nascimento' });
  else if (!nascimento) recusas.push({ motivo: 'NASCIMENTO_INVALIDO', campo: 'data_nascimento', valor: valorCurto(nascimentoBruto) });
  else if (nascimento > ctx.hoje) recusas.push({ motivo: 'NASCIMENTO_FUTURO', campo: 'data_nascimento', valor: nascimentoBruto });
  p.data_nascimento = nascimento;

  const sexoBruto = bruto('sexo');
  const sexo = sexoBruto ? lerSexo(sexoBruto) : null;
  if (!sexoBruto) recusas.push({ motivo: 'SEM_SEXO', campo: 'sexo' });
  else if (!sexo) recusas.push({ motivo: 'SEXO_INVALIDO', campo: 'sexo', valor: valorCurto(sexoBruto) });
  p.sexo = sexo;

  // Documentos: CPF e CNS inválidos recusam a linha (não se cria cadastro com documento errado); zeros são "sem".
  for (const [campo, tamanho, valido, motivo] of [
    ['cpf', 11, isValidCpf, 'CPF_INVALIDO'],
    ['cns', 15, isValidCns, 'CNS_INVALIDO'],
  ] as const) {
    if (!veio(campo)) continue;
    const v = bruto(campo);
    if (!v) {
      p[campo] = null;
      continue;
    }
    if (NOTACAO_CIENTIFICA.test(v)) {
      recusas.push({ motivo: 'NOTACAO_CIENTIFICA', campo });
      p[campo] = null;
      continue;
    }
    let d = digitosDe(v);
    if (d !== null && vazioDoLegado(d)) {
      p[campo] = null;
      continue;
    }
    // A planilha come o zero à esquerda do CPF guardado como número: os dígitos verificadores conferem o resultado.
    if (d !== null && campo === 'cpf' && d.length >= 9 && d.length < 11) d = d.padStart(11, '0');
    if (d === null || d.length !== tamanho || !valido(d)) {
      recusas.push({ motivo, campo });
      p[campo] = null;
    } else p[campo] = d;
  }

  nomeProprio('nome_social');
  nomeProprio('nome_mae');
  nomeProprio('nome_pai');

  if (veio('raca_cor')) {
    const v = semAcento(bruto('raca_cor'));
    const d = /^\d{1,2}$/.test(v) ? v.padStart(2, '0') : null;
    const codigoRaca = !v ? '99' : d && d in RACA_COR ? d : (RACA_POR_NOME[v] ?? null);
    if (!codigoRaca) avisos.push({ motivo: 'RACA_COR_INVALIDA', campo: 'raca_cor', valor: valorCurto(bruto('raca_cor')) });
    p.raca_cor = codigoRaca ?? '99';
  }
  if (veio('etnia')) {
    const v = bruto('etnia');
    const indigena = p.raca_cor === '05';
    if (v && (!/^\d{4}$/.test(v) || !indigena)) avisos.push({ motivo: 'ETNIA_INVALIDA', campo: 'etnia', valor: valorCurto(v) });
    p.etnia = v && /^\d{4}$/.test(v) && indigena ? v : null;
  }
  if (veio('nacionalidade')) {
    const v = bruto('nacionalidade');
    const s = semAcento(v);
    const cod = !v || NACIONALIDADE_POR_NOME.has(s) ? NACIONALIDADE_BRASILEIRA : /^\d{1,3}$/.test(v) ? v.padStart(3, '0') : null;
    if (!cod) avisos.push({ motivo: 'NACIONALIDADE_INVALIDA', campo: 'nacionalidade', valor: valorCurto(v) });
    p.nacionalidade = cod ?? NACIONALIDADE_BRASILEIRA;
  }

  for (const campo of ['telefone_celular', 'telefone_fixo', 'telefone_recado']) {
    if (!veio(campo)) continue;
    const v = bruto(campo);
    const d = digitosDe(v);
    if (!v || (d !== null && vazioDoLegado(d))) {
      p[campo] = null;
      continue;
    }
    const tel = normalizarTelefone(v);
    if (!tel) avisos.push({ motivo: 'TELEFONE_INVALIDO', campo, valor: valorCurto(v) });
    p[campo] = tel;
  }
  texto('contato_recado');
  if (p.contato_recado) p.contato_recado = normalizePersonName(p.contato_recado);

  if (veio('email')) {
    const v = bruto('email').toLowerCase();
    const ok = v && v.length <= 254 && EMAIL.test(v);
    if (v && !ok) avisos.push({ motivo: 'EMAIL_INVALIDO', campo: 'email', valor: valorCurto(v) });
    p.email = ok ? v : null;
  }

  if (veio('cep')) {
    const v = bruto('cep');
    let d = digitosDe(v);
    if (d !== null && d.length === 7) d = `0${d}`;
    if (!v || (d !== null && vazioDoLegado(d))) p.cep = null;
    else if (d === null || d.length !== 8) {
      avisos.push({ motivo: 'CEP_INVALIDO', campo: 'cep', valor: valorCurto(v) });
      p.cep = null;
    } else p.cep = d;
  }
  texto('logradouro');
  texto('numero');
  texto('complemento');
  texto('bairro');
  texto('municipio');
  for (const campo of ['uf', 'rg_uf']) {
    if (!veio(campo)) continue;
    const v = semAcento(bruto(campo));
    const uf = !v ? null : (UFS as readonly string[]).includes(v) ? v : (UF_POR_NOME[v] ?? null);
    if (v && !uf) avisos.push({ motivo: 'UF_INVALIDA', campo, valor: valorCurto(bruto(campo)) });
    p[campo] = uf;
  }
  if (veio('codigo_ibge_municipio')) {
    const v = bruto('codigo_ibge_municipio');
    const d = digitosDe(v);
    if (v && (d === null || !/^\d{6,7}$/.test(d))) avisos.push({ motivo: 'IBGE_INVALIDO', campo: 'codigo_ibge_municipio', valor: valorCurto(v) });
    p.codigo_ibge_municipio = d && /^\d{6,7}$/.test(d) ? d : null;
  }
  texto('ponto_referencia');
  texto('rg');
  texto('rg_orgao_emissor');
  if (p.rg_orgao_emissor) p.rg_orgao_emissor = p.rg_orgao_emissor.toUpperCase();

  if (veio('nis')) {
    const v = bruto('nis');
    const d = digitosDe(v);
    if (!v || (d !== null && vazioDoLegado(d))) p.nis = null;
    else if (d === null || d.length !== 11) {
      avisos.push({ motivo: 'NIS_INVALIDO', campo: 'nis', valor: valorCurto(v) });
      p.nis = null;
    } else p.nis = d;
  }

  if (veio('situacao')) {
    const v = semAcento(bruto('situacao'));
    const situacao = !v || SITUACAO_ATIVA.has(v) ? 'ATIVO' : SITUACAO_INATIVA.has(v) ? 'INATIVO' : null;
    if (!situacao) avisos.push({ motivo: 'SITUACAO_INVALIDA', campo: 'situacao', valor: valorCurto(bruto('situacao')) });
    p.situacao = situacao ?? 'ATIVO';
  }
  texto('motivo_inativacao');
  // O motivo só vale no inativo (no ativo, fica de fora: não muda o hash nem o destino).
  if ('motivo_inativacao' in p && p.situacao !== 'INATIVO') delete p.motivo_inativacao;

  if (veio('data_obito')) {
    const v = bruto('data_obito');
    const obito = v ? lerDataDoLegado(v, ctx.planilha) : null;
    if (v && (!obito || obito > ctx.hoje || (nascimento && obito < nascimento))) recusas.push({ motivo: 'OBITO_INVALIDO', campo: 'data_obito', valor: valorCurto(v) });
    p.data_obito = obito;
  }

  if (veio('responsavel_nome') || veio('responsavel_cpf') || veio('responsavel_vinculo')) {
    const nomeResp = espacos(valores.responsavel_nome ?? '');
    const cpfBruto = bruto('responsavel_cpf');
    const vinculoBruto = bruto('responsavel_vinculo');
    const nomeValido = nomeResp.length >= 3 && nomeResp.length <= 150 && personNameKey(nomeResp).length >= 3;
    if (!nomeValido) {
      if (nomeResp || cpfBruto || vinculoBruto) avisos.push({ motivo: 'RESPONSAVEL_INCOMPLETO', campo: 'responsavel_nome', valor: nomeResp ? valorCurto(nomeResp) : null });
      p.responsavel_nome = null;
      p.responsavel_cpf = null;
      p.responsavel_vinculo = null;
    } else {
      p.responsavel_nome = normalizePersonName(nomeResp);
      const d = cpfBruto ? digitosDe(cpfBruto) : null;
      const cpfOk = d !== null && d.length === 11 && isValidCpf(d) && d !== p.cpf;
      if (cpfBruto && !(d !== null && vazioDoLegado(d)) && !cpfOk) avisos.push({ motivo: 'RESPONSAVEL_CPF_INVALIDO', campo: 'responsavel_cpf' });
      p.responsavel_cpf = cpfOk ? d : null;
      const s = semAcento(vinculoBruto).replace(/[()]/g, '').replace(/\s+/g, ' ');
      const vinculo = !s ? 'OUTRO' : s in VINCULO_RESPONSAVEL ? s : (VINCULO_POR_NOME[s] ?? VINCULO_POR_NOME[s.split(/[ /]/)[0]!] ?? null);
      if (s && !vinculo) avisos.push({ motivo: 'RESPONSAVEL_VINCULO_INVALIDO', campo: 'responsavel_vinculo', valor: valorCurto(vinculoBruto) });
      p.responsavel_vinculo = vinculo ?? 'OUTRO';
    }
  }

  return { pessoa: recusas.length ? null : p, recusas, avisos };
}

/** SHA-256 da pessoa normalizada (chaves em ordem): igual, a linha não mudou no legado desde a última importação. */
export function hashDaPessoa(p: Pessoa): string {
  return createHash('sha256').update(canonicalJson(p), 'utf8').digest('hex');
}

/** Chaves da identidade da pessoa (duplicidade no arquivo e na base). */
export function chavesDaPessoa(p: Pessoa): { nome: string; nomeNascimento: string; nomeNascimentoMae: string | null } {
  const nome = personNameKey(p.nome ?? '');
  const nomeNascimento = `${nome}|${p.data_nascimento ?? ''}`;
  const mae = p.nome_mae ? personNameKey(p.nome_mae) : '';
  return { nome, nomeNascimento, nomeNascimentoMae: mae ? `${nomeNascimento}|${mae}` : null };
}

// ─── Conferência: categorias de cada dimensão ─────────────────────────────────

export interface Categoria {
  chave: string;
  rotulo: string;
}
export type Categorias = Record<DimensaoConferencia, Categoria>;

const ROTULO_SEXO: Record<string, string> = { M: 'Masculino', F: 'Feminino', IGNORADO: 'Não informado ou inválido' };
const ROTULO_FAIXA: Record<string, string> = { ...Object.fromEntries(FAIXAS_ETARIAS.map((f) => [f.chave, f.rotulo])), [SEM_DATA_VALIDA]: 'Sem data válida' };
const ROTULO_DOC: Record<string, Record<string, string>> = {
  CPF: { COM: 'Com CPF', SEM: 'Sem CPF', INVALIDO: 'CPF inválido' },
  CNS: { COM: 'Com CNS', SEM: 'Sem CNS', INVALIDO: 'CNS inválido' },
};

function categoriaDeTexto(texto: string | null | undefined, ibge?: string | null): Categoria {
  const chave = chaveDeCategoria(texto);
  if (chave !== NAO_INFORMADO) return { chave, rotulo: espacos(texto!) };
  if (ibge) return { chave: `IBGE ${ibge}`, rotulo: `Código IBGE ${ibge}` };
  return { chave: NAO_INFORMADO, rotulo: 'Não informado' };
}

const doc = (dimensao: 'CPF' | 'CNS', estado: 'COM' | 'SEM' | 'INVALIDO'): Categoria => ({ chave: estado, rotulo: ROTULO_DOC[dimensao]![estado]! });

/** Categorias da pessoa aceita (normalizada) ou do cadastro do OmniSaúde (as mesmas regras dos dois lados). */
export function categoriasDe(
  v: { sexo: string | null; nascimento: string | null; municipio: string | null; ibge: string | null; bairro: string | null; cpf: string | null; cns: string | null },
  referencia: string,
): Categorias {
  const sexo = v.sexo === 'M' || v.sexo === 'F' ? v.sexo : 'IGNORADO';
  const faixa = faixaEtaria(v.nascimento, referencia);
  return {
    SEXO: { chave: sexo, rotulo: ROTULO_SEXO[sexo]! },
    FAIXA_ETARIA: { chave: faixa, rotulo: ROTULO_FAIXA[faixa] ?? faixa },
    MUNICIPIO: categoriaDeTexto(v.municipio, v.ibge),
    BAIRRO: categoriaDeTexto(v.bairro),
    CPF: doc('CPF', v.cpf ? 'COM' : 'SEM'),
    CNS: doc('CNS', v.cns ? 'COM' : 'SEM'),
  };
}

export function categoriasDaPessoa(p: Pessoa, referencia: string): Categorias {
  return categoriasDe(
    { sexo: p.sexo ?? null, nascimento: p.data_nascimento ?? null, municipio: p.municipio ?? null, ibge: p.codigo_ibge_municipio ?? null, bairro: p.bairro ?? null, cpf: p.cpf ?? null, cns: p.cns ?? null },
    referencia,
  );
}

/** Categorias da linha recusada ou duplicada, pelo que der para ler do texto (o documento inválido é uma categoria própria). */
export function categoriasDaLinha(valores: Record<string, string>, referencia: string, planilha: boolean): Categorias {
  const t = (c: string) => (valores[c] ?? '').trim();
  const sexo = lerSexo(t('sexo'));
  const nascimento = t('data_nascimento') ? lerDataDoLegado(t('data_nascimento'), planilha) : null;
  const ibge = digitosDe(t('codigo_ibge_municipio'));
  const c = categoriasDe({ sexo, nascimento, municipio: t('municipio') || null, ibge: ibge && /^\d{6,7}$/.test(ibge) ? ibge : null, bairro: t('bairro') || null, cpf: null, cns: null }, referencia);
  const estadoDoc = (campo: 'cpf' | 'cns', tamanho: number, valido: (d: string) => boolean): 'COM' | 'SEM' | 'INVALIDO' => {
    const v = t(campo);
    let d = digitosDe(v);
    if (!v || (d !== null && vazioDoLegado(d))) return 'SEM';
    if (d !== null && campo === 'cpf' && d.length >= 9 && d.length < 11) d = d.padStart(11, '0');
    return d !== null && d.length === tamanho && valido(d) ? 'COM' : 'INVALIDO';
  };
  return { ...c, CPF: doc('CPF', estadoDoc('cpf', 11, isValidCpf)), CNS: doc('CNS', estadoDoc('cns', 15, isValidCns)) };
}

// ─── Destino: as colunas de patients ──────────────────────────────────────────

/** Colunas do cadastro lidas para comparar, completar e conferir. */
export const SELECT_PACIENTE = {
  id: true,
  name: true,
  socialName: true,
  nameKey: true,
  birthDate: true,
  sex: true,
  cpf: true,
  cns: true,
  motherName: true,
  fatherName: true,
  racaCor: true,
  etnia: true,
  nationality: true,
  phone: true,
  landlinePhone: true,
  messagePhone: true,
  messageContact: true,
  email: true,
  cep: true,
  street: true,
  number: true,
  complement: true,
  district: true,
  city: true,
  uf: true,
  ibgeCode: true,
  referencePoint: true,
  rg: true,
  rgIssuer: true,
  rgUf: true,
  nis: true,
  status: true,
  statusReason: true,
  deceasedAt: true,
  guardianName: true,
  guardianCpf: true,
  guardianRelationship: true,
  legacySource: true,
  legacyCode: true,
  mergedIntoId: true,
} as const;

export interface PacienteLido {
  id: string;
  name: string;
  socialName: string | null;
  nameKey: string;
  birthDate: Date;
  sex: string;
  cpf: string | null;
  cns: string | null;
  motherName: string | null;
  fatherName: string | null;
  racaCor: string;
  etnia: string | null;
  nationality: string;
  phone: string | null;
  landlinePhone: string | null;
  messagePhone: string | null;
  messageContact: string | null;
  email: string | null;
  cep: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  uf: string | null;
  ibgeCode: string | null;
  referencePoint: string | null;
  rg: string | null;
  rgIssuer: string | null;
  rgUf: string | null;
  nis: string | null;
  status: string;
  statusReason: string | null;
  deceasedAt: Date | null;
  guardianName: string | null;
  guardianCpf: string | null;
  guardianRelationship: string | null;
  legacySource: string | null;
  legacyCode: string | null;
  mergedIntoId: string | null;
}

const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Campo da migração → coluna do cadastro (na forma do Prisma). Grupos mudam juntos (situação, óbito, responsável). */
const COLUNA: Record<string, keyof PacienteLido> = {
  codigo_legado: 'legacyCode',
  nome: 'name',
  nome_social: 'socialName',
  data_nascimento: 'birthDate',
  sexo: 'sex',
  cpf: 'cpf',
  cns: 'cns',
  nome_mae: 'motherName',
  nome_pai: 'fatherName',
  raca_cor: 'racaCor',
  etnia: 'etnia',
  nacionalidade: 'nationality',
  telefone_celular: 'phone',
  telefone_fixo: 'landlinePhone',
  telefone_recado: 'messagePhone',
  contato_recado: 'messageContact',
  email: 'email',
  cep: 'cep',
  logradouro: 'street',
  numero: 'number',
  complemento: 'complement',
  bairro: 'district',
  municipio: 'city',
  uf: 'uf',
  codigo_ibge_municipio: 'ibgeCode',
  ponto_referencia: 'referencePoint',
  rg: 'rg',
  rg_orgao_emissor: 'rgIssuer',
  rg_uf: 'rgUf',
  nis: 'nis',
  situacao: 'status',
  motivo_inativacao: 'statusReason',
  data_obito: 'deceasedAt',
  responsavel_nome: 'guardianName',
  responsavel_cpf: 'guardianCpf',
  responsavel_vinculo: 'guardianRelationship',
};

/** Valor atual do cadastro no formato da pessoa normalizada (para comparar e mostrar). */
export function valorDoPaciente(campo: string, pac: PacienteLido): string | null {
  const coluna = COLUNA[campo];
  if (!coluna) return null;
  const v = pac[coluna];
  if (v instanceof Date) return dia(v);
  return v === null || v === undefined ? null : String(v);
}

/** Valor para mostrar na prévia: data em dd/mm/aaaa, telefone com máscara, documento escondido (só os 2 últimos dígitos). */
export function exibirValor(campo: string, v: string | null): string | null {
  if (v === null || v === '') return null;
  if (campo === 'data_nascimento' || campo === 'data_obito') return v.split('-').reverse().join('/');
  if (campo === 'cpf' || campo === 'cns' || campo === 'responsavel_cpf') return `${'•'.repeat(Math.max(0, v.length - 2))}${v.slice(-2)}`;
  if (campo.startsWith('telefone_')) return mascaraTelefone(v);
  if (campo === 'sexo') return v === 'M' ? 'Masculino' : v === 'F' ? 'Feminino' : v;
  return v;
}

/**
 * Os separadores entre os dígitos de um documento, digitado com máscara, em grupos ou exportado: espaço (também o
 * espaço que não quebra), ponto, hífen, barra, vírgula (o milhar no formato inglês, "48,173,620,571"), ponto e
 * vírgula, barra vertical, asterisco, sublinhado (o do mapeamento guardado), "+", barra invertida, os traços do
 * Unicode (o traço médio que o editor de texto põe no lugar do hífen, o sinal de menos) e os caracteres invisíveis que
 * vêm com o texto copiado (o hífen suave e os espaços de largura zero, U+200B a U+200D e U+2060). Ficam de fora o ":"
 * (o da hora: a data e a hora virariam um trecho só) e os parênteses (o celular com o DDD entre parênteses,
 * "(63) 99999-0001", faria 11 dígitos); o valor inteiro com eles que o importador lê como documento ("(481)736205-71")
 * sai escondido por `lidoComoDocumento`.
 */
const SEPARADORES = String.raw`\s.\/\-,;|*_+\\\u00ad\u2010-\u2015\u2212\u200b-\u200d\u2060`;
/**
 * Trecho de dígitos com separadores entre eles (`SEPARADORES`: o documento digitado com máscara ou em grupos). Os 2
 * dígitos à mostra do documento já escondido (depois de 9 ou mais "•") não começam trecho: escondendo de novo, eles
 * não se juntam ao número que vem depois.
 */
const TRECHO_DE_DIGITOS = new RegExp(String.raw`(?<!•{9}\d?)\d[\d${SEPARADORES}]*\d`, 'g');
/** O CNS nos quatro grupos da carteirinha ("281 0000 0000 1234"), achado dentro do trecho que junta mais valores. */
const CNS_EM_GRUPOS = new RegExp(String.raw`(?<!\d)\d{3}[${SEPARADORES}]\d{4}[${SEPARADORES}]\d{4}[${SEPARADORES}]\d{4}(?!\d)`, 'g');
/**
 * O CPF em grupos ("123.456.789-09", "123 456 789 09" e o que perdeu o zero, "12.345.678-90"), achado dentro do trecho
 * que junta mais valores: a data e o CPF, ou o mapeamento guardado, com "_" no lugar dos separadores.
 */
const CPF_EM_GRUPOS = new RegExp(String.raw`(?<!\d)\d{1,3}[${SEPARADORES}]\d{3}[${SEPARADORES}]\d{3}[${SEPARADORES}]\d{2}(?!\d)`, 'g');
/**
 * O CPF com o separador só antes dos 2 últimos ("123456789-09"; o que perdeu o zero, "12345678-90"), achado dentro do
 * trecho que junta mais valores ("123456789-09-10/05/1990"). Procurado depois do CPF em grupos, numa passada à parte:
 * junto com ele, os dígitos que não fecham um CPF ("12345678-12") gastariam o começo do CPF em grupos que vem logo
 * depois ("12345678-12.345.678-90").
 */
const CPF_SEM_PONTOS = new RegExp(String.raw`(?<!\d)\d{7,9}[${SEPARADORES}]\d{2}(?!\d)`, 'g');
/**
 * Os separadores de lista: o trecho com eles junta mais de um valor ("12, 345, 678", "Rua das Flores, 123, 77400-000",
 * "120/80; 130/85") e não é conferido inteiro (a soma dos dígitos da lista não é documento).
 */
const SEPARADOR_DE_LISTA = /[;|*\\]|,\s/;
/**
 * Os pedaços do trecho que junta mais valores: entre espaços, barras e os separadores de lista (ponto e vírgula,
 * barra vertical, asterisco, barra invertida). A vírgula não corta o pedaço: ela fica dentro do número no formato
 * inglês, e o pedaço inteiro é conferido antes das partes (`PARTES`).
 */
const PEDACO = /[^\s/;|*\\]+/g;
/**
 * As partes do pedaço que não é documento, em dois níveis: entre vírgulas, "+", "_" e os traços do Unicode (o CPF
 * colado por eles a outro número: "123456789-09,10/05/1990", "1234567890,00") e, dentro da parte, entre os caracteres
 * invisíveis (dois CPFs ligados por um espaço de largura zero).
 */
const PARTES = [/[^,+_\u2010-\u2015\u2212]+/g, /[^\u00ad\u200b-\u200d\u2060]+/g];
/** Do primeiro ao último dígito do pedaço: o separador que sobra na ponta ("12345678909,") fica fora da máscara. */
const MIOLO_DO_PEDACO = /\d(?:.*\d)?/;
/**
 * Os 9 ou mais dígitos seguidos numa parte: o número exportado como decimal ("12345678909.0"), o CPF sem o zero ligado
 * por hífen a outro número ("10/05/1990-1234567890"), dois CPFs ligados por hífen.
 */
const DIGITOS_COLADOS = /\d{9,}/g;
/** Ao menos 9 dígitos, os do menor documento (o CPF que perdeu dois zeros): com menos, o texto fica sem conferir. */
const NOVE_DIGITOS = /(?:\d\D*){8}\d/;

/**
 * O trecho tem a forma de um CPF ou CNS: 11 ou 15 dígitos; 9 a 10 dígitos que fecham um CPF com os zeros à esquerda
 * (o CPF que a planilha guardou como número e perdeu o zero, também com a máscara: o importador o lê como CPF); ou
 * mais de 11 dígitos que são um CPF completado com zeros à esquerda (a largura da coluna no legado). Com ou sem
 * máscara: a data com hora e o telefone cujos dígitos fecham um CPF por acaso também saem escondidos (mudam o exemplo
 * e o cabeçalho, nunca o valor importado).
 */
function temFormaDeDocumento(trecho: string): boolean {
  const d = trecho.replace(/\D/g, '');
  if (d.length === 11 || d.length === 15) return true;
  if (d.length === 9 || d.length === 10) return isValidCpf(d.padStart(11, '0'));
  return d.length > 11 && /^0+$/.test(d.slice(0, -11)) && isValidCpf(d.slice(-11));
}

/**
 * O valor inteiro é um documento na leitura do importador (`digitosDe`, com a máscara dele, que aceita também os
 * parênteses e o "+"): 9 a 11 dígitos que fecham um CPF válido com os zeros à esquerda, ou 15 de um CNS válido. O
 * telefone com o DDD entre parênteses cujos dígitos fecham um CPF (os 11 do celular, "(DD) 9XXXX-XXXX"; os 10 do fixo,
 * o CPF que perdeu o zero) também sai escondido, em cerca de 1 de 100: sem saber a coluna, é o que o importador leria.
 */
function lidoComoDocumento(v: string): boolean {
  const d = digitosDe(v);
  if (d === null) return false;
  if (d.length >= 9 && d.length <= 11) return isValidCpf(d.padStart(11, '0'));
  return d.length === 15 && isValidCns(d);
}

/** O documento como na prévia (exibirValor): "•" no lugar dos dígitos e os 2 últimos; o CPF sem o zero, com 11. */
function documentoEscondido(trecho: string): string {
  const d = trecho.replace(/\D/g, '');
  return `${'•'.repeat(Math.max(d.length, 11) - 2)}${d.slice(-2)}`;
}

/** O texto escondido se tem a forma de documento; senão, como está. */
const escondidoSeDocumento = (t: string) => (temFormaDeDocumento(t) ? documentoEscondido(t) : t);

/**
 * O pedaço (`PEDACO`) de um trecho que junta mais valores, escondido: inteiro, se tem a forma de documento; senão,
 * cada parte do nível seguinte (`PARTES`) e, no último nível, cada sequência de 9 ou mais dígitos seguidos
 * (`DIGITOS_COLADOS`: "12345678909.0", "1990-1234567890", "12345678909-98765432100").
 */
function pedacoEscondido(p: string, nivel = 0): string {
  if (!NOVE_DIGITOS.test(p)) return p;
  return p.replace(MIOLO_DO_PEDACO, (miolo) => {
    if (temFormaDeDocumento(miolo)) return documentoEscondido(miolo);
    const partes = PARTES[nivel];
    return partes ? miolo.replace(partes, (parte) => pedacoEscondido(parte, nivel + 1)) : miolo.replace(DIGITOS_COLADOS, escondidoSeDocumento);
  });
}

/**
 * Um trecho de dígitos (`TRECHO_DE_DIGITOS`), escondido inteiro, se tem a forma de documento e não é uma lista
 * (`SEPARADOR_DE_LISTA`); senão, por partes: o CNS e o CPF em grupos, o CPF sem pontos e cada pedaço (`PEDACO`).
 */
function trechoEscondido(trecho: string): string {
  if (!NOVE_DIGITOS.test(trecho)) return trecho;
  if (!SEPARADOR_DE_LISTA.test(trecho) && temFormaDeDocumento(trecho)) return documentoEscondido(trecho);
  return trecho
    .replace(CNS_EM_GRUPOS, documentoEscondido)
    .replace(CPF_EM_GRUPOS, escondidoSeDocumento)
    .replace(CPF_SEM_PONTOS, escondidoSeDocumento)
    .replace(PEDACO, (p) => pedacoEscondido(p));
}

/**
 * CPF e CNS escondidos num texto qualquer, pela forma e em qualquer coluna (o exemplo da estrutura, o cabeçalho que
 * veio da primeira linha de dados no arquivo sem cabeçalho): o resto do texto fica como está. O valor inteiro que o
 * importador lê como documento sai escondido inteiro (`lidoComoDocumento`); o trecho que junta mais de um valor (a data
 * e o CPF, dois CPFs), por partes (`trechoEscondido`). Aplicar de novo não muda o que já saiu escondido; num valor que
 * junta vários números, a segunda vez ainda pode esconder um trecho que a primeira conferiu junto com o vizinho.
 */
export function esconderDocumentos(v: string): string {
  if (lidoComoDocumento(v)) return documentoEscondido(v);
  return v.replace(TRECHO_DE_DIGITOS, trechoEscondido);
}

/** Começo do valor lido para o exemplo: cobre o documento que começa antes do corte e termina depois. */
const COMECO_DO_EXEMPLO = 1000;

/**
 * Exemplo de uma coluna na estrutura do arquivo: CPF e CNS escondidos e, depois, o corte em 60 caracteres (escondido
 * antes do corte, para não sobrar meio documento). Só o começo do valor é lido (a célula pode ter até 8 MB), e o
 * exemplo sai numa string própria (a concatenação que o `slice` achata, como `propria` em leitura/xlsx.ts): a fatia
 * seguraria a célula inteira enquanto a estrutura vive.
 */
export function exemploDaColuna(v: string): string {
  const x = valorCurto(esconderDocumentos(cortarTexto(v, COMECO_DO_EXEMPLO)));
  return x.length < 13 ? x : (' ' + x).slice(1);
}

/** Linhas do arquivo lidas para os exemplos das colunas. */
const LINHAS_DE_EXEMPLO = 200;
/**
 * Caracteres lidos por coluna para os exemplos: a máscara custa pelo tamanho do valor, e a coluna com o mesmo valor
 * longo em todas as linhas nunca junta 3 exemplos distintos. O valor curto repetido cabe nas 200 linhas; o de 1.000
 * caracteres para depois de 10. Medido no pior caso (200 colunas com o mesmo valor de 1.000 caracteres em todas as
 * linhas): de 0,07 s ("12a12a...") a cerca de 1 s ("123456789a" ou "123456789-1a" repetido, os mais caros achados:
 * cada pedaço passa pelas partes e pelos 9 dígitos seguidos) de máscara no envio, contra 1,3 a 20 s sem o teto.
 */
const LEITURA_DOS_EXEMPLOS = 10_000;

/**
 * Até 3 exemplos distintos de cada coluna, das primeiras 200 linhas, como `exemploDaColuna` os mostra (o repetido é
 * conferido pelo que aparece), até LEITURA_DOS_EXEMPLOS caracteres lidos na coluna.
 */
export function exemplosDasColunas(colunas: number, linhas: Iterable<{ valores: readonly string[] }>): string[][] {
  const exemplos: string[][] = Array.from({ length: colunas }, () => []);
  const lidos: number[] = new Array<number>(colunas).fill(0);
  let n = 0;
  for (const l of linhas) {
    l.valores.forEach((v, i) => {
      if (i >= colunas || exemplos[i]!.length >= 3 || lidos[i]! >= LEITURA_DOS_EXEMPLOS) return;
      const x = v.trim();
      if (!x) return;
      lidos[i] = lidos[i]! + Math.min(x.length, COMECO_DO_EXEMPLO);
      const mostrado = exemploDaColuna(x);
      if (!exemplos[i]!.includes(mostrado)) exemplos[i]!.push(mostrado);
    });
    if (++n >= LINHAS_DE_EXEMPLO) break;
  }
  return exemplos;
}

/** Teto do cabeçalho: o de verdade é curto, e a célula enorme na linha do cabeçalho seria escondida a cada leitura. */
const TETO_DO_CABECALHO = 200;

/**
 * Cabeçalho de uma coluna, na estrutura e no mapeamento guardado: CPF e CNS escondidos (no arquivo sem cabeçalho, a
 * primeira linha de dados faz as vezes dele) e o corte em 200 caracteres, escondido antes do corte, como o exemplo.
 * Aplicar de novo não muda o que já saiu escondido (`esconderDocumentos`).
 */
export function cabecalhoDaColuna(v: string): string {
  const x = esconderDocumentos(cortarTexto(v, COMECO_DO_EXEMPLO));
  return x.length > TETO_DO_CABECALHO ? `${cortarTexto(x, TETO_DO_CABECALHO - 3)}...` : x;
}

/** Os campos de grupos que mudam juntos: mudar um deles regrava o grupo inteiro. */
const GRUPOS: string[][] = [
  ['situacao', 'motivo_inativacao'],
  ['responsavel_nome', 'responsavel_cpf', 'responsavel_vinculo'],
  ['raca_cor', 'etnia'],
];

/** Campos que mudaram no legado desde a última importação (com os grupos completos). */
export function camposAlterados(antes: Pessoa, depois: Pessoa): string[] {
  const mudou = new Set(Object.keys(depois).filter((k) => k !== 'codigo_legado' && (antes[k] ?? null) !== (depois[k] ?? null)));
  for (const g of GRUPOS) if (g.some((k) => mudou.has(k))) for (const k of g) if (k in depois) mudou.add(k);
  return [...mudou];
}

export interface QuemImporta {
  userId: string;
  /** O papel e a unidade da sessão (o evento do cancelamento pelo óbito leva quem importou). */
  papel?: string | null;
  unidadeId?: string | null;
  agora: Date;
  sistema: string;
  rotuloSistema: string;
}

/**
 * Dados do cadastro (forma do Prisma) para os campos informados da pessoa. A situação inativa leva o motivo (ou o
 * padrão); o óbito leva a fonte "OUTRA" e a observação de onde veio; o responsável vai inteiro; a raça/cor que deixa de
 * ser indígena leva a etnia junto.
 */
export function dadosDoCadastro(p: Pessoa, campos: readonly string[], quem: QuemImporta): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  const tem = (c: string) => campos.includes(c) && c in p;
  for (const campo of campos) {
    if (!(campo in p)) continue;
    const v = p[campo] ?? null;
    switch (campo) {
      case 'codigo_legado':
        break;
      case 'nome':
        d.name = v;
        d.nameKey = personNameKey(v ?? '');
        break;
      case 'data_nascimento':
        d.birthDate = new Date(`${v}T00:00:00.000Z`);
        break;
      case 'raca_cor':
        d.racaCor = v ?? '99';
        if (v !== '05') d.etnia = null;
        break;
      case 'nacionalidade':
        d.nationality = v ?? NACIONALIDADE_BRASILEIRA;
        break;
      case 'situacao':
      case 'motivo_inativacao':
        break;
      case 'data_obito':
        if (v)
          Object.assign(d, {
            deceasedAt: new Date(`${v}T00:00:00.000Z`),
            deceasedSource: 'OUTRA',
            deceasedNotes: `Óbito importado do sistema anterior (${quem.rotuloSistema})`,
            deceasedRecordedAt: quem.agora,
            deceasedRecordedBy: quem.userId,
          });
        else Object.assign(d, { deceasedAt: null, deceasedSource: null, deceasedNotes: null, deceasedRecordedAt: null, deceasedRecordedBy: null });
        break;
      case 'responsavel_nome':
      case 'responsavel_cpf':
      case 'responsavel_vinculo':
        break;
      default:
        d[COLUNA[campo] as string] = v;
    }
  }
  if (tem('situacao')) {
    const inativo = p.situacao === 'INATIVO';
    Object.assign(d, { status: inativo ? 'INATIVO' : 'ATIVO', statusReason: inativo ? p.motivo_inativacao || MOTIVO_INATIVO_PADRAO : null, statusChangedAt: quem.agora, statusChangedBy: quem.userId });
  }
  if (tem('responsavel_nome') || tem('responsavel_cpf') || tem('responsavel_vinculo')) {
    const nome = p.responsavel_nome ?? null;
    Object.assign(d, { guardianName: nome, guardianCpf: nome ? (p.responsavel_cpf ?? null) : null, guardianRelationship: nome ? (p.responsavel_vinculo ?? 'OUTRO') : null });
  }
  return d;
}

/**
 * Campos que a linha completa num cadastro que já existia (vinculado pelo código, CPF, CNS ou nome com nascimento e
 * mãe): só os vazios no cadastro. O óbito do legado entra se o cadastro não tem óbito (a pessoa não pode seguir
 * recebendo agendamento); a situação, a raça/cor e a nacionalidade do cadastro ficam.
 */
export function camposParaCompletar(p: Pessoa, pac: PacienteLido): string[] {
  const campos: string[] = [];
  for (const campo of Object.keys(p)) {
    if (['codigo_legado', 'nome', 'data_nascimento', 'sexo', 'situacao', 'motivo_inativacao', 'nacionalidade', 'etnia'].includes(campo)) continue;
    if (p[campo] === null || p[campo] === undefined) continue;
    if (campo === 'raca_cor') {
      if (pac.racaCor === '99' && p.raca_cor !== '99') campos.push('raca_cor', ...('etnia' in p ? ['etnia'] : []));
      continue;
    }
    if (campo.startsWith('responsavel_')) {
      if (!pac.guardianName && campo === 'responsavel_nome') campos.push('responsavel_nome', 'responsavel_cpf', 'responsavel_vinculo');
      continue;
    }
    if (valorDoPaciente(campo, pac) === null) campos.push(campo);
  }
  return campos.filter((c, i) => campos.indexOf(c) === i && c in p);
}

/** Linha do INSERT em patients (snake_case, para o jsonb_to_recordset): os campos da pessoa e os padrões do cadastro. */
export function linhaDoInsert(id: string, p: Pessoa, quem: QuemImporta): Record<string, unknown> {
  const d = dadosDoCadastro(p, Object.keys(p), quem);
  const s = (k: string, padrao: unknown = null) => (k in d ? d[k] : padrao);
  const data = (k: string) => (d[k] instanceof Date ? (d[k] as Date).toISOString() : null);
  return {
    id,
    name: p.nome,
    name_key: personNameKey(p.nome ?? ''),
    social_name: s('socialName'),
    mother_name: s('motherName'),
    father_name: s('fatherName'),
    birth_date: p.data_nascimento,
    sex: p.sexo,
    cpf: s('cpf'),
    cns: s('cns'),
    raca_cor: s('racaCor', '99'),
    etnia: s('etnia'),
    nationality: s('nationality', NACIONALIDADE_BRASILEIRA),
    phone: s('phone'),
    landline_phone: s('landlinePhone'),
    message_phone: s('messagePhone'),
    message_contact: s('messageContact'),
    email: s('email'),
    cep: s('cep'),
    street: s('street'),
    number: s('number'),
    complement: s('complement'),
    district: s('district'),
    city: s('city'),
    uf: s('uf'),
    ibge_code: s('ibgeCode'),
    reference_point: s('referencePoint'),
    rg: s('rg'),
    rg_issuer: s('rgIssuer'),
    rg_uf: s('rgUf'),
    nis: s('nis'),
    status: s('status', 'ATIVO'),
    status_reason: s('statusReason'),
    // O cadastro novo ativo não teve mudança de situação; o inativo guarda que veio inativo da importação.
    status_changed_at: d.status === 'INATIVO' ? data('statusChangedAt') : null,
    status_changed_by: d.status === 'INATIVO' ? s('statusChangedBy') : null,
    deceased_at: data('deceasedAt'),
    deceased_source: s('deceasedSource'),
    deceased_notes: s('deceasedNotes'),
    deceased_recorded_at: data('deceasedRecordedAt'),
    deceased_recorded_by: s('deceasedRecordedBy'),
    guardian_name: s('guardianName'),
    guardian_cpf: s('guardianCpf'),
    guardian_relationship: s('guardianRelationship'),
    legacy_source: quem.sistema,
    legacy_code: p.codigo_legado,
  };
}
