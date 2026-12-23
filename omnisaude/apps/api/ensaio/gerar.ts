/**
 * Ensaio da importação do legado (docs/uso-real/ENSAIO-IMPORTACAO.md): gera os arquivos sintéticos no formato dos
 * modelos da migração (docs/MIGRACAO.md), coerentes entre si, para o ensaio.ts importar pela API.
 *
 * - principal/: o volume de uma clínica-escola média em vários anos (padrão: 8 anos até hoje, 25 mil pessoas), com as
 *   agendas dos profissionais cadastrados (profissionais.json), as cotas do dia dos dias que passaram, os agendamentos
 *   dentro das cotas, os atendimentos dos agendamentos (e alguns sem agendamento), os encaminhamentos dos atendimentos,
 *   e um arquivo "delta" (os agendamentos recentes exportados de novo, com mudanças, como na carga final do dia D).
 *   O esperado.json traz os totais, por mês e por situação, e as linhas perto da meia-noite para conferir o dia.
 * - problemas/: um conjunto menor, com o que uma exportação de verdade costuma trazer (duplicados, CPF inválido, datas
 *   em formatos misturados, situações e destinos fora do de-para, linhas sem a pessoa, campos vazios, acentos e espaços
 *   a mais, cabeçalhos do sistema anterior, Latin-1). O injetados.json diz, linha a linha, o problema posto.
 * - grande/ (com --grande): um arquivo de pessoas maior que o teto de 60 MB de um envio.
 *
 * Nada aqui é dado real: nomes sorteados de listas de nomes comuns, CPF e CNS com os dígitos verificadores calculados
 * (completeCpf e cnsFromBase, como os testes do projeto) e CEPs inventados. Os e-mails ficam no domínio reservado
 * .invalid (RFC 6761), que não existe e não pode ser registrado. Os telefones, celular e fixo, têm o DDD 63 e o número
 * começa por 90. O 90 é o prefixo da chamada a cobrar; até onde se sabe, não é dado a assinante. Um DDD que não existe
 * não serve, porque a importação recusa o telefone com DDD fora da lista dos DDDs em uso (normalizarTelefone, em
 * packages/shared/src/pessoa.ts).
 * Sorteio com semente (o mesmo comando gera os mesmos arquivos no mesmo dia).
 *
 * Fica fora da suíte e do build (apps/api/tsconfig.json só compila src/). Roda da raiz do repositório:
 *   npx tsx --tsconfig apps/api/ensaio/tsconfig.json apps/api/ensaio/gerar.ts --saida <pasta> [--anos 8]
 *     [--pessoas 25000] [--semente 7] [--hoje AAAA-MM-DD] [--grande] [--cnes 9900017]
 * Para o ensaio pela tela (numa instituição só para o ensaio ou, depois do treinamento, na de treino:
 * docs/uso-real/ENSAIO-IMPORTACAO.md, seção 12.2), o principal/ traz também a profissionais-planilha.csv, para
 * "Importar do CNES" > "Profissionais por planilha"; --cnes põe nos arquivos o CNES da unidade da instituição usada.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { cnsFromBase, completeCpf, diaDaSemana, feriadoNacional, localDateString, somarDias } from '@omnisaude/shared';

const FUSO = 'America/Araguaina';

// ─── Sorteio com semente ──────────────────────────────────────────────────────

class Sorteio {
  private s: number;
  constructor(semente: number) {
    this.s = semente >>> 0 || 1;
  }
  /** mulberry32: [0, 1). */
  n(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.n() * (max - min + 1));
  }
  item<T>(lista: readonly T[]): T {
    return lista[Math.floor(this.n() * lista.length)]!;
  }
  chance(p: number): boolean {
    return this.n() < p;
  }
  /** Item por peso: [[valor, peso], ...]. */
  peso<T>(lista: readonly (readonly [T, number])[]): T {
    const total = lista.reduce((t, [, p]) => t + p, 0);
    let x = this.n() * total;
    for (const [v, p] of lista) {
      if ((x -= p) < 0) return v;
    }
    return lista[lista.length - 1]![0];
  }
  embaralhar<T>(lista: T[]): T[] {
    for (let i = lista.length - 1; i > 0; i--) {
      const j = Math.floor(this.n() * (i + 1));
      [lista[i], lista[j]] = [lista[j]!, lista[i]!];
    }
    return lista;
  }
}

// ─── Utilidades ───────────────────────────────────────────────────────────────

const br = (d: string) => d.split('-').reverse().join('/');
const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const mes = (d: string) => d.slice(0, 7);
const somar = (m: Record<string, number>, k: string, n = 1) => (m[k] = (m[k] ?? 0) + n);
const mascaraCpf = (c: string) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;

/** Campo do CSV com ponto e vírgula: entre aspas quando precisa. */
function campo(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV como o Excel exporta: BOM, ponto e vírgula, CRLF. */
function csvUtf8(cabecalho: readonly string[], linhas: readonly (readonly (string | number | null | undefined)[])[]): Buffer {
  const texto = [cabecalho.map(campo).join(';'), ...linhas.map((l) => l.map(campo).join(';'))].join('\r\n') + '\r\n';
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(texto, 'utf8')]);
}

/** O mesmo em Latin-1 (Windows-1252 sem os caracteres de 0x80 a 0x9F), sem BOM, como muitos sistemas antigos
 * exportam. */
function csvLatin1(cabecalho: readonly string[], linhas: readonly (readonly (string | number | null | undefined)[])[]): Buffer {
  const texto = [cabecalho.map(campo).join(';'), ...linhas.map((l) => l.map(campo).join(';'))].join('\r\n') + '\r\n';
  const bytes = Buffer.alloc(texto.length);
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i);
    if (c > 0xff) throw new Error(`Caractere fora do Latin-1: ${texto[i]}`);
    bytes[i] = c;
  }
  return bytes;
}

// ─── Nomes (listas de nomes comuns; as combinações são sorteadas) ─────────────

const FEMININOS = (
  'Ana Maria Francisca Antônia Adriana Juliana Márcia Fernanda Patrícia Aline Sandra Camila Amanda Bruna Jéssica Letícia ' +
  'Júlia Luciana Vanessa Mariana Gabriela Beatriz Larissa Raimunda Rita Rosângela Débora Tatiane Cláudia Simone Helena ' +
  'Alice Laura Valentina Sophia Isabela Manuela Lívia Cecília Eloá Lorena Yasmin Natália Kelly Joana Sebastiana Luzia ' +
  'Iracema Conceição Edna'
).split(' ');
const MASCULINOS = (
  'José João Antônio Francisco Carlos Paulo Pedro Lucas Luiz Marcos Luís Gabriel Rafael Daniel Marcelo Bruno Eduardo ' +
  'Felipe Raimundo Rodrigo Danilo Mateus André Fernando Fábio Leonardo Gustavo Guilherme Leandro Tiago Anderson Ricardo ' +
  'Márcio Jorge Sebastião Miguel Arthur Heitor Davi Bernardo Samuel Enzo Benício Otávio Valdir Edson Gilberto Joaquim ' +
  'Wesley Juscelino'
).split(' ');
const SOBRENOMES = (
  'Silva Santos Oliveira Souza Rodrigues Ferreira Alves Pereira Lima Gomes Costa Ribeiro Martins Carvalho Almeida Lopes Soares Fernandes Vieira Barbosa Rocha Dias ' +
  'Nascimento Andrade Moreira Nunes Marques Machado Mendes Freitas Cardoso Ramos Gonçalves Santana Teixeira Araújo Pinto Correia Cavalcante Moura Batista Campos ' +
  'Bezerra Monteiro Coelho Miranda Reis Brito Aguiar Borges Pires Castro Sales Rezende Queiroz Tavares Farias Medeiros Xavier Siqueira Macedo Lacerda Bastos ' +
  'Peixoto Guimarães Coutinho Prado Leite Matos Viana Fonseca Bandeira Brandão Damasceno Figueiredo Godinho Holanda Junqueira Lustosa'
).split(' ');
const BAIRROS = [
  'Setor Central',
  'Setor Norte',
  'Setor Sul',
  'Vila Nova',
  'Jardim das Flores',
  'Residencial Primavera',
  'Setor Industrial',
  'Parque das Acácias',
  'Vila São José',
  'Jardim Bela Vista',
  'Setor Aeroporto',
  'Residencial dos Buritis',
];
const OUTROS_MUNICIPIOS = ['Aliança do Tocantins', 'Dueré', 'Cariri do Tocantins', 'Peixe', 'Formoso do Araguaia', 'Figueirópolis', 'Sucupira', 'Crixás do Tocantins'];
const IBGE_GURUPI = '1709500';

function nome(s: Sorteio, sexo: 'M' | 'F'): string {
  const primeiros = sexo === 'F' ? FEMININOS : MASCULINOS;
  const partes = [s.item(primeiros)];
  if (s.chance(0.25)) partes.push(s.item(primeiros));
  if (s.chance(0.12)) partes.push(s.item(['de', 'da', 'dos']));
  partes.push(s.item(SOBRENOMES), s.item(SOBRENOMES));
  return partes.join(' ');
}

// ─── Profissionais ────────────────────────────────────────────────────────────

type Area = 'CLINICO' | 'FAMILIA' | 'PEDIATRIA' | 'GINECOLOGIA' | 'ENFERMAGEM' | 'PSICOLOGIA' | 'NUTRICAO' | 'FISIOTERAPIA' | 'ODONTOLOGIA' | 'FONOAUDIOLOGIA' | 'SERVICO_SOCIAL' | 'FARMACIA';
type TipoAgenda = 'ABERTA' | 'ENCERRADA' | 'NENHUMA';

const AREAS: Record<Area, { cbo: string; role: string; rotulo: string }> = {
  CLINICO: { cbo: '225125', role: 'MEDICO', rotulo: 'Clínica médica' },
  FAMILIA: { cbo: '225130', role: 'MEDICO', rotulo: 'Medicina de família' },
  PEDIATRIA: { cbo: '225124', role: 'MEDICO', rotulo: 'Pediatria' },
  GINECOLOGIA: { cbo: '225250', role: 'MEDICO', rotulo: 'Ginecologia' },
  ENFERMAGEM: { cbo: '223505', role: 'ENFERMAGEM', rotulo: 'Consulta de enfermagem' },
  PSICOLOGIA: { cbo: '251510', role: 'MULTIPROFISSIONAL', rotulo: 'Psicologia' },
  NUTRICAO: { cbo: '223710', role: 'MULTIPROFISSIONAL', rotulo: 'Nutrição' },
  FISIOTERAPIA: { cbo: '223605', role: 'MULTIPROFISSIONAL', rotulo: 'Fisioterapia' },
  ODONTOLOGIA: { cbo: '223208', role: 'MULTIPROFISSIONAL', rotulo: 'Odontologia' },
  FONOAUDIOLOGIA: { cbo: '223810', role: 'MULTIPROFISSIONAL', rotulo: 'Fonoaudiologia' },
  SERVICO_SOCIAL: { cbo: '251605', role: 'SERVICO_SOCIAL', rotulo: 'Serviço social' },
  FARMACIA: { cbo: '223405', role: 'FARMACIA', rotulo: 'Farmácia' },
};

/** [área, ativo, tipo da agenda, quantos]: 36 ativos (14 com agenda aberta), 24 que saíram (todos com agenda
 * encerrada). */
const QUADRO: readonly (readonly [Area, boolean, TipoAgenda, number])[] = [
  ['CLINICO', true, 'ABERTA', 2],
  ['FAMILIA', true, 'ABERTA', 1],
  ['PEDIATRIA', true, 'ABERTA', 1],
  ['GINECOLOGIA', true, 'ABERTA', 2],
  ['PSICOLOGIA', true, 'ABERTA', 2],
  ['NUTRICAO', true, 'ABERTA', 1],
  ['FISIOTERAPIA', true, 'ABERTA', 2],
  ['ODONTOLOGIA', true, 'ABERTA', 2],
  ['FONOAUDIOLOGIA', true, 'ABERTA', 1],
  ['CLINICO', true, 'ENCERRADA', 1],
  ['FAMILIA', true, 'ENCERRADA', 1],
  ['PSICOLOGIA', true, 'ENCERRADA', 1],
  ['NUTRICAO', true, 'ENCERRADA', 1],
  ['FISIOTERAPIA', true, 'ENCERRADA', 1],
  ['ODONTOLOGIA', true, 'ENCERRADA', 1],
  ['FONOAUDIOLOGIA', true, 'ENCERRADA', 1],
  ['ENFERMAGEM', true, 'ENCERRADA', 1],
  ['CLINICO', true, 'NENHUMA', 1],
  ['FAMILIA', true, 'NENHUMA', 1],
  ['PEDIATRIA', true, 'NENHUMA', 1],
  ['PSICOLOGIA', true, 'NENHUMA', 1],
  ['NUTRICAO', true, 'NENHUMA', 1],
  ['FISIOTERAPIA', true, 'NENHUMA', 1],
  ['ENFERMAGEM', true, 'NENHUMA', 4],
  ['SERVICO_SOCIAL', true, 'NENHUMA', 2],
  ['FARMACIA', true, 'NENHUMA', 2],
  ['CLINICO', false, 'ENCERRADA', 2],
  ['FAMILIA', false, 'ENCERRADA', 1],
  ['PEDIATRIA', false, 'ENCERRADA', 1],
  ['GINECOLOGIA', false, 'ENCERRADA', 1],
  ['ENFERMAGEM', false, 'ENCERRADA', 3],
  ['PSICOLOGIA', false, 'ENCERRADA', 4],
  ['NUTRICAO', false, 'ENCERRADA', 3],
  ['FISIOTERAPIA', false, 'ENCERRADA', 4],
  ['ODONTOLOGIA', false, 'ENCERRADA', 3],
  ['FONOAUDIOLOGIA', false, 'ENCERRADA', 2],
];

interface Profissional {
  cpf: string;
  nome: string;
  area: Area;
  cbo: string;
  role: string;
  ativo: boolean;
  tipoAgenda: TipoAgenda;
  /** Período em que atendeu (o fim só de quem saiu). */
  desde: string;
  ate: string | null;
}

// ─── Agendas ──────────────────────────────────────────────────────────────────

interface Turno {
  dia: number;
  inicio: string;
  fim: string;
  modo: 'HORA' | 'FICHA';
  duracao: number | null;
  fichas: number | null;
  vagasPorHorario: number;
  vagas: number;
  primeira: number;
  retorno: number;
}
interface Versao {
  de: string;
  /** O fim escrito no arquivo (só na última versão da agenda encerrada). */
  ateArquivo: string | null;
  /** Até quando vale (véspera da próxima, o fim da agenda ou null). */
  ate: string | null;
  turnos: Turno[];
}
interface Agenda {
  codigo: string;
  prof: Profissional;
  area: Area;
  nome: string;
  ativa: boolean;
  versoes: Versao[];
  /** Pessoas que já passaram pela agenda (para os retornos). */
  painel: number[];
}

// ─── Pessoas ──────────────────────────────────────────────────────────────────

interface Pessoa {
  codigo: string;
  nome: string;
  sexo: 'M' | 'F';
  nascimento: string;
  obito: string | null;
  linha: (string | number | null)[];
}

const COLUNAS_PESSOAS = [
  'codigo_legado',
  'nome',
  'nome_social',
  'data_nascimento',
  'sexo',
  'cpf',
  'cns',
  'nome_mae',
  'nome_pai',
  'raca_cor',
  'etnia',
  'nacionalidade',
  'telefone_celular',
  'telefone_fixo',
  'telefone_recado',
  'contato_recado',
  'email',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'municipio',
  'uf',
  'codigo_ibge_municipio',
  'ponto_referencia',
  'rg',
  'rg_orgao_emissor',
  'rg_uf',
  'nis',
  'situacao',
  'motivo_inativacao',
  'data_obito',
  'responsavel_nome',
  'responsavel_cpf',
  'responsavel_vinculo',
] as const;
const COLUNAS_AGENDAS = [
  'codigo_agenda',
  'unidade',
  'unidade_cnes',
  'cpf_profissional',
  'codigo_profissional',
  'nome_profissional',
  'cbo',
  'nome',
  'situacao',
  'vigencia_de',
  'vigencia_ate',
  'dia_semana',
  'inicio',
  'fim',
  'duracao_min',
  'fichas',
  'vagas_por_horario',
  'cotas',
  'reservas',
] as const;
const COLUNAS_COTAS_DIA = ['codigo_agenda', 'data', 'cotas', 'solicitantes'] as const;
const COLUNAS_AGENDAMENTOS = [
  'codigo_agendamento',
  'codigo_agenda',
  'codigo_paciente',
  'data',
  'hora_inicio',
  'hora_fim',
  'ficha',
  'tipo',
  'situacao',
  'encaixe',
  'observacao',
  'prontuario',
  'solicitante',
  'solicitante_cnes',
  'solicitante_nome',
  'data_digitacao',
  'usuario_cpf',
  'usuario_nome',
  'cancelado_em',
  'motivo_cancelamento',
  'remarcado_de',
] as const;
const COLUNAS_ATENDIMENTOS = [
  'codigo_atendimento',
  'codigo_paciente',
  'inicio',
  'hora_inicio',
  'fim',
  'situacao',
  'tipo',
  'cid',
  'codigo_agendamento',
  'unidade',
  'unidade_cnes',
  'cpf_profissional',
  'nome_profissional',
  'cbo',
] as const;
const COLUNAS_ENCAMINHAMENTOS = [
  'codigo_encaminhamento',
  'data',
  'codigo_paciente',
  'codigo_atendimento',
  'destino',
  'via',
  'prioridade',
  'motivo',
  'cid',
  'unidade',
  'unidade_cnes',
  'cpf_solicitante',
  'nome_solicitante',
  'situacao',
  'data_marcada',
  'data_realizacao',
  'data_contrarreferencia',
  'data_cancelamento',
  'motivo_cancelamento',
] as const;

/** A unidade realizadora (a do ambulatório da instituição criada pelo ensaio): código do legado e CNES fictício. */
export const UNIDADE = { codigo: '1', cnes: '9900017', nome: 'Ambulatório de ensaio' };
/** As unidades básicas que encaminham (entram como unidades externas na importação dos agendamentos). */
const SOLICITANTES = [
  { codigo: 'UBS01', cnes: '9900025', nome: 'UBS Setor Norte (ensaio)' },
  { codigo: 'UBS02', cnes: '9900033', nome: 'UBS Setor Sul (ensaio)' },
  { codigo: 'UBS03', cnes: '9900041', nome: 'UBS Vila Nova (ensaio)' },
  { codigo: 'UBS04', cnes: '9900058', nome: 'UBS Jardim das Flores (ensaio)' },
  { codigo: 'UBS05', cnes: '9900066', nome: 'UBS Setor Industrial (ensaio)' },
];
/** Destinos internos que o ensaio cadastra no catálogo (os externos são os 13 que toda instituição nova já tem). */
export const DESTINOS_INTERNOS = [
  { codigo: 'PSICOLOGIA', nome: 'Psicologia (clínica-escola)', cbo: '251510' },
  { codigo: 'NUTRICAO', nome: 'Nutrição (clínica-escola)', cbo: '223710' },
  { codigo: 'FISIOTERAPIA', nome: 'Fisioterapia (clínica-escola)', cbo: '223605' },
  { codigo: 'FONOAUDIOLOGIA', nome: 'Fonoaudiologia (clínica-escola)', cbo: '223810' },
];
const EXTERNOS = [
  'CARDIOLOGIA',
  'ENDOCRINOLOGIA',
  'NEFROLOGIA',
  'NEUROLOGIA',
  'OFTALMOLOGIA',
  'ORTOPEDIA',
  'OTORRINOLARINGOLOGIA',
  'PSIQUIATRIA',
  'DERMATOLOGIA',
  'GINECOLOGIA',
  'UROLOGIA',
  'GASTROENTEROLOGIA',
  'PNEUMOLOGIA',
];
const INTERNOS_SET = new Set(DESTINOS_INTERNOS.map((d) => d.codigo));

const DESTINOS_POR_AREA: Record<Area, readonly (readonly [string, number])[]> = {
  CLINICO: [
    ['CARDIOLOGIA', 4],
    ['ENDOCRINOLOGIA', 3],
    ['ORTOPEDIA', 4],
    ['OFTALMOLOGIA', 4],
    ['DERMATOLOGIA', 2],
    ['GASTROENTEROLOGIA', 2],
    ['NEUROLOGIA', 2],
    ['UROLOGIA', 1],
    ['NEFROLOGIA', 1],
    ['PNEUMOLOGIA', 1],
    ['NUTRICAO', 2],
    ['FISIOTERAPIA', 2],
    ['PSICOLOGIA', 1],
  ],
  FAMILIA: [
    ['CARDIOLOGIA', 3],
    ['ENDOCRINOLOGIA', 3],
    ['ORTOPEDIA', 3],
    ['OFTALMOLOGIA', 3],
    ['PSIQUIATRIA', 2],
    ['DERMATOLOGIA', 2],
    ['NUTRICAO', 3],
    ['PSICOLOGIA', 2],
    ['FISIOTERAPIA', 2],
  ],
  PEDIATRIA: [
    ['OTORRINOLARINGOLOGIA', 3],
    ['OFTALMOLOGIA', 2],
    ['PNEUMOLOGIA', 2],
    ['FONOAUDIOLOGIA', 3],
    ['NUTRICAO', 2],
    ['PSICOLOGIA', 2],
  ],
  GINECOLOGIA: [
    ['UROLOGIA', 1],
    ['ENDOCRINOLOGIA', 2],
    ['GINECOLOGIA', 2],
    ['NUTRICAO', 2],
    ['PSICOLOGIA', 1],
  ],
  ENFERMAGEM: [
    ['NUTRICAO', 3],
    ['PSICOLOGIA', 2],
    ['OFTALMOLOGIA', 1],
    ['CARDIOLOGIA', 1],
  ],
  PSICOLOGIA: [
    ['PSIQUIATRIA', 4],
    ['NEUROLOGIA', 1],
  ],
  NUTRICAO: [
    ['ENDOCRINOLOGIA', 3],
    ['GASTROENTEROLOGIA', 1],
  ],
  FISIOTERAPIA: [
    ['ORTOPEDIA', 4],
    ['NEUROLOGIA', 1],
  ],
  ODONTOLOGIA: [['OTORRINOLARINGOLOGIA', 1]],
  FONOAUDIOLOGIA: [
    ['OTORRINOLARINGOLOGIA', 3],
    ['NEUROLOGIA', 1],
  ],
  SERVICO_SOCIAL: [['PSICOLOGIA', 1]],
  FARMACIA: [['CARDIOLOGIA', 1]],
};
const CHANCE_ENCAMINHAR: Record<Area, number> = {
  CLINICO: 0.7,
  FAMILIA: 0.65,
  PEDIATRIA: 0.45,
  GINECOLOGIA: 0.5,
  ENFERMAGEM: 0.35,
  PSICOLOGIA: 0.2,
  NUTRICAO: 0.2,
  FISIOTERAPIA: 0.2,
  ODONTOLOGIA: 0.12,
  FONOAUDIOLOGIA: 0.2,
  SERVICO_SOCIAL: 0.25,
  FARMACIA: 0,
};
const CIDS: Record<Area, readonly string[]> = {
  CLINICO: ['I10', 'E119', 'J069', 'M545', 'R51', 'K297', 'E785', 'Z000'],
  FAMILIA: ['I10', 'E119', 'Z000', 'J069', 'F412', 'N390', 'E669'],
  PEDIATRIA: ['Z001', 'J069', 'J459', 'A09', 'L309', 'B86'],
  GINECOLOGIA: ['Z349', 'N390', 'N760', 'Z124', 'N951'],
  ENFERMAGEM: ['Z000', 'I10', 'Z349', 'E119', 'Z001'],
  PSICOLOGIA: ['F412', 'F329', 'F419', 'F432', 'F900'],
  NUTRICAO: ['E669', 'E119', 'E785', 'E440'],
  FISIOTERAPIA: ['M545', 'M255', 'M751', 'M170', 'S934'],
  ODONTOLOGIA: ['K021', 'K020', 'K050', 'K081'],
  FONOAUDIOLOGIA: ['R470', 'F800', 'H919', 'F801'],
  SERVICO_SOCIAL: ['Z590', 'Z630', 'Z609'],
  FARMACIA: ['Z000'],
};
const MOTIVOS_ENCAMINHAMENTO = ['Avaliação especializada', 'Investigação diagnóstica', 'Acompanhamento conjunto', 'Ajuste de conduta', 'Exames complementares e parecer', 'Segunda opinião'];
const MOTIVOS_CANCELAMENTO = ['Paciente desmarcou por telefone', 'Profissional ausente (congresso)', 'Paciente pediu outro horário', 'Duplicidade de marcação', 'Falta de energia na unidade'];
const RECEPCAO = ['Recepção turno manhã', 'Recepção turno tarde', 'Secretaria acadêmica'];

// ─── Calendário da clínica-escola ─────────────────────────────────────────────

/** O dia está fechado no legado: feriado nacional, férias (janeiro, a primeira quinzena de julho, o fim de dezembro)
 * e a pandemia. */
function fechado(d: string): boolean {
  if (feriadoNacional(d)) return true;
  const m = d.slice(5, 7);
  const dia = Number(d.slice(8, 10));
  if (m === '01') return true;
  if (m === '07' && dia <= 15) return true;
  if (m === '12' && dia >= 20) return true;
  if (d >= '2020-03-17' && d <= '2020-08-31') return true;
  return false;
}
/** A procura do dia (fração das vagas marcada). */
function procura(d: string): number {
  if (d >= '2020-09-01' && d <= '2020-12-31') return 0.5;
  const m = d.slice(5, 7);
  if (m === '02') return 0.75;
  if (m === '07') return 0.65;
  if (m === '12') return 0.75;
  return 0.92;
}

// ─── Geração ──────────────────────────────────────────────────────────────────

interface Config {
  hoje: string;
  anos: number;
  pessoas: number;
  semente: number;
  /** Prefixos dos códigos (o conjunto de problemas usa outros). */
  prefixoAgenda: string;
  baseCpfPessoa: number;
  baseCpfProf: number;
  baseCns: number;
  quadro: readonly (readonly [Area, boolean, TipoAgenda, number])[];
  /** Encaminhamentos sem atendimento de origem (o legado registra alguns direto). */
  semOrigem: number;
  /** Dias à frente com agendamentos. */
  diasFuturos: number;
}

interface Agendamento {
  codigo: string;
  agenda: Agenda;
  pessoa: number;
  data: string;
  hora: string;
  horaFim: string | null;
  ficha: number | null;
  tipo: 'Primeira consulta' | 'Retorno';
  situacao: 'Agendado' | 'Confirmado' | 'Atendido' | 'Faltou' | 'Cancelado' | 'Remarcado';
  encaixe: boolean;
  solicitante: (typeof SOLICITANTES)[number] | null;
  digitacao: string;
  usuario: string;
  canceladoEm: string | null;
  motivoCancelamento: string | null;
  remarcadoDe: Agendamento | null;
  observacao: string | null;
}
interface Atendimento {
  codigo: string;
  pessoa: number;
  inicio: string;
  fim: string;
  situacao: 'Atendido' | 'Evadiu' | 'Cancelado';
  tipo: string;
  cid: string;
  agendamento: Agendamento | null;
  prof: Profissional;
  area: Area;
}
interface Encaminhamento {
  codigo: string;
  data: string;
  pessoa: number;
  atendimento: Atendimento | null;
  destino: string;
  prioridade: string;
  motivo: string;
  cid: string;
  prof: Profissional | null;
  situacao: string;
  marcada: string | null;
  realizacao: string | null;
  contrarreferencia: string | null;
  cancelamento: string | null;
  motivoCancelamento: string | null;
}

interface Conjunto {
  profissionais: Profissional[];
  pessoas: Pessoa[];
  agendas: Agenda[];
  cotasDia: { agenda: Agenda; data: string; cotas: number }[];
  agendamentos: Agendamento[];
  atendimentos: Atendimento[];
  encaminhamentos: Encaminhamento[];
  /** Os agendamentos de hoje em diante (para o delta). */
  futuros: Agendamento[];
  /** Ocupação dos dias de hoje em diante: agenda|data → horários ocupados e tipos. */
  ocupacao: Map<string, { slots: Map<number, number>; primeira: number; retorno: number; pessoas: Set<number> }>;
  meiaNoite: { entidade: string; codigo: string; local: string }[];
}

function gerarConjunto(c: Config): Conjunto {
  const s = new Sorteio(c.semente);
  const inicioPeriodo = `${Number(c.hoje.slice(0, 4)) - c.anos + 1}-01-01`;
  const fimFuturo = somarDias(c.hoje, c.diasFuturos);
  const semestres: string[] = [];
  for (let a = Number(inicioPeriodo.slice(0, 4)); a <= Number(c.hoje.slice(0, 4)); a++) semestres.push(`${a}-02-01`, `${a}-08-01`);
  const semestresAteHoje = semestres.filter((x) => x <= c.hoje);

  // Profissionais.
  const profissionais: Profissional[] = [];
  let np = 0;
  for (const [area, ativo, tipoAgenda, n] of c.quadro) {
    for (let i = 0; i < n; i++) {
      const sexo = s.chance(0.6) ? 'F' : 'M';
      const cpf = completeCpf(String(c.baseCpfProf + np++));
      let desde: string;
      let ate: string | null = null;
      if (tipoAgenda === 'ABERTA') desde = semestresAteHoje[Math.floor(s.n() ** 1.6 * semestresAteHoje.length)]!;
      else desde = semestresAteHoje[Math.floor(s.n() * Math.max(1, semestresAteHoje.length * 0.55))]!;
      if (!ativo) {
        // Saiu entre um ano depois de começar e um mês antes de hoje.
        const min = somarDias(desde, 365);
        const max = somarDias(c.hoje, -30);
        ate = min >= max ? max : somarDias(min, s.int(0, Math.round((Date.parse(max) - Date.parse(min)) / 86_400_000)));
      }
      profissionais.push({ cpf, nome: nome(s, sexo), area, cbo: AREAS[area].cbo, role: AREAS[area].role, ativo, tipoAgenda, desde, ate });
    }
  }

  // Pessoas.
  const pessoas: Pessoa[] = [];
  const idadeSorteada = () =>
    s.peso<[number, number]>([
      [[0, 12], 18],
      [[13, 17], 7],
      [[18, 39], 30],
      [[40, 59], 27],
      [[60, 95], 18],
    ]);
  for (let i = 0; i < c.pessoas; i++) {
    const sexo: 'M' | 'F' = s.chance(0.55) ? 'F' : 'M';
    const [a, b] = idadeSorteada();
    const idade = s.int(a, b);
    const nascimento = somarDias(c.hoje, -(idade * 365 + s.int(0, 364)));
    const menor = idade < 18;
    const codigo = String(100001 + i);
    const n = nome(s, sexo);
    const cpf = s.chance(menor ? 0.5 : 0.92) ? completeCpf(String(c.baseCpfPessoa + i)) : '';
    const cns = s.chance(0.75) ? cnsFromBase(String(c.baseCns + i)) : '';
    const sobrenomes = n.split(' ').slice(-2).join(' ');
    const mae = s.chance(0.96) ? `${s.item(FEMININOS)} ${s.item(SOBRENOMES)} ${sobrenomes.split(' ')[0]}` : '';
    const pai = s.chance(0.5) ? `${s.item(MASCULINOS)} ${sobrenomes}` : '';
    const raca = s.peso([
      ['Parda', 55],
      ['Branca', 25],
      ['Preta', 12],
      ['Amarela', 2],
      ['Sem informação', 6],
    ] as const);
    const gurupi = s.chance(0.85);
    const obito = !menor && idade > 50 && s.chance(0.02) ? somarDias(c.hoje, -s.int(30, 365 * (c.anos - 1))) : null;
    const inativo = !obito && s.chance(0.02);
    // Telefones fictícios (veja o topo). Cada trecho é um sorteio, como antes: o resto dos arquivos não muda.
    const cel = s.chance(0.85) ? `(63) 90${s.int(100, 999)}-${s.int(1000, 9999)}` : '';
    const resp = menor && s.chance(0.35) && mae ? { nome: mae, cpf: s.chance(0.6) ? completeCpf(String(c.baseCpfPessoa + 500_000 + i)) : '', vinculo: 'Mãe' } : null;
    const primeiro = n.split(' ')[0]!;
    const linha = [
      codigo,
      n,
      '',
      br(nascimento),
      sexo,
      cpf ? (s.chance(0.5) ? mascaraCpf(cpf) : cpf) : '',
      cns,
      mae,
      pai,
      raca,
      '',
      'Brasileira',
      cel,
      s.chance(0.1) ? `(63) 90${s.int(10, 99)}-${s.int(1000, 9999)}` : '',
      '',
      '',
      s.chance(0.15) ? `${primeiro.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()}.${s.int(10, 999)}@exemplo.invalid` : '',
      `774${s.int(0, 9)}${s.int(0, 9)}-${s.int(100, 999)}`,
      `Rua ${s.int(1, 60)}`,
      String(s.int(1, 2500)),
      s.chance(0.2) ? `Qd. ${s.int(1, 90)} Lt. ${s.int(1, 30)}` : '',
      s.item(BAIRROS),
      gurupi ? 'Gurupi' : s.item(OUTROS_MUNICIPIOS),
      'TO',
      gurupi ? IBGE_GURUPI : '',
      '',
      '',
      '',
      '',
      '',
      inativo ? 'Inativo' : 'Ativo',
      inativo ? 'Mudou de município' : '',
      obito ? br(obito) : '',
      resp?.nome ?? '',
      resp?.cpf ?? '',
      resp?.vinculo ?? '',
    ];
    pessoas.push({ codigo, nome: n, sexo, nascimento, obito, linha });
  }

  // Filas para a primeira consulta: a geral, a das crianças (pediatria) e a das mulheres (ginecologia).
  const fila = s.embaralhar([...pessoas.keys()]);
  let ponteiro = 0;
  const idadeEm = (p: Pessoa, d: string) => (Date.parse(d) - Date.parse(p.nascimento)) / (365.25 * 86_400_000);
  const serve = (p: Pessoa, d: string, area: Area) => {
    if (p.nascimento > d || (p.obito && p.obito <= d)) return false;
    const idade = idadeEm(p, d);
    if (area === 'PEDIATRIA') return idade < 13;
    if (area === 'GINECOLOGIA') return p.sexo === 'F' && idade >= 13 && idade <= 65;
    return area === 'FONOAUDIOLOGIA' || area === 'ODONTOLOGIA' || area === 'PSICOLOGIA' ? true : idade >= 13;
  };
  const novaPessoa = (d: string, area: Area, evitar?: Set<number>): number => {
    for (let k = 0; k < fila.length; k++) {
      const i = fila[ponteiro]!;
      ponteiro = (ponteiro + 1) % fila.length;
      if (serve(pessoas[i]!, d, area) && !evitar?.has(i)) return i;
    }
    throw new Error('Nenhuma pessoa serve');
  };

  // Agendas: uma por profissional com agenda; três médicos têm uma segunda (pré-natal, puericultura, hiperdia).
  const agendas: Agenda[] = [];
  let na = 0;
  const grade = (area: Area, anterior?: Turno[]): Turno[] => {
    const modo: 'HORA' | 'FICHA' = area === 'ODONTOLOGIA' ? 'FICHA' : 'HORA';
    const duracao = modo === 'FICHA' ? null : area === 'PSICOLOGIA' ? 60 : area === 'NUTRICAO' || area === 'FONOAUDIOLOGIA' || area === 'FISIOTERAPIA' ? 40 : s.chance(0.2) ? 20 : 30;
    const vph = area === 'FISIOTERAPIA' ? 2 : 1;
    const nTurnos = s.chance(0.12) ? 2 : 1;
    for (;;) {
      const dias = s.embaralhar([1, 2, 3, 4, 5]).slice(0, nTurnos).sort();
      const turnos = dias.map((dia): Turno => {
        const manha = s.chance(0.55);
        const inicio = modo === 'FICHA' ? (manha ? '07:00' : '13:00') : manha ? '07:30' : '13:30';
        const fim = hhmm(minutos(inicio) + 240);
        const vagas = modo === 'FICHA' ? 8 : (240 / duracao!) * vph;
        const primeira = Math.round(vagas * 0.35);
        return { dia, inicio, fim, modo, duracao, fichas: modo === 'FICHA' ? 8 : null, vagasPorHorario: vph, vagas, primeira, retorno: vagas - primeira };
      });
      if (!anterior || JSON.stringify(turnos.map((t) => [t.dia, t.inicio])) !== JSON.stringify(anterior.map((t) => [t.dia, t.inicio]))) return turnos;
    }
  };
  const criarAgenda = (prof: Profissional, nomeAgenda: string, de: string, ate: string | null) => {
    const inicio = de < inicioPeriodo ? `${inicioPeriodo.slice(0, 4)}-02-01` : de;
    const starts = [inicio, ...semestres.filter((x) => x > inicio && (!ate || x < ate) && x <= c.hoje && s.chance(0.3))];
    const versoes: Versao[] = [];
    let anterior: Turno[] | undefined;
    starts.forEach((d, i) => {
      const turnos = grade(prof.area, anterior);
      anterior = turnos;
      const ultima = i === starts.length - 1;
      versoes.push({ de: d, ateArquivo: ultima ? ate : null, ate: ultima ? ate : somarDias(starts[i + 1]!, -1), turnos });
    });
    agendas.push({ codigo: `${c.prefixoAgenda}${String(++na).padStart(3, '0')}`, prof, area: prof.area, nome: nomeAgenda, ativa: !ate, versoes, painel: [] });
  };
  for (const p of profissionais) {
    if (p.tipoAgenda === 'NENHUMA') continue;
    let ate = p.ate;
    if (p.tipoAgenda === 'ENCERRADA' && p.ativo) {
      const min = somarDias(p.desde < inicioPeriodo ? `${inicioPeriodo.slice(0, 4)}-02-01` : p.desde, 365);
      const max = somarDias(c.hoje, -45);
      ate = min >= max ? max : somarDias(min, s.int(0, Math.round((Date.parse(max) - Date.parse(min)) / 86_400_000)));
    }
    criarAgenda(p, `${AREAS[p.area].rotulo} - ${p.nome.split(' ')[0]}`, p.desde, ate);
  }
  for (const area of ['GINECOLOGIA', 'PEDIATRIA', 'FAMILIA'] as const) {
    const p = profissionais.find((x) => x.area === area && x.tipoAgenda === 'ABERTA');
    if (!p) continue;
    const de = semestresAteHoje[Math.min(semestresAteHoje.length - 1, Math.max(semestresAteHoje.indexOf(p.desde) + 1, 0))]!;
    criarAgenda(p, `${area === 'GINECOLOGIA' ? 'Pré-natal' : area === 'PEDIATRIA' ? 'Puericultura' : 'Hiperdia'} - ${p.nome.split(' ')[0]}`, de, null);
  }

  // Agendamentos, dia a dia de cada agenda (o passado e os próximos dias).
  const agendamentos: Agendamento[] = [];
  const futuros: Agendamento[] = [];
  const cotasDia: Conjunto['cotasDia'] = [];
  const ocupacao: Conjunto['ocupacao'] = new Map();
  const digitacao = (d: string, futuro: boolean) => {
    const dias = s.int(1, 30);
    let dd = somarDias(d, -dias);
    if (futuro && dd > c.hoje) dd = c.hoje;
    if (futuro && dd < somarDias(c.hoje, -30)) dd = somarDias(c.hoje, -s.int(0, 30));
    return `${br(dd)} ${hhmm(s.int(7 * 60, 17 * 60 + 59))}`;
  };
  for (const ag of agendas) {
    for (const v of ag.versoes) {
      const ateV = v.ate && v.ate < fimFuturo ? v.ate : fimFuturo;
      for (let d = v.de; d <= ateV; d = somarDias(d, 1)) {
        const turnos = v.turnos.filter((t) => t.dia === diaDaSemana(d));
        if (!turnos.length) continue;
        const passado = d < c.hoje;
        for (const t of turnos) {
          if (fechado(d)) {
            if (passado) cotasDia.push({ agenda: ag, data: d, cotas: 0 });
            continue;
          }
          let cotas = t.vagas;
          if (passado && s.chance(0.05)) cotas = Math.max(1, t.vagas - s.int(1, 3));
          if (passado) cotasDia.push({ agenda: ag, data: d, cotas });
          const nSlots = t.modo === 'FICHA' ? t.fichas! : 240 / t.duracao!;
          const chave = `${ag.codigo}|${d}`;
          const occ = { slots: new Map<number, number>(), primeira: 0, retorno: 0, pessoas: new Set<number>() };
          if (!passado) ocupacao.set(chave, occ);
          const marcar = (pessoa: number, tipo: Agendamento['tipo'], remarcadoDe: Agendamento | null, encaixe = false): Agendamento | null => {
            // O horário: o primeiro com posição livre (hora marcada) ou a próxima ficha.
            let slot = -1;
            if (encaixe) slot = s.int(0, nSlots - 1);
            else
              for (let k = 0; k < nSlots; k++) {
                if ((occ.slots.get(k) ?? 0) < t.vagasPorHorario) {
                  slot = k;
                  break;
                }
              }
            if (slot < 0) return null;
            if (!encaixe) occ.slots.set(slot, (occ.slots.get(slot) ?? 0) + 1);
            occ.pessoas.add(pessoa);
            if (tipo === 'Primeira consulta') occ.primeira++;
            else occ.retorno++;
            const hora = t.modo === 'FICHA' ? t.inicio : hhmm(minutos(t.inicio) + slot * t.duracao!);
            const a: Agendamento = {
              codigo: '',
              agenda: ag,
              pessoa,
              data: d,
              hora,
              horaFim: t.modo === 'FICHA' ? null : hhmm(minutos(hora) + t.duracao!),
              ficha: t.modo === 'FICHA' ? (encaixe ? t.fichas! + 1 : slot + 1) : null,
              tipo,
              situacao: 'Agendado',
              encaixe,
              solicitante: s.chance(0.3) ? s.item(SOLICITANTES) : null,
              digitacao: digitacao(d, !passado),
              usuario: s.item(RECEPCAO),
              canceladoEm: null,
              motivoCancelamento: null,
              remarcadoDe,
              observacao: s.chance(0.05) ? s.item(['Paciente com mobilidade reduzida', 'Trazer exames anteriores', 'Acompanhado da mãe', 'Retorno com resultado de exame']) : null,
            };
            agendamentos.push(a);
            if (!passado) futuros.push(a);
            return a;
          };
          const alvo = passado ? Math.min(cotas, Math.round(cotas * procura(d) * (0.85 + s.n() * 0.25))) : Math.round(t.vagas * Math.max(0.3, 0.95 - (Date.parse(d) - Date.parse(c.hoje)) / (86_400_000 * 150)));
          const livres = () => [...Array(nSlots).keys()].reduce((n, k) => n + t.vagasPorHorario - (occ.slots.get(k) ?? 0), 0);
          while (livres() > 0 && t.vagas - livres() < alvo) {
            const retorno = ag.painel.length > 5 && s.chance(0.55);
            let pessoa = -1;
            if (retorno) {
              for (let tent = 0; tent < 8; tent++) {
                const cand = ag.painel[ag.painel.length - 1 - Math.floor(s.n() ** 2 * Math.min(ag.painel.length, 400))]!;
                if (serve(pessoas[cand]!, d, ag.area) && !occ.pessoas.has(cand)) {
                  pessoa = cand;
                  break;
                }
              }
            }
            let tipo: Agendamento['tipo'] = pessoa >= 0 ? 'Retorno' : 'Primeira consulta';
            if (pessoa < 0) pessoa = novaPessoa(d, ag.area, occ.pessoas);
            // De hoje em diante a cota do tipo vale (a importação confere): troca o tipo se a cota acabou.
            if (!passado) {
              if (tipo === 'Primeira consulta' && occ.primeira >= t.primeira) tipo = 'Retorno';
              if (tipo === 'Retorno' && occ.retorno >= t.retorno) tipo = 'Primeira consulta';
              if ((tipo === 'Primeira consulta' && occ.primeira >= t.primeira) || (tipo === 'Retorno' && occ.retorno >= t.retorno)) break;
            }
            const a = marcar(pessoa, tipo, null);
            if (!a) break;
            if (!ag.painel.includes(pessoa)) ag.painel.push(pessoa);
          }
          // Encaixe: só no passado (de hoje em diante o limite de encaixes da agenda vale).
          if (passado && s.chance(0.12)) {
            const pessoa = novaPessoa(d, ag.area, occ.pessoas);
            const a = marcar(pessoa, 'Retorno', null, true);
            if (a) ag.painel.push(pessoa);
          }
        }
      }
    }
    // Situações: no passado, o que aconteceu; de hoje em diante, agendado ou confirmado.
    const daAgenda = agendamentos.filter((a) => a.agenda === ag);
    for (const a of daAgenda) {
      if (a.data >= c.hoje) {
        a.situacao = a.data <= somarDias(c.hoje, 7) && s.chance(0.25) ? 'Confirmado' : 'Agendado';
        continue;
      }
      a.situacao = s.peso([
        ['Atendido', 70],
        ['Agendado', 11],
        ['Faltou', 3],
        ['Cancelado', 11],
        ['Remarcado', 5],
      ] as const);
      if (a.encaixe && a.situacao === 'Remarcado') a.situacao = 'Atendido';
      if (a.situacao === 'Cancelado') {
        const dc = somarDias(a.data, -s.int(0, 5));
        a.canceladoEm = `${br(dc)} ${hhmm(s.int(7 * 60, 18 * 60))}`;
        a.motivoCancelamento = s.item(MOTIVOS_CANCELAMENTO);
      }
    }
    // Remarcados: a nova marcação, com o código de origem, num dia seguinte da mesma agenda (senão, vira cancelado).
    for (const a of daAgenda.filter((x) => x.situacao === 'Remarcado')) {
      const destinoDia = (() => {
        for (const v of ag.versoes)
          for (let d = somarDias(a.data, s.int(7, 21)), k = 0; k < 60; d = somarDias(d, 1), k++) {
            if ((v.ate && d > v.ate) || d < v.de || d > fimFuturo) continue;
            if (!v.turnos.some((t) => t.dia === diaDaSemana(d)) || fechado(d)) continue;
            return { d, t: v.turnos.find((t) => t.dia === diaDaSemana(d))! };
          }
        return null;
      })();
      if (!destinoDia || !serve(pessoas[a.pessoa]!, destinoDia.d, ag.area)) {
        a.situacao = 'Cancelado';
        a.canceladoEm = `${br(somarDias(a.data, -1))} ${hhmm(s.int(7 * 60, 18 * 60))}`;
        a.motivoCancelamento = s.item(MOTIVOS_CANCELAMENTO);
        continue;
      }
      const { d, t } = destinoDia;
      const futuro = d >= c.hoje;
      const chave = `${ag.codigo}|${d}`;
      const occ = futuro ? ocupacao.get(chave) : undefined;
      if (futuro && (!occ || occ.pessoas.has(a.pessoa) || occ.retorno >= t.retorno)) {
        a.situacao = 'Cancelado';
        a.canceladoEm = `${br(somarDias(a.data, -1))} ${hhmm(s.int(7 * 60, 18 * 60))}`;
        a.motivoCancelamento = 'Paciente pediu outro horário';
        continue;
      }
      const nSlots = t.modo === 'FICHA' ? t.fichas! : 240 / t.duracao!;
      let slot = s.int(0, nSlots - 1);
      if (occ) {
        slot = -1;
        for (let k = 0; k < nSlots; k++)
          if ((occ.slots.get(k) ?? 0) < t.vagasPorHorario) {
            slot = k;
            break;
          }
        if (slot < 0) {
          a.situacao = 'Cancelado';
          a.canceladoEm = `${br(somarDias(a.data, -1))} ${hhmm(s.int(7 * 60, 18 * 60))}`;
          a.motivoCancelamento = 'Paciente pediu outro horário';
          continue;
        }
        occ.slots.set(slot, (occ.slots.get(slot) ?? 0) + 1);
        occ.pessoas.add(a.pessoa);
        occ.retorno++;
      }
      const hora = t.modo === 'FICHA' ? t.inicio : hhmm(minutos(t.inicio) + slot * t.duracao!);
      const novo: Agendamento = {
        ...a,
        codigo: '',
        data: d,
        hora,
        horaFim: t.modo === 'FICHA' ? null : hhmm(minutos(hora) + t.duracao!),
        ficha: t.modo === 'FICHA' ? (occ ? slot + 1 : t.fichas! + 1) : null,
        tipo: 'Retorno',
        encaixe: !occ && t.modo === 'FICHA',
        situacao: futuro
          ? 'Agendado'
          : s.peso([
              ['Atendido', 80],
              ['Agendado', 10],
              ['Cancelado', 10],
            ] as const),
        digitacao: `${br(a.data)} ${hhmm(s.int(7 * 60, 17 * 60))}`,
        canceladoEm: null,
        motivoCancelamento: null,
        remarcadoDe: a,
        observacao: 'Remarcado no sistema anterior',
      };
      if (novo.situacao === 'Cancelado') {
        novo.canceladoEm = `${br(somarDias(d, -1))} ${hhmm(s.int(7 * 60, 18 * 60))}`;
        novo.motivoCancelamento = s.item(MOTIVOS_CANCELAMENTO);
      }
      agendamentos.push(novo);
      if (futuro) futuros.push(novo);
    }
  }
  // Os códigos na ordem da data (como a sequência do legado).
  agendamentos.sort((a, b) => (a.data + a.hora + a.agenda.codigo).localeCompare(b.data + b.hora + b.agenda.codigo));
  agendamentos.forEach((a, i) => (a.codigo = String(2_000_001 + i)));

  // Atendimentos: dos agendamentos atendidos e alguns sem agendamento (acolhimento, serviço social).
  const atendimentos: Atendimento[] = [];
  for (const a of agendamentos) {
    if (a.situacao !== 'Atendido' || a.data >= c.hoje) continue;
    const ini = a.ficha !== null ? minutos(a.hora) + (a.ficha - 1) * 25 + s.int(0, 10) : minutos(a.hora) + s.int(0, 20);
    const fim = ini + s.int(15, 45);
    atendimentos.push({
      codigo: '',
      pessoa: a.pessoa,
      inicio: `${a.data} ${hhmm(Math.min(ini, 23 * 60))}`,
      fim: `${a.data} ${hhmm(Math.min(fim, 23 * 60 + 50))}`,
      situacao: s.peso([
        ['Atendido', 988],
        ['Evadiu', 9],
        ['Cancelado', 3],
      ] as const),
      tipo: a.agenda.area === 'ODONTOLOGIA' ? 'Odontologia' : s.chance(0.5) ? 'Consulta' : '',
      cid: s.chance(0.65) ? s.item(CIDS[a.agenda.area]) : '',
      agendamento: a,
      prof: a.agenda.prof,
      area: a.agenda.area,
    });
  }
  const semAgenda = profissionais.filter((p) => p.tipoAgenda === 'NENHUMA' && p.area !== 'FARMACIA');
  for (let d = inicioPeriodo; d < c.hoje; d = somarDias(d, 1)) {
    if (fechado(d) || diaDaSemana(d) === 0 || diaDaSemana(d) === 6) continue;
    const n = s.peso([
      [0, 25],
      [1, 35],
      [2, 25],
      [3, 15],
    ] as const);
    for (let k = 0; k < n; k++) {
      const prof = s.item(semAgenda);
      if (prof.desde > d || (prof.ate && prof.ate < d)) continue;
      const pessoa = novaPessoa(d, prof.area === 'ENFERMAGEM' ? 'ENFERMAGEM' : 'SERVICO_SOCIAL');
      const ini = s.int(7 * 60, 17 * 60);
      atendimentos.push({
        codigo: '',
        pessoa,
        inicio: `${d} ${hhmm(ini)}`,
        fim: `${d} ${hhmm(ini + s.int(10, 40))}`,
        situacao: 'Atendido',
        tipo: '',
        cid: s.chance(0.5) ? s.item(CIDS[prof.area]) : '',
        agendamento: null,
        prof,
        area: prof.area,
      });
    }
  }
  // As linhas perto da meia-noite (sem agendamento), para conferir o dia no fuso America/Araguaina; duas no horário de
  // verão de 2012/2013, quando o fuso era UTC-2.
  const meiaNoite: Conjunto['meiaNoite'] = [];
  const profMeiaNoite = semAgenda.find((p) => p.area === 'ENFERMAGEM') ?? profissionais[0]!;
  const ano = Number(c.hoje.slice(0, 4)) - 1;
  let bissexto = ano;
  while (bissexto % 4) bissexto--;
  const instantes = [
    [`${ano - 2}-12-31 23:50`, `${ano - 1}-01-01 00:10`],
    [`${ano - 1}-01-01 00:05`, `${ano - 1}-01-01 00:25`],
    [`${ano}-06-30 23:59`, `${ano}-07-01 00:20`],
    [`${ano}-07-01 00:00`, `${ano}-07-01 00:15`],
    [`${bissexto}-02-28 23:58`, `${bissexto}-02-29 00:20`],
    [`${bissexto}-02-29 00:02`, `${bissexto}-02-29 00:30`],
    ['2012-12-31 23:40', '2013-01-01 00:05'],
    ['2013-01-01 00:10', '2013-01-01 00:40'],
  ];
  instantes.forEach(([ini, fim], k) => {
    const pessoa = novaPessoa(ini!.slice(0, 10), 'ENFERMAGEM');
    atendimentos.push({ codigo: `ATMN${k + 1}`, pessoa, inicio: ini!, fim: fim!, situacao: 'Atendido', tipo: '', cid: 'Z000', agendamento: null, prof: profMeiaNoite, area: 'ENFERMAGEM' });
    meiaNoite.push({ entidade: 'ATENDIMENTOS', codigo: `ATMN${k + 1}`, local: ini! });
  });
  atendimentos.sort((a, b) => a.inicio.localeCompare(b.inicio));
  let nat = 0;
  for (const a of atendimentos) if (!a.codigo) a.codigo = String(3_000_001 + nat++);

  // Encaminhamentos: dos atendimentos realizados (o destino pela área de quem atendeu) e alguns sem atendimento.
  const encaminhamentos: Encaminhamento[] = [];
  const situacaoDoEncaminhamento = (e: Encaminhamento) => {
    const dias = (Date.parse(c.hoje) - Date.parse(e.data.slice(0, 10))) / 86_400_000;
    const interno = INTERNOS_SET.has(e.destino);
    const sit =
      dias > 180
        ? s.peso([
            ['Realizado', 45],
            ['Contrarreferência', interno ? 0 : 15],
            ['Cancelado', 10],
            ['Agendado', 5],
            ['Pendente', 25],
          ] as const)
        : s.peso([
            ['Pendente', 60],
            ['Agendado', 25],
            ['Realizado', 10],
            ['Cancelado', 5],
          ] as const);
    const d0 = e.data.slice(0, 10);
    if (sit === 'Cancelado') {
      const dc = somarDias(d0, s.int(1, 60));
      e.cancelamento = dc > c.hoje ? c.hoje : dc;
      e.motivoCancelamento = s.item(['Paciente desistiu', 'Resolvido na atenção básica', 'Paciente mudou de município']);
    }
    if (sit === 'Agendado' || sit === 'Realizado' || sit === 'Contrarreferência') e.marcada = somarDias(d0, s.int(7, 90));
    if ((sit === 'Realizado' || sit === 'Contrarreferência') && e.marcada! <= c.hoje) e.realizacao = e.marcada;
    if (sit === 'Contrarreferência' && e.realizacao) {
      const dc = somarDias(e.realizacao, s.int(1, 30));
      if (dc <= c.hoje) e.contrarreferencia = dc;
    }
    // A situação acompanha as datas (a realização que cairia no futuro fica agendada).
    e.situacao = sit === 'Contrarreferência' && !e.contrarreferencia ? (e.realizacao ? 'Realizado' : 'Agendado') : sit === 'Realizado' && !e.realizacao ? 'Agendado' : sit;
  };
  for (const a of atendimentos) {
    if (a.situacao !== 'Atendido' || !s.chance(CHANCE_ENCAMINHAR[a.area])) continue;
    const e: Encaminhamento = {
      codigo: '',
      data: a.codigo.startsWith('ATMN') ? a.inicio : `${a.inicio.slice(0, 10)} ${hhmm(Math.min(minutos(a.inicio.slice(11)) + 5, 23 * 60 + 59))}`,
      pessoa: a.pessoa,
      atendimento: a,
      destino: s.peso(DESTINOS_POR_AREA[a.area]),
      prioridade: s.peso([
        ['Azul', 70],
        ['Verde', 20],
        ['Amarelo', 8],
        ['Vermelho', 2],
      ] as const),
      motivo: s.item(MOTIVOS_ENCAMINHAMENTO),
      cid: a.cid,
      prof: a.prof,
      situacao: '',
      marcada: null,
      realizacao: null,
      contrarreferencia: null,
      cancelamento: null,
      motivoCancelamento: null,
    };
    situacaoDoEncaminhamento(e);
    encaminhamentos.push(e);
    if (a.codigo.startsWith('ATMN')) {
      e.codigo = `ENMN${a.codigo.slice(4)}`;
      meiaNoite.push({ entidade: 'ENCAMINHAMENTOS', codigo: e.codigo, local: e.data });
    }
  }
  for (const a of atendimentos.filter((x) => x.codigo.startsWith('ATMN'))) {
    if (encaminhamentos.some((e) => e.atendimento === a)) continue;
    const e: Encaminhamento = {
      codigo: `ENMN${a.codigo.slice(4)}`,
      data: a.inicio,
      pessoa: a.pessoa,
      atendimento: a,
      destino: 'NUTRICAO',
      prioridade: 'Azul',
      motivo: 'Avaliação especializada',
      cid: 'Z000',
      prof: a.prof,
      situacao: '',
      marcada: null,
      realizacao: null,
      contrarreferencia: null,
      cancelamento: null,
      motivoCancelamento: null,
    };
    situacaoDoEncaminhamento(e);
    encaminhamentos.push(e);
    meiaNoite.push({ entidade: 'ENCAMINHAMENTOS', codigo: e.codigo, local: e.data });
  }
  for (let k = 0; k < c.semOrigem; k++) {
    const d = somarDias(inicioPeriodo, s.int(31, Math.round((Date.parse(c.hoje) - Date.parse(inicioPeriodo)) / 86_400_000) - 1));
    const pessoa = novaPessoa(d, 'CLINICO');
    const e: Encaminhamento = {
      codigo: '',
      data: `${d} ${hhmm(s.int(7 * 60, 17 * 60))}`,
      pessoa,
      atendimento: null,
      destino: s.item(EXTERNOS),
      prioridade: s.peso([
        ['Azul', 70],
        ['Verde', 20],
        ['Amarelo', 10],
      ] as const),
      motivo: s.item(MOTIVOS_ENCAMINHAMENTO),
      cid: '',
      prof: null,
      situacao: '',
      marcada: null,
      realizacao: null,
      contrarreferencia: null,
      cancelamento: null,
      motivoCancelamento: null,
    };
    situacaoDoEncaminhamento(e);
    encaminhamentos.push(e);
  }
  encaminhamentos.sort((a, b) => a.data.localeCompare(b.data));
  let nen = 0;
  for (const e of encaminhamentos) if (!e.codigo) e.codigo = String(4_000_001 + nen++);

  return { profissionais, pessoas, agendas, cotasDia, agendamentos, atendimentos, encaminhamentos, futuros, ocupacao, meiaNoite };
}

// ─── Linhas dos arquivos ──────────────────────────────────────────────────────

const dataHoraBr = (x: string) => `${br(x.slice(0, 10))} ${x.slice(11, 16)}`;

function linhasAgendas(g: Conjunto) {
  const out: (string | number | null)[][] = [];
  for (const ag of g.agendas)
    for (const v of ag.versoes)
      for (const t of v.turnos)
        out.push([
          ag.codigo,
          UNIDADE.codigo,
          UNIDADE.cnes,
          mascaraCpf(ag.prof.cpf),
          '',
          ag.prof.nome,
          ag.prof.cbo,
          ag.nome,
          ag.ativa ? 'Ativa' : 'Inativa',
          br(v.de),
          v.ateArquivo ? br(v.ateArquivo) : '',
          ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'][t.dia]!,
          t.inicio,
          t.fim,
          t.duracao ?? '',
          t.fichas ?? '',
          t.vagasPorHorario,
          `Primeira consulta:${t.primeira};Retorno:${t.retorno}`,
          '',
        ]);
  return out;
}
type Linha = (string | number | null)[];
const linhaAgendamento = (g: Conjunto, a: Agendamento): Linha => [
  a.codigo,
  a.agenda.codigo,
  g.pessoas[a.pessoa]!.codigo,
  br(a.data),
  a.hora,
  a.horaFim ?? '',
  a.ficha ?? '',
  a.tipo,
  a.situacao,
  a.encaixe ? 'S' : 'N',
  a.observacao ?? '',
  a.pessoa % 5 < 2 ? `PR${g.pessoas[a.pessoa]!.codigo}` : '',
  a.solicitante?.codigo ?? '',
  a.solicitante?.cnes ?? '',
  a.solicitante?.nome ?? '',
  a.digitacao,
  '',
  a.usuario,
  a.canceladoEm ?? '',
  a.motivoCancelamento ?? '',
  a.remarcadoDe?.codigo ?? '',
];
const linhaAtendimento = (g: Conjunto, a: Atendimento): Linha => [
  a.codigo,
  g.pessoas[a.pessoa]!.codigo,
  dataHoraBr(a.inicio),
  '',
  dataHoraBr(a.fim),
  a.situacao,
  a.tipo,
  a.cid,
  a.agendamento?.codigo ?? '',
  UNIDADE.codigo,
  UNIDADE.cnes,
  a.prof.cpf,
  a.prof.nome,
  a.prof.cbo,
];
const linhaEncaminhamento = (g: Conjunto, e: Encaminhamento): Linha => [
  e.codigo,
  dataHoraBr(e.data),
  g.pessoas[e.pessoa]!.codigo,
  e.atendimento?.codigo ?? '',
  e.destino,
  '',
  e.prioridade,
  e.motivo,
  e.cid,
  UNIDADE.codigo,
  UNIDADE.cnes,
  e.prof?.cpf ?? '',
  e.prof?.nome ?? '',
  e.situacao,
  e.marcada ? br(e.marcada) : '',
  e.realizacao ? br(e.realizacao) : '',
  e.contrarreferencia ? br(e.contrarreferencia) : '',
  e.cancelamento ? br(e.cancelamento) : '',
  e.motivoCancelamento ?? '',
];

/** Os números que o ensaio confere depois de cada importação. */
function esperado(g: Conjunto, hoje: string) {
  const porMes = <T>(lista: T[], data: (x: T) => string) => {
    const m: Record<string, number> = {};
    for (const x of lista) somar(m, mes(data(x)));
    return m;
  };
  const porChave = <T>(lista: T[], k: (x: T) => string) => {
    const m: Record<string, number> = {};
    for (const x of lista) somar(m, k(x));
    return m;
  };
  const linhasDasAgendas = g.agendas.reduce((t, a) => t + a.versoes.reduce((u, v) => u + v.turnos.length, 0), 0);
  return {
    hoje,
    fuso: FUSO,
    unidade: UNIDADE,
    pessoas: { linhas: g.pessoas.length, comObito: g.pessoas.filter((p) => p.obito).length },
    profissionais: { total: g.profissionais.length, ativos: g.profissionais.filter((p) => p.ativo).length, inativos: g.profissionais.filter((p) => !p.ativo).length },
    agendas: {
      linhas: linhasDasAgendas,
      agendas: g.agendas.length,
      versoes: g.agendas.reduce((t, a) => t + a.versoes.length, 0),
      inativas: g.agendas.filter((a) => !a.ativa).length,
      deProfissionalInativo: g.agendas.filter((a) => !a.prof.ativo).length,
    },
    cotasDia: {
      linhas: g.cotasDia.length,
      zeradas: g.cotasDia.filter((x) => x.cotas === 0).length,
      cotasPorMes: g.cotasDia.reduce<Record<string, number>>((m, x) => (somar(m, mes(x.data), x.cotas), m), {}),
    },
    agendamentos: {
      linhas: g.agendamentos.length,
      passados: g.agendamentos.filter((a) => a.data < hoje).length,
      futuros: g.agendamentos.filter((a) => a.data >= hoje).length,
      encaixes: g.agendamentos.filter((a) => a.encaixe).length,
      comSolicitante: g.agendamentos.filter((a) => a.solicitante).length,
      remarcacoes: g.agendamentos.filter((a) => a.remarcadoDe).length,
      porSituacao: porChave(g.agendamentos, (a) => a.situacao),
      porMes: porMes(g.agendamentos, (a) => a.data),
      porMesSituacao: porChave(g.agendamentos, (a) => `${mes(a.data)}|${a.situacao}`),
    },
    atendimentos: {
      linhas: g.atendimentos.length,
      comAgendamento: g.atendimentos.filter((a) => a.agendamento).length,
      semAgendamento: g.atendimentos.filter((a) => !a.agendamento).length,
      porSituacao: porChave(g.atendimentos, (a) => a.situacao),
      porMes: porMes(g.atendimentos, (a) => a.inicio),
      /** O "Total" da tabela da conferência é sem os cancelados. */
      porMesSemCancelados: porMes(
        g.atendimentos.filter((a) => a.situacao !== 'Cancelado'),
        (a) => a.inicio,
      ),
    },
    encaminhamentos: {
      linhas: g.encaminhamentos.length,
      semAtendimento: g.encaminhamentos.filter((e) => !e.atendimento).length,
      porSituacao: porChave(g.encaminhamentos, (e) => e.situacao),
      porDestino: porChave(g.encaminhamentos, (e) => e.destino),
      porMes: porMes(g.encaminhamentos, (e) => e.data),
    },
    meiaNoite: g.meiaNoite,
    digitacaoMeiaNoite: [] as { codigo: string; local: string }[],
  };
}

// ─── O conjunto principal ─────────────────────────────────────────────────────

function gravarPrincipal(dir: string, c: Config) {
  const t0 = Date.now();
  const g = gerarConjunto(c);
  mkdirSync(dir, { recursive: true });
  const esp = esperado(g, c.hoje);

  // Algumas datas de digitação perto da meia-noite (o dia da marcação tem de ficar o mesmo no fuso da instituição).
  const s = new Sorteio(c.semente + 101);
  const passados = g.agendamentos.filter((a) => a.data < c.hoje && a.data > somarDias(c.hoje, -700));
  for (let k = 0; k < 12; k++) {
    const a = passados[Math.floor(s.n() * passados.length)]!;
    const dia = somarDias(a.data, -s.int(2, 20));
    const hora = k % 2 ? `00:0${s.int(0, 9)}` : `23:5${s.int(0, 9)}`;
    a.digitacao = `${br(dia)} ${hora}`;
    esp.digitacaoMeiaNoite.push({ codigo: a.codigo, local: `${dia} ${hora}` });
  }

  writeFileSync(
    join(dir, 'pessoas.csv'),
    csvUtf8(
      COLUNAS_PESSOAS,
      g.pessoas.map((p) => p.linha),
    ),
  );
  writeFileSync(join(dir, 'agendas.csv'), csvUtf8(COLUNAS_AGENDAS, linhasAgendas(g)));
  writeFileSync(
    join(dir, 'cotas-dia.csv'),
    csvUtf8(
      COLUNAS_COTAS_DIA,
      g.cotasDia.map((x) => [x.agenda.codigo, br(x.data), x.cotas, '']),
    ),
  );
  writeFileSync(
    join(dir, 'agendamentos.csv'),
    csvUtf8(
      COLUNAS_AGENDAMENTOS,
      g.agendamentos.map((a) => linhaAgendamento(g, a)),
    ),
  );
  writeFileSync(
    join(dir, 'atendimentos.csv'),
    csvUtf8(
      COLUNAS_ATENDIMENTOS,
      g.atendimentos.map((a) => linhaAtendimento(g, a)),
    ),
  );
  writeFileSync(
    join(dir, 'encaminhamentos.csv'),
    csvUtf8(
      COLUNAS_ENCAMINHAMENTOS,
      g.encaminhamentos.map((e) => linhaEncaminhamento(g, e)),
    ),
  );

  // O delta (carga final): os agendamentos de 60 dias para trás em diante, exportados de novo, com 30 dos futuros
  // cancelados, 20 confirmados e 25 marcações novas nos horários livres.
  const recentes = g.agendamentos.filter((a) => a.data >= somarDias(c.hoje, -60));
  const linhas = recentes.map((a) => linhaAgendamento(g, a));
  const idx = new Map(recentes.map((a, i) => [a, i]));
  const futurosAgendados = g.futuros.filter((a) => a.situacao === 'Agendado' && !a.remarcadoDe);
  s.embaralhar(futurosAgendados);
  const cancelar = futurosAgendados.slice(0, 30);
  const confirmar = futurosAgendados.slice(30, 50);
  const iSit = COLUNAS_AGENDAMENTOS.indexOf('situacao');
  for (const a of cancelar) {
    const l = linhas[idx.get(a)!]!;
    l[iSit] = 'Cancelado';
    l[COLUNAS_AGENDAMENTOS.indexOf('cancelado_em')] = `${br(c.hoje)} 08:${String(s.int(10, 59))}`;
    l[COLUNAS_AGENDAMENTOS.indexOf('motivo_cancelamento')] = 'Paciente desmarcou por telefone';
  }
  for (const a of confirmar) linhas[idx.get(a)!]![iSit] = 'Confirmado';
  const novos: (string | number | null)[][] = [];
  let codigoNovo = 2_900_001;
  for (const [chave, occ] of g.ocupacao) {
    if (novos.length >= 25) break;
    const [codAgenda, d] = chave.split('|') as [string, string];
    const ag = g.agendas.find((x) => x.codigo === codAgenda)!;
    const v = ag.versoes.find((x) => x.de <= d && (!x.ate || x.ate >= d))!;
    const t = v.turnos.find((x) => x.dia === diaDaSemana(d))!;
    if (d <= c.hoje || occ.retorno >= t.retorno || t.modo === 'FICHA') continue;
    const nSlots = 240 / t.duracao!;
    let slot = -1;
    for (let k = 0; k < nSlots; k++)
      if ((occ.slots.get(k) ?? 0) < t.vagasPorHorario) {
        slot = k;
        break;
      }
    if (slot < 0) continue;
    const pessoa = ag.painel.find((p) => !occ.pessoas.has(p) && !g.pessoas[p]!.obito);
    if (pessoa === undefined) continue;
    occ.slots.set(slot, (occ.slots.get(slot) ?? 0) + 1);
    occ.pessoas.add(pessoa);
    occ.retorno++;
    const hora = hhmm(minutos(t.inicio) + slot * t.duracao!);
    novos.push([
      String(codigoNovo++),
      ag.codigo,
      g.pessoas[pessoa]!.codigo,
      br(d),
      hora,
      hhmm(minutos(hora) + t.duracao!),
      '',
      'Retorno',
      'Agendado',
      'N',
      '',
      '',
      '',
      '',
      '',
      `${br(c.hoje)} 09:00`,
      '',
      RECEPCAO[0]!,
      '',
      '',
      '',
    ]);
  }
  writeFileSync(join(dir, 'agendamentos-delta.csv'), csvUtf8(COLUNAS_AGENDAMENTOS, [...linhas, ...novos]));
  const delta = { linhas: linhas.length + novos.length, alterados: cancelar.length + confirmar.length, novos: novos.length, iguais: linhas.length - cancelar.length - confirmar.length };

  writeFileSync(
    join(dir, 'profissionais.json'),
    JSON.stringify(
      g.profissionais.map((p) => ({ cpf: p.cpf, nome: p.nome, cbo: p.cbo, role: p.role, ativo: p.ativo, area: p.area })),
      null,
      1,
    ),
  );
  // Para o ensaio pela tela (na instituição do ensaio): a planilha de "Importar do CNES" > "Profissionais por planilha"
  // (as colunas do modelo-profissionais.csv), com o CNES da unidade do ensaio. Quem já saiu fica para "Desativar".
  writeFileSync(
    join(dir, 'profissionais-planilha.csv'),
    csvUtf8(
      ['cpf', 'nome', 'cbo', 'cnes', 'papel'],
      g.profissionais.map((p) => [mascaraCpf(p.cpf), p.nome, p.cbo, UNIDADE.cnes, p.role]),
    ),
  );
  writeFileSync(join(dir, 'destinos.json'), JSON.stringify(DESTINOS_INTERNOS, null, 1));
  writeFileSync(join(dir, 'esperado.json'), JSON.stringify({ ...esp, delta }, null, 1));
  console.log(
    `principal: ${g.pessoas.length} pessoas, ${esp.agendas.agendas} agendas (${esp.agendas.linhas} linhas), ${g.cotasDia.length} cotas do dia, ` +
      `${g.agendamentos.length} agendamentos (${esp.agendamentos.futuros} de hoje em diante), ${g.atendimentos.length} atendimentos, ` +
      `${g.encaminhamentos.length} encaminhamentos; delta ${delta.linhas} linhas; ${((Date.now() - t0) / 1000).toFixed(1)} s`,
  );
}

// ─── O conjunto de problemas ──────────────────────────────────────────────────

interface Injetado {
  entidade: string;
  codigo: string | null;
  linha: number;
  problema: string;
  /** O que a prévia deve mostrar: o motivo da recusa, o aviso, "duplicado", "possivel" ou "aceita". */
  esperado: string;
  /** O que a prévia refeita com o de-para escolhido pelo ensaio deve mostrar (sem o campo: o mesmo de antes). */
  comDePara?: string;
}

/** Cabeçalhos como um sistema antigo exporta (o mapeamento reconhece parte deles; o resto se escolhe na tela). */
const CABECALHOS_LEGADO_PESSOAS: Record<string, string> = {
  codigo_legado: 'CÓDIGO',
  nome: 'NOME DO PACIENTE',
  data_nascimento: 'DT. NASCIMENTO',
  sexo: 'SEXO',
  cpf: 'C.P.F.',
  cns: 'CARTÃO SUS',
  nome_mae: 'NOME DA MÃE',
  telefone_celular: 'CELULAR',
  cep: 'CEP',
  logradouro: 'ENDEREÇO',
  numero: 'Nº',
  bairro: 'BAIRRO',
  municipio: 'CIDADE',
  uf: 'UF',
  raca_cor: 'RAÇA/COR',
  email: 'E-MAIL',
  situacao: 'SITUAÇÃO',
  data_obito: 'DATA ÓBITO',
};

function gravarProblemas(dir: string, c: Config) {
  const g = gerarConjunto(c);
  mkdirSync(dir, { recursive: true });
  const injetados: Injetado[] = [];
  const s = new Sorteio(c.semente + 7);

  // Pessoas: só as colunas de um cadastro antigo, Latin-1, com os problemas no fim (e duas no meio).
  const campos = Object.keys(CABECALHOS_LEGADO_PESSOAS);
  const idx = (k: string) => COLUNAS_PESSOAS.indexOf(k as (typeof COLUNAS_PESSOAS)[number]);
  const pessoasBase = g.pessoas.map((p) => campos.map((k) => p.linha[idx(k)] ?? ''));
  const ip = (k: string) => campos.indexOf(k);
  const linhasP: (string | number | null)[][] = pessoasBase.map((l) => [...l]);
  // Espaços a mais e minúsculas nas primeiras (devem entrar normalizados).
  for (let k = 0; k < 20; k++) {
    const l = linhasP[k]!;
    l[ip('nome')] = `  ${String(l[ip('nome')]).toLowerCase().replace(/ /g, '   ')}  `;
    l[ip('nome_mae')] = ` ${String(l[ip('nome_mae')])} `;
  }
  const modelo = (codigo: string, mudar: Partial<Record<string, string>>): (string | number | null)[] => {
    const l = [...pessoasBase[s.int(30, pessoasBase.length - 1)]!];
    l[ip('codigo_legado')] = codigo;
    l[ip('cpf')] = '';
    l[ip('cns')] = '';
    l[ip('data_obito')] = '';
    l[ip('situacao')] = 'Ativo';
    l[ip('nome')] = nome(s, 'F');
    l[ip('nome_mae')] = `${s.item(FEMININOS)} ${s.item(SOBRENOMES)}`;
    l[ip('data_nascimento')] = br(somarDias(c.hoje, -s.int(20, 60) * 365));
    for (const [k, v] of Object.entries(mudar)) l[ip(k)] = v ?? '';
    return l;
  };
  const injetarP = (l: (string | number | null)[], problema: string, esperadoP: string) => {
    linhasP.push(l);
    injetados.push({ entidade: 'PESSOAS', codigo: String(l[ip('codigo_legado')] ?? '') || null, linha: linhasP.length + 1, problema, esperado: esperadoP });
  };
  const cpfValido = completeCpf(String(c.baseCpfPessoa + 900_001));
  const cpfErrado = cpfValido.slice(0, 10) + String((Number(cpfValido[10]) + 1) % 10);
  const primeira = linhasP[0]!;
  injetarP([...primeira], 'Linha repetida igual (mesmo código, mesmos dados)', 'duplicado');
  injetarP([...primeira.slice(0, ip('nome')), 'Nome Trocado Na Segunda Exportação', ...primeira.slice(ip('nome') + 1)], 'Mesmo código com outro nome', 'duplicado');
  const comCpf = linhasP.find((l, i) => i > 20 && String(l[ip('cpf')]).length >= 11)!;
  injetarP(
    modelo('PX03', { cpf: String(comCpf[ip('cpf')]), nome: 'Pessoa Diferente Com Cpf Repetido', data_nascimento: '10/10/1990' }),
    'CPF de outra pessoa do arquivo (código, nome e nascimento diferentes)',
    'CPF_DE_OUTRA_PESSOA_NO_ARQUIVO',
  );
  injetarP(modelo('PX04', { cpf: cpfErrado }), 'CPF com o dígito verificador errado', 'CPF_INVALIDO');
  injetarP(modelo('PX05', { cpf: '111.111.111-11' }), 'CPF com todos os dígitos iguais', 'CPF_INVALIDO');
  injetarP(modelo('PX06', { cpf: '8,80000123E+10' }), 'CPF em notação científica (coluna numérica no Excel)', 'NOTACAO_CIENTIFICA');
  const cpfZero = completeCpf('012345678');
  injetarP(modelo('PX07', { cpf: cpfZero.slice(1) }), 'CPF que perdeu o zero à esquerda (10 dígitos)', 'aceita');
  injetarP(modelo('PX08', { cpf: '000.000.000-00' }), 'CPF zerado (o legado usa zeros para "sem CPF")', 'aceita');
  const cnsValido = cnsFromBase(String(c.baseCns + 900_001));
  const cnsErrado = cnsValido.slice(0, 14) + String((Number(cnsValido[14]) + 1) % 10);
  injetarP(modelo('PX09', { cns: cnsErrado }), 'CNS com o dígito verificador errado', 'CNS_INVALIDO');
  injetarP(modelo('PX10', { data_nascimento: '1985-03-15' }), 'Data no formato aaaa-mm-dd', 'aceita');
  injetarP(modelo('PX11', { data_nascimento: '19850315' }), 'Data no formato aaaammdd', 'aceita');
  injetarP(modelo('PX12', { data_nascimento: '15-03-1985' }), 'Data com traços (dd-mm-aaaa)', 'aceita');
  injetarP(modelo('PX13', { data_nascimento: '15/03/85' }), 'Ano com dois dígitos', 'NASCIMENTO_INVALIDO');
  injetarP(modelo('PX14', { data_nascimento: '03/15/1985' }), 'Data no formato americano (mês/dia)', 'NASCIMENTO_INVALIDO');
  injetarP(modelo('PX15', { data_nascimento: '31/02/1990' }), 'Dia que não existe (31/02)', 'NASCIMENTO_INVALIDO');
  injetarP(modelo('PX16', { data_nascimento: '' }), 'Sem data de nascimento', 'SEM_NASCIMENTO');
  injetarP(modelo('PX17', { data_nascimento: br(somarDias(c.hoje, 40)) }), 'Nascimento depois de hoje', 'NASCIMENTO_FUTURO');
  injetarP(modelo('PX18', { nome: '' }), 'Sem o nome', 'SEM_NOME');
  injetarP(modelo('PX19', { nome: 'Jo' }), 'Nome com menos de 3 letras', 'NOME_INVALIDO');
  injetarP(modelo('PX20', { sexo: 'Ignorado' }), 'Sexo "Ignorado"', 'SEXO_INVALIDO');
  injetarP(modelo('PX21', { sexo: '' }), 'Sem o sexo', 'SEM_SEXO');
  injetarP(modelo('PX22', { sexo: 'fem' }), 'Sexo abreviado em minúsculas ("fem")', 'aceita');
  injetarP(modelo('', {}), 'Linha sem o código do sistema anterior', 'SEM_CODIGO');
  injetarP(modelo('EXEMPLO-1', { nome: 'Maria Exemplo da Silva' }), 'Linha de exemplo do modelo esquecida no arquivo', 'LINHA_EXEMPLO');
  injetarP(modelo('PX25', { data_obito: '01/01/1950', data_nascimento: '10/10/1960' }), 'Óbito antes do nascimento', 'OBITO_INVALIDO');
  injetarP(modelo('PX26', { telefone_celular: '9999' }), 'Telefone incompleto', 'TELEFONE_INVALIDO');
  injetarP(modelo('PX27', { email: 'fulano@' }), 'E-mail sem domínio', 'EMAIL_INVALIDO');
  injetarP(modelo('PX28', { cep: '774' }), 'CEP incompleto', 'CEP_INVALIDO');
  injetarP(modelo('PX29', { uf: 'Tocantins' }), 'UF por extenso', 'aceita');
  injetarP(modelo('PX30', { uf: 'XX' }), 'UF que não existe', 'UF_INVALIDA');
  injetarP(modelo('PX31', { raca_cor: 'Morena' }), 'Raça/cor fora da tabela', 'RACA_COR_INVALIDA');
  injetarP(modelo('PX32', { situacao: 'Suspenso' }), 'Situação diferente de ativo ou inativo', 'SITUACAO_INVALIDA');
  injetarP(modelo('PX33', { nome: 'João da Conceição Araújo Gonçalves', nome_mae: 'Iracema Conceição Araújo' }), 'Acentos e cedilha (arquivo em Latin-1)', 'aceita');
  const gemea = modelo('PX34', { nome: 'Lívia Bezerra Coutinho', data_nascimento: '05/05/2005', nome_mae: '' });
  injetarP(gemea, 'Mesmo nome e nascimento de outra linha, sem a mãe (pode ser a mesma pessoa)', 'aceita');
  injetarP(modelo('PX35', { nome: 'Lívia Bezerra Coutinho', data_nascimento: '05/05/2005', nome_mae: '' }), 'A outra linha com o mesmo nome e nascimento, sem a mãe', 'possivel');
  injetarP(modelo('PX36', { nome: `Nome ${'Muito '.repeat(30)}Comprido`, data_nascimento: '01/01/1980' }), 'Nome maior que 150 caracteres', 'NOME_INVALIDO');
  writeFileSync(
    join(dir, 'pessoas.csv'),
    csvLatin1(
      campos.map((k) => CABECALHOS_LEGADO_PESSOAS[k]!),
      linhasP,
    ),
  );

  // Agendas: as boas e as com problema (o profissional não cadastrado vai no profissionais.json como "nao_cadastrar").
  const linhasA = linhasAgendas(g);
  const ia = (k: string) => COLUNAS_AGENDAS.indexOf(k as (typeof COLUNAS_AGENDAS)[number]);
  const turnoBom = linhasA[0]!;
  const injetarA = (l: (string | number | null)[], problema: string, esperadoA: string, comDePara?: string) => {
    linhasA.push(l);
    injetados.push({ entidade: 'AGENDAS', codigo: String(l[ia('codigo_agenda')]), linha: linhasA.length + 1, problema, esperado: esperadoA, comDePara });
  };
  const agendaCom = (codigo: string, mudar: Partial<Record<string, string | number>>) => {
    const l = [...turnoBom];
    l[ia('codigo_agenda')] = codigo;
    for (const [k, v] of Object.entries(mudar)) l[ia(k)] = v ?? '';
    return l;
  };
  const cpfNaoCadastrado = completeCpf(String(c.baseCpfProf + 999));
  injetarA(agendaCom('AX01', { cpf_profissional: mascaraCpf(cpfNaoCadastrado), nome_profissional: 'Profissional Que Não Foi Cadastrado' }), 'Profissional sem cadastro no OmniSaúde', 'PROFISSIONAL_NAO_ENCONTRADO');
  injetarA(agendaCom('AX02', { cbo: 'Médico' }), 'CBO escrito por extenso', 'CBO_INVALIDO');
  injetarA(agendaCom('AX03', { dia_semana: '2' }), 'Dia da semana em número (2)', 'VALOR_SEM_DE_PARA', 'aceita');
  injetarA(agendaCom('AX04', { situacao: 'Suspensa' }), 'Situação da agenda "Suspensa"', 'SITUACAO_DA_AGENDA_INVALIDA');
  injetarA(agendaCom('AX05', { duracao_min: 30, fichas: 8 }), 'Duração e fichas no mesmo turno', 'MODO_DO_TURNO');
  injetarA(agendaCom('AX06', { cotas: 'Gestante:2;Retorno:6' }), 'Tipo de vaga que não existe no OmniSaúde ("Gestante")', 'VALOR_SEM_DE_PARA');
  injetarA(agendaCom('AX07', { unidade: '7', unidade_cnes: '' }), 'Unidade que não está cadastrada', 'UNIDADE_NAO_ENCONTRADA');
  injetarA(agendaCom('AX08', { vigencia_de: '01/02/2025', vigencia_ate: '31/12/2025' }), 'Primeira versão de uma agenda com vigências sobrepostas', 'AGENDA_COM_ERRO');
  injetarA(agendaCom('AX08', { vigencia_de: '01/08/2025', vigencia_ate: '', dia_semana: 'Quinta-feira' }), 'Segunda versão que começa antes da primeira acabar', 'VERSOES_SOBREPOSTAS');
  injetarA(agendaCom('AX09', { inicio: '7h30', fim: '11h30' }), 'Horário escrito como 7h30', 'aceita');
  injetarA(agendaCom('AX10', { vigencia_de: '' }), 'Sem o começo da vigência', 'CAMPO_OBRIGATORIO');
  writeFileSync(join(dir, 'agendas.csv'), csvUtf8(COLUNAS_AGENDAS, linhasA));

  // Agendamentos.
  const linhasG = g.agendamentos.map((a) => linhaAgendamento(g, a));
  const ig = (k: string) => COLUNAS_AGENDAMENTOS.indexOf(k as (typeof COLUNAS_AGENDAMENTOS)[number]);
  const passado = g.agendamentos.find((a) => a.data < somarDias(c.hoje, -30) && a.situacao === 'Atendido')!;
  const baseG = linhaAgendamento(g, passado);
  const injetarG = (l: (string | number | null)[], problema: string, esperadoG: string, comDePara?: string) => {
    linhasG.push(l);
    injetados.push({ entidade: 'AGENDAMENTOS', codigo: String(l[ig('codigo_agendamento')]) || null, linha: linhasG.length + 1, problema, esperado: esperadoG, comDePara });
  };
  let cg = 2_990_001;
  const agCom = (mudar: Partial<Record<string, string | number>>, codigo?: string) => {
    const l = [...baseG];
    l[ig('codigo_agendamento')] = codigo ?? String(cg++);
    for (const [k, v] of Object.entries(mudar)) l[ig(k)] = v ?? '';
    return l;
  };
  injetarG([...linhasG[0]!], 'Linha repetida igual', 'duplicado');
  injetarG(agCom({ situacao: 'Cancelado' }, String(linhasG[1]![0])), 'Mesmo código com outra situação', 'duplicado');
  injetarG(agCom({ codigo_paciente: '999999' }), 'Pessoa que não está nas pessoas importadas', 'PESSOA_NAO_IMPORTADA');
  injetarG(agCom({ codigo_agenda: 'AG-SUMIDA' }), 'Agenda que não foi importada', 'AGENDA_NAO_IMPORTADA');
  injetarG(agCom({ situacao: 'Desmarcado' }), 'Situação "Desmarcado" (fora do de-para)', 'VALOR_SEM_DE_PARA', 'aceita');
  injetarG(agCom({ situacao: 'Não atendido' }), 'Situação "Não atendido" (fora do de-para)', 'VALOR_SEM_DE_PARA', 'aceita');
  injetarG(agCom({ situacao: '3' }), 'Situação em código numérico ("3")', 'VALOR_SEM_DE_PARA');
  injetarG(agCom({ situacao: '' }), 'Sem a situação', 'CAMPO_OBRIGATORIO');
  injetarG(agCom({ tipo: '' }), 'Sem o tipo de vaga', 'VALOR_SEM_DE_PARA');
  injetarG(agCom({ data: br(passado.data).slice(0, 6) + br(passado.data).slice(8) }), 'Ano com dois dígitos', 'DATA_INVALIDA');
  injetarG(agCom({ data: passado.data }), 'Data no formato aaaa-mm-dd', 'aceita');
  injetarG(agCom({ data: passado.data.replace(/-/g, '') }), 'Data no formato aaaammdd', 'aceita');
  injetarG(agCom({ hora_inicio: '7h30', hora_fim: '' }), 'Hora escrita como 7h30', 'aceita');
  injetarG(agCom({ hora_inicio: '25:00', hora_fim: '' }), 'Hora que não existe (25:00)', 'HORARIO_INVALIDO');
  const futuroBom = g.futuros.find((a) => a.data > somarDias(c.hoje, 3) && a.situacao === 'Agendado')!;
  injetarG(agCom({ data: br(futuroBom.data), situacao: 'Atendido', codigo_agenda: futuroBom.agenda.codigo }), 'Atendido numa data depois de hoje', 'SITUACAO_FUTURA_INVALIDA');
  injetarG(agCom({ encaixe: 'talvez' }), 'Encaixe com valor que não é sim nem não', 'VALOR_INVALIDO');
  injetarG(agCom({ situacao: 'Cancelado', cancelado_em: 'ontem' }), 'Data do cancelamento escrita por extenso', 'DATA_INVALIDA');
  // De hoje em diante, fora da grade: entra com aviso (a pessoa já foi avisada no legado).
  const dFora = (() => {
    const ag = futuroBom.agenda;
    for (let d = somarDias(c.hoje, 2); ; d = somarDias(d, 1)) {
      const v = ag.versoes.find((x) => x.de <= d && (!x.ate || x.ate >= d));
      if (v && !v.turnos.some((t) => t.dia === diaDaSemana(d)) && !feriadoNacional(d) && diaDaSemana(d) > 0 && diaDaSemana(d) < 6) return d;
    }
  })();
  injetarG(agCom({ data: br(dFora), situacao: 'Agendado', codigo_agenda: futuroBom.agenda.codigo, cancelado_em: '', motivo_cancelamento: '' }), 'Marcação de hoje em diante num dia sem turno na agenda', 'FORA_DA_GRADE');
  writeFileSync(join(dir, 'agendamentos.csv'), csvUtf8(COLUNAS_AGENDAMENTOS, linhasG));

  // Atendimentos.
  const linhasT = g.atendimentos.map((a) => linhaAtendimento(g, a));
  const it = (k: string) => COLUNAS_ATENDIMENTOS.indexOf(k as (typeof COLUNAS_ATENDIMENTOS)[number]);
  const baseAt = g.atendimentos.find((a) => a.agendamento && a.situacao === 'Atendido')!;
  const outroAt = g.atendimentos.find((a) => a.agendamento && a.pessoa !== baseAt.pessoa)!;
  const baseT = linhaAtendimento(g, baseAt);
  let ct = 3_990_001;
  const injetarT = (l: (string | number | null)[], problema: string, esperadoT: string) => {
    linhasT.push(l);
    injetados.push({ entidade: 'ATENDIMENTOS', codigo: String(l[it('codigo_atendimento')]) || null, linha: linhasT.length + 1, problema, esperado: esperadoT });
  };
  const atCom = (mudar: Partial<Record<string, string | number>>, codigo?: string) => {
    const l = [...baseT];
    l[it('codigo_atendimento')] = codigo ?? String(ct++);
    l[it('codigo_agendamento')] = '';
    for (const [k, v] of Object.entries(mudar)) l[it(k)] = v ?? '';
    return l;
  };
  injetarT([...linhasT[0]!], 'Linha repetida igual', 'duplicado');
  injetarT(atCom({ situacao: 'Transferido' }), 'Situação "Transferido" (o OmniSaúde reconhece sozinho como encerrado sem registro)', 'aceita');
  injetarT(atCom({ situacao: 'Em atendimento' }), 'Situação "Em atendimento" (reconhecida sozinha como encerrado sem registro)', 'aceita');
  injetarT(atCom({ inicio: br(baseAt.inicio.slice(0, 10)), fim: '' }), 'Início sem a hora', 'HORA_DESCONHECIDA');
  injetarT(atCom({ inicio: `${br(somarDias(c.hoje, 5))} 08:00`, fim: '' }), 'Atendimento numa data depois de hoje', 'DATA_FUTURA');
  injetarT(atCom({ fim: `${br(baseAt.inicio.slice(0, 10))} 06:00` }), 'Fim antes do início', 'HORARIO_INVALIDO');
  injetarT(atCom({ cid: 'XYZ' }), 'CID-10 que não existe', 'CID_INVALIDO');
  injetarT(atCom({ cpf_profissional: cpfNaoCadastrado, nome_profissional: 'Profissional Que Não Foi Cadastrado' }), 'Profissional sem cadastro', 'PROFISSIONAL_NAO_ENCONTRADO');
  injetarT(atCom({ cpf_profissional: '123.456.789-00' }), 'CPF do profissional inválido', 'CPF_INVALIDO');
  injetarT(atCom({ codigo_paciente: '999999' }), 'Pessoa que não está nas pessoas importadas', 'PESSOA_NAO_IMPORTADA');
  injetarT(atCom({ codigo_agendamento: '2999999' }), 'Agendamento que não foi importado', 'AGENDAMENTO_NAO_IMPORTADO');
  injetarT(atCom({ codigo_agendamento: outroAt.agendamento!.codigo }), 'Agendamento de outra pessoa', 'AGENDAMENTO_DE_OUTRA_PESSOA');
  injetarT(atCom({ unidade: '9', unidade_cnes: '' }), 'Unidade que não está cadastrada', 'UNIDADE_NAO_ENCONTRADA');
  injetarT(atCom({ tipo: 'Telemedicina' }), 'Tipo de atendimento fora do de-para', 'VALOR_SEM_DE_PARA');
  injetarT(atCom({ situacao: '' }), 'Sem a situação', 'CAMPO_OBRIGATORIO');
  writeFileSync(join(dir, 'atendimentos.csv'), csvUtf8(COLUNAS_ATENDIMENTOS, linhasT));

  // Encaminhamentos.
  const linhasE = g.encaminhamentos.map((e) => linhaEncaminhamento(g, e));
  const ie = (k: string) => COLUNAS_ENCAMINHAMENTOS.indexOf(k as (typeof COLUNAS_ENCAMINHAMENTOS)[number]);
  const baseEn = g.encaminhamentos.find((e) => e.atendimento && e.situacao === 'Pendente')!;
  const baseE = linhaEncaminhamento(g, baseEn);
  let ce = 4_990_001;
  const injetarE = (l: (string | number | null)[], problema: string, esperadoE: string, comDePara?: string) => {
    linhasE.push(l);
    injetados.push({ entidade: 'ENCAMINHAMENTOS', codigo: String(l[ie('codigo_encaminhamento')]) || null, linha: linhasE.length + 1, problema, esperado: esperadoE, comDePara });
  };
  const enCom = (mudar: Partial<Record<string, string | number>>) => {
    const l = [...baseE];
    l[ie('codigo_encaminhamento')] = String(ce++);
    for (const [k, v] of Object.entries(mudar)) l[ie(k)] = v ?? '';
    return l;
  };
  const d0 = baseEn.data.slice(0, 10);
  injetarE([...linhasE[0]!], 'Linha repetida igual', 'duplicado');
  injetarE(enCom({ destino: 'ANGIOLOGIA' }), 'Destino que não está no catálogo', 'VALOR_SEM_DE_PARA');
  injetarE(enCom({ destino: '' }), 'Sem o destino', 'CAMPO_OBRIGATORIO');
  injetarE(enCom({ prioridade: 'P1' }), 'Prioridade em código ("P1")', 'VALOR_SEM_DE_PARA');
  injetarE(enCom({ situacao: 'Em análise' }), 'Situação "Em análise" (fora do de-para)', 'VALOR_SEM_DE_PARA', 'aceita');
  injetarE(enCom({ via: 'X' }), 'Via diferente de interno ou externo', 'VALOR_INVALIDO');
  injetarE(enCom({ situacao: 'Realizado', data_realizacao: br(somarDias(d0, -3)) }), 'Realização antes da data do encaminhamento', 'DATA_INVALIDA');
  injetarE(enCom({ situacao: 'Realizado', data_realizacao: br(somarDias(c.hoje, 10)) }), 'Realização numa data depois de hoje', 'DATA_FUTURA');
  injetarE(enCom({ data: `${br(somarDias(c.hoje, 3))} 10:00` }), 'Encaminhamento numa data depois de hoje', 'DATA_FUTURA');
  injetarE(enCom({ cpf_solicitante: '123.456.789-00' }), 'CPF de quem encaminhou inválido', 'CPF_INVALIDO');
  injetarE(enCom({ cpf_solicitante: cpfNaoCadastrado, nome_solicitante: 'Profissional Que Não Foi Cadastrado' }), 'Quem encaminhou não tem cadastro', 'SOLICITANTE_NAO_ENCONTRADO');
  injetarE(enCom({ codigo_paciente: '999999' }), 'Pessoa que não está nas pessoas importadas', 'PESSOA_NAO_IMPORTADA');
  injetarE(enCom({ codigo_atendimento: '3999999' }), 'Atendimento de origem que não foi importado', 'ATENDIMENTO_NAO_IMPORTADO');
  injetarE(enCom({ codigo_atendimento: outroAt.codigo }), 'Atendimento de origem de outra pessoa', 'ATENDIMENTO_DE_OUTRA_PESSOA');
  writeFileSync(join(dir, 'encaminhamentos.csv'), csvUtf8(COLUNAS_ENCAMINHAMENTOS, linhasE));

  writeFileSync(
    join(dir, 'profissionais.json'),
    JSON.stringify(
      g.profissionais.map((p) => ({ cpf: p.cpf, nome: p.nome, cbo: p.cbo, role: p.role, ativo: p.ativo, area: p.area })),
      null,
      1,
    ),
  );
  writeFileSync(join(dir, 'destinos.json'), JSON.stringify(DESTINOS_INTERNOS, null, 1));
  writeFileSync(join(dir, 'injetados.json'), JSON.stringify({ hoje: c.hoje, cabecalhosPessoas: CABECALHOS_LEGADO_PESSOAS, injetados }, null, 1));
  writeFileSync(join(dir, 'esperado.json'), JSON.stringify(esperado(g, c.hoje), null, 1));
  console.log(
    `problemas: ${linhasP.length} pessoas, ${linhasA.length} linhas de agenda, ${linhasG.length} agendamentos, ${linhasT.length} atendimentos, ${linhasE.length} encaminhamentos; ${injetados.length} problemas postos`,
  );
}

// ─── O arquivo grande ─────────────────────────────────────────────────────────

/** Pessoas até passar de `alvoBytes` (padrão: 61 MiB, acima do teto de 60 MB de um envio). */
function gravarGrande(dir: string, c: Config, alvoBytes = 61 * 1024 * 1024) {
  mkdirSync(dir, { recursive: true });
  const s = new Sorteio(c.semente + 31);
  const partes: Buffer[] = [Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`${COLUNAS_PESSOAS.join(';')}\r\n`, 'utf8')];
  let total = partes[0]!.length + partes[1]!.length;
  let n = 0;
  while (total < alvoBytes) {
    const sexo: 'M' | 'F' = s.chance(0.55) ? 'F' : 'M';
    const nasc = somarDias(c.hoje, -s.int(0, 95 * 365));
    const cpf = completeCpf(String(c.baseCpfPessoa + n));
    const l = [
      String(500001 + n),
      nome(s, sexo),
      '',
      br(nasc),
      sexo,
      cpf,
      cnsFromBase(String(c.baseCns + n)),
      `${s.item(FEMININOS)} ${s.item(SOBRENOMES)} ${s.item(SOBRENOMES)}`,
      `${s.item(MASCULINOS)} ${s.item(SOBRENOMES)}`,
      'Parda',
      '',
      'Brasileira',
      `(63) 90${s.int(100, 999)}-${s.int(1000, 9999)}`,
      '',
      '',
      '',
      '',
      `774${s.int(10, 99)}-${s.int(100, 999)}`,
      `Avenida ${s.int(1, 60)}`,
      String(s.int(1, 2500)),
      `Qd. ${s.int(1, 90)} Lt. ${s.int(1, 30)}`,
      s.item(BAIRROS),
      'Gurupi',
      'TO',
      IBGE_GURUPI,
      'Próximo à praça',
      String(s.int(100000, 9999999)),
      'SSP',
      'TO',
      '',
      'Ativo',
      '',
      '',
      '',
      '',
      '',
    ];
    const b = Buffer.from(`${l.map(campo).join(';')}\r\n`, 'utf8');
    partes.push(b);
    total += b.length;
    n++;
  }
  writeFileSync(join(dir, 'pessoas-grande.csv'), Buffer.concat(partes));
  console.log(`grande: ${n} pessoas, ${(total / 1024 / 1024).toFixed(1)} MiB`);
}

// ─── Linha de comando ─────────────────────────────────────────────────────────

function main() {
  const { values } = parseArgs({
    options: {
      saida: { type: 'string' },
      anos: { type: 'string', default: '8' },
      pessoas: { type: 'string', default: '25000' },
      semente: { type: 'string', default: '7' },
      hoje: { type: 'string' },
      grande: { type: 'boolean', default: false },
      'so-grande': { type: 'boolean', default: false },
      /** O CNES da unidade realizadora (o padrão é fictício). No ensaio pela tela, o da unidade da instituição. */
      cnes: { type: 'string', default: UNIDADE.cnes },
    },
  });
  if (!values.saida) throw new Error('Uso: gerar.ts --saida <pasta> [--anos 8] [--pessoas 25000] [--semente 7] [--hoje AAAA-MM-DD] [--grande] [--cnes 9900017]');
  if (!/^\d{7}$/.test(values.cnes)) throw new Error('--cnes: o CNES tem 7 dígitos');
  UNIDADE.cnes = values.cnes;
  const hoje = values.hoje ?? localDateString(new Date(), FUSO);
  const base: Config = {
    hoje,
    anos: Number(values.anos),
    pessoas: Number(values.pessoas),
    semente: Number(values.semente),
    prefixoAgenda: 'AG',
    baseCpfPessoa: 880_000_000,
    baseCpfProf: 870_000_000,
    baseCns: 17_000_000_000,
    quadro: QUADRO,
    semOrigem: 600,
    diasFuturos: 85,
  };
  if (!values['so-grande']) {
    gravarPrincipal(join(values.saida, 'principal'), base);
    gravarProblemas(join(values.saida, 'problemas'), {
      ...base,
      anos: 2,
      pessoas: 600,
      semente: base.semente + 1000,
      prefixoAgenda: 'AP',
      baseCpfPessoa: 860_100_000,
      quadro: [
        ['CLINICO', true, 'ABERTA', 2],
        ['PSICOLOGIA', true, 'ABERTA', 1],
        ['ODONTOLOGIA', true, 'ABERTA', 1],
        ['ENFERMAGEM', true, 'NENHUMA', 1],
        ['NUTRICAO', false, 'ENCERRADA', 1],
      ],
      semOrigem: 10,
    });
  }
  if (values.grande || values['so-grande']) gravarGrande(join(values.saida, 'grande'), { ...base, baseCpfPessoa: 850_000_000, baseCns: 18_000_000_000 });
}

main();
