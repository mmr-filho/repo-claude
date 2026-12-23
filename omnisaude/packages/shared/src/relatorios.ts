/**
 * Motor de relatórios (Fase 1, critérios C4, C5 e C6): o contrato entre o construtor (tela), a API, os relatórios fixos
 * (os AG02 a AG09 do legado, cadastrados na entrega 4) e a IA que monta a especificação (entrega 6).
 *
 * Aqui ficam a especificação versionada (zod, profundidade fixa e sem recursão, para servir também de saída estruturada
 * da IA), o catálogo (fontes e campos com rótulo, tipo, operadores, sensibilidade e permissão; nunca SQL: o SQL de cada
 * fonte e campo fica fixo na API), as regras puras (catálogo do usuário, validação com código e caminho, normalização,
 * período relativo, layout padrão, formulário dos relatórios fixos, formatação dos valores, descrição dos filtros, célula
 * do CSV, resumo da auditoria), os formatos de exportação, os tetos de linhas, os códigos de erro e os tipos e esquemas
 * das rotas. A arquitetura, o escopo, a auditoria, a exportação e o desenho de cada AG estão em docs/RELATORIOS.md.
 */
import { z } from 'zod';
import { CANAIS_AGENDAMENTO, MOTIVOS_FECHAMENTO, SITUACOES_AGENDAMENTO as SITUACOES_DA_AGENDA, TIPOS_VAGA_SISTEMA } from './agenda';
import { SITUACOES_EXIBIDAS_ATENDIMENTO, SITUACOES_EXIBIDAS_ENCAMINHAMENTO, SITUACOES_REGISTRO, TIPOS_DESTINO } from './atendimento';
import { CBO_SUGESTOES } from './cbo';
import { RACA_COR } from './clinical';
import { ESCOLARIDADE, SITUACAO_TRABALHO } from './esus';
import { FAIXAS_ETARIAS } from './migracao';
import { FONTE_OBITO, mascaraCep, mascaraCns, mascaraCpf, mascaraTelefone, NACIONALIDADE_BRASILEIRA, SISTEMA_LEGADO, SITUACAO_CADASTRO } from './pessoa';
import { ESPECIALIDADES, PRIORIDADES, PROCEDIMENTOS_REGULADOS, STATUS_SOLICITACAO } from './regulacao';
import { RELATORIOS_AG } from './relatorios-ag';
import {
  cortarTextoPdf,
  larguraSemColisaoPdf,
  largurasDasColunasPdf,
  medirTextoPdf,
  minimasDaColunaPdf,
  PAGINA_PDF,
  textoWinAnsi,
  type MedidaTextoPdf,
  type MinimasDoTextoPdf,
  type MinimasUsadasPdf,
} from './relatorios-pdf';
import type { DisponibilidadeIa } from './relatorios-ia';
import { ROLE_LABELS, type Permission } from './roles';

// ─── Versão, limites e tetos ──────────────────────────────────────────────────

/** Versão da especificação. O modelo salvo guarda a versão; uma mudança incompatível cria a 2, com conversão da 1. */
export const VERSAO_ESPECIFICACAO = 1;

/**
 * Limites da especificação. São conferidos na validação (com código e caminho), não no esquema: a saída estruturada da
 * IA não aceita limite de tamanho, e o construtor mostra o erro no próprio campo.
 */
export const LIMITES_RELATORIO = {
  colunas: 40,
  filtros: 20,
  valoresPorFiltro: 50,
  tamanhoTexto: 200,
  niveisGrupo: 4,
  exibirPorGrupo: 4,
  totalizadores: 12,
  condicoesPorTotalizador: 4,
  ordenacao: 6,
  rotulo: 80,
  casasDecimais: 4,
  /** Dias do período (até 2 anos, como os painéis da gestão). */
  diasPeriodo: 732,
  /** Deslocamento do período relativo (em unidades: dias, semanas, meses ou anos). */
  deslocamentoPeriodo: 1000,
  nomeModelo: 120,
  descricaoModelo: 500,
  titulo: 120,
  linhasDoDetalhe: 3,
  /**
   * IA que monta a especificação (entrega 6): o tamanho do pedido, as tentativas (a primeira e as de correção), o prazo
   * do pedido inteiro e os limites de uso, contados em report_ai_requests (o do usuário na última hora; o da instituição
   * no dia, no fuso dela).
   */
  ia: { pedidoMinimo: 5, pedido: 1000, tentativas: 3, prazoMs: 90_000, porUsuarioPorHora: 20, porInstituicaoPorDia: 300 },
} as const;

/** Linhas por página na tela. Os totais e subtotais vêm prontos da API, de todas as linhas (não só as da página). */
export const TAMANHO_PAGINA_RELATORIO = 200;

/** Itens por página do histórico (GET /relatorios/historico). */
export const TAMANHO_PAGINA_HISTORICO = 50;

/**
 * Teto de linhas (de detalhe, no analítico; de grupo, no sintético). Na tela, o que passa do teto não aparece
 * (`truncado`), e os totais continuam sendo de todas as linhas. Na exportação nada é cortado: acima do teto do formato a
 * API recusa (LINHAS_DEMAIS) e pede um período ou filtro menor.
 */
export const TETO_LINHAS_RELATORIO = { tela: 10_000, pdf: 30_000, xlsx: 100_000, csv: 200_000 } as const;

/**
 * Teto do peso do PDF (docs/RELATORIOS.md, decisão 101), além do teto das linhas. O PDF fica na memória até o fim, e o
 * que pesa é o que se desenha (`pesoDoPdf`): cada linha com os textos dela mais um, cada grupo que começa folha nova com
 * 18 e cada outro grupo com 3. Calibrado com a folha pronta compactada (apps/api, exportacao/pdf.ts): o caso mais caro
 * por unidade são as folhas só com o cabeçalho do grupo (o AG09 sem agendados), até 0,5 KB por unidade no pico com o
 * lixo; dois terços do orçamento de 150 MB de um PDF (100 MB) dão uns 204.800. No teto, 11.109 folhas, de 87 a 104 MB
 * no pico (uns 70 MB vivos). As linhas custam bem menos (o AG02 com 30.000 linhas, uns 25 MB). Acima do teto, 422
 * LINHAS_DEMAIS (`recusaDoPdf`).
 */
export const TETO_PESO_PDF = 200_000;
/** Peso do grupo que começa folha nova (`quebraPagina`) e do grupo que não começa (a faixa do cabeçalho e o rodapé). */
const PESO_FOLHA = 18;
const PESO_GRUPO = 3;

/**
 * Por que o arquivo não sai: as linhas passam do teto do formato ('linhas'); o PDF pesa demais ('peso'); os grupos do
 * PDF, cada um com a sua folha, pesam quase tudo ('paginas').
 */
export type MotivoLinhasDemais = 'linhas' | 'peso' | 'paginas';

/**
 * Detalhes do 422 LINHAS_DEMAIS. `teto`: as linhas que o formato aceita; no PDF pesado ('peso'), na proporção do teto
 * do peso (com estas colunas e grupos, num período menor); 0 em 'paginas'.
 */
export interface DetalhesLinhasDemais {
  linhas: number;
  teto: number;
  formato: FormatoExportacao;
  motivo: MotivoLinhasDemais;
}

/** Mensagem do PDF recusado pelo peso (na API e no histórico, que não guarda o motivo): não são as linhas. */
export const MENSAGEM_PDF_GRANDE = 'O PDF ficaria grande demais (colunas, grupos ou páginas). Baixe em Excel (XLSX) ou CSV, ou use um período ou filtro menor.';
/** Mensagem do PDF recusado pelas páginas (motivo 'paginas'). */
export const MENSAGEM_PDF_PAGINAS = 'O PDF teria páginas demais (um grupo por página). Baixe em Excel (XLSX) ou CSV, ou use um período menor.';

type LayoutDoPeso = Pick<LayoutRelatorio, 'grupos' | 'detalhe'>;
type ResumoDoPeso = { totalLinhas: number; grupos: readonly { nivel: number }[] };

/** As duas partes do peso: as linhas (cada uma com os textos dela mais um) e os grupos (18 ou 3). */
function partesDoPeso(layout: LayoutDoPeso, resumo: ResumoDoPeso): { linhas: number; grupos: number } {
  const d = layout.detalhe;
  // No sintético (sem detalhe), as linhas são os grupos do último nível, com as colunas da linha dele; eles não vêm de
  // novo em `resumo.grupos`.
  const textos = d.modo === 'colunas' ? d.colunas.length : d.modo === 'linhas' ? d.linhas.length : (layout.grupos[layout.grupos.length - 1]?.linha?.length ?? 0);
  let grupos = 0;
  for (const g of resumo.grupos) grupos += layout.grupos[g.nivel - 1]?.quebraPagina ? PESO_FOLHA : PESO_GRUPO;
  return { linhas: resumo.totalLinhas * (textos + 1), grupos };
}

/**
 * O peso do PDF (`TETO_PESO_PDF`) pelo layout e pela contagem: as linhas, cada uma com os textos dela mais um (as
 * colunas do detalhe, as linhas de texto ou, no sintético, as colunas da linha), e os grupos (18 o que começa folha
 * nova, 3 os outros).
 */
export function pesoDoPdf(layout: LayoutDoPeso, resumo: ResumoDoPeso): number {
  const p = partesDoPeso(layout, resumo);
  return p.linhas + p.grupos;
}

/**
 * A recusa do PDF pelo peso (null: cabe). 'peso': o PDF vai até menos linhas, na proporção do teto (o mesmo relatório
 * num período menor), até o teto das linhas do PDF. 'paginas' (teto 0): os grupos pesam quase tudo, sozinhos passam do
 * teto ou, com eles, a proporção não chega a uma linha.
 */
export function recusaDoPdf(layout: LayoutDoPeso, resumo: ResumoDoPeso): { teto: number; motivo: 'peso' | 'paginas' } | null {
  const { linhas, grupos } = partesDoPeso(layout, resumo);
  const peso = linhas + grupos;
  if (peso <= TETO_PESO_PDF) return null;
  const teto = Math.min(TETO_LINHAS_RELATORIO.pdf, Math.floor((resumo.totalLinhas * TETO_PESO_PDF) / peso));
  if (grupos > TETO_PESO_PDF || teto < 1) return { teto: 0, motivo: 'paginas' };
  return { teto, motivo: 'peso' };
}

/** Última página possível da tela (o teto da tela em páginas de 200: 50); acima disso, o pedido nem passa da validação. */
export const PAGINA_MAXIMA_RELATORIO = Math.ceil(TETO_LINHAS_RELATORIO.tela / TAMANHO_PAGINA_RELATORIO);

/** Última página do histórico que se pede (10.000 páginas de 50 execuções): o número sem fim não chega ao banco. */
export const PAGINA_MAXIMA_HISTORICO = 10_000;

/** Tempo máximo da consulta (statement_timeout no pool só de leitura): a tela espera menos que a exportação. */
export const TEMPO_LIMITE_RELATORIO_MS = { tela: 15_000, exportacao: 60_000 } as const;

// ─── Tipos de campo, operadores e totalizadores ───────────────────────────────

/**
 * Tipo do campo. `data_hora` compara e agrupa pelo dia no fuso da instituição. `referencia` aponta para um cadastro
 * (unidade, profissional, agenda, usuário): o filtro usa o id, escolhido na lista de opções, e a linha mostra o nome.
 * `codigo` é identificador para exibir e filtrar (CNES, CBO, protocolo, código do legado): compara como texto, sem soma.
 */
export const TIPOS_CAMPO = ['texto', 'numero', 'data', 'data_hora', 'hora', 'booleano', 'enumeracao', 'referencia', 'codigo'] as const;
export type TipoCampo = (typeof TIPOS_CAMPO)[number];

export const OPERADORES = ['igual', 'diferente', 'contem', 'nao_contem', 'comeca_com', 'maior', 'maior_igual', 'menor', 'menor_igual', 'entre', 'vazio', 'nao_vazio'] as const;
export type Operador = (typeof OPERADORES)[number];

/**
 * Quantos valores o operador leva. `lista`: um ou mais, com OU entre eles ("é Agendado ou Confirmado"); em "não é" e
 * "não contém", nenhum deles, e a linha sem valor entra ("não é Cancelado" inclui a linha sem situação). `dois`: o
 * inicial e o final, os dois inclusive. Entre filtros diferentes vale sempre o E.
 */
export const ARIDADE_OPERADOR: Record<Operador, 'lista' | 'um' | 'dois' | 'nenhum'> = {
  igual: 'lista',
  diferente: 'lista',
  contem: 'lista',
  nao_contem: 'lista',
  comeca_com: 'lista',
  maior: 'um',
  maior_igual: 'um',
  menor: 'um',
  menor_igual: 'um',
  entre: 'dois',
  vazio: 'nenhum',
  nao_vazio: 'nenhum',
};

const ORDEM: readonly Operador[] = ['igual', 'diferente', 'maior', 'maior_igual', 'menor', 'menor_igual', 'entre', 'vazio', 'nao_vazio'];

/**
 * Operadores de cada tipo (o campo pode restringir mais: CPF e CNS só aceitam "é" e "vazio"). Texto compara sem
 * diferença de maiúsculas e acentos; data e data e hora recebem o dia (AAAA-MM-DD); hora recebe HH:MM.
 */
export const OPERADORES_POR_TIPO: Record<TipoCampo, readonly Operador[]> = {
  texto: ['igual', 'diferente', 'contem', 'nao_contem', 'comeca_com', 'vazio', 'nao_vazio'],
  numero: ORDEM,
  data: ORDEM,
  data_hora: ORDEM,
  hora: ['igual', 'maior', 'maior_igual', 'menor', 'menor_igual', 'entre', 'vazio', 'nao_vazio'],
  booleano: ['igual', 'vazio', 'nao_vazio'],
  enumeracao: ['igual', 'diferente', 'vazio', 'nao_vazio'],
  referencia: ['igual', 'diferente', 'vazio', 'nao_vazio'],
  codigo: ['igual', 'diferente', 'comeca_com', 'vazio', 'nao_vazio'],
};

const ROTULOS_OPERADOR: Record<Operador, string> = {
  igual: 'é',
  diferente: 'não é',
  contem: 'contém',
  nao_contem: 'não contém',
  comeca_com: 'começa com',
  maior: 'maior que',
  maior_igual: 'maior ou igual a',
  menor: 'menor que',
  menor_igual: 'menor ou igual a',
  entre: 'entre',
  vazio: 'está vazio',
  nao_vazio: 'está preenchido',
};
const ROTULOS_OPERADOR_TEMPORAL: Partial<Record<Operador, string>> = { maior: 'depois de', maior_igual: 'a partir de', menor: 'antes de', menor_igual: 'até' };

/** Rótulo do operador para a tela, o cabeçalho do PDF e a IA ("Data agendada a partir de 01/03/2026"). */
export function rotuloOperador(operador: Operador, tipo: TipoCampo): string {
  const temporal = tipo === 'data' || tipo === 'data_hora' || tipo === 'hora';
  return (temporal ? ROTULOS_OPERADOR_TEMPORAL[operador] : undefined) ?? ROTULOS_OPERADOR[operador];
}

/**
 * Funções dos totalizadores. Contagem, contagem distinta e soma de um grupo sem linhas dão 0; média, menor e maior dão
 * vazio. `derivado` calcula com dois totalizadores do mesmo nível (por linha no sintético, por grupo e no total geral).
 */
export const FUNCOES_TOTALIZADOR = ['contagem', 'contagem_distinta', 'soma', 'media', 'minimo', 'maximo', 'derivado'] as const;
export type FuncaoTotalizador = (typeof FUNCOES_TOTALIZADOR)[number];
export const ROTULOS_FUNCAO_TOTALIZADOR: Record<FuncaoTotalizador, string> = {
  contagem: 'Quantidade',
  contagem_distinta: 'Quantidade sem repetir',
  soma: 'Soma',
  media: 'Média',
  minimo: 'Menor valor',
  maximo: 'Maior valor',
  derivado: 'Cálculo entre totais',
};

/** Operações do totalizador derivado: a − b, a + b, a ÷ b e 100 × a ÷ b (divisão por zero ou vazio dá vazio; na soma e na subtração, o vazio conta como 0). */
export const OPERACOES_DERIVADAS = ['subtracao', 'adicao', 'divisao', 'percentual'] as const;
export type OperacaoDerivada = (typeof OPERACOES_DERIVADAS)[number];
export const ROTULOS_OPERACAO_DERIVADA: Record<OperacaoDerivada, string> = { subtracao: 'menos', adicao: 'mais', divisao: 'dividido por', percentual: 'em % de' };

/** Funções que cada tipo aceita (além da contagem, que não leva campo). O campo ainda precisa de `totaliza`. */
export const FUNCOES_POR_TIPO: Record<TipoCampo, readonly FuncaoTotalizador[]> = {
  texto: ['contagem_distinta'],
  numero: ['contagem_distinta', 'soma', 'media', 'minimo', 'maximo'],
  data: ['contagem_distinta', 'minimo', 'maximo'],
  data_hora: ['contagem_distinta', 'minimo', 'maximo'],
  hora: ['contagem_distinta', 'minimo', 'maximo'],
  booleano: ['contagem_distinta'],
  enumeracao: ['contagem_distinta'],
  referencia: ['contagem_distinta'],
  codigo: ['contagem_distinta'],
};

/**
 * Tipo do valor do totalizador: número, menos o menor e o maior de data, data e hora ou hora, que têm o tipo do campo
 * (o valor vem como o do campo: AAAA-MM-DD, AAAA-MM-DDTHH:MM, HH:MM). Só os numéricos entram no cálculo derivado.
 */
export function tipoDoTotalizador(t: { funcao: FuncaoTotalizador; campo?: string | null }, fonte: { campos: readonly { chave: string; tipo: TipoCampo }[] } | undefined): TipoCampo {
  if ((t.funcao === 'minimo' || t.funcao === 'maximo') && t.campo) {
    const tipo = fonte?.campos.find((c) => c.chave === t.campo)?.tipo;
    if (tipo === 'data' || tipo === 'data_hora' || tipo === 'hora') return tipo;
  }
  return 'numero';
}

/** Granularidade do agrupamento por data, no fuso da instituição: o valor do grupo é AAAA-MM-DD, AAAA-MM ou AAAA. */
export const GRANULARIDADES = ['dia', 'mes', 'ano'] as const;
export type Granularidade = (typeof GRANULARIDADES)[number];
export const ROTULOS_GRANULARIDADE: Record<Granularidade, string> = { dia: 'Dia', mes: 'Mês', ano: 'Ano' };

/** Analítico: uma linha por registro, com quebras e subtotais. Sintético: uma linha por grupo do último nível, com os totais. */
export const MODOS_RELATORIO = ['analitico', 'sintetico'] as const;
export type ModoRelatorio = (typeof MODOS_RELATORIO)[number];
export const ROTULOS_MODO_RELATORIO: Record<ModoRelatorio, string> = { analitico: 'Analítico (uma linha por registro)', sintetico: 'Sintético (uma linha por grupo)' };

export const DIRECOES_ORDENACAO = ['asc', 'desc'] as const;
export type DirecaoOrdenacao = (typeof DIRECOES_ORDENACAO)[number];

/** Unidade do período relativo. A semana vai de segunda a domingo. */
export const UNIDADES_PERIODO = ['dia', 'semana', 'mes', 'ano'] as const;
export type UnidadePeriodo = (typeof UNIDADES_PERIODO)[number];

// ─── Valores das enumerações ──────────────────────────────────────────────────

/** Valor de uma enumeração do catálogo, com o rótulo das telas. */
export interface ValorEnumeracao {
  valor: string;
  rotulo: string;
}

export const ROTULOS_SEXO = { M: 'Masculino', F: 'Feminino' } as const;
export const ROTULOS_DIA_SEMANA = { '0': 'Domingo', '1': 'Segunda-feira', '2': 'Terça-feira', '3': 'Quarta-feira', '4': 'Quinta-feira', '5': 'Sexta-feira', '6': 'Sábado' } as const;
/** Como na tela da agenda (SITUACOES_AGENDAMENTO): a chegada registrada aparece como "Chegou". */
export const ROTULOS_SITUACAO_AGENDAMENTO = SITUACOES_DA_AGENDA;
/**
 * Tipos de vaga do sistema (slot_types.system). A instituição cadastra outros: o campo aceita o código de fora da lista
 * (a lista de opções `tipos_vaga` traz o cadastro inteiro), e a coluna "Nome do tipo de vaga" traz o rótulo cadastrado.
 */
export const ROTULOS_TIPO_VAGA = TIPOS_VAGA_SISTEMA;
/** Canais da marcação, da confirmação, do cancelamento e da remarcação (CANAIS_AGENDAMENTO; CHECK das colunas na 0036). */
export const ROTULOS_CANAL_AGENDAMENTO = CANAIS_AGENDAMENTO;
/** O que o evento do histórico registrou (AG08): a remarcação de um agendamento ou o remanejamento em lote. */
export const ROTULOS_TIPO_REMARCACAO = { REMARCADO: 'Remarcação', REMANEJADO: 'Remanejamento em lote' } as const;
/**
 * Por que o dia inteiro da agenda fechou, pela descrição que a linha do dia guarda (a mesma leitura de fechamentoDaLinha,
 * na API da agenda). A descrição não separa o feriado do ponto facultativo; o motivo digitado do bloqueio e da ausência
 * não sai no relatório.
 */
export const ROTULOS_MOTIVO_FECHAMENTO = {
  FERIADO: 'Feriado ou ponto facultativo',
  AUSENCIA: MOTIVOS_FECHAMENTO.AUSENCIA,
  BLOQUEIO: MOTIVOS_FECHAMENTO.BLOQUEIO,
  AGENDA_ENCERRADA: MOTIVOS_FECHAMENTO.AGENDA_ENCERRADA,
  PROFISSIONAL_INATIVO: MOTIVOS_FECHAMENTO.PROFISSIONAL_INATIVO,
} as const;
/** Como a linha do dia nasceu (schedule_days.source). */
export const ROTULOS_ORIGEM_DIA = { GRADE: 'Grade da agenda', LEGADO: 'Cotas do sistema anterior', MIGRACAO: 'Conversão dos agendamentos anteriores' } as const;
export const ROTULOS_TIPO_ATENDIMENTO = { AMBULATORIAL: 'Ambulatorial', URGENCIA: 'Urgência', INTERNACAO: 'Internação', DOMICILIAR: 'Domiciliar', ODONTOLOGICO: 'Odontológico' } as const;
/** Como na tela do atendimento. */
export const ROTULOS_SITUACAO_ATENDIMENTO = { ABERTO: 'Aguardando', TRIADO: 'Classificado', EM_ATENDIMENTO: 'Em atendimento', ENCERRADO: 'Encerrado', CANCELADO: 'Cancelado', EVADIU: 'Evasão' } as const;
export const ROTULOS_DESFECHO_ATENDIMENTO = { ALTA: 'Alta', INTERNACAO: 'Internação', ENCAMINHAMENTO: 'Encaminhamento', TRANSFERENCIA: 'Transferência', OBITO: 'Óbito', EVASAO: 'Evasão' } as const;
export const ROTULOS_COR_RISCO = { VERMELHO: 'Vermelho', LARANJA: 'Laranja', AMARELO: 'Amarelo', VERDE: 'Verde', AZUL: 'Azul' } as const;
export const ROTULOS_TIPO_SOLICITACAO = { CONSULTA: 'Consulta', EXAME: 'Exame', PROCEDIMENTO: 'Procedimento' } as const;
/**
 * Linhas da fonte de conferência (AG09): o agendamento, o atendimento aberto sem agendamento ou o dia de agenda aberta
 * (sem pessoa nem horário: marca o profissional e o dia em que houve agenda, para o grupo aparecer sem ninguém marcado).
 * O dia de agenda só entra quando um filtro `igual` do registro o pede (a especificação de antes da 0039 não o traz).
 */
export const ROTULOS_REGISTRO_CONFERENCIA = { AGENDAMENTO: 'Agendamento', SEM_AGENDAMENTO: 'Atendimento sem agendamento', DIA_AGENDA: 'Dia de agenda' } as const;
/**
 * Resultado do atendimento, como a "Situação" do AG09 do legado: "Atendido" (realizado) ou "Não Atendido" (o atendimento
 * existe e não foi realizado: aberto, com o preceptor, encerrado sem registro ou evasão); sem atendimento, vazio.
 */
export const ROTULOS_RESULTADO_ATENDIMENTO = { ATENDIDO: 'Atendido', NAO_ATENDIDO: 'Não Atendido' } as const;
/**
 * A situação que a lista de atendimentos mostra (situacaoExibidaDoAtendimento, os chips da tela), sem o cancelado (fora
 * da fonte): o encerrado aparece como realizado, aguardando o preceptor ou encerrado sem registro.
 */
export const ROTULOS_SITUACAO_TELA_ATENDIMENTO = {
  ABERTO: SITUACOES_EXIBIDAS_ATENDIMENTO.ABERTO,
  TRIADO: SITUACOES_EXIBIDAS_ATENDIMENTO.TRIADO,
  EM_ATENDIMENTO: SITUACOES_EXIBIDAS_ATENDIMENTO.EM_ATENDIMENTO,
  REALIZADO: SITUACOES_EXIBIDAS_ATENDIMENTO.REALIZADO,
  AGUARDANDO_PRECEPTOR: SITUACOES_EXIBIDAS_ATENDIMENTO.AGUARDANDO_PRECEPTOR,
  ENCERRADO_SEM_REGISTRO: SITUACOES_EXIBIDAS_ATENDIMENTO.ENCERRADO_SEM_REGISTRO,
  EVADIU: SITUACOES_EXIBIDAS_ATENDIMENTO.EVADIU,
} as const;
/**
 * Os registros do acadêmico no atendimento, como a fila do preceptor os vê (situacaoDoRegistro): algum aguardando o
 * preceptor; senão algum devolvido para correção; senão algum que ele ainda escreve (o rascunho que não enviou, ou o
 * atendimento que conduz sem registro); senão validado. Sem acadêmico nenhum: "Sem acadêmico".
 */
export const ROTULOS_REVISAO_PRECEPTOR = {
  SEM_ACADEMICO: 'Sem acadêmico',
  COM_ACADEMICO: 'Com o acadêmico',
  AGUARDANDO_PRECEPTOR: SITUACOES_REGISTRO.AGUARDANDO_PRECEPTOR,
  DEVOLVIDO: SITUACOES_REGISTRO.DEVOLVIDO,
  VALIDADO: SITUACOES_REGISTRO.VALIDADO,
} as const;
/**
 * A situação do encaminhamento que a tela mostra (situacaoExibidaDoEncaminhamento), na ordem dos chips da lista: o
 * interno agendado segue o agendamento no fim da cadeia das remarcações.
 */
export const ROTULOS_SITUACAO_ENCAMINHAMENTO = {
  AGUARDANDO_VAGA: SITUACOES_EXIBIDAS_ENCAMINHAMENTO.AGUARDANDO_VAGA,
  EMITIDO: SITUACOES_EXIBIDAS_ENCAMINHAMENTO.EMITIDO,
  AGENDADO: SITUACOES_EXIBIDAS_ENCAMINHAMENTO.AGENDADO,
  NAO_COMPARECEU: SITUACOES_EXIBIDAS_ENCAMINHAMENTO.NAO_COMPARECEU,
  AGENDAMENTO_CANCELADO: SITUACOES_EXIBIDAS_ENCAMINHAMENTO.AGENDAMENTO_CANCELADO,
  REALIZADO: SITUACOES_EXIBIDAS_ENCAMINHAMENTO.REALIZADO,
  CONTRARREFERENCIA: SITUACOES_EXIBIDAS_ENCAMINHAMENTO.CONTRARREFERENCIA,
  CANCELADO: SITUACOES_EXIBIDAS_ENCAMINHAMENTO.CANCELADO,
} as const;
/** A via do encaminhamento com o rótulo curto da lista (o interno marca na agenda da instituição; o externo sai com a guia). */
export const ROTULOS_VIA_ENCAMINHAMENTO = { INTERNO: 'Interno', EXTERNO: 'Externo' } as const;
export const ROTULOS_TIPO_DESTINO = TIPOS_DESTINO;
/** De onde veio a informação do óbito (patients.deceased_source; as observações não saem no relatório). */
export const ROTULOS_FONTE_OBITO = FONTE_OBITO;

const opcoesDe = (mapa: Readonly<Record<string, string>>): ValorEnumeracao[] => Object.entries(mapa).map(([valor, rotulo]) => ({ valor, rotulo }));

const SEXOS = opcoesDe(ROTULOS_SEXO);
const DIAS = opcoesDe(ROTULOS_DIA_SEMANA);
const FAIXAS = FAIXAS_ETARIAS.map((f) => ({ valor: f.chave, rotulo: f.rotulo }));
const RACAS = opcoesDe(RACA_COR);
const SITUACOES_CADASTRO = opcoesDe(SITUACAO_CADASTRO);
const CANAIS = opcoesDe(ROTULOS_CANAL_AGENDAMENTO);
const PAPEIS = opcoesDe(ROLE_LABELS);
const SISTEMAS = opcoesDe(SISTEMA_LEGADO);
const CBOS = CBO_SUGESTOES.map((c) => ({ valor: c.code, rotulo: c.label }));
const PEDIDOS_REGULACAO = [...ESPECIALIDADES.map((e) => ({ valor: e.codigo, rotulo: e.nome })), ...PROCEDIMENTOS_REGULADOS.map((p) => ({ valor: p.codigo, rotulo: p.nome }))];
const PRIORIDADES_REGULACAO = Object.entries(PRIORIDADES).map(([valor, p]) => ({ valor, rotulo: p.label }));

// ─── Catálogo ─────────────────────────────────────────────────────────────────

/**
 * Fontes de dados. As chaves ficam gravadas nos modelos salvos e no histórico: não se renomeiam nem mudam de sentido
 * (`encaminhamentos` continua sendo as solicitações à regulação; os encaminhamentos do atendimento, da entrega 3, são
 * `referencias`). Cada fonte tem, na API, as views próprias (bi.rel_*, migrações 0037, 0039 e 0040) e o SQL fixo de cada
 * campo; a especificação nunca leva SQL.
 */
export const FONTES_RELATORIO = ['pessoas', 'agendamentos', 'remarcacoes', 'vagas', 'atendimentos', 'referencias', 'encaminhamentos', 'conferencia'] as const;
export type FonteRelatorio = (typeof FONTES_RELATORIO)[number];

/**
 * Sensibilidade do campo. `pessoal`: dado de identificação, contato ou endereço da pessoa (pede paciente.ler, que todos
 * os papéis têm, e entra no aviso de dado pessoal). `clinico`: dado do prontuário (pede prontuario.ler).
 */
export type SensibilidadeCampo = 'administrativo' | 'pessoal' | 'clinico';

/**
 * Listas da rota de opções (GET /relatorios/opcoes/:lista), já limitadas ao escopo do usuário. `unidades_solicitantes`:
 * todas as unidades que podem pedir (as da rede e as externas), porque a solicitante não limita o escopo;
 * `tipos_vaga`: o cadastro dos tipos de vaga (os do sistema e os da instituição).
 */
export const LISTAS_OPCOES = ['unidades', 'profissionais', 'agendas', 'usuarios', 'unidades_solicitantes', 'tipos_vaga'] as const;
export type ListaOpcoes = (typeof LISTAS_OPCOES)[number];

export type MascaraCampo = 'cpf' | 'cns' | 'telefone' | 'cep';

/**
 * O campo existe no contrato, mas o modelo atual ainda não tem o dado: fica fora do catálogo do usuário até a entrega
 * (`novoCampo(..., { pendencia: { entrega, motivo } })`). Desde a entrega 4 nenhum campo está pendente: o código do
 * atendimento, o último, veio com a entrega 3 (0038) e entrou nas views na 0039.
 */
export interface PendenciaCampo {
  entrega: number;
  motivo: string;
}

export interface CampoCatalogo {
  /** Chave estável (fica nos modelos salvos): letras minúsculas, números e _. */
  chave: string;
  rotulo: string;
  /** O que o campo traz, para a tela e para a IA. */
  descricao: string;
  tipo: TipoCampo;
  sensibilidade: SensibilidadeCampo;
  /** Permissões exigidas além das da fonte (qualquer uma); vazio: basta a fonte. */
  permissoes: readonly Permission[];
  operadores: readonly Operador[];
  /** Serve para agrupar (quebra com cabeçalho e subtotal). */
  agrupa: boolean;
  /** Serve de campo de totalizador (soma, média, contagem distinta...), conforme FUNCOES_POR_TIPO. */
  totaliza: boolean;
  ordena: boolean;
  /** Valores da enumeração, com o rótulo. */
  valores?: readonly ValorEnumeracao[];
  /** A enumeração aceita valor fora da lista (CBO, canal): a lista só sugere e dá o nome. */
  valoresAbertos?: boolean;
  /** Na referência: a lista de opções do filtro. Na enumeração aberta: a lista que completa as sugestões (os tipos de vaga). */
  lista?: ListaOpcoes;
  mascara?: MascaraCampo;
  /**
   * O maior valor do código de formato fixo (o protocolo, "ENC-0000-000000"; o código SIGTAP, "0000000000"): no PDF do
   * construtor, a coluna fica com a largura dele quando a página tem espaço, e o código não sai cortado (cortado no fim,
   * dois protocolos saem iguais).
   */
  maiorValor?: string;
  casasDecimais?: number;
  /** Unidade do número ("anos", "min", "dias"), para o título da coluna. */
  unidadeMedida?: string;
  /** Entra nas colunas quando o construtor começa um relatório novo da fonte. */
  padrao?: boolean;
  pendencia?: PendenciaCampo;
}

export interface FonteCatalogo {
  chave: FonteRelatorio;
  rotulo: string;
  descricao: string;
  /** Quem vê a fonte (qualquer uma): as mesmas permissões da tela equivalente. */
  permissoes: readonly Permission[];
  /** Tela que mostra os mesmos dados hoje: o relatório nunca mostra o que ela não mostraria. */
  telaEquivalente: string;
  /**
   * Campos de unidade que limitam o escopo (OU): sem acesso à rede, a linha entra se um deles for a unidade da sessão.
   * Vazio: cadastro da rede, sem limite por unidade (como a tela de Pessoas).
   */
  escopoUnidade: readonly string[];
  /** Permissões que também abrem a rede inteira nesta fonte (além de relatorios.rede), como na tela equivalente. */
  redeTambemCom: readonly Permission[];
  /** Campo do período quando a especificação não diz qual. */
  campoPeriodo: string;
  /** Campos de data aceitos no período. */
  camposPeriodo: readonly string[];
  periodoObrigatorio: boolean;
  campos: readonly CampoCatalogo[];
  /**
   * Chave da instituição que a fonte pede ligada (CHAVES_DO_CATALOGO). Desligada, a fonte sai do catálogo do usuário e o
   * motor a trata como fonte sem permissão (FONTE_NAO_PERMITIDA, com a mensagem da chave).
   */
  exigeChave?: ChaveDoCatalogo;
}

/**
 * Chaves da instituição que mudam o catálogo, com o motivo que a tela e o erro mostram. `regulacao`: a regulação própria
 * (settings.regulacaoEnabled; ausente, ligada). A UNIRG não usa: com ela desligada, a fonte Solicitações à regulação sai
 * do catálogo.
 */
export const CHAVES_DO_CATALOGO = { regulacao: 'a regulação própria está desligada na instituição' } as const;
export type ChaveDoCatalogo = keyof typeof CHAVES_DO_CATALOGO;
/** O estado das chaves da instituição (a API lê dos settings); a chave ausente conta como ligada. */
export type ChavesDoCatalogo = Partial<Record<ChaveDoCatalogo, boolean>>;

const PERMISSAO_DA_SENSIBILIDADE: Record<SensibilidadeCampo, readonly Permission[]> = { administrativo: [], pessoal: ['paciente.ler'], clinico: ['prontuario.ler'] };
const AGRUPA_POR_TIPO: Record<TipoCampo, boolean> = {
  texto: false,
  numero: false,
  data: true,
  data_hora: true,
  hora: false,
  booleano: true,
  enumeracao: true,
  referencia: true,
  codigo: false,
};

/** Tipos que servem de campo de totalizador sem dizer: número (soma, média...), data e hora (menor, maior) e referência (contagem distinta). */
const TOTALIZA_POR_TIPO: readonly TipoCampo[] = ['numero', 'data', 'data_hora', 'hora', 'referencia'];

type OpcoesCampo = Partial<Omit<CampoCatalogo, 'chave' | 'rotulo' | 'tipo' | 'descricao'>>;

function novoCampo(chave: string, rotulo: string, tipo: TipoCampo, descricao: string, opcoes: OpcoesCampo = {}): CampoCatalogo {
  const sensibilidade = opcoes.sensibilidade ?? 'administrativo';
  return {
    ...opcoes,
    chave,
    rotulo,
    descricao,
    tipo,
    sensibilidade,
    permissoes: opcoes.permissoes ?? PERMISSAO_DA_SENSIBILIDADE[sensibilidade],
    operadores: opcoes.operadores ?? OPERADORES_POR_TIPO[tipo],
    agrupa: opcoes.agrupa ?? AGRUPA_POR_TIPO[tipo],
    totaliza: opcoes.totaliza ?? TOTALIZA_POR_TIPO.includes(tipo),
    ordena: opcoes.ordena ?? true,
  };
}

const SO_IGUAL: readonly Operador[] = ['igual', 'vazio', 'nao_vazio'];
const TELEFONE: readonly Operador[] = ['contem', 'comeca_com', 'vazio', 'nao_vazio'];

/**
 * A unidade (referência), o CNES e o código de exibição (docs/AGENDA.md, seção 13): o do sistema anterior, na unidade
 * migrada, ou o CNES (a entrega 4 confirma com a UNIRG).
 */
function camposUnidade(chave: string, rotulo: string, descricao: string, opcoes: { padrao?: boolean; lista?: ListaOpcoes } = {}): CampoCatalogo[] {
  return [
    novoCampo(chave, rotulo, 'referencia', descricao, { lista: opcoes.lista ?? 'unidades', padrao: opcoes.padrao }),
    novoCampo(`${chave}_cnes`, `CNES (${rotulo.toLowerCase()})`, 'codigo', `CNES da ${rotulo.toLowerCase()}.`, { agrupa: true }),
    novoCampo(`${chave}_codigo`, `Código (${rotulo.toLowerCase()})`, 'codigo', `Código da ${rotulo.toLowerCase()}: o do sistema anterior, na unidade migrada, ou o CNES.`, { agrupa: true }),
  ];
}

/** O profissional (referência) e o código dele no sistema anterior (o vínculo da importação das agendas). */
function camposProfissional(chave: string, rotulo: string, descricao: string, opcoes: { padrao?: boolean } = {}): CampoCatalogo[] {
  return [
    novoCampo(chave, rotulo, 'referencia', descricao, { lista: 'profissionais', padrao: opcoes.padrao }),
    novoCampo(`${chave}_codigo`, `Código (${rotulo.toLowerCase()})`, 'codigo', `Código do ${rotulo.toLowerCase()} no sistema anterior (vazio para quem não veio de lá).`),
  ];
}

/** A agenda (referência) e o código dela (sequencial na instituição; o da agenda importada é o do sistema anterior). */
function camposAgenda(descricao: string, opcoes: { padrao?: boolean } = {}): CampoCatalogo[] {
  return [
    novoCampo('agenda', 'Agenda', 'referencia', descricao, { lista: 'agendas', padrao: opcoes.padrao }),
    novoCampo('agenda_codigo', 'Código da agenda', 'codigo', 'Código da agenda (o do sistema anterior, na agenda importada).', { agrupa: true }),
  ];
}

/** A especialidade (o nome do CBO, pela lista de sugestões) e o código. `cbo`: o rótulo e a descrição do código, quando a fonte tem mais de um CBO. */
function camposEspecialidade(descricao: string, cbo: { rotulo: string; descricao: string } = { rotulo: 'CBO', descricao: 'Código da ocupação (CBO 2002).' }): CampoCatalogo[] {
  return [
    novoCampo('especialidade', 'Especialidade', 'enumeracao', `${descricao} Fora da lista de sugestões, aparece só o código.`, { valores: CBOS, valoresAbertos: true }),
    novoCampo('cbo', cbo.rotulo, 'codigo', cbo.descricao),
  ];
}

function camposPaciente(quando: string, opcoes: { contato?: boolean; prontuario?: boolean } = {}): CampoCatalogo[] {
  const pessoal = { sensibilidade: 'pessoal' } as const;
  return [
    novoCampo('paciente', 'Paciente', 'texto', 'Nome social, quando houver, ou o nome civil (como nas telas).', { ...pessoal, padrao: true, totaliza: true }),
    novoCampo('paciente_codigo', 'Código do paciente', 'codigo', 'Código do cadastro no sistema anterior (vazio no cadastro feito no OmniSaúde).', pessoal),
    ...(opcoes.prontuario ? [novoCampo('prontuario', 'Prontuário', 'codigo', 'Número do prontuário da pessoa na unidade realizadora (o mais antigo, quando há mais de um).', pessoal)] : []),
    novoCampo('paciente_cpf', 'CPF do paciente', 'codigo', 'CPF (no filtro, só os números).', { ...pessoal, mascara: 'cpf', operadores: SO_IGUAL }),
    novoCampo('paciente_cns', 'CNS do paciente', 'codigo', 'Cartão Nacional de Saúde.', { ...pessoal, mascara: 'cns', operadores: SO_IGUAL }),
    novoCampo('paciente_sexo', 'Sexo', 'enumeracao', 'Sexo do cadastro.', { ...pessoal, valores: SEXOS }),
    novoCampo('paciente_data_nascimento', 'Data de nascimento', 'data', 'Data de nascimento do paciente.', { ...pessoal, agrupa: false }),
    novoCampo('paciente_idade', 'Idade', 'numero', `Idade completa ${quando}.`, { ...pessoal, unidadeMedida: 'anos', casasDecimais: 0 }),
    novoCampo('paciente_faixa_etaria', 'Faixa etária', 'enumeracao', `Faixa etária ${quando}.`, { ...pessoal, valores: FAIXAS }),
    ...(opcoes.contato
      ? [
          novoCampo('paciente_telefone', 'Celular', 'texto', 'Celular do cadastro.', { ...pessoal, mascara: 'telefone', operadores: TELEFONE }),
          novoCampo('paciente_telefone_fixo', 'Telefone fixo', 'texto', 'Telefone fixo do cadastro.', { ...pessoal, mascara: 'telefone', operadores: TELEFONE }),
        ]
      : []),
    novoCampo('paciente_municipio', 'Município', 'texto', 'Município do endereço do paciente.', { ...pessoal, agrupa: true }),
    novoCampo('paciente_uf', 'UF', 'codigo', 'UF do endereço do paciente.', { ...pessoal, agrupa: true }),
  ];
}

const SITUACOES_AGENDAMENTO = opcoesDe(ROTULOS_SITUACAO_AGENDAMENTO);
const SITUACOES_ATENDIMENTO = opcoesDe(ROTULOS_SITUACAO_ATENDIMENTO);
const RESULTADOS_ATENDIMENTO = opcoesDe(ROTULOS_RESULTADO_ATENDIMENTO);

/**
 * O atendimento ligado ao agendamento (a regra da entrega 3, docs/ATENDIMENTO.md, seção 11; o cancelado, aberto por
 * engano, não conta em nada): o código, o resultado, o executado e as duas contas de comparecimento. "Não compareceu" é
 * a leitura da entrega 4 (o agendado que não virou atendimento realizado; a chave antiga ficou para os modelos salvos);
 * a falta lançada é só a situação "Faltou" (os "Não Executados" do AG07).
 */
function camposDoAtendimentoLigado(): CampoCatalogo[] {
  return [
    novoCampo('atendimento_codigo', 'Código do atendimento', 'codigo', 'Código do atendimento (vazio quando não há atendimento).'),
    novoCampo(
      'resultado_atendimento',
      'Resultado do atendimento',
      'enumeracao',
      'Atendido (atendimento realizado), Não Atendido (o atendimento existe e não foi realizado) ou vazio, sem atendimento: a "Situação" do AG09.',
      {
        valores: RESULTADOS_ATENDIMENTO,
      },
    ),
    novoCampo('executado', 'Executado', 'booleano', 'O atendimento foi realizado: encerrado com registro assinado (o atestado sozinho não conta) e nada com o preceptor; o importado traz o do sistema anterior.'),
    novoCampo('nao_compareceu', 'Falta lançada', 'booleano', 'Falta lançada no agendamento (situação "Faltou"): os "Não Executados" do AG07.'),
    novoCampo(
      'nao_compareceu_sem_atendimento',
      'Não compareceu',
      'booleano',
      'Agendamento (nem cancelado nem remarcado) que não virou atendimento realizado: a falta lançada, o agendado sem baixa, a chegada desfeita e o atendimento aberto, com o preceptor, encerrado sem registro ou com evasão (o "Não Compareceram" do AG09).',
    ),
  ];
}

const PESSOAS: FonteCatalogo = {
  chave: 'pessoas',
  rotulo: 'Pessoas',
  descricao: 'Cadastro das pessoas atendidas na rede (os cadastros unificados em outro não entram).',
  permissoes: ['paciente.cadastrar', 'paciente.unificar', 'prontuario.ler'],
  telaEquivalente: 'Pessoas (/pessoas)',
  escopoUnidade: [],
  redeTambemCom: [],
  campoPeriodo: 'cadastrado_em',
  camposPeriodo: ['cadastrado_em', 'atualizado_em', 'data_obito', 'situacao_alterada_em'],
  periodoObrigatorio: false,
  campos: [
    novoCampo('codigo', 'Código', 'codigo', 'Código do cadastro no sistema anterior, quando veio da migração.', { padrao: true }),
    novoCampo('nome', 'Nome', 'texto', 'Nome social, quando houver, ou o nome civil (como nas telas).', { sensibilidade: 'pessoal', padrao: true }),
    novoCampo('nome_civil', 'Nome civil', 'texto', 'Nome do registro civil.', { sensibilidade: 'pessoal' }),
    novoCampo('nome_social', 'Nome social', 'texto', 'Nome social, quando informado.', { sensibilidade: 'pessoal' }),
    novoCampo('cpf', 'CPF', 'codigo', 'CPF (no filtro, só os números).', { sensibilidade: 'pessoal', mascara: 'cpf', operadores: SO_IGUAL, padrao: true }),
    novoCampo('cns', 'CNS', 'codigo', 'Cartão Nacional de Saúde.', { sensibilidade: 'pessoal', mascara: 'cns', operadores: SO_IGUAL, padrao: true }),
    novoCampo('data_nascimento', 'Data de nascimento', 'data', 'Data de nascimento.', { sensibilidade: 'pessoal', padrao: true }),
    novoCampo('idade', 'Idade', 'numero', 'Idade completa hoje, no fuso da instituição.', { sensibilidade: 'pessoal', unidadeMedida: 'anos', casasDecimais: 0 }),
    novoCampo('faixa_etaria', 'Faixa etária', 'enumeracao', 'Faixa etária hoje (as mesmas da conferência da migração).', { sensibilidade: 'pessoal', valores: FAIXAS }),
    novoCampo('sexo', 'Sexo', 'enumeracao', 'Sexo do cadastro.', { sensibilidade: 'pessoal', valores: SEXOS, padrao: true }),
    novoCampo('raca_cor', 'Raça/cor', 'enumeracao', 'Raça/cor (classificação do IBGE).', { sensibilidade: 'pessoal', valores: RACAS }),
    novoCampo('etnia', 'Etnia', 'codigo', 'Código da etnia (4 dígitos da tabela do SUS), quando a raça/cor é indígena.', { sensibilidade: 'pessoal', agrupa: true }),
    novoCampo('nacionalidade', 'Nacionalidade', 'enumeracao', 'Nacionalidade do cadastro: 010 é a brasileira; a estrangeira aparece pelo código de 3 dígitos.', {
      sensibilidade: 'pessoal',
      valores: [{ valor: NACIONALIDADE_BRASILEIRA, rotulo: 'Brasileira' }],
      valoresAbertos: true,
    }),
    novoCampo('nome_mae', 'Nome da mãe', 'texto', 'Nome da mãe do cadastro.', { sensibilidade: 'pessoal' }),
    novoCampo('telefone', 'Celular', 'texto', 'Celular do cadastro.', { sensibilidade: 'pessoal', mascara: 'telefone', operadores: TELEFONE }),
    novoCampo('telefone_fixo', 'Telefone fixo', 'texto', 'Telefone fixo do cadastro.', { sensibilidade: 'pessoal', mascara: 'telefone', operadores: TELEFONE }),
    novoCampo('telefone_recado', 'Telefone de recado', 'texto', 'Telefone para recado.', { sensibilidade: 'pessoal', mascara: 'telefone', operadores: TELEFONE }),
    novoCampo('municipio', 'Município', 'texto', 'Município do endereço.', { sensibilidade: 'pessoal', agrupa: true }),
    novoCampo('uf', 'UF', 'codigo', 'UF do endereço.', { sensibilidade: 'pessoal', agrupa: true }),
    novoCampo('municipio_ibge', 'Código IBGE do município', 'codigo', 'Código IBGE do município do endereço.', { sensibilidade: 'pessoal', agrupa: true }),
    novoCampo('bairro', 'Bairro', 'texto', 'Bairro do endereço.', { sensibilidade: 'pessoal', agrupa: true }),
    novoCampo('situacao_rua', 'Em situação de rua', 'booleano', 'Pessoa em situação de rua, pelo cadastro.', { sensibilidade: 'pessoal' }),
    novoCampo('escolaridade', 'Escolaridade', 'enumeracao', 'Escolaridade do cadastro (a tabela do e-SUS).', { sensibilidade: 'pessoal', valores: opcoesDe(ESCOLARIDADE) }),
    novoCampo('situacao_trabalho', 'Situação no mercado de trabalho', 'enumeracao', 'Situação no mercado de trabalho do cadastro (a tabela do e-SUS).', {
      sensibilidade: 'pessoal',
      valores: opcoesDe(SITUACAO_TRABALHO),
    }),
    novoCampo('ocupacao', 'Ocupação (CBO)', 'codigo', 'Ocupação da pessoa (CBO 2002, 6 dígitos), como o cadastro registra.', { sensibilidade: 'pessoal', agrupa: true }),
    novoCampo('situacao_cadastro', 'Situação do cadastro', 'enumeracao', 'Ativo ou inativo.', { valores: SITUACOES_CADASTRO }),
    novoCampo('situacao_alterada_em', 'Situação alterada em', 'data_hora', 'Quando o cadastro foi inativado ou reativado pela última vez (vazio se nunca mudou; o motivo não sai).'),
    novoCampo('falecido', 'Falecido', 'booleano', 'O cadastro tem data de óbito.', { sensibilidade: 'pessoal' }),
    novoCampo('data_obito', 'Data do óbito', 'data', 'Data do óbito, quando registrada.', { sensibilidade: 'pessoal' }),
    novoCampo('fonte_obito', 'Fonte do óbito', 'enumeracao', 'De onde veio a informação do óbito (as observações não saem).', { sensibilidade: 'pessoal', valores: opcoesDe(ROTULOS_FONTE_OBITO) }),
    novoCampo('bolsa_familia', 'Bolsa Família', 'booleano', 'Beneficiário do Bolsa Família, pelo cadastro.', { sensibilidade: 'pessoal' }),
    novoCampo('sistema_origem', 'Sistema de origem', 'enumeracao', 'Sistema anterior de onde o cadastro veio (vazio: cadastrado no OmniSaúde).', { valores: SISTEMAS }),
    novoCampo('cadastrado_em', 'Cadastrado em', 'data_hora', 'Quando o cadastro foi criado (no OmniSaúde ou pela migração).'),
    novoCampo('atualizado_em', 'Atualizado em', 'data_hora', 'Última alteração do cadastro.'),
  ],
};

const AGENDAMENTOS: FonteCatalogo = {
  chave: 'agendamentos',
  rotulo: 'Agendamentos',
  descricao:
    'Consultas marcadas nas agendas, com a situação, as unidades realizadora e solicitante, o tipo de vaga, o canal, quem marcou e quando, a confirmação, o cancelamento, a falta, a chegada e o atendimento ligado.',
  permissoes: ['agenda.ler'],
  telaEquivalente: 'Agenda (/agenda)',
  escopoUnidade: ['unidade_realizadora'],
  redeTambemCom: [],
  campoPeriodo: 'data_agendada',
  camposPeriodo: ['data_agendada', 'marcado_em', 'confirmado_em', 'cancelado_em', 'falta_em', 'chegada_em'],
  periodoObrigatorio: true,
  campos: [
    novoCampo('data_agendada', 'Data agendada', 'data', 'Dia da consulta, no fuso da instituição.', { padrao: true }),
    novoCampo('hora_inicial', 'Hora inicial', 'hora', 'Início do horário marcado.', { padrao: true }),
    novoCampo('hora_final', 'Hora final', 'hora', 'Fim do horário marcado.'),
    novoCampo('data_hora_agendada', 'Data e hora agendadas', 'data_hora', 'Início da consulta (data e hora).', { agrupa: false }),
    novoCampo('dia_semana', 'Dia da semana', 'enumeracao', 'Dia da semana da data agendada.', { valores: DIAS }),
    novoCampo('ficha', 'Ficha', 'numero', 'Número da ficha, na agenda por ordem de chegada (vazio no encaixe).', { totaliza: false }),
    novoCampo('posicao', 'Posição na vaga', 'numero', 'Posição no horário, de 1 até as vagas por horário (vazio no encaixe).', { totaliza: false }),
    novoCampo('encaixe', 'Encaixe', 'booleano', 'Vaga extra, fora da cota do dia.'),
    novoCampo('situacao', 'Situação', 'enumeracao', 'Situação do agendamento, como na tela da agenda ("Chegou" é a chegada registrada).', { valores: SITUACOES_AGENDAMENTO, padrao: true }),
    novoCampo('tipo', 'Tipo de vaga', 'enumeracao', 'Tipo de vaga do agendamento (primeira consulta, retorno ou um tipo cadastrado pela instituição, que aparece pelo nome).', {
      valores: opcoesDe(ROTULOS_TIPO_VAGA),
      valoresAbertos: true,
      lista: 'tipos_vaga',
    }),
    novoCampo('tipo_nome', 'Nome do tipo de vaga', 'texto', 'Nome do tipo de vaga no cadastro da instituição.', { agrupa: true }),
    novoCampo('canal', 'Canal da marcação', 'enumeracao', 'Por onde o agendamento foi marcado.', { valores: CANAIS }),
    ...camposUnidade('unidade_realizadora', 'Unidade realizadora', 'Unidade da agenda, onde a consulta acontece.', { padrao: true }),
    ...camposUnidade('unidade_solicitante', 'Unidade solicitante', 'Unidade que pediu ou marcou a consulta (a própria realizadora, outra unidade da rede ou uma externa).', {
      lista: 'unidades_solicitantes',
    }),
    ...camposProfissional('profissional', 'Profissional', 'Profissional da agenda.', { padrao: true }),
    ...camposEspecialidade('Ocupação (CBO) da agenda, com o nome.'),
    ...camposAgenda('Nome da agenda.'),
    novoCampo('agendamento_codigo', 'Código do agendamento', 'codigo', 'Código do agendamento (sequencial na instituição; o importado guarda o do sistema anterior quando ele estava livre).'),
    novoCampo('agendamento_codigo_legado', 'Código no sistema anterior', 'codigo', 'Código do agendamento no sistema anterior (só os importados).'),
    ...camposPaciente('na data agendada', { contato: true, prontuario: true }),
    novoCampo('marcado_por', 'Marcado por', 'referencia', 'Usuário que registrou o agendamento; sem usuário, o do sistema anterior (importado) ou o canal do cidadão (WhatsApp, aplicativo).', {
      lista: 'usuarios',
    }),
    novoCampo('marcado_por_cpf', 'CPF de quem marcou', 'codigo', 'CPF do usuário que registrou o agendamento (no importado, o do usuário do sistema anterior).', {
      sensibilidade: 'pessoal',
      mascara: 'cpf',
      operadores: SO_IGUAL,
      permissoes: ['auditoria.ler', 'cadastros.profissionais'],
    }),
    novoCampo('marcado_em', 'Data de digitação', 'data_hora', 'Quando o agendamento foi registrado (no importado, a data de lá).'),
    novoCampo('confirmado_em', 'Confirmado em', 'data_hora', 'Quando a presença foi confirmada.'),
    novoCampo('confirmado_por', 'Confirmado por', 'referencia', 'Usuário que confirmou a presença.', { lista: 'usuarios' }),
    novoCampo('canal_confirmacao', 'Canal da confirmação', 'enumeracao', 'Por onde a presença foi confirmada.', { valores: CANAIS }),
    novoCampo('cancelado_em', 'Cancelado em', 'data_hora', 'Quando o agendamento foi cancelado.'),
    novoCampo('cancelado_por', 'Cancelado por', 'referencia', 'Usuário que cancelou.', { lista: 'usuarios' }),
    novoCampo('canal_cancelamento', 'Canal do cancelamento', 'enumeracao', 'Por onde o cancelamento foi pedido.', { valores: CANAIS }),
    novoCampo('motivo_cancelamento', 'Motivo do cancelamento', 'texto', 'Motivo digitado no cancelamento.', { sensibilidade: 'pessoal' }),
    novoCampo('falta_em', 'Falta lançada em', 'data_hora', 'Quando a falta foi lançada (pela recepção ou na baixa do dia).'),
    novoCampo('falta_por', 'Falta lançada por', 'referencia', 'Usuário que lançou a falta (vazio na baixa automática do dia).', { lista: 'usuarios' }),
    novoCampo('chegada_em', 'Chegada em', 'data_hora', 'Quando a recepção registrou a chegada.'),
    novoCampo('remarcacao', 'É remarcação', 'booleano', 'O agendamento substituiu outro, remarcado para esta data (o motivo, o canal e quem remarcou estão na fonte Remarcações).'),
    novoCampo('remarcado_de', 'Data e hora anteriores', 'data_hora', 'Data e hora do agendamento que foi remarcado para este.', { agrupa: false }),
    novoCampo('chegada_registrada', 'Chegada registrada', 'booleano', 'A recepção registrou a chegada (ou há atendimento ligado ao agendamento).'),
    novoCampo('atendimento_situacao', 'Situação do atendimento', 'enumeracao', 'Situação do atendimento ligado ao agendamento (vazio sem chegada).', { valores: SITUACOES_ATENDIMENTO }),
    ...camposDoAtendimentoLigado(),
    novoCampo('veio_da_regulacao', 'Veio da regulação', 'booleano', 'O agendamento atende a uma solicitação da regulação.'),
    novoCampo('protocolo_regulacao', 'Protocolo da regulação', 'codigo', 'Protocolo da solicitação atendida pelo agendamento.', { maiorValor: 'REG-0000-000000' }),
  ],
};

const REMARCACOES: FonteCatalogo = {
  chave: 'remarcacoes',
  rotulo: 'Remarcações',
  descricao: 'Remarcações dos agendamentos (uma linha por remarcação, também o remanejamento em lote e a remarcação importada), com o motivo, o canal, quem remarcou, a data e hora anteriores e as novas.',
  permissoes: ['agenda.ler'],
  telaEquivalente: 'Agenda, histórico do agendamento (/agenda)',
  escopoUnidade: ['unidade_realizadora'],
  redeTambemCom: [],
  campoPeriodo: 'remarcado_em',
  camposPeriodo: ['remarcado_em', 'data_hora_anterior', 'nova_data_hora'],
  periodoObrigatorio: true,
  campos: [
    novoCampo('remarcado_em', 'Data do reagendamento', 'data_hora', 'Quando a remarcação foi feita.', { padrao: true }),
    novoCampo('tipo', 'Tipo', 'enumeracao', 'Remarcação de um agendamento ou remanejamento em lote.', { valores: opcoesDe(ROTULOS_TIPO_REMARCACAO) }),
    novoCampo('data_hora_anterior', 'Data e hora anteriores', 'data_hora', 'Data e hora do agendamento que foi remarcado.', { agrupa: false, padrao: true }),
    novoCampo('nova_data_hora', 'Nova data e hora', 'data_hora', 'Data e hora do agendamento novo.', { agrupa: false, padrao: true }),
    novoCampo('motivo', 'Motivo', 'texto', 'Motivo informado na remarcação.', { sensibilidade: 'pessoal', agrupa: true, padrao: true }),
    novoCampo('canal', 'Canal', 'enumeracao', 'Por onde a remarcação foi pedida.', { valores: CANAIS, padrao: true }),
    novoCampo('remarcado_por', 'Remarcado por', 'referencia', 'Usuário que remarcou (vazio quando foi o cidadão ou o sistema).', { lista: 'usuarios', padrao: true }),
    novoCampo('remarcado_por_papel', 'Papel de quem remarcou', 'enumeracao', 'Papel da sessão de quem remarcou.', { valores: PAPEIS, valoresAbertos: true }),
    novoCampo('remarcado_na_unidade', 'Unidade de quem remarcou', 'referencia', 'Unidade da sessão de quem remarcou.', { lista: 'unidades' }),
    novoCampo('agendamento_codigo', 'Código do agendamento', 'codigo', 'Código do agendamento que foi remarcado.'),
    novoCampo('situacao', 'Situação do agendamento', 'enumeracao', 'Situação do agendamento que foi remarcado.', { valores: SITUACOES_AGENDAMENTO }),
    novoCampo('novo_agendamento_codigo', 'Código do novo agendamento', 'codigo', 'Código do agendamento novo.'),
    novoCampo('nova_situacao', 'Situação do novo agendamento', 'enumeracao', 'Situação atual do agendamento novo.', { valores: SITUACOES_AGENDAMENTO }),
    novoCampo('nova_agenda', 'Nova agenda', 'referencia', 'Agenda do agendamento novo.', { lista: 'agendas' }),
    ...camposUnidade('unidade_realizadora', 'Unidade realizadora', 'Unidade da agenda do agendamento que foi remarcado.', { padrao: true }),
    ...camposUnidade('unidade_solicitante', 'Unidade solicitante', 'Unidade que pediu ou marcou a consulta.', { lista: 'unidades_solicitantes' }),
    ...camposProfissional('profissional', 'Profissional', 'Profissional da agenda do agendamento que foi remarcado.', { padrao: true }),
    ...camposEspecialidade('Ocupação (CBO) da agenda, com o nome.'),
    ...camposAgenda('Agenda do agendamento que foi remarcado.'),
    ...camposPaciente('na data do reagendamento', { contato: true }),
  ],
};

const VAGAS: FonteCatalogo = {
  chave: 'vagas',
  rotulo: 'Vagas e cotas',
  descricao: 'Vagas de cada agenda por dia, como a agenda guardou o dia: as da grade, as fechadas, as oferecidas (cotas), as utilizadas, os encaixes, o restante e as reservas por unidade solicitante.',
  permissoes: ['agenda.ler'],
  telaEquivalente: 'Agenda, aba Agendas (vagas do dia) (/agenda)',
  escopoUnidade: ['unidade'],
  redeTambemCom: [],
  campoPeriodo: 'data',
  camposPeriodo: ['data'],
  periodoObrigatorio: true,
  campos: [
    novoCampo('data', 'Data', 'data', 'Dia da agenda.', { padrao: true }),
    novoCampo('dia_semana', 'Dia da semana', 'enumeracao', 'Dia da semana do dia da agenda.', { valores: DIAS }),
    ...camposUnidade('unidade', 'Unidade', 'Unidade da agenda (a realizadora).', { padrao: true }),
    ...camposAgenda('Nome da agenda.', { padrao: true }),
    novoCampo('agenda_ativa', 'Agenda ativa', 'booleano', 'A agenda está ativa (a inativa não recebe agendamento novo).'),
    ...camposProfissional('profissional', 'Profissional', 'Profissional da agenda.', { padrao: true }),
    ...camposEspecialidade('Ocupação (CBO) da agenda, com o nome.'),
    novoCampo('vagas', 'Vagas da grade', 'numero', 'Vagas que a grade da agenda dá no dia, antes dos fechamentos.'),
    novoCampo('vagas_fechadas', 'Vagas fechadas', 'numero', 'Vagas fechadas no dia por feriado, ausência, bloqueio, agenda encerrada ou profissional desativado.'),
    novoCampo('cotas', 'Cotas', 'numero', 'Vagas oferecidas no dia (as da grade menos as fechadas).', { padrao: true }),
    novoCampo('utilizadas', 'Utilizadas', 'numero', 'Agendamentos do dia que ocupam vaga (agendado, confirmado, chegou, faltou), sem cancelado e remarcado; o encaixe não ocupa cota (sai em Encaixes).', { padrao: true }),
    novoCampo('encaixes', 'Encaixes', 'numero', 'Encaixes do dia (vagas extras, fora das cotas) nas mesmas situações.'),
    novoCampo('restante', 'Restante', 'numero', 'Cotas menos utilizadas (negativo quando um fechamento ou uma grade nova deixou agendados acima das cotas).', { padrao: true }),
    novoCampo('dia_fechado', 'Dia fechado', 'booleano', 'O dia inteiro está fechado na agenda.'),
    novoCampo(
      'dia_de_agenda',
      'Dia de agenda',
      'booleano',
      'O dia tem turno na grade da agenda (mesmo que tenha fechado depois) ou agendado que ocupa vaga. A agenda guarda uma linha para todo dia; o fim de semana e o dia fora da grade, sem agendado, ficam com Não.',
    ),
    novoCampo('motivo_fechamento', 'Motivo do fechamento', 'enumeracao', 'Por que o dia inteiro fechou (sem o motivo digitado no bloqueio ou na ausência).', {
      valores: opcoesDe(ROTULOS_MOTIVO_FECHAMENTO),
    }),
    novoCampo('unidades_solicitantes', 'Unidades solicitantes', 'texto', 'Unidades com vagas reservadas no dia: o código, o nome e as vagas de cada uma (vazio: aberto a qualquer solicitante).'),
    novoCampo('vagas_reservadas', 'Vagas reservadas', 'numero', 'Soma das vagas reservadas às unidades solicitantes no dia.'),
    novoCampo('origem', 'Origem do dia', 'enumeracao', 'Como a agenda guardou o dia: pela grade, pelas cotas importadas do sistema anterior ou na conversão dos agendamentos anteriores.', {
      valores: opcoesDe(ROTULOS_ORIGEM_DIA),
    }),
  ],
};

const ATENDIMENTOS: FonteCatalogo = {
  chave: 'atendimentos',
  rotulo: 'Atendimentos',
  descricao:
    'Atendimentos abertos na rede (chegada da agenda, porta de urgência e os demais) com os dados administrativos, o acadêmico e a revisão do preceptor e os procedimentos registrados; os dados clínicos pedem acesso ao prontuário. O cancelado (aberto por engano) não entra.',
  permissoes: ['agenda.ler', 'prontuario.ler'],
  telaEquivalente: 'Agenda (chegada) e Atendimentos (/agenda, /atendimentos)',
  escopoUnidade: ['unidade'],
  redeTambemCom: [],
  campoPeriodo: 'data',
  camposPeriodo: ['data', 'fim', 'realizado_em', 'lancado_em'],
  periodoObrigatorio: true,
  campos: [
    novoCampo('data', 'Data', 'data', 'Dia do início do atendimento.', { padrao: true }),
    novoCampo('hora', 'Hora', 'hora', 'Hora do início do atendimento.', { padrao: true }),
    novoCampo('inicio', 'Início', 'data_hora', 'Data e hora do início.', { agrupa: false }),
    novoCampo('fim', 'Fim', 'data_hora', 'Data e hora do encerramento.'),
    novoCampo('encerrado_por', 'Encerrado por', 'referencia', 'Usuário que encerrou o atendimento (o profissional, o acadêmico ou quem fechou o dia).', { lista: 'usuarios' }),
    novoCampo('duracao_min', 'Duração', 'numero', 'Minutos entre o início e o encerramento.', { unidadeMedida: 'min', casasDecimais: 0 }),
    ...camposUnidade('unidade', 'Unidade', 'Unidade do atendimento.', { padrao: true }),
    novoCampo('tipo', 'Tipo', 'enumeracao', 'Tipo do atendimento.', { valores: opcoesDe(ROTULOS_TIPO_ATENDIMENTO), padrao: true }),
    novoCampo('situacao', 'Situação', 'enumeracao', 'Situação do atendimento.', { valores: SITUACOES_ATENDIMENTO, padrao: true }),
    novoCampo(
      'situacao_tela',
      'Situação na tela',
      'enumeracao',
      'A situação que a lista de atendimentos mostra: o encerrado aparece como Realizado, Aguardando o preceptor (registro do acadêmico enviado e ainda não validado) ou Encerrado sem registro.',
      { valores: opcoesDe(ROTULOS_SITUACAO_TELA_ATENDIMENTO) },
    ),
    novoCampo('realizado', 'Realizado', 'booleano', 'Encerrado com registro assinado (o atestado sozinho não conta) e nada com o preceptor; o importado traz o do sistema anterior.'),
    novoCampo('realizado_em', 'Realizado em', 'data_hora', 'Quando o atendimento ficou realizado: o encerramento ou a última assinatura (com acadêmico, a validação), o que vier depois.'),
    ...camposProfissional('profissional', 'Profissional', 'Profissional responsável pelo atendimento (com acadêmico, o preceptor).', { padrao: true }),
    ...camposEspecialidade('Ocupação (CBO) da agenda, no atendimento agendado, ou da lotação do responsável na unidade.'),
    novoCampo('academico', 'Acadêmico', 'referencia', 'Acadêmico (estágio supervisionado) que conduziu o atendimento.', { lista: 'profissionais' }),
    novoCampo(
      'revisao_preceptor',
      'Revisão do preceptor',
      'enumeracao',
      'Os registros do acadêmico como a fila do preceptor os vê: algum aguardando o preceptor; senão algum devolvido para correção; senão algum que o acadêmico ainda escreve (ou o atendimento que ele conduz sem registro); senão validado.',
      { valores: opcoesDe(ROTULOS_REVISAO_PRECEPTOR) },
    ),
    novoCampo('validado_por', 'Validado por', 'referencia', 'Preceptor que validou o registro do acadêmico (o da última validação).', { lista: 'profissionais' }),
    novoCampo('validado_em', 'Validado em', 'data_hora', 'Quando o preceptor validou o registro do acadêmico (a última validação).'),
    novoCampo('agendado', 'Veio da agenda', 'booleano', 'O atendimento foi aberto na chegada de um agendamento.'),
    novoCampo('agendamento_data_hora', 'Data e hora agendadas', 'data_hora', 'Horário do agendamento, quando veio da agenda.', { agrupa: false }),
    novoCampo('agendamento_codigo', 'Código do agendamento', 'codigo', 'Código do agendamento, quando veio da agenda.'),
    ...camposAgenda('Agenda do agendamento, quando veio da agenda.'),
    ...camposPaciente('na data do atendimento'),
    novoCampo('registrado_por', 'Registrado por', 'referencia', 'Usuário que abriu o atendimento.', { lista: 'usuarios' }),
    novoCampo('lancado_em', 'Lançado em', 'data_hora', 'Quando o atendimento foi registrado no sistema (no lançado com data passada, depois do início).'),
    novoCampo('data_passada', 'Lançado com data passada', 'booleano', 'O atendimento foi registrado depois, com a data em que aconteceu (o motivo não sai).'),
    novoCampo('atendimento_codigo', 'Código do atendimento', 'codigo', 'Código do atendimento (sequencial na instituição; o importado guarda o do sistema anterior quando ele estava livre).'),
    novoCampo('importado', 'Importado do sistema anterior', 'booleano', 'O atendimento veio do sistema anterior (a importação dos atendimentos).'),
    novoCampo(
      'procedimentos',
      'Procedimentos registrados',
      'numero',
      'Soma das quantidades dos procedimentos informados nos registros assinados do atendimento (o do acadêmico depois da validação); a consulta que a assinatura lança sozinha não entra, e o importado do sistema anterior não tem registro (0).',
      { casasDecimais: 0 },
    ),
    novoCampo('desfecho', 'Desfecho', 'enumeracao', 'Desfecho do atendimento.', { sensibilidade: 'clinico', valores: opcoesDe(ROTULOS_DESFECHO_ATENDIMENTO) }),
    novoCampo('cid_principal', 'CID principal', 'codigo', 'CID-10 principal do atendimento.', { sensibilidade: 'clinico', agrupa: true }),
    novoCampo('classificacao_risco', 'Classificação de risco', 'enumeracao', 'Cor da última classificação de risco do atendimento.', { sensibilidade: 'clinico', valores: opcoesDe(ROTULOS_COR_RISCO) }),
  ],
};

/**
 * Os encaminhamentos do atendimento (entrega 3), com a permissão e o escopo da tela de Encaminhamentos: quem lê ou
 * registra encaminhamentos; sem a rede, os enviados pela unidade e os recebidos nela (o interno marcado numa agenda da
 * unidade). A situação é a da tela. Sem texto clínico nem justificativa: o motivo, os critérios, as pendências do
 * protocolo (só se houve), as orientações do destino e os textos da contrarreferência e do cancelamento ficam de fora;
 * o CID é clínico.
 */
const REFERENCIAS: FonteCatalogo = {
  chave: 'referencias',
  rotulo: 'Encaminhamentos',
  descricao:
    'Encaminhamentos feitos no atendimento (o interno, marcado na agenda da instituição, e o externo, com a guia de referência), com a situação da tela, o destino, a prioridade, o agendamento, a realização e a contrarreferência; sem o motivo, os critérios e os textos.',
  permissoes: ['encaminhamento.ler', 'encaminhamento.registrar'],
  telaEquivalente: 'Encaminhamentos (/encaminhamentos)',
  escopoUnidade: ['unidade_solicitante', 'unidade_destino'],
  redeTambemCom: [],
  campoPeriodo: 'encaminhado_em',
  camposPeriodo: ['encaminhado_em', 'agendado_para', 'realizado_em', 'contrarreferencia_em', 'cancelado_em'],
  periodoObrigatorio: true,
  campos: [
    novoCampo('protocolo', 'Protocolo', 'codigo', 'Protocolo do encaminhamento (ENC-AAAA-NNNNNN).', { padrao: true, maiorValor: 'ENC-0000-000000' }),
    novoCampo('encaminhado_em', 'Encaminhado em', 'data_hora', 'Quando o encaminhamento foi feito (no importado, a data do sistema anterior).', { padrao: true }),
    novoCampo('destino', 'Destino', 'texto', 'Especialidade ou serviço de destino, com o nome gravado no encaminhamento.', { agrupa: true, padrao: true }),
    novoCampo('destino_codigo', 'Código do destino', 'codigo', 'Código do destino no catálogo de destinos.', { agrupa: true }),
    novoCampo('tipo_destino', 'Tipo do destino', 'enumeracao', 'Especialidade ou serviço.', { valores: opcoesDe(ROTULOS_TIPO_DESTINO) }),
    novoCampo('via', 'Via', 'enumeracao', 'Interno (marcado na agenda da instituição) ou externo (a guia de referência para a regulação do município).', {
      valores: opcoesDe(ROTULOS_VIA_ENCAMINHAMENTO),
      padrao: true,
    }),
    ...camposEspecialidade('Ocupação (CBO) do destino, gravada no encaminhamento.', { rotulo: 'CBO do destino', descricao: 'Código da ocupação (CBO 2002) do destino, gravado no encaminhamento.' }),
    ...camposUnidade('unidade_destino', 'Unidade de destino', 'Unidade da agenda em que o encaminhamento interno foi marcado (vazio no externo e no que aguarda vaga).'),
    novoCampo('prioridade', 'Prioridade', 'enumeracao', 'Prioridade do encaminhamento, com as cores da tela.', { valores: PRIORIDADES_REGULACAO, padrao: true }),
    novoCampo('situacao', 'Situação', 'enumeracao', 'A situação que a tela mostra: o interno agendado segue o agendamento (realizado, não compareceu ou agendamento cancelado, pelo fim da cadeia das remarcações).', {
      valores: opcoesDe(ROTULOS_SITUACAO_ENCAMINHAMENTO),
      padrao: true,
    }),
    ...camposUnidade('unidade_solicitante', 'Unidade solicitante', 'Unidade que encaminhou.'),
    ...camposProfissional('profissional_solicitante', 'Profissional solicitante', 'Profissional que encaminhou (vazio no importado sem o profissional).'),
    novoCampo('cbo_solicitante', 'CBO do solicitante', 'codigo', 'Ocupação (CBO 2002) de quem encaminhou.', { agrupa: true }),
    ...camposPaciente('na data do encaminhamento'),
    novoCampo('cid', 'CID', 'codigo', 'CID-10 informado no encaminhamento.', { sensibilidade: 'clinico', agrupa: true }),
    novoCampo('agendado_para', 'Agendado para', 'data_hora', 'Data e hora do atendimento: no interno, a do agendamento (o do fim da cadeia das remarcações); no externo, a marcada pela regulação do município.', {
      padrao: true,
    }),
    novoCampo('local_externo', 'Local (externo)', 'texto', 'Onde o externo foi marcado, como a recepção registrou.', { agrupa: true }),
    novoCampo('codigo_externo', 'Código externo', 'codigo', 'Código da marcação na regulação do município (externo).'),
    novoCampo('agendamento_codigo', 'Código do agendamento', 'codigo', 'Código do agendamento do interno (o do fim da cadeia das remarcações).'),
    ...camposAgenda('Agenda do agendamento do interno (o do fim da cadeia das remarcações; vazio no externo e no que aguarda vaga).'),
    ...camposProfissional('profissional_agendamento', 'Profissional do agendamento', 'Profissional do agendamento do interno (o do fim da cadeia das remarcações).'),
    novoCampo('atendimento_origem_codigo', 'Atendimento de origem', 'codigo', 'Código do atendimento em que o encaminhamento foi feito (vazio no importado sem o atendimento).'),
    novoCampo('realizado_em', 'Realizado em', 'data_hora', 'Quando foi realizado: a data registrada no acompanhamento (externo e importado) ou, no interno, quando o atendimento do agendamento ficou realizado.'),
    novoCampo('contrarreferencia_em', 'Contrarreferência em', 'data_hora', 'Quando a contrarreferência foi registrada (o texto não sai).'),
    novoCampo('cancelado_em', 'Cancelado em', 'data_hora', 'Quando o encaminhamento foi cancelado (o motivo não sai).'),
    novoCampo('cancelado_por', 'Cancelado por', 'referencia', 'Usuário que cancelou.', { lista: 'usuarios' }),
    novoCampo('dias_ate_agendamento', 'Dias até o agendamento', 'numero', 'Dias entre o encaminhamento e a data marcada.', { unidadeMedida: 'dias', casasDecimais: 0 }),
    novoCampo('dias_ate_realizacao', 'Dias até a realização', 'numero', 'Dias entre o encaminhamento e a realização.', { unidadeMedida: 'dias', casasDecimais: 0 }),
    novoCampo('pendencia_protocolo', 'Com pendência do protocolo', 'booleano', 'O encaminhamento saiu com pendência do protocolo de encaminhamento (critério ou exame que faltava na emissão; o texto não sai).'),
    novoCampo('importado', 'Importado do sistema anterior', 'booleano', 'O encaminhamento veio do sistema anterior.'),
    novoCampo('registrado_por', 'Registrado por', 'referencia', 'Usuário que registrou o encaminhamento (vazio no importado).', { lista: 'usuarios' }),
  ],
};

/**
 * As solicitações à regulação própria (a chave `encaminhamentos` é a de antes, gravada nos modelos: só o rótulo mudou).
 * Sai do catálogo com a regulação desligada na instituição (a UNIRG).
 */
const ENCAMINHAMENTOS: FonteCatalogo = {
  chave: 'encaminhamentos',
  rotulo: 'Solicitações à regulação',
  descricao: 'Solicitações à regulação própria (consultas, exames e procedimentos), sem o resumo clínico, os critérios e as justificativas. Os encaminhamentos feitos no atendimento estão na fonte Encaminhamentos.',
  permissoes: ['regulacao.ler'],
  telaEquivalente: 'Regulação (/regulacao)',
  escopoUnidade: ['unidade_solicitante'],
  redeTambemCom: ['regulacao.regular'],
  campoPeriodo: 'solicitado_em',
  camposPeriodo: ['solicitado_em', 'decidido_em', 'agendado_para', 'encerrado_em'],
  periodoObrigatorio: true,
  exigeChave: 'regulacao',
  campos: [
    novoCampo('protocolo', 'Protocolo', 'codigo', 'Número da solicitação na regulação.', { padrao: true, maiorValor: 'REG-0000-000000' }),
    novoCampo('tipo', 'Tipo', 'enumeracao', 'Consulta, exame ou procedimento.', { valores: opcoesDe(ROTULOS_TIPO_SOLICITACAO), padrao: true }),
    novoCampo('especialidade', 'Especialidade ou procedimento', 'enumeracao', 'O que foi pedido (protocolo de encaminhamento).', { valores: PEDIDOS_REGULACAO, valoresAbertos: true, padrao: true }),
    novoCampo('procedimento_codigo', 'Código SIGTAP', 'codigo', 'Procedimento SIGTAP pedido.', { agrupa: true, maiorValor: '0000000000' }),
    novoCampo('procedimento', 'Procedimento', 'texto', 'Nome do procedimento pedido.', { agrupa: true }),
    novoCampo('prioridade', 'Prioridade', 'enumeracao', 'Prioridade atual (a da regulação, depois da decisão).', { valores: PRIORIDADES_REGULACAO, padrao: true }),
    novoCampo('prioridade_solicitada', 'Prioridade pedida', 'enumeracao', 'Prioridade pedida pela unidade solicitante.', { valores: PRIORIDADES_REGULACAO }),
    novoCampo('situacao', 'Situação', 'enumeracao', 'Situação da solicitação.', { valores: opcoesDe(STATUS_SOLICITACAO), padrao: true }),
    ...camposUnidade('unidade_solicitante', 'Unidade solicitante', 'Unidade que pediu.', { padrao: true }),
    ...camposUnidade('unidade_executante', 'Unidade executante', 'Unidade da rede que vai atender, quando definida.'),
    novoCampo('prestador', 'Prestador', 'texto', 'Prestador definido na autorização.', { agrupa: true }),
    ...camposProfissional('profissional_solicitante', 'Profissional solicitante', 'Profissional que pediu.'),
    novoCampo('cbo_solicitante', 'CBO do solicitante', 'codigo', 'Ocupação (CBO 2002) de quem pediu.', { agrupa: true }),
    novoCampo('regulador', 'Regulador', 'referencia', 'Quem decidiu a solicitação.', { lista: 'usuarios' }),
    novoCampo('solicitado_em', 'Solicitado em', 'data_hora', 'Quando a solicitação foi registrada.', { padrao: true }),
    novoCampo('decidido_em', 'Decidido em', 'data_hora', 'Quando a regulação decidiu.'),
    novoCampo('agendado_para', 'Agendado para', 'data_hora', 'Data e hora marcadas para o atendimento.'),
    novoCampo('encerrado_em', 'Encerrado em', 'data_hora', 'Quando a solicitação foi encerrada (realizada, negada ou cancelada).'),
    novoCampo('dias_ate_agendamento', 'Dias até o agendamento', 'numero', 'Dias entre a solicitação e a data marcada.', { unidadeMedida: 'dias', casasDecimais: 0 }),
    novoCampo('faltas', 'Faltas', 'numero', 'Faltas do paciente nos agendamentos desta solicitação.'),
    novoCampo('devolucoes', 'Devoluções', 'numero', 'Vezes que a solicitação voltou ao solicitante.'),
    novoCampo('competencia', 'Competência', 'codigo', 'Mês da cota usada (AAAA-MM).', { agrupa: true }),
    novoCampo('codigo_externo', 'Código externo', 'codigo', 'Número no sistema de regulação externo, quando houver.'),
    ...camposPaciente('na data da solicitação'),
    novoCampo('cid', 'CID', 'codigo', 'CID-10 informado na solicitação.', { sensibilidade: 'clinico', agrupa: true }),
  ],
};

const CONFERENCIA: FonteCatalogo = {
  chave: 'conferencia',
  rotulo: 'Conferência da agenda',
  descricao:
    'Agendamentos e atendimentos abertos sem agendamento, lado a lado, para conferir o que foi marcado com o que foi atendido. O dia de agenda aberta (uma linha sem pessoa nem horário) só entra quando o filtro do Registro pede "Dia de agenda".',
  permissoes: ['agenda.ler'],
  telaEquivalente: 'Agenda (/agenda)',
  escopoUnidade: ['unidade'],
  redeTambemCom: [],
  campoPeriodo: 'data',
  camposPeriodo: ['data'],
  periodoObrigatorio: true,
  campos: [
    novoCampo('registro', 'Registro', 'enumeracao', 'Agendamento, atendimento aberto sem agendamento ou dia de agenda aberta (sem pessoa nem horário: só entra quando este filtro o pede).', {
      valores: opcoesDe(ROTULOS_REGISTRO_CONFERENCIA),
      padrao: true,
    }),
    novoCampo('data', 'Data', 'data', 'Data agendada, a do início do atendimento sem agendamento ou a do dia de agenda.', { padrao: true }),
    novoCampo('hora', 'Hora', 'hora', 'Hora agendada ou a do início do atendimento sem agendamento (vazio no dia de agenda).', { padrao: true }),
    ...camposUnidade('unidade', 'Unidade', 'Unidade da agenda ou do atendimento.', { padrao: true }),
    ...camposProfissional('profissional', 'Profissional', 'Profissional da agenda ou responsável pelo atendimento.', { padrao: true }),
    ...camposEspecialidade('Ocupação (CBO) da agenda ou da lotação do responsável na unidade.'),
    ...camposAgenda('Agenda do agendamento ou do dia de agenda (vazio no atendimento sem agendamento).'),
    novoCampo('agendamento_codigo', 'Código do agendamento', 'codigo', 'Código do agendamento (vazio no atendimento sem agendamento).'),
    ...camposPaciente('na data'),
    novoCampo('situacao_agendamento', 'Situação do agendamento', 'enumeracao', 'Situação do agendamento (vazio no atendimento sem agendamento).', { valores: SITUACOES_AGENDAMENTO }),
    novoCampo('encaixe', 'Encaixe', 'booleano', 'O agendamento é um encaixe (vazio no atendimento sem agendamento).'),
    novoCampo('atendimento_situacao', 'Situação do atendimento', 'enumeracao', 'Situação do atendimento (vazio quando não houve chegada e no dia de agenda).', { valores: SITUACOES_ATENDIMENTO }),
    novoCampo('atendimento_tipo', 'Tipo do atendimento', 'enumeracao', 'Tipo do atendimento (vazio quando não houve chegada): o "Sem Agenda" traz o atendimento sem agendamento de todo tipo.', {
      valores: opcoesDe(ROTULOS_TIPO_ATENDIMENTO),
    }),
    novoCampo('chegada_registrada', 'Chegada registrada', 'booleano', 'Há atendimento aberto (pela chegada ou sem agendamento).'),
    ...camposDoAtendimentoLigado(),
  ],
};

/** Catálogo completo (todas as fontes e campos, inclusive os pendentes). O do usuário sai de `catalogoPermitido`. */
export const CATALOGO_RELATORIOS: readonly FonteCatalogo[] = [PESSOAS, AGENDAMENTOS, REMARCACOES, VAGAS, ATENDIMENTOS, REFERENCIAS, ENCAMINHAMENTOS, CONFERENCIA];

const NA_FONTE_REMARCACOES = 'a remarcação tem fonte própria, Remarcações (com quem remarcou, o motivo e o canal).';
const POR_DIA = 'a fonte agora tem uma linha por agenda e dia, sem turno.';
const COTA_DO_DIA = 'a agenda tem uma cota só por dia (Cotas e Utilizadas); o tipo de vaga fica no agendamento (fonte Agendamentos).';

/**
 * Campos que saíram do catálogo, com o rótulo que tinham e o que usar no lugar. O modelo salvo antes guarda a chave: a
 * validação explica com isto ("Remarcado por saiu de Agendamentos: ...") em vez de "Campo desconhecido", e o modelo
 * abre para o dono ajustar. Saíram na integração com a agenda da entrega 2 (docs/RELATORIOS.md).
 */
export const CAMPOS_QUE_SAIRAM: Readonly<Partial<Record<FonteRelatorio, Readonly<Record<string, { rotulo: string; dica: string }>>>>> = {
  agendamentos: {
    remarcado_por: { rotulo: 'Remarcado por', dica: NA_FONTE_REMARCACOES },
    motivo_remarcacao: { rotulo: 'Motivo da remarcação', dica: NA_FONTE_REMARCACOES },
    canal_remarcacao: { rotulo: 'Canal da remarcação', dica: NA_FONTE_REMARCACOES },
  },
  vagas: {
    turno: { rotulo: 'Turno', dica: POR_DIA },
    hora_inicial: { rotulo: 'Hora inicial', dica: POR_DIA },
    hora_final: { rotulo: 'Hora final', dica: POR_DIA },
    horarios: { rotulo: 'Horários do turno', dica: 'use Vagas da grade (as vagas do dia).' },
    bloqueado: { rotulo: 'Com bloqueio', dica: 'use Vagas fechadas e Dia fechado.' },
    cotas_primeira: { rotulo: 'Cotas de primeira consulta', dica: COTA_DO_DIA },
    cotas_retorno: { rotulo: 'Cotas de retorno', dica: COTA_DO_DIA },
    utilizadas_primeira: { rotulo: 'Utilizadas (primeira consulta)', dica: COTA_DO_DIA },
    utilizadas_retorno: { rotulo: 'Utilizadas (retorno)', dica: COTA_DO_DIA },
  },
};

/** "Campo desconhecido" de uma fonte, explicado quando é um campo que saiu do catálogo. */
export function mensagemDoCampoDesconhecido(fonte: Pick<FonteCatalogo, 'chave' | 'rotulo'>, chave: string): string {
  const saiu = CAMPOS_QUE_SAIRAM[fonte.chave]?.[chave];
  return saiu ? `${saiu.rotulo} saiu de ${fonte.rotulo}: ${saiu.dica}` : `Campo desconhecido em ${fonte.rotulo}: ${chave}.`;
}

/** Rótulo do campo na fonte; o que tinha, para o campo que saiu do catálogo; senão, a própria chave. */
export function rotuloDoCampo(fonte: (Pick<FonteCatalogo, 'campos'> & { chave?: FonteRelatorio }) | undefined, chave: string): string {
  return campoDaFonte(fonte, chave)?.rotulo ?? (fonte?.chave && CAMPOS_QUE_SAIRAM[fonte.chave]?.[chave]?.rotulo) ?? chave;
}

export function isFonteRelatorio(valor: unknown): valor is FonteRelatorio {
  return typeof valor === 'string' && (FONTES_RELATORIO as readonly string[]).includes(valor);
}

export function fonteDoCatalogo(chave: string): FonteCatalogo | undefined {
  return CATALOGO_RELATORIOS.find((f) => f.chave === chave);
}

export function campoDaFonte(fonte: Pick<FonteCatalogo, 'campos'> | undefined, chave: string): CampoCatalogo | undefined {
  return fonte?.campos.find((c) => c.chave === chave);
}

// ─── Catálogo do usuário (permissão e escopo) ─────────────────────────────────

/** `rede`: todas as unidades; `unidade`: só a unidade da sessão (pelos campos de `escopoUnidade` da fonte). */
export type EscopoRelatorio = 'rede' | 'unidade';

export interface FontePermitida extends FonteCatalogo {
  escopo: EscopoRelatorio;
}

/** A lista exigida está vazia ou o usuário tem uma delas. */
export function temAlgumaPermissao(permissoes: readonly Permission[], exigidas: readonly Permission[]): boolean {
  return exigidas.length === 0 || exigidas.some((p) => permissoes.includes(p));
}

/** Escopo do usuário na fonte: a rede com relatorios.rede, com uma das permissões da fonte que abrem a rede, ou no cadastro da rede. */
export function escopoDaFonte(fonte: FonteCatalogo, permissoes: readonly Permission[]): EscopoRelatorio {
  if (fonte.escopoUnidade.length === 0 || permissoes.includes('relatorios.rede') || fonte.redeTambemCom.some((p) => permissoes.includes(p))) return 'rede';
  return 'unidade';
}

/**
 * Catálogo do usuário: as fontes que as permissões dele abrem, cada uma com os campos que ele pode ver e o escopo. Os
 * campos pendentes ficam de fora (só os testes e a conferência das definições fixas pedem `incluirPendentes`). A fonte
 * que pede uma chave da instituição desligada em `chaves` também fica de fora (sem `chaves`, todas contam como ligadas).
 */
export function catalogoPermitido(permissoes: readonly Permission[], opcoes: { incluirPendentes?: boolean; chaves?: ChavesDoCatalogo } = {}): FontePermitida[] {
  return CATALOGO_RELATORIOS.filter((f) => temAlgumaPermissao(permissoes, f.permissoes) && fonteLigada(f, opcoes.chaves)).map((f) => ({
    ...f,
    escopo: escopoDaFonte(f, permissoes),
    campos: f.campos.filter((c) => (opcoes.incluirPendentes || !c.pendencia) && temAlgumaPermissao(permissoes, c.permissoes)),
  }));
}

/** A fonte não pede chave da instituição ou a chave dela está ligada (a ausente conta como ligada). */
export function fonteLigada(fonte: Pick<FonteCatalogo, 'exigeChave'>, chaves: ChavesDoCatalogo = {}): boolean {
  return !fonte.exigeChave || chaves[fonte.exigeChave] !== false;
}

/** Fonte que as permissões do usuário abririam e que uma chave desligada da instituição tirou do catálogo dele. */
export interface FonteDesligada {
  chave: FonteRelatorio;
  rotulo: string;
  /** A mensagem para a tela (a mesma do erro FONTE_NAO_PERMITIDA e do aviso do modelo salvo). */
  motivo: string;
}

/** A mensagem de quem pede uma fonte desligada pela instituição. */
export function mensagemDaFonteDesligada(fonte: Pick<FonteCatalogo, 'rotulo' | 'exigeChave'>): string {
  return `A fonte ${fonte.rotulo} não está disponível: ${fonte.exigeChave ? CHAVES_DO_CATALOGO[fonte.exigeChave] : 'a instituição a desligou'}.`;
}

/** As fontes que o papel abriria e que as chaves desligadas tiraram do catálogo (a tela avisa os modelos salvos delas). */
export function fontesDesligadas(permissoes: readonly Permission[], chaves: ChavesDoCatalogo = {}): FonteDesligada[] {
  return CATALOGO_RELATORIOS.filter((f) => temAlgumaPermissao(permissoes, f.permissoes) && !fonteLigada(f, chaves)).map((f) => ({
    chave: f.chave,
    rotulo: f.rotulo,
    motivo: mensagemDaFonteDesligada(f),
  }));
}

// ─── Especificação (zod) ──────────────────────────────────────────────────────

const valorFiltroSchema = z.union([z.string(), z.number(), z.boolean()]);

/** Filtro: o campo, o operador e os valores (OU entre eles; "não é" e "não contém": nenhum deles). */
export const filtroSchema = z.strictObject({
  campo: z.string(),
  operador: z.enum(OPERADORES),
  valores: z.array(valorFiltroSchema).nullish(),
});

/** Período absoluto: datas AAAA-MM-DD, as duas inclusive, no fuso da instituição. */
export const periodoAbsolutoSchema = z.strictObject({
  tipo: z.literal('absoluto'),
  campo: z.string().nullish(),
  de: z.string(),
  ate: z.string(),
});

/**
 * Período relativo: deslocamentos (em dias, semanas, meses ou anos) a partir da unidade atual, os dois inclusive.
 * "Mês passado" = { unidade: 'mes', de: -1, ate: -1 }; "últimos 7 dias" = { unidade: 'dia', de: -6, ate: 0 }. O modelo
 * salvo guarda o relativo, que se resolve a cada execução.
 */
export const periodoRelativoSchema = z.strictObject({
  tipo: z.literal('relativo'),
  campo: z.string().nullish(),
  unidade: z.enum(UNIDADES_PERIODO),
  de: z.number().int(),
  ate: z.number().int(),
});

/** União simples (anyOf no JSON Schema, que a saída estruturada aceita), não a discriminada (oneOf). */
export const periodoSchema = z.union([periodoAbsolutoSchema, periodoRelativoSchema]);

export const colunaSchema = z.strictObject({ campo: z.string(), rotulo: z.string().nullish() });

/**
 * Nível de grupo (até 4). `exibir`: campos mostrados com o do grupo no cabeçalho ("<código> <nome>"); o agrupamento usa
 * também esses campos. `incluirVazios`: só no agrupamento pela data do período, que então mostra todos os dias (meses,
 * anos) do período dentro de cada grupo de fora, mesmo sem linha.
 */
export const agrupamentoSchema = z.strictObject({
  campo: z.string(),
  granularidade: z.enum(GRANULARIDADES).nullish(),
  exibir: z.array(z.string()).nullish(),
  rotulo: z.string().nullish(),
  incluirVazios: z.boolean().nullish(),
});

/**
 * Totalizador: calculado em cada grupo (subtotal) e no total geral; no sintético, também em cada linha. `condicoes`
 * (E entre elas) fazem a contagem condicional ("não compareceram" = contagem com nao_compareceu é true).
 */
export const totalizadorSchema = z.strictObject({
  id: z.string(),
  funcao: z.enum(FUNCOES_TOTALIZADOR),
  campo: z.string().nullish(),
  condicoes: z.array(filtroSchema).nullish(),
  operacao: z.enum(OPERACOES_DERIVADAS).nullish(),
  operandos: z.array(z.string()).nullish(),
  rotulo: z.string().nullish(),
  casasDecimais: z.number().int().nullish(),
});

export const ordenacaoSchema = z.strictObject({ campo: z.string(), direcao: z.enum(DIRECOES_ORDENACAO).nullish() });

/**
 * Especificação do relatório (versão 1). Profundidade fixa e sem recursão; os opcionais aceitam null (a saída
 * estruturada da IA preenche todas as propriedades). As chaves de fonte, campo e totalizador são texto aqui e conferidas
 * na validação contra o catálogo do usuário (`validarEspecificacao`), com código e caminho de cada erro.
 * `filtrosDoDetalhe` (só no analítico, sem `limite`): as condições (E entre elas) das linhas que aparecem no detalhe; as
 * outras linhas do período e dos filtros continuam nos grupos e nos totais (o AG09 conta o "Sem Agenda" e o dia de
 * agenda sem listá-los).
 */
export const especificacaoSchema = z.strictObject({
  v: z.literal(VERSAO_ESPECIFICACAO),
  fonte: z.string(),
  modo: z.enum(MODOS_RELATORIO).nullish(),
  colunas: z.array(colunaSchema).nullish(),
  filtros: z.array(filtroSchema).nullish(),
  filtrosDoDetalhe: z.array(filtroSchema).nullish(),
  periodo: periodoSchema.nullish(),
  agrupamentos: z.array(agrupamentoSchema).nullish(),
  totalizadores: z.array(totalizadorSchema).nullish(),
  subtotais: z.boolean().nullish(),
  totalGeral: z.boolean().nullish(),
  ordenacao: z.array(ordenacaoSchema).nullish(),
  limite: z.number().int().nullish(),
});

export type EspecificacaoRelatorio = z.infer<typeof especificacaoSchema>;
export type FiltroRelatorio = z.infer<typeof filtroSchema>;
export type PeriodoRelatorio = z.infer<typeof periodoSchema>;
export type PeriodoRelativo = z.infer<typeof periodoRelativoSchema>;
export type AgrupamentoRelatorio = z.infer<typeof agrupamentoSchema>;
export type TotalizadorRelatorio = z.infer<typeof totalizadorSchema>;

export type ValorFiltro = string | number | boolean;

export interface FiltroNormalizado {
  campo: string;
  operador: Operador;
  valores: ValorFiltro[];
}

export type PeriodoNormalizado = { tipo: 'absoluto'; campo: string; de: string; ate: string } | { tipo: 'relativo'; campo: string; unidade: UnidadePeriodo; de: number; ate: number };

export interface ColunaNormalizada {
  campo: string;
  rotulo: string | null;
}

export interface AgrupamentoNormalizado {
  campo: string;
  /** Só no campo de data (dia, mês ou ano); null nos outros. */
  granularidade: Granularidade | null;
  exibir: string[];
  rotulo: string | null;
  incluirVazios: boolean;
}

export interface TotalizadorNormalizado {
  id: string;
  funcao: FuncaoTotalizador;
  campo: string | null;
  condicoes: FiltroNormalizado[];
  operacao: OperacaoDerivada | null;
  operandos: string[];
  rotulo: string | null;
  casasDecimais: number | null;
}

export interface OrdenacaoNormalizada {
  campo: string;
  direcao: DirecaoOrdenacao;
}

/**
 * Especificação depois da validação: tudo presente, na ordem fixa, sem rótulo vazio, valores sem repetição, máscara
 * tirada dos números (CPF, CNS, telefone, CEP), período com o campo e, no sintético, a contagem quando não há
 * totalizador. É o que o modelo salvo e o histórico guardam, e o que o compilador da API recebe.
 */
export interface EspecificacaoNormalizada {
  v: typeof VERSAO_ESPECIFICACAO;
  fonte: FonteRelatorio;
  modo: ModoRelatorio;
  /** Vazio no sintético (as linhas são os grupos). */
  colunas: ColunaNormalizada[];
  filtros: FiltroNormalizado[];
  /**
   * Só no analítico: as linhas que aparecem no detalhe (as outras entram só nos grupos e nos totais, e a contagem de
   * linhas é a das que aparecem). Ausente quando vazio: os modelos e o histórico de antes continuam iguais.
   */
  filtrosDoDetalhe?: FiltroNormalizado[];
  periodo: PeriodoNormalizado | null;
  agrupamentos: AgrupamentoNormalizado[];
  totalizadores: TotalizadorNormalizado[];
  /** Sempre false sem agrupamento. */
  subtotais: boolean;
  totalGeral: boolean;
  ordenacao: OrdenacaoNormalizada[];
  limite: number | null;
}

/** Totalizador que o sintético recebe quando a especificação não traz nenhum. */
export const TOTALIZADOR_QUANTIDADE: TotalizadorNormalizado = {
  id: 'quantidade',
  funcao: 'contagem',
  campo: null,
  condicoes: [],
  operacao: null,
  operandos: [],
  rotulo: 'Quantidade',
  casasDecimais: null,
};

// ─── Datas e período ──────────────────────────────────────────────────────────

const DIA_MS = 86_400_000;
const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROLE = /[\u0000-\u001f\u007f-\u009f]/;
const ID_TOTALIZADOR = /^[a-z][a-z0-9_]{0,39}$/;

/** Data AAAA-MM-DD que existe no calendário (anos de 1900 a 2199). */
export function dataValida(valor: string): boolean {
  const m = DATA.exec(valor);
  if (!m) return false;
  const [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (ano < 1900 || ano > 2199) return false;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}

export function horaValida(valor: string): boolean {
  return HORA.test(valor);
}

const paraUtc = (data: string): number => Date.parse(`${data}T00:00:00Z`);
const deUtc = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Soma dias a uma data AAAA-MM-DD. */
export function somarDias(data: string, dias: number): string {
  return deUtc(paraUtc(data) + dias * DIA_MS);
}

/** Dias de `de` até `ate` (0 no mesmo dia; negativo se `ate` vem antes). */
export function diasEntreDatas(de: string, ate: string): number {
  return Math.round((paraUtc(ate) - paraUtc(de)) / DIA_MS);
}

export interface IntervaloPeriodo {
  de: string;
  ate: string;
  /** Dias do período, os dois extremos inclusive. */
  dias: number;
}

/**
 * Datas do período (AAAA-MM-DD, inclusive) a partir de hoje no fuso da instituição. A semana começa na segunda; mês e
 * ano vão do primeiro ao último dia. Não confere limites (é o papel de `validarEspecificacao`).
 */
export function resolverPeriodo(periodo: Pick<PeriodoNormalizado, 'tipo' | 'de' | 'ate'> & { unidade?: UnidadePeriodo | null }, hoje: string): IntervaloPeriodo {
  if (!dataValida(hoje)) throw new Error(`Data de hoje inválida: ${hoje}`);
  let de: string;
  let ate: string;
  if (periodo.tipo === 'absoluto') {
    de = String(periodo.de);
    ate = String(periodo.ate);
  } else {
    const a = Number(periodo.de);
    const b = Number(periodo.ate);
    const [ano, mes] = hoje.split('-').map(Number) as [number, number];
    switch (periodo.unidade) {
      case 'semana': {
        const segunda = somarDias(hoje, -((new Date(paraUtc(hoje)).getUTCDay() + 6) % 7));
        de = somarDias(segunda, 7 * a);
        ate = somarDias(segunda, 7 * b + 6);
        break;
      }
      case 'mes':
        de = deUtc(Date.UTC(ano, mes - 1 + a, 1));
        ate = deUtc(Date.UTC(ano, mes + b, 0));
        break;
      case 'ano':
        de = deUtc(Date.UTC(ano + a, 0, 1));
        ate = deUtc(Date.UTC(ano + b, 11, 31));
        break;
      default:
        de = somarDias(hoje, a);
        ate = somarDias(hoje, b);
    }
  }
  return { de, ate, dias: diasEntreDatas(de, ate) + 1 };
}

const relativo = (unidade: UnidadePeriodo, de: number, ate: number): PeriodoRelativo => ({ tipo: 'relativo', unidade, de, ate });

/** Atalhos de período da tela (filtros rápidos) e da IA. */
export const PERIODOS_RAPIDOS: readonly { chave: string; rotulo: string; periodo: PeriodoRelativo }[] = [
  { chave: 'hoje', rotulo: 'Hoje', periodo: relativo('dia', 0, 0) },
  { chave: 'ontem', rotulo: 'Ontem', periodo: relativo('dia', -1, -1) },
  { chave: 'amanha', rotulo: 'Amanhã', periodo: relativo('dia', 1, 1) },
  { chave: 'ultimos_7_dias', rotulo: 'Últimos 7 dias', periodo: relativo('dia', -6, 0) },
  { chave: 'ultimos_30_dias', rotulo: 'Últimos 30 dias', periodo: relativo('dia', -29, 0) },
  { chave: 'esta_semana', rotulo: 'Esta semana', periodo: relativo('semana', 0, 0) },
  { chave: 'semana_passada', rotulo: 'Semana passada', periodo: relativo('semana', -1, -1) },
  { chave: 'proxima_semana', rotulo: 'Próxima semana', periodo: relativo('semana', 1, 1) },
  { chave: 'este_mes', rotulo: 'Este mês', periodo: relativo('mes', 0, 0) },
  { chave: 'mes_passado', rotulo: 'Mês passado', periodo: relativo('mes', -1, -1) },
  { chave: 'proximo_mes', rotulo: 'Próximo mês', periodo: relativo('mes', 1, 1) },
  { chave: 'ultimos_12_meses', rotulo: 'Últimos 12 meses', periodo: relativo('mes', -11, 0) },
  { chave: 'este_ano', rotulo: 'Este ano', periodo: relativo('ano', 0, 0) },
  { chave: 'ano_passado', rotulo: 'Ano passado', periodo: relativo('ano', -1, -1) },
];

/** "01/03/2026" a partir de "2026-03-01" (e "03/2026" e "2026" nas granularidades de mês e ano). */
export function formatarData(valor: string): string {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(valor);
  if (!m) return valor;
  if (m[3]) return `${m[3]}/${m[2]}/${m[1]}`;
  if (m[2]) return `${m[2]}/${m[1]}`;
  return m[1] ?? valor;
}

/** "Mês passado (01/02/2026 a 28/02/2026)" ou "01/03/2026 a 31/03/2026". */
export function descreverPeriodo(periodo: PeriodoNormalizado | PeriodoRelatorio, hoje: string): string {
  const r = resolverPeriodo(periodo, hoje);
  const datas = r.de === r.ate ? formatarData(r.de) : `${formatarData(r.de)} a ${formatarData(r.ate)}`;
  if (periodo.tipo === 'absoluto') return datas;
  const atalho = PERIODOS_RAPIDOS.find((p) => p.periodo.unidade === periodo.unidade && p.periodo.de === periodo.de && p.periodo.ate === periodo.ate);
  return atalho ? `${atalho.rotulo} (${datas})` : datas;
}

// ─── Validação e normalização ─────────────────────────────────────────────────

export const CODIGOS_ERRO_ESPECIFICACAO = [
  'ESQUEMA',
  'FONTE_DESCONHECIDA',
  'FONTE_NAO_PERMITIDA',
  'CAMPO_DESCONHECIDO',
  'CAMPO_NAO_PERMITIDO',
  'CAMPO_INDISPONIVEL',
  'CAMPO_REPETIDO',
  'OPERADOR_INVALIDO',
  'VALOR_INVALIDO',
  'QUANTIDADE_VALORES',
  'QUANTIDADE_EXCEDIDA',
  'ENTRE_INVERTIDO',
  'PERIODO_OBRIGATORIO',
  'PERIODO_INVALIDO',
  'PERIODO_LONGO',
  'CAMPO_NAO_AGRUPA',
  'GRANULARIDADE_INVALIDA',
  'VAZIOS_NAO_SUPORTADOS',
  'TOTALIZADOR_INVALIDO',
  'TOTALIZADOR_REPETIDO',
  'ORDENACAO_INVALIDA',
  'SEM_COLUNAS',
  'LIMITE_INVALIDO',
  'DETALHE_INVALIDO',
  'ROTULO_INVALIDO',
  'LAYOUT_INVALIDO',
  'DEFINICAO_INVALIDA',
] as const;
export type CodigoErroEspecificacao = (typeof CODIGOS_ERRO_ESPECIFICACAO)[number];

/** Erro de validação: o código, o caminho na especificação ("filtros.0.valores.1") e a mensagem para o próprio campo. */
export interface ErroEspecificacao {
  codigo: CodigoErroEspecificacao;
  caminho: string;
  mensagem: string;
}

export type ResultadoValidacao = { ok: true; especificacao: EspecificacaoNormalizada; avisos: string[] } | { ok: false; erros: ErroEspecificacao[] };

export interface OpcoesValidacao {
  /** Hoje (AAAA-MM-DD) no fuso da instituição: resolve o período relativo. */
  hoje: string;
  /**
   * Aceita os campos pendentes. Só nos testes e na conferência das definições fixas, com `CATALOGO_RELATORIOS` (o
   * catálogo inteiro) no lugar do catálogo do usuário.
   */
  incluirPendentes?: boolean;
  /**
   * As chaves da instituição (a API passa as dos settings): a fonte que pede uma chave desligada dá FONTE_NAO_PERMITIDA
   * com a mensagem da chave (`mensagemDaFonteDesligada`), mesmo que esteja em `fontes`.
   */
  chaves?: ChavesDoCatalogo;
}

const TIPOS_ESQUEMA: Record<string, string> = { string: 'texto', number: 'número', boolean: 'sim ou não', array: 'lista', object: 'objeto', int: 'número inteiro' };

function mensagemDoEsquema(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return issue.path.length === 0 ? 'A especificação deve ser um objeto.' : `Tipo inválido: esperado ${TIPOS_ESQUEMA[issue.expected] ?? issue.expected}.`;
    case 'unrecognized_keys':
      return `Propriedade desconhecida: ${issue.keys.join(', ')}.`;
    case 'invalid_value':
      return issue.values.length === 1 ? `Valor esperado: ${String(issue.values[0])}.` : `Valor fora da lista: use ${issue.values.map(String).join(', ')}.`;
    case 'invalid_union':
      return 'Formato inválido (no período, use tipo "absoluto" com de e até, ou "relativo" com unidade, de e até).';
    default:
      return 'Valor inválido.';
  }
}

const caminhoDe = (path: readonly PropertyKey[]): string => path.map(String).join('.');

function textoOuNulo(texto: string | null | undefined): string | null {
  const t = texto?.trim();
  return t ? t : null;
}

function normalizarValores(campo: CampoCatalogo | undefined, operador: Operador, valores: readonly ValorFiltro[]): ValorFiltro[] {
  const limpos = valores.map((v) => {
    if (typeof v !== 'string') return v;
    const t = v.trim();
    return campo?.mascara ? t.replace(/\D/g, '') : t;
  });
  if (ARIDADE_OPERADOR[operador] !== 'lista') return limpos;
  const vistos = new Set<string>();
  return limpos.filter((v) => {
    const k = `${typeof v}:${String(v)}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

/**
 * Normaliza uma especificação que já passou pelo esquema (a validação chama; a tela também, para comparar se o modelo
 * mudou). Usa o catálogo inteiro para os tipos; é idempotente.
 */
export function normalizarEspecificacao(spec: EspecificacaoRelatorio): EspecificacaoNormalizada {
  const fonte = fonteDoCatalogo(spec.fonte);
  const modo = spec.modo ?? 'analitico';
  const filtro = (f: FiltroRelatorio): FiltroNormalizado => ({ campo: f.campo, operador: f.operador, valores: normalizarValores(campoDaFonte(fonte, f.campo), f.operador, f.valores ?? []) });
  const agrupamentos = (spec.agrupamentos ?? []).map((g): AgrupamentoNormalizado => {
    const tipo = campoDaFonte(fonte, g.campo)?.tipo;
    return {
      campo: g.campo,
      granularidade: tipo === 'data' || tipo === 'data_hora' ? (g.granularidade ?? 'dia') : null,
      exibir: [...(g.exibir ?? [])],
      rotulo: textoOuNulo(g.rotulo),
      incluirVazios: g.incluirVazios ?? false,
    };
  });
  let totalizadores = (spec.totalizadores ?? []).map((t): TotalizadorNormalizado => {
    const derivado = t.funcao === 'derivado';
    return {
      id: t.id,
      funcao: t.funcao,
      campo: derivado || t.funcao === 'contagem' ? null : (t.campo ?? null),
      condicoes: derivado ? [] : (t.condicoes ?? []).map(filtro),
      operacao: derivado ? (t.operacao ?? null) : null,
      operandos: derivado ? [...(t.operandos ?? [])] : [],
      rotulo: textoOuNulo(t.rotulo),
      casasDecimais: t.casasDecimais ?? null,
    };
  });
  if (modo === 'sintetico' && totalizadores.length === 0) totalizadores = [{ ...TOTALIZADOR_QUANTIDADE }];
  const p = spec.periodo;
  const campoPeriodo = p ? (textoOuNulo(p.campo) ?? fonte?.campoPeriodo ?? '') : '';
  const doDetalhe = (spec.filtrosDoDetalhe ?? []).map(filtro);
  return {
    v: VERSAO_ESPECIFICACAO,
    fonte: spec.fonte as FonteRelatorio,
    modo,
    colunas: modo === 'analitico' ? (spec.colunas ?? []).map((c) => ({ campo: c.campo, rotulo: textoOuNulo(c.rotulo) })) : [],
    filtros: (spec.filtros ?? []).map(filtro),
    ...(doDetalhe.length ? { filtrosDoDetalhe: doDetalhe } : {}),
    periodo: !p ? null : p.tipo === 'absoluto' ? { tipo: 'absoluto', campo: campoPeriodo, de: p.de.trim(), ate: p.ate.trim() } : { tipo: 'relativo', campo: campoPeriodo, unidade: p.unidade, de: p.de, ate: p.ate },
    agrupamentos,
    totalizadores,
    subtotais: agrupamentos.length > 0 && (spec.subtotais ?? true),
    totalGeral: spec.totalGeral ?? true,
    ordenacao: (spec.ordenacao ?? []).map((o) => ({ campo: o.campo, direcao: o.direcao ?? 'asc' })),
    limite: spec.limite ?? null,
  };
}

const numeroBr = (n: number) => n.toLocaleString('pt-BR');

/** Problema de um valor de filtro para o campo, ou null. */
function problemaDoValor(campo: CampoCatalogo, valor: ValorFiltro): string | null {
  switch (campo.tipo) {
    case 'numero':
      return typeof valor === 'number' && Number.isFinite(valor) ? null : 'informe um número.';
    case 'booleano':
      return typeof valor === 'boolean' ? null : 'informe sim ou não (true ou false).';
    case 'data':
    case 'data_hora':
      return typeof valor === 'string' && dataValida(valor.trim()) ? null : 'informe uma data válida no formato AAAA-MM-DD.';
    case 'hora':
      return typeof valor === 'string' && horaValida(valor.trim()) ? null : 'informe a hora no formato HH:MM.';
    case 'referencia':
      return typeof valor === 'string' && UUID.test(valor.trim()) ? null : 'escolha um item da lista.';
    default: {
      if (typeof valor !== 'string' || !valor.trim()) return campo.tipo === 'enumeracao' ? 'escolha um valor da lista.' : 'informe um texto.';
      const t = valor.trim();
      if (t.length > LIMITES_RELATORIO.tamanhoTexto) return `texto longo demais (até ${LIMITES_RELATORIO.tamanhoTexto} caracteres).`;
      if (CONTROLE.test(t)) return 'texto com caractere inválido (de controle).';
      if (campo.mascara && !/\d/.test(t)) return 'informe os números.';
      if (campo.tipo === 'enumeracao' && !campo.valoresAbertos && !campo.valores?.some((v) => v.valor === t)) return `valor fora da lista: ${t}.`;
      return null;
    }
  }
}

/**
 * Valida a especificação contra o catálogo do usuário (`catalogoPermitido`) e devolve a normalizada ou todos os erros,
 * cada um com o caminho (para a tela mostrar no próprio campo e a IA corrigir). Um campo fora do catálogo do usuário dá
 * CAMPO_INDISPONIVEL (pendente: existe no contrato, ainda não no modelo), CAMPO_NAO_PERMITIDO (existe, mas o papel não
 * vê) ou CAMPO_DESCONHECIDO.
 */
export function validarEspecificacao(entrada: unknown, fontes: readonly FonteCatalogo[], opcoes: OpcoesValidacao): ResultadoValidacao {
  const lido = especificacaoSchema.safeParse(entrada);
  if (!lido.success) return { ok: false, erros: lido.error.issues.slice(0, 20).map((i) => ({ codigo: 'ESQUEMA', caminho: caminhoDe(i.path), mensagem: mensagemDoEsquema(i) })) };
  const spec = lido.data;
  const erros: ErroEspecificacao[] = [];
  const avisos: string[] = [];
  const erro = (codigo: CodigoErroEspecificacao, caminho: string, mensagem: string) => void erros.push({ codigo, caminho, mensagem });

  const completa = fonteDoCatalogo(spec.fonte);
  if (!completa) return { ok: false, erros: [{ codigo: 'FONTE_DESCONHECIDA', caminho: 'fonte', mensagem: `Fonte de dados desconhecida: ${spec.fonte}.` }] };
  if (!fonteLigada(completa, opcoes.chaves)) return { ok: false, erros: [{ codigo: 'FONTE_NAO_PERMITIDA', caminho: 'fonte', mensagem: mensagemDaFonteDesligada(completa) }] };
  const fonte = fontes.find((f) => f.chave === spec.fonte);
  if (!fonte) return { ok: false, erros: [{ codigo: 'FONTE_NAO_PERMITIDA', caminho: 'fonte', mensagem: `Seu papel não tem acesso à fonte ${completa.rotulo}.` }] };

  const resolver = (chave: string, caminho: string): CampoCatalogo | null => {
    const doUsuario = campoDaFonte(fonte, chave);
    if (doUsuario && (!doUsuario.pendencia || opcoes.incluirPendentes)) return doUsuario;
    const existente = doUsuario ?? campoDaFonte(completa, chave);
    if (!existente) erro('CAMPO_DESCONHECIDO', caminho, mensagemDoCampoDesconhecido(completa, chave));
    else if (existente.pendencia && !opcoes.incluirPendentes)
      erro('CAMPO_INDISPONIVEL', caminho, `${existente.rotulo}: ainda não disponível. ${existente.pendencia.motivo} Previsto na entrega ${existente.pendencia.entrega}.`);
    else erro('CAMPO_NAO_PERMITIDO', caminho, `Seu papel não tem acesso ao campo ${existente.rotulo}.`);
    return null;
  };
  const quantidade = (n: number, maximo: number, caminho: string, oque: string) => {
    if (n > maximo) erro('QUANTIDADE_EXCEDIDA', caminho, `No máximo ${maximo} ${oque}.`);
  };
  const rotulo = (texto: string | null | undefined, caminho: string) => {
    if (texto == null) return;
    if (texto.trim().length > LIMITES_RELATORIO.rotulo) erro('ROTULO_INVALIDO', caminho, `O rótulo vai até ${LIMITES_RELATORIO.rotulo} caracteres.`);
    else if (CONTROLE.test(texto)) erro('ROTULO_INVALIDO', caminho, 'O rótulo tem caractere inválido (de controle).');
  };
  const validarFiltro = (f: FiltroRelatorio, caminho: string) => {
    const c = resolver(f.campo, `${caminho}.campo`);
    if (!c) return;
    if (!c.operadores.includes(f.operador)) {
      erro('OPERADOR_INVALIDO', `${caminho}.operador`, `${c.rotulo} não aceita o operador "${rotuloOperador(f.operador, c.tipo)}".`);
      return;
    }
    const valores = f.valores ?? [];
    const aridade = ARIDADE_OPERADOR[f.operador];
    const n = valores.length;
    if (aridade === 'nenhum' && n > 0) erro('QUANTIDADE_VALORES', `${caminho}.valores`, `"${rotuloOperador(f.operador, c.tipo)}" não leva valor.`);
    else if (aridade === 'um' && n !== 1) erro('QUANTIDADE_VALORES', `${caminho}.valores`, `${c.rotulo}: informe um valor.`);
    else if (aridade === 'dois' && n !== 2) erro('QUANTIDADE_VALORES', `${caminho}.valores`, `${c.rotulo}: informe o valor inicial e o final.`);
    else if (aridade === 'lista' && n === 0) erro('QUANTIDADE_VALORES', `${caminho}.valores`, `${c.rotulo}: informe ao menos um valor.`);
    else if (n > LIMITES_RELATORIO.valoresPorFiltro) erro('QUANTIDADE_EXCEDIDA', `${caminho}.valores`, `${c.rotulo}: no máximo ${LIMITES_RELATORIO.valoresPorFiltro} valores.`);
    else {
      let validos = true;
      valores.forEach((v, j) => {
        const problema = problemaDoValor(c, v);
        if (problema) {
          validos = false;
          erro('VALOR_INVALIDO', `${caminho}.valores.${j}`, `${c.rotulo}: ${problema}`);
        }
      });
      if (validos && aridade === 'dois') {
        const [a, b] = normalizarValores(c, f.operador, valores);
        if (a !== undefined && b !== undefined && a > b) erro('ENTRE_INVERTIDO', `${caminho}.valores`, `${c.rotulo}: o valor inicial é maior que o final.`);
      }
    }
  };

  // Colunas (só no analítico: no sintético as linhas são os grupos).
  const modo = spec.modo ?? 'analitico';
  const colunas = spec.colunas ?? [];
  if (modo === 'analitico') {
    if (colunas.length === 0) erro('SEM_COLUNAS', 'colunas', 'Escolha ao menos uma coluna.');
    quantidade(colunas.length, LIMITES_RELATORIO.colunas, 'colunas', 'colunas');
    const vistas = new Set<string>();
    colunas.forEach((c, i) => {
      resolver(c.campo, `colunas.${i}.campo`);
      if (vistas.has(c.campo)) erro('CAMPO_REPETIDO', `colunas.${i}.campo`, 'Coluna repetida.');
      vistas.add(c.campo);
      rotulo(c.rotulo, `colunas.${i}.rotulo`);
    });
  } else if (colunas.length > 0) avisos.push('No relatório sintético as linhas são os grupos: as colunas escolhidas não entram.');

  // Filtros (E entre eles).
  const filtros = spec.filtros ?? [];
  quantidade(filtros.length, LIMITES_RELATORIO.filtros, 'filtros', 'filtros');
  filtros.forEach((f, i) => validarFiltro(f, `filtros.${i}`));

  // Filtros do detalhe (só no analítico): as linhas que aparecem; as outras contam só nos grupos e nos totais.
  const doDetalhe = spec.filtrosDoDetalhe ?? [];
  if (doDetalhe.length) {
    if (modo !== 'analitico') erro('DETALHE_INVALIDO', 'filtrosDoDetalhe', 'Os filtros do detalhe são só do relatório analítico (o sintético não tem detalhe).');
    else if (spec.limite != null) erro('DETALHE_INVALIDO', 'filtrosDoDetalhe', 'Os filtros do detalhe não combinam com o limite de linhas.');
    quantidade(doDetalhe.length, LIMITES_RELATORIO.filtros, 'filtrosDoDetalhe', 'filtros do detalhe');
    doDetalhe.forEach((f, i) => validarFiltro(f, `filtrosDoDetalhe.${i}`));
  }

  // Período.
  const p = spec.periodo;
  const campoPeriodo = p ? (textoOuNulo(p.campo) ?? fonte.campoPeriodo) : null;
  if (!p) {
    if (fonte.periodoObrigatorio) erro('PERIODO_OBRIGATORIO', 'periodo', `Informe o período (${campoDaFonte(completa, fonte.campoPeriodo)?.rotulo ?? fonte.campoPeriodo}).`);
  } else {
    if (campoPeriodo && !fonte.camposPeriodo.includes(campoPeriodo)) {
      const aceitos = fonte.camposPeriodo.map((c) => campoDaFonte(completa, c)?.rotulo ?? c).join(', ');
      erro('PERIODO_INVALIDO', 'periodo.campo', `O período não pode ser por esse campo. Use: ${aceitos}.`);
    } else if (campoPeriodo) resolver(campoPeriodo, 'periodo.campo');
    let valido = true;
    if (p.tipo === 'absoluto') {
      if (!dataValida(p.de.trim())) ((valido = false), erro('PERIODO_INVALIDO', 'periodo.de', 'Data inicial inválida (use AAAA-MM-DD).'));
      if (!dataValida(p.ate.trim())) ((valido = false), erro('PERIODO_INVALIDO', 'periodo.ate', 'Data final inválida (use AAAA-MM-DD).'));
      if (valido && p.de.trim() > p.ate.trim()) ((valido = false), erro('PERIODO_INVALIDO', 'periodo.ate', 'A data final é anterior à inicial.'));
    } else {
      const max = LIMITES_RELATORIO.deslocamentoPeriodo;
      if (Math.abs(p.de) > max || Math.abs(p.ate) > max) ((valido = false), erro('PERIODO_INVALIDO', 'periodo', `Deslocamento do período fora do limite (até ${max}).`));
      else if (p.de > p.ate) ((valido = false), erro('PERIODO_INVALIDO', 'periodo.ate', 'O fim do período vem antes do início.'));
    }
    if (valido) {
      const r = resolverPeriodo({ ...p, de: typeof p.de === 'string' ? p.de.trim() : p.de, ate: typeof p.ate === 'string' ? p.ate.trim() : p.ate }, opcoes.hoje);
      if (r.dias > LIMITES_RELATORIO.diasPeriodo) erro('PERIODO_LONGO', 'periodo', `O período vai até 2 anos (${LIMITES_RELATORIO.diasPeriodo} dias); este tem ${numeroBr(r.dias)}.`);
    }
  }

  // Agrupamentos (até 4 níveis).
  const agrupamentos = spec.agrupamentos ?? [];
  quantidade(agrupamentos.length, LIMITES_RELATORIO.niveisGrupo, 'agrupamentos', 'níveis de grupo');
  const camposGrupo = new Set<string>();
  agrupamentos.forEach((g, i) => {
    const caminho = `agrupamentos.${i}`;
    const c = resolver(g.campo, `${caminho}.campo`);
    if (camposGrupo.has(g.campo)) erro('CAMPO_REPETIDO', `${caminho}.campo`, 'Esse campo já agrupa em outro nível.');
    camposGrupo.add(g.campo);
    if (c) {
      const temporal = c.tipo === 'data' || c.tipo === 'data_hora';
      if (!c.agrupa) erro('CAMPO_NAO_AGRUPA', `${caminho}.campo`, `${c.rotulo} não serve para agrupar.`);
      if (g.granularidade && !temporal) erro('GRANULARIDADE_INVALIDA', `${caminho}.granularidade`, 'Dia, mês e ano são só do agrupamento por data.');
      if (g.incluirVazios && (!temporal || campoPeriodo !== g.campo))
        erro('VAZIOS_NAO_SUPORTADOS', `${caminho}.incluirVazios`, 'Os grupos vazios só aparecem no agrupamento pela data do período (cada dia, mês ou ano do período).');
    }
    const exibir = g.exibir ?? [];
    quantidade(exibir.length, LIMITES_RELATORIO.exibirPorGrupo, `${caminho}.exibir`, 'campos junto ao do grupo');
    exibir.forEach((x, j) => {
      resolver(x, `${caminho}.exibir.${j}`);
      if (x === g.campo || exibir.indexOf(x) !== j) erro('CAMPO_REPETIDO', `${caminho}.exibir.${j}`, 'Campo repetido no cabeçalho do grupo.');
    });
    rotulo(g.rotulo, `${caminho}.rotulo`);
  });
  if (modo === 'sintetico' && agrupamentos.length === 0 && spec.totalGeral === false) erro('SEM_COLUNAS', 'totalGeral', 'No sintético sem grupo, o resultado é só o total geral: deixe o total geral ligado.');

  // Totalizadores.
  const totalizadores = spec.totalizadores ?? [];
  quantidade(totalizadores.length, LIMITES_RELATORIO.totalizadores, 'totalizadores', 'totalizadores');
  const ids = new Map<string, { funcao: FuncaoTotalizador; numerico: boolean }>();
  totalizadores.forEach((t, i) => {
    const caminho = `totalizadores.${i}.id`;
    if (!ID_TOTALIZADOR.test(t.id)) erro('TOTALIZADOR_INVALIDO', caminho, 'O identificador usa letras minúsculas sem acento, números e _ (começa por letra, até 40).');
    else if (ids.has(t.id)) erro('TOTALIZADOR_REPETIDO', caminho, `Identificador repetido: ${t.id}.`);
    else if (campoDaFonte(completa, t.id)) erro('TOTALIZADOR_INVALIDO', caminho, `O identificador não pode ser o nome de um campo da fonte: ${t.id}.`);
    else ids.set(t.id, { funcao: t.funcao, numerico: tipoDoTotalizador(t, completa) === 'numero' });
  });
  if (modo === 'sintetico' && totalizadores.length === 0) ids.set(TOTALIZADOR_QUANTIDADE.id, { funcao: 'contagem', numerico: true });
  totalizadores.forEach((t, i) => {
    const caminho = `totalizadores.${i}`;
    if (t.funcao === 'derivado') {
      if (!t.operacao) erro('TOTALIZADOR_INVALIDO', `${caminho}.operacao`, 'Escolha a operação do cálculo.');
      const operandos = t.operandos ?? [];
      if (operandos.length !== 2) erro('TOTALIZADOR_INVALIDO', `${caminho}.operandos`, 'O cálculo usa dois totalizadores.');
      else
        operandos.forEach((o, j) => {
          const operando = ids.get(o);
          if (!operando) erro('TOTALIZADOR_INVALIDO', `${caminho}.operandos.${j}`, `Totalizador desconhecido: ${o}.`);
          else if (operando.funcao === 'derivado') erro('TOTALIZADOR_INVALIDO', `${caminho}.operandos.${j}`, 'O cálculo usa totalizadores simples, não outro cálculo.');
          else if (!operando.numerico) erro('TOTALIZADOR_INVALIDO', `${caminho}.operandos.${j}`, 'O cálculo usa totais numéricos (o menor e o maior de data ou hora não entram).');
        });
      if (t.campo) erro('TOTALIZADOR_INVALIDO', `${caminho}.campo`, 'O cálculo não leva campo.');
      if (t.condicoes?.length) erro('TOTALIZADOR_INVALIDO', `${caminho}.condicoes`, 'O cálculo não leva condição (ponha a condição nos totalizadores usados).');
    } else {
      if (t.operacao || t.operandos?.length) erro('TOTALIZADOR_INVALIDO', `${caminho}.operacao`, 'Operação e operandos são só do cálculo entre totais.');
      if (t.funcao === 'contagem') {
        if (t.campo) erro('TOTALIZADOR_INVALIDO', `${caminho}.campo`, 'A contagem conta as linhas e não leva campo (para não repetir valores, use a contagem distinta).');
      } else if (!t.campo) erro('TOTALIZADOR_INVALIDO', `${caminho}.campo`, 'Escolha o campo.');
      else {
        const c = resolver(t.campo, `${caminho}.campo`);
        if (c && (!c.totaliza || !FUNCOES_POR_TIPO[c.tipo].includes(t.funcao))) erro('TOTALIZADOR_INVALIDO', `${caminho}.funcao`, `${ROTULOS_FUNCAO_TOTALIZADOR[t.funcao]} não se aplica a ${c.rotulo}.`);
      }
      const condicoes = t.condicoes ?? [];
      quantidade(condicoes.length, LIMITES_RELATORIO.condicoesPorTotalizador, `${caminho}.condicoes`, 'condições');
      condicoes.forEach((f, j) => validarFiltro(f, `${caminho}.condicoes.${j}`));
    }
    if (t.casasDecimais != null && (t.casasDecimais < 0 || t.casasDecimais > LIMITES_RELATORIO.casasDecimais))
      erro('TOTALIZADOR_INVALIDO', `${caminho}.casasDecimais`, `Casas decimais de 0 a ${LIMITES_RELATORIO.casasDecimais}.`);
    rotulo(t.rotulo, `${caminho}.rotulo`);
  });

  // Ordenação (o desempate final é sempre estável, pela identificação da linha).
  const ordenacao = spec.ordenacao ?? [];
  quantidade(ordenacao.length, LIMITES_RELATORIO.ordenacao, 'ordenacao', 'critérios de ordenação');
  const ordenados = new Set<string>();
  ordenacao.forEach((o, i) => {
    const caminho = `ordenacao.${i}.campo`;
    if (ordenados.has(o.campo)) erro('CAMPO_REPETIDO', caminho, 'Critério de ordenação repetido.');
    ordenados.add(o.campo);
    if (modo === 'sintetico') {
      if (!camposGrupo.has(o.campo) && !ids.has(o.campo)) erro('ORDENACAO_INVALIDA', caminho, 'No sintético, ordene por um campo de grupo ou por um totalizador.');
    } else if (ids.has(o.campo)) erro('ORDENACAO_INVALIDA', caminho, 'No analítico, a ordenação é por campo (os totais ficam nos grupos).');
    else {
      const c = resolver(o.campo, caminho);
      if (c && !c.ordena) erro('ORDENACAO_INVALIDA', caminho, `${c.rotulo} não serve para ordenar.`);
    }
  });

  // Limite de linhas.
  if (spec.limite != null) {
    if (spec.limite < 1 || spec.limite > TETO_LINHAS_RELATORIO.csv) erro('LIMITE_INVALIDO', 'limite', `O limite vai de 1 a ${numeroBr(TETO_LINHAS_RELATORIO.csv)} linhas.`);
    else if (spec.limite > TETO_LINHAS_RELATORIO.tela) avisos.push(`A tela mostra até ${numeroBr(TETO_LINHAS_RELATORIO.tela)} linhas; exporte para ver todas.`);
  }

  if (erros.length > 0) return { ok: false, erros };
  return { ok: true, especificacao: normalizarEspecificacao(spec), avisos };
}

/**
 * Campos que a especificação usa, na ordem (colunas, filtros e filtros do detalhe, período, grupos e exibidos,
 * totalizadores e condições, ordenação), sem repetir. Os ids de totalizador na ordenação do sintético não são campos e
 * ficam de fora.
 */
export function camposUsados(spec: EspecificacaoRelatorio | EspecificacaoNormalizada): string[] {
  const ids = new Set((spec.totalizadores ?? []).map((t) => t.id));
  const usados = new Set<string>([
    ...(spec.colunas ?? []).map((c) => c.campo),
    ...(spec.filtros ?? []).map((f) => f.campo),
    ...(spec.filtrosDoDetalhe ?? []).map((f) => f.campo),
    ...(spec.periodo?.campo ? [spec.periodo.campo] : []),
    ...(spec.agrupamentos ?? []).flatMap((g) => [g.campo, ...(g.exibir ?? [])]),
    ...(spec.totalizadores ?? []).flatMap((t) => [...(t.campo ? [t.campo] : []), ...(t.condicoes ?? []).map((f) => f.campo)]),
    ...(spec.ordenacao ?? []).map((o) => o.campo).filter((c) => !ids.has(c) && c !== TOTALIZADOR_QUANTIDADE.id),
  ]);
  return [...usados];
}

// ─── Layout (tela e PDF) ──────────────────────────────────────────────────────

export type OrientacaoPagina = 'retrato' | 'paisagem';

/**
 * Pedaço de texto do cabeçalho, do rodapé ou do detalhe: texto fixo, valor de campo (com prefixo e sufixo impressos só
 * quando o valor existe, como a unidade em "30 anos"; `formato: 'valor'` mostra o código da enumeração, como o "M"/"F"
 * do legado) ou valor de totalizador. O `separador` vai entre a parte e a seguinte: sai só quando a parte e alguma parte
 * de campo ou totalizador depois dela têm valor (o "<fixo> / <celular>" sem o celular fica só com o fixo; o
 * "<código>-<nome>" sem o nome, só com o código).
 */
export type ParteTexto =
  | { texto: string }
  | { campo: string; prefixo?: string; sufixo?: string; separador?: string; formato?: 'rotulo' | 'valor' }
  | { totalizador: string; prefixo?: string; sufixo?: string; separador?: string };

export interface LayoutColuna {
  titulo: string;
  partes: ParteTexto[];
  /** Peso da largura (as colunas dividem a linha na proporção dos pesos). */
  largura: number;
  alinhamento?: 'esquerda' | 'centro' | 'direita';
  /**
   * No PDF, a coluna de texto pede a largura do valor quando a página tem espaço (`colunasNoPdf`): a enumeração, a do
   * maior rótulo (até um quarto da página) e, no mínimo, a em que dois rótulos não saem iguais; o código de formato
   * conhecido (`CampoCatalogo.maiorValor`), a dele inteiro; o texto livre, a de umas 8 letras. Só o layout do construtor
   * (`layoutPadrao`) marca: os relatórios fixos dividem a página só pelos pesos, como o validado com o legado.
   */
  valorInteiro?: boolean;
}

/** Total com o rótulo próprio ("Total por Unidade Realizadora: 15"). */
export interface LayoutTotal {
  rotulo: string;
  totalizador: string;
}

export interface LayoutGrupo {
  /** Cabeçalho do grupo ("Unidade Realizadora: 12-UBS Centro"); null: sem cabeçalho. */
  cabecalho: ParteTexto[] | null;
  /**
   * Cabeçalho inteiro do grupo sem valor (nenhum campo do cabeçalho tem valor), no lugar do padrão (o texto fixo seguido
   * de "Não informado"): "Profissional: Sem profissional" no atendimento sem responsável do AG09.
   */
  semValor?: string;
  /** Imprime o cabeçalho na mesma linha do cabeçalho do nível de fora ("Data: 01/03/2026  Unidade Realizadora: ..."). */
  juntoAoAnterior?: boolean;
  /** Cada grupo começa em página nova (PDF). */
  quebraPagina?: boolean;
  /** Subtotais no fim do grupo, cada um com o rótulo. */
  rodape: LayoutTotal[];
  /** No sintético, o último nível vira linha: as colunas dela (campos dos grupos e totalizadores). */
  linha?: LayoutColuna[];
}

/** Detalhe em colunas (uma linha por registro), em linhas de texto (duas ou três linhas por registro, como o AG09) ou nenhum (sintético). */
export type LayoutDetalhe = { modo: 'colunas'; colunas: LayoutColuna[] } | { modo: 'linhas'; linhas: ParteTexto[][] } | { modo: 'nenhum' };

/**
 * Desenho do relatório na tela e no PDF (o XLSX e o CSV saem em tabela, com as colunas do resultado). O cabeçalho de
 * página é sempre o mesmo: instituição, título, filtros usados, data e hora da geração e "Página X de Y"; o rodapé leva
 * o usuário.
 */
export interface LayoutRelatorio {
  orientacao: OrientacaoPagina;
  titulo: string;
  /** Um por nível de agrupamento, na mesma ordem. */
  grupos: LayoutGrupo[];
  detalhe: LayoutDetalhe;
  totaisGerais: LayoutTotal[];
  /** Imprime os filtros usados no cabeçalho (padrão: sim). */
  filtrosNoCabecalho: boolean;
  observacoes?: string[];
}

const minusculaInicial = (s: string) => (s.length > 1 && s[1] === s[1]?.toLowerCase() ? (s[0]?.toLowerCase() ?? '') + s.slice(1) : s);

/** Teto do pedaço das condições no rótulo padrão (o texto longo de um "contém" não toma o título da coluna). */
const TETO_CONDICOES_NO_ROTULO = 60;

/** As condições do totalizador em português, para o rótulo padrão ("Situação é Faltou e Tipo é Retorno"). */
function condicoesNoRotulo(condicoes: readonly FiltroNormalizado[], fonte: Pick<FonteCatalogo, 'campos'> | undefined): string {
  const texto = condicoes
    .map((c) => {
      const campo = campoDaFonte(fonte, c.campo);
      // A referência guarda o id: sem os nomes aqui, o rótulo diz quantos foram escolhidos.
      if (campo?.tipo === 'referencia' && ARIDADE_OPERADOR[c.operador] !== 'nenhum') {
        const n = c.valores.length;
        return `${campo.rotulo} ${rotuloOperador(c.operador, campo.tipo)} ${n === 1 ? 'o escolhido' : `um dos ${n} escolhidos`}`;
      }
      return descreverFiltro(c, fonte);
    })
    .join(' e ');
  return texto.length > TETO_CONDICOES_NO_ROTULO ? `${texto.slice(0, TETO_CONDICOES_NO_ROTULO - 1).trimEnd()}…` : texto;
}

/** Rótulo padrão pela função ("Quantidade", "Total de cotas"), com as condições, quando há ("Quantidade (Situação é Faltou)"). */
function rotuloPadraoTotalizador(t: TotalizadorNormalizado, fonte: Pick<FonteCatalogo, 'campos'> | undefined, todos: readonly TotalizadorNormalizado[]): string {
  const campo = t.campo ? rotuloDoCampo(fonte, t.campo) : '';
  const condicoes = t.condicoes.length ? condicoesNoRotulo(t.condicoes, fonte) : null;
  const com = (base: string) => (condicoes ? `${base} (${condicoes})` : base);
  switch (t.funcao) {
    case 'contagem':
      return com('Quantidade');
    case 'contagem_distinta':
      return `${campo} (sem repetir${condicoes ? `, ${condicoes}` : ''})`;
    case 'soma':
      return com(`Total de ${minusculaInicial(campo)}`);
    case 'media':
      return com(`Média de ${minusculaInicial(campo)}`);
    case 'minimo':
      return com(`Menor ${minusculaInicial(campo)}`);
    case 'maximo':
      return com(`Maior ${minusculaInicial(campo)}`);
    default: {
      const [a, b] = t.operandos.map((id) => {
        const o = todos.find((x) => x.id === id);
        return o && o.funcao !== 'derivado' ? rotuloTotalizador(o, fonte, todos) : id;
      });
      return `${a ?? '?'} ${t.operacao ? ROTULOS_OPERACAO_DERIVADA[t.operacao] : '?'} ${minusculaInicial(b ?? '?')}`;
    }
  }
}

/**
 * Rótulo do totalizador: o dado na especificação ou um padrão pela função e pelas condições ("Quantidade", "Total de
 * cotas", "Quantidade (Situação é Faltou)"). O padrão que repete o rótulo de outro total do mesmo tipo (simples ou
 * derivado), como a mesma conta duas vezes, leva o número da vez ("Quantidade (2)"): na tela, nas opções do cálculo e
 * nas colunas e totais dos arquivos, cada total tem um nome só dele.
 */
export function rotuloTotalizador(t: TotalizadorNormalizado, fonte: Pick<FonteCatalogo, 'campos'> | undefined, todos: readonly TotalizadorNormalizado[] = []): string {
  if (t.rotulo) return t.rotulo;
  const padrao = rotuloPadraoTotalizador(t, fonte, todos);
  const derivado = t.funcao === 'derivado';
  const iguais = todos.filter((o) => (o.funcao === 'derivado') === derivado && (o.rotulo || rotuloPadraoTotalizador(o, fonte, todos)) === padrao);
  const vez = iguais.findIndex((o) => o.id === t.id);
  return vez > 0 ? `${padrao} (${vez + 1})` : padrao;
}

/** Rótulo do agrupamento (o dado ou o do campo). */
export function rotuloAgrupamento(g: AgrupamentoNormalizado, fonte: Pick<FonteCatalogo, 'campos'> | undefined): string {
  return g.rotulo ?? campoDaFonte(fonte, g.campo)?.rotulo ?? g.campo;
}

const LARGURA_POR_TIPO: Record<TipoCampo, number> = { texto: 3, numero: 1, data: 2, data_hora: 2, hora: 1, booleano: 1, enumeracao: 2, referencia: 3, codigo: 2 };

/** Partes do campo do grupo com os exibidos: códigos antes ("12-UBS Centro"), os demais depois (" · "). */
function partesDoGrupo(g: AgrupamentoNormalizado, fonte: Pick<FonteCatalogo, 'campos'> | undefined): ParteTexto[] {
  const codigos = g.exibir.filter((x) => campoDaFonte(fonte, x)?.tipo === 'codigo');
  const outros = g.exibir.filter((x) => !codigos.includes(x));
  return [...codigos.map((campo): ParteTexto => ({ campo, separador: '-' })), { campo: g.campo }, ...outros.map((campo): ParteTexto => ({ campo, prefixo: ' · ' }))];
}

/**
 * Layout padrão de uma especificação (o construtor usa este; o relatório fixo traz o dele). Paisagem com mais de 6
 * colunas; um cabeçalho e um rodapé por nível; no sintético, o último nível vira linha. As colunas pedem, no PDF, a
 * largura do valor de texto (`valorInteiro`).
 */
export function layoutPadrao(spec: EspecificacaoNormalizada, titulo: string): LayoutRelatorio {
  const fonte = fonteDoCatalogo(spec.fonte);
  const totais = spec.totalizadores.map((t): LayoutTotal => ({ rotulo: rotuloTotalizador(t, fonte, spec.totalizadores), totalizador: t.id }));
  const ultimo = spec.agrupamentos.length - 1;
  const grupos = spec.agrupamentos.map((g, i): LayoutGrupo => {
    if (spec.modo === 'sintetico' && i === ultimo) {
      const linha: LayoutColuna[] = [
        { titulo: rotuloAgrupamento(g, fonte), partes: partesDoGrupo(g, fonte), largura: 3, valorInteiro: true },
        ...totais.map((t): LayoutColuna => ({ titulo: t.rotulo, partes: [{ totalizador: t.totalizador }], largura: 1, alinhamento: 'direita', valorInteiro: true })),
      ];
      return { cabecalho: null, rodape: [], linha };
    }
    return { cabecalho: [{ texto: `${rotuloAgrupamento(g, fonte)}: ` }, ...partesDoGrupo(g, fonte)], rodape: spec.subtotais ? totais : [] };
  });
  const detalhe: LayoutDetalhe =
    spec.modo === 'sintetico'
      ? { modo: 'nenhum' }
      : {
          modo: 'colunas',
          colunas: spec.colunas.map((c): LayoutColuna => {
            const campo = campoDaFonte(fonte, c.campo);
            const tipo = campo?.tipo ?? 'texto';
            return {
              titulo: c.rotulo ?? campo?.rotulo ?? c.campo,
              partes: [{ campo: c.campo }],
              largura: LARGURA_POR_TIPO[tipo],
              ...(tipo === 'numero' ? { alinhamento: 'direita' as const } : {}),
              valorInteiro: true,
            };
          }),
        };
  const largura = spec.modo === 'sintetico' ? spec.agrupamentos.length + spec.totalizadores.length : spec.colunas.length;
  return { orientacao: largura > 6 ? 'paisagem' : 'retrato', titulo, grupos, detalhe, totaisGerais: spec.totalGeral ? totais : [], filtrosNoCabecalho: true };
}

/** Confere o layout contra a especificação: um grupo por nível, campos e totalizadores que o resultado traz. */
export function validarLayout(layout: LayoutRelatorio, spec: EspecificacaoNormalizada): ErroEspecificacao[] {
  const erros: ErroEspecificacao[] = [];
  const erro = (caminho: string, mensagem: string) => void erros.push({ codigo: 'LAYOUT_INVALIDO', caminho: `layout.${caminho}`, mensagem });
  const ids = new Set(spec.totalizadores.map((t) => t.id));
  const camposDoNivel = (nivel: number) => spec.agrupamentos.slice(0, nivel + 1).flatMap((g) => [g.campo, ...g.exibir]);
  const conferirPartes = (partes: readonly ParteTexto[], campos: readonly string[], caminho: string, aceitaTotal: boolean) =>
    partes.forEach((p, i) => {
      if ('campo' in p && !campos.includes(p.campo)) erro(`${caminho}.${i}`, `O campo ${p.campo} não está disponível aqui.`);
      if ('totalizador' in p && (!aceitaTotal || !ids.has(p.totalizador))) erro(`${caminho}.${i}`, `Totalizador indisponível aqui: ${p.totalizador}.`);
    });
  const conferirTotais = (totais: readonly LayoutTotal[], caminho: string) =>
    totais.forEach((t, i) => {
      if (!ids.has(t.totalizador)) erro(`${caminho}.${i}`, `Totalizador desconhecido: ${t.totalizador}.`);
      if (!t.rotulo.trim()) erro(`${caminho}.${i}`, 'Total sem rótulo.');
    });
  const conferirColunas = (colunas: readonly LayoutColuna[], campos: readonly string[], caminho: string, aceitaTotal: boolean) =>
    colunas.forEach((c, i) => {
      if (!(c.largura > 0)) erro(`${caminho}.${i}.largura`, 'A largura é um peso maior que zero.');
      conferirPartes(c.partes, campos, `${caminho}.${i}.partes`, aceitaTotal);
    });

  if (layout.grupos.length !== spec.agrupamentos.length) erro('grupos', `O layout tem ${layout.grupos.length} níveis de grupo e a especificação, ${spec.agrupamentos.length}.`);
  const ultimo = spec.agrupamentos.length - 1;
  layout.grupos.forEach((g, i) => {
    const campos = camposDoNivel(i);
    if (g.cabecalho) conferirPartes(g.cabecalho, campos, `grupos.${i}.cabecalho`, false);
    if (g.semValor !== undefined && (!g.cabecalho || !g.semValor.trim())) erro(`grupos.${i}.semValor`, 'O texto do grupo sem valor substitui um cabeçalho e não pode ficar vazio.');
    if (g.rodape.length && !spec.subtotais) erro(`grupos.${i}.rodape`, 'A especificação não calcula subtotais.');
    conferirTotais(g.rodape, `grupos.${i}.rodape`);
    if (g.juntoAoAnterior && i === 0) erro(`grupos.${i}.juntoAoAnterior`, 'O primeiro nível não tem cabeçalho anterior.');
    if (g.linha) {
      if (spec.modo !== 'sintetico' || i !== ultimo) erro(`grupos.${i}.linha`, 'Só o último nível do sintético vira linha.');
      conferirColunas(g.linha, campos, `grupos.${i}.linha`, true);
    } else if (spec.modo === 'sintetico' && i === ultimo) erro(`grupos.${i}.linha`, 'No sintético, o último nível precisa das colunas da linha.');
  });
  const camposDetalhe = [...spec.colunas.map((c) => c.campo), ...camposDoNivel(ultimo)];
  if (spec.modo === 'sintetico' && layout.detalhe.modo !== 'nenhum') erro('detalhe', 'O sintético não tem linha de detalhe.');
  if (spec.modo === 'analitico' && layout.detalhe.modo === 'nenhum') erro('detalhe', 'O analítico precisa do detalhe (colunas ou linhas).');
  if (layout.detalhe.modo === 'colunas') conferirColunas(layout.detalhe.colunas, camposDetalhe, 'detalhe.colunas', false);
  if (layout.detalhe.modo === 'linhas') {
    if (layout.detalhe.linhas.length < 1 || layout.detalhe.linhas.length > LIMITES_RELATORIO.linhasDoDetalhe) erro('detalhe.linhas', `O detalhe em linhas tem de 1 a ${LIMITES_RELATORIO.linhasDoDetalhe} linhas.`);
    layout.detalhe.linhas.forEach((l, i) => conferirPartes(l, camposDetalhe, `detalhe.linhas.${i}`, false));
  }
  if (layout.totaisGerais.length && !spec.totalGeral) erro('totaisGerais', 'A especificação não calcula o total geral.');
  conferirTotais(layout.totaisGerais, 'totaisGerais');
  if (!layout.titulo.trim()) erro('titulo', 'Informe o título.');
  return erros;
}

// ─── Chaves e colunas do resultado ────────────────────────────────────────────

/**
 * Chave do valor do grupo nas linhas e em `GrupoResultado.valores`: o campo; no grupo por data, `campo:granularidade`
 * ("data_agendada:dia", "marcado_em:mes"), que não colide com a coluna do mesmo campo (a data inteira).
 */
export function chaveDoGrupo(g: Pick<AgrupamentoNormalizado, 'campo' | 'granularidade'>): string {
  return g.granularidade ? `${g.campo}:${g.granularidade}` : g.campo;
}

const formatoDoCampo = (c: CampoCatalogo | undefined): FormatoValor & { unidadeMedida?: string } => ({
  tipo: c?.tipo ?? 'texto',
  ...(c?.valores ? { valores: c.valores } : {}),
  ...(c?.mascara ? { mascara: c.mascara } : {}),
  ...(c?.casasDecimais != null ? { casasDecimais: c.casasDecimais } : {}),
  ...(c?.unidadeMedida ? { unidadeMedida: c.unidadeMedida } : {}),
});

/**
 * Formato e rótulo de cada totalizador, para as colunas do sintético, os rodapés dos grupos e o total geral. Casas
 * decimais: as do totalizador; sem elas, 0 nas contagens, 2 na média, na divisão e no percentual, e as do campo na
 * soma, no menor e no maior. A unidade: "%" no percentual; a do campo na soma, na média, no menor e no maior.
 */
export function totalizadoresDoResultado(spec: EspecificacaoNormalizada): ColunaResultado[] {
  const fonte = fonteDoCatalogo(spec.fonte);
  return spec.totalizadores.map((t): ColunaResultado => {
    const campo = t.campo && t.funcao !== 'contagem_distinta' ? campoDaFonte(fonte, t.campo) : undefined;
    const tipo = tipoDoTotalizador(t, fonte);
    const fracionado = t.funcao === 'media' || t.operacao === 'divisao' || t.operacao === 'percentual';
    const casas = t.casasDecimais ?? (t.funcao === 'contagem' || t.funcao === 'contagem_distinta' ? 0 : fracionado ? 2 : tipo === 'numero' ? campo?.casasDecimais : undefined);
    const unidade = t.operacao === 'percentual' ? '%' : campo?.unidadeMedida;
    return {
      chave: t.id,
      rotulo: rotuloTotalizador(t, fonte, spec.totalizadores),
      origem: 'totalizador',
      nivel: null,
      granularidade: null,
      tipo,
      ...(casas != null ? { casasDecimais: casas } : {}),
      ...(unidade ? { unidadeMedida: unidade } : {}),
    };
  });
}

/**
 * O cadastro da instituição nas listas de opções (`RespostaOpcoes.itens` de cada lista): os tipos de vaga que ela
 * cadastrou, que a enumeração aberta do tipo de vaga mostra pelo nome.
 */
export type CadastroDasListas = Partial<Record<ListaOpcoes, readonly ValorEnumeracao[]>>;

/** A lista de opções cujo cadastro entra nos valores da coluna: a da enumeração aberta que lê a lista (o tipo de vaga). */
const listaDoCadastro = (coluna: ColunaResultado, fonte: FonteCatalogo | undefined): ListaOpcoes | undefined =>
  coluna.tipo === 'enumeracao' && coluna.origem !== 'totalizador' ? campoDaFonte(fonte, coluna.chave)?.lista : undefined;

/**
 * Colunas do resultado, na ordem da tabela da tela, do XLSX e do CSV: primeiro as dos grupos, nível a nível (o campo do
 * grupo, com a chave de `chaveDoGrupo`, e os exibidos), sem repetir as que já são colunas do detalhe; depois as colunas
 * do detalhe (analítico) ou os totalizadores (sintético). Cada linha traz o valor de todas (as de grupo repetem o grupo
 * da linha, para o arquivo abrir como tabela). A data agrupada por mês ou ano, a data e hora agrupada por dia e a data
 * que também é coluna do detalhe levam a granularidade no rótulo: "Data agendada (mês)".
 *
 * `cadastro`: o da instituição nas listas (`listasDoCadastro`), que entra nos valores da enumeração aberta que lê a lista,
 * depois dos do catálogo (o tipo de vaga cadastrado sai pelo nome na célula, no grupo e nos arquivos). A API monta o
 * resultado e os arquivos com ele, e o construtor, para o aviso das colunas no PDF medir os mesmos nomes (`colunasNoPdf`).
 */
export function colunasDoResultado(spec: EspecificacaoNormalizada, cadastro: CadastroDasListas = {}): ColunaResultado[] {
  const colunas = colunasSemCadastro(spec);
  if (!Object.values(cadastro).some((itens) => itens?.length)) return colunas;
  const fonte = fonteDoCatalogo(spec.fonte);
  return colunas.map((c) => {
    const lista = listaDoCadastro(c, fonte);
    const doCadastro = lista ? cadastro[lista] : undefined;
    if (!doCadastro?.length) return c;
    const doCatalogo = new Set((c.valores ?? []).map((v) => v.valor));
    return { ...c, valores: [...(c.valores ?? []), ...doCadastro.filter((v) => !doCatalogo.has(v.valor)).map(({ valor, rotulo }) => ({ valor, rotulo }))] };
  });
}

/**
 * As listas de opções cujo cadastro entra nas colunas do resultado (`colunasDoResultado`): a do tipo de vaga quando o
 * relatório tem a coluna ou o grupo dele. O construtor lê só essas, para o aviso das colunas no PDF.
 */
export function listasDoCadastro(spec: EspecificacaoNormalizada): ListaOpcoes[] {
  const fonte = fonteDoCatalogo(spec.fonte);
  return [...new Set(colunasSemCadastro(spec).flatMap((c) => listaDoCadastro(c, fonte) ?? []))];
}

/** As colunas do resultado com os valores das enumerações só do catálogo (`colunasDoResultado` sem o cadastro). */
function colunasSemCadastro(spec: EspecificacaoNormalizada): ColunaResultado[] {
  const fonte = fonteDoCatalogo(spec.fonte);
  const detalhe = new Set(spec.modo === 'analitico' ? spec.colunas.map((c) => c.campo) : []);
  const colunas: ColunaResultado[] = [];
  const incluir = (coluna: ColunaResultado) => {
    if (!colunas.some((c) => c.chave === coluna.chave)) colunas.push(coluna);
  };
  spec.agrupamentos.forEach((g, i) => {
    const nivel = i + 1;
    const campo = campoDaFonte(fonte, g.campo);
    const rotulo = rotuloAgrupamento(g, fonte);
    if (g.granularidade) {
      const comGranularidade = !g.rotulo && (g.granularidade !== 'dia' || campo?.tipo === 'data_hora' || detalhe.has(g.campo));
      incluir({ chave: chaveDoGrupo(g), rotulo: comGranularidade ? `${rotulo} (${ROTULOS_GRANULARIDADE[g.granularidade].toLowerCase()})` : rotulo, origem: 'grupo', nivel, granularidade: g.granularidade, tipo: 'data' });
    } else if (!detalhe.has(g.campo)) incluir({ ...formatoDoCampo(campo), chave: g.campo, rotulo, origem: 'grupo', nivel, granularidade: null });
    for (const chave of g.exibir) {
      const c = campoDaFonte(fonte, chave);
      if (!detalhe.has(chave)) incluir({ ...formatoDoCampo(c), chave, rotulo: c?.rotulo ?? chave, origem: 'grupo', nivel, granularidade: null });
    }
  });
  if (spec.modo === 'analitico')
    for (const coluna of spec.colunas) {
      const c = campoDaFonte(fonte, coluna.campo);
      incluir({ ...formatoDoCampo(c), chave: coluna.campo, rotulo: coluna.rotulo ?? c?.rotulo ?? coluna.campo, origem: 'campo', nivel: null, granularidade: null });
    }
  else totalizadoresDoResultado(spec).forEach(incluir);
  return colunas;
}

/**
 * Chave do valor que a parte do layout mostra (null no texto fixo): no totalizador, o id; no detalhe (`nivel` null), a
 * coluna do detalhe ou, se o campo não for coluna, a chave do grupo que o usa; no cabeçalho e na linha do grupo do
 * nível `nivel` (1 a 4), a chave do grupo até esse nível que usa o campo ou, se nenhum usa, o próprio campo (exibido).
 * O detalhe e a linha do sintético leem a linha; o cabeçalho lê `GrupoResultado.valores`; o rodapé, `totais`.
 */
export function chaveDaParte(parte: ParteTexto, spec: EspecificacaoNormalizada, nivel: number | null): string | null {
  if ('totalizador' in parte) return parte.totalizador;
  if (!('campo' in parte)) return null;
  if (nivel === null && spec.colunas.some((c) => c.campo === parte.campo)) return parte.campo;
  const grupo = spec.agrupamentos.slice(0, nivel ?? spec.agrupamentos.length).find((g) => g.campo === parte.campo);
  return grupo ? chaveDoGrupo(grupo) : parte.campo;
}

/** Título com a unidade do número ("Idade (anos)"). `percentual`: também o "(%)" (no arquivo de planilha, o valor sai sem ele). */
export function tituloComUnidade(titulo: string, coluna: (Pick<FormatoValor, 'tipo'> & { unidadeMedida?: string }) | undefined, opcoes: { percentual?: boolean } = {}): string {
  const unidade = coluna?.unidadeMedida;
  if (!unidade || coluna?.tipo !== 'numero' || (unidade === '%' && !opcoes.percentual) || titulo.includes(`(${unidade})`)) return titulo;
  return `${titulo} (${unidade})`;
}

// ─── Colunas no PDF ───────────────────────────────────────────────────────────

export {
  amostrasDoValorPdf,
  cortarTextoPdf,
  larguraDoTituloPdf,
  larguraSemColisaoPdf,
  largurasDasColunasPdf,
  medirTextoPdf,
  minimasDaColunaPdf,
  PAGINA_PDF,
  textoWinAnsi,
  type FontePdf,
  type FormatoColunaPdf,
  type MedidaTextoPdf,
  type MinimasColunaPdf,
  type MinimasDoTextoPdf,
  type MinimasUsadasPdf,
} from './relatorios-pdf';

/**
 * Como as colunas saem no PDF, da melhor à pior: todas cabem com o título inteiro e o texto legível; algum título não
 * cabe em duas linhas e sai cortado; o texto de alguma coluna sai cortado a ponto de valores diferentes saírem iguais
 * (dois rótulos de uma enumeração, "Ensino fundamental EJA…", ou o protocolo, "ENC-2026-00…"); alguma coluna de texto
 * livre fica com menos de umas 8 letras e o texto sai cortado em poucas letras ("Pesso…"); colunas demais até para as
 * mínimas dos valores, e as datas e os números também saem cortados (o PDF divide a página só pelos pesos).
 */
export type SituacaoColunasPdf = 'cabem' | 'titulos_cortados' | 'valores_iguais' | 'espremidas' | 'colunas_demais';

/** Uma coluna no PDF (larguras em pontos). */
export interface ColunaNoPdf {
  layout: LayoutColuna;
  /** A chave do valor da coluna de uma parte só (campo ou totalizador, `chaveDaParte`); null na de várias partes ou de texto fixo. */
  chave: string | null;
  /** O título impresso (com a unidade do número: "Idade (anos)"). */
  titulo: string;
  /** A largura na página (as colunas somam `ColunasNoPdf.util`). */
  largura: number;
  /** A mínima pelo valor de formato fixo (data, data e hora, hora, sim ou não, número, máscara); no texto livre, o piso (20). */
  minimaDoValor: number;
  /** A mínima com o título inteiro em duas linhas. */
  minimaComTitulo: number;
  /** Texto livre (nome, enumeração, código sem máscara, várias partes): segue o peso e corta com reticências. */
  textoLivre: boolean;
  /** Texto livre mais estreito que umas 8 letras (a enumeração, que o maior texto dela): o texto sai cortado em poucas letras. */
  espremida: boolean;
  /**
   * Valores diferentes saem iguais (cortados): dois rótulos da enumeração ("Ensino fundamental EJA…") ou o código de
   * formato conhecido que não cabe inteiro (`CampoCatalogo.maiorValor`: o protocolo cortado no fim, "ENC-2026-00…").
   */
  valoresIguais: boolean;
  /** O título não cabe em duas linhas e sai cortado com reticências. */
  tituloCortado: boolean;
  /** O valor de formato fixo não cabe inteiro (só com colunas demais). */
  valorCortado: boolean;
}

export interface ColunasNoPdf {
  orientacao: OrientacaoPagina;
  /** A largura útil da página (sem as margens), em pontos. */
  util: number;
  /** As mínimas que valeram (`largurasDasColunasPdf`). */
  minimas: MinimasUsadasPdf;
  situacao: SituacaoColunasPdf;
  colunas: ColunaNoPdf[];
}

/**
 * A coluna de texto livre mais estreita que isto (umas 8 letras, com o espaço da célula) sai espremida: o texto cortado
 * mostra de 2 a 5 letras e as reticências ("Ag…", "Pesso…").
 */
const AMOSTRA_LEGIVEL = 'nnnnnnnn';

/**
 * Na coluna com `valorInteiro` (o layout do construtor), a enumeração pede a largura do maior rótulo até esta fração da
 * largura útil da página: o rótulo mais longo que isso sai cortado, mas nunca igual a outro (a largura sem colisão vale
 * acima do teto).
 */
const TETO_DO_ROTULO = 0.25;

/**
 * As colunas de uma especificação no PDF, com a conta do PDF da API (apps/api/src/modules/relatorios/exportacao/pdf.ts
 * usa esta função): as colunas do detalhe ou, no sintético, as da linha do último grupo; a largura de cada uma pelos
 * pesos e pelas mínimas (`largurasDasColunasPdf`; na coluna com `valorInteiro`, também as do valor de texto); a
 * situação, para o construtor avisar antes de exportar. null: o relatório não sai em colunas no PDF (o detalhe em
 * linhas de texto ou o sintético sem grupo).
 *
 * `layout`: o do relatório (padrão: `layoutPadrao`, o do construtor). `colunas` e `totalizadores`: as do resultado, para
 * os formatos (padrão: `colunasDoResultado`, com o `cadastro`, e `totalizadoresDoResultado`; o PDF da API passa as do
 * resultado, que já têm o cadastro da instituição). `cadastro`: o da instituição nas listas (os tipos de vaga que ela
 * cadastrou, que o PDF mede pelo nome); o construtor lê da lista de opções. `medir`: a medida do texto (padrão:
 * `medirTextoPdf`, a do pdf-lib sem o pdf-lib; o PDF da API passa a do próprio pdf-lib, que dá o mesmo número).
 */
export function colunasNoPdf(
  spec: EspecificacaoNormalizada,
  opcoes: { layout?: LayoutRelatorio; colunas?: readonly ColunaResultado[]; totalizadores?: readonly ColunaResultado[]; cadastro?: CadastroDasListas; medir?: MedidaTextoPdf } = {},
): ColunasNoPdf | null {
  const layout = opcoes.layout ?? layoutPadrao(spec, '');
  const medir = opcoes.medir ?? medirTextoPdf;
  const fonte = fonteDoCatalogo(spec.fonte);
  const resultado = opcoes.colunas ?? colunasDoResultado(spec, opcoes.cadastro);
  const formatos = new Map<string, ColunaResultado>([...resultado, ...(opcoes.totalizadores ?? totalizadoresDoResultado(spec))].map((c) => [c.chave, c]));
  const niveis = spec.agrupamentos.length;
  const sintetico = spec.modo === 'sintetico';
  const nivel = sintetico ? niveis : null;
  const doResultado = (): LayoutColuna[] => resultado.map((c) => ({ titulo: c.rotulo, partes: [c.origem === 'totalizador' ? { totalizador: c.chave } : { campo: c.chave }], largura: 1 }));
  const colunas = layout.detalhe.modo === 'colunas' ? layout.detalhe.colunas : sintetico && niveis > 0 ? (layout.grupos[niveis - 1]?.linha ?? doResultado()) : null;
  if (!colunas?.length) return null;

  const { a4, margem, corpo, espacoCelula, folgaAmostra } = PAGINA_PDF;
  const util = (layout.orientacao === 'paisagem' ? a4.maior : a4.menor) - 2 * margem;
  const larguraNoCorpo = (texto: string) => medir(texto, 'regular', corpo);
  const legivel = larguraNoCorpo(AMOSTRA_LEGIVEL) + 2 * espacoCelula;
  const medidas = colunas.map((c) => {
    const unica = c.partes.length === 1 ? c.partes[0] : undefined;
    const chave = unica ? chaveDaParte(unica, spec, nivel) : null;
    const formato = chave ? formatos.get(chave) : undefined;
    const titulo = chave ? tituloComUnidade(c.titulo, formato) : c.titulo;
    const parte = unica && !('texto' in unica) ? unica : undefined;
    const minimas = minimasDaColunaPdf(parte && chave ? { titulo, formato, prefixo: parte.prefixo, sufixo: parte.sufixo } : { titulo }, medir);
    const naCelula = (valor: string) => textoWinAnsi(`${parte?.prefixo ?? ''}${valor}${parte?.sufixo ?? ''}`);
    // Os textos da enumeração (pelo rótulo ou, com `formato: 'valor'`, pelo código) e o maior valor do código de formato
    // conhecido (o protocolo), como a célula mostra.
    const rotulos = parte && 'campo' in parte && formato?.tipo === 'enumeracao' && formato.valores?.length ? formato.valores.map((v) => naCelula(parte.formato === 'valor' ? v.valor : v.rotulo)) : null;
    const doCatalogo = parte && 'campo' in parte && chave === parte.campo && formato?.tipo === 'codigo' && !formato.mascara ? campoDaFonte(fonte, parte.campo)?.maiorValor : undefined;
    const maiorValor = doCatalogo ? naCelula(doCatalogo) : null;
    const maiorRotulo = rotulos ? Math.max(...rotulos.map(larguraNoCorpo)) + 2 * espacoCelula : 0;
    // A enumeração não fica espremida enquanto couber o maior texto dela.
    const precisa = rotulos ? Math.min(legivel, maiorRotulo) : legivel;
    // Com `valorInteiro`, as mínimas do valor de texto: a enumeração sem dois rótulos iguais e, se a página deixa, com o
    // maior rótulo (até o teto); o código de formato conhecido inteiro; o texto livre legível. A legível é a da coluna que
    // cede quando o valor sem colisão dela não cabe (`largurasDasColunasPdf`).
    const texto: MinimasDoTextoPdf = {};
    if (c.valorInteiro && minimas.valor === 0) {
      if (rotulos) {
        texto.distinto = Math.max(precisa, larguraSemColisaoPdf(rotulos, medir) + 2 * espacoCelula + folgaAmostra);
        texto.inteiro = Math.max(texto.distinto, Math.min(maiorRotulo + folgaAmostra, util * TETO_DO_ROTULO));
      } else texto.inteiro = texto.distinto = maiorValor ? Math.max(precisa, larguraNoCorpo(maiorValor) + 2 * espacoCelula + folgaAmostra) : precisa;
      texto.legivel = precisa;
    }
    return { c, chave, titulo, minimas, precisa, rotulos, maiorValor, texto };
  });
  const { larguras, minimas } = largurasDasColunasPdf(
    medidas.map((m) => ({ peso: m.c.largura, minimas: m.minimas, texto: m.texto })),
    util,
  );
  const resultadoPdf = medidas.map((m, i): ColunaNoPdf => {
    const largura = larguras[i]!;
    const textoLivre = m.minimas.valor === 0;
    const max = largura - 2 * espacoCelula;
    const valoresIguais = textoLivre && (m.rotulos ? new Set(m.rotulos.map((r) => cortarTextoPdf(r, max, larguraNoCorpo))).size < new Set(m.rotulos).size : m.maiorValor !== null && larguraNoCorpo(m.maiorValor) > max);
    return {
      layout: m.c,
      chave: m.chave,
      titulo: m.titulo,
      largura,
      minimaDoValor: m.minimas.doValor,
      minimaComTitulo: m.minimas.comTitulo,
      textoLivre,
      espremida: textoLivre && largura < m.precisa,
      valoresIguais,
      tituloCortado: largura - 2 * espacoCelula < m.minimas.titulo,
      valorCortado: !textoLivre && largura - 2 * espacoCelula < m.minimas.valor,
    };
  });
  const situacao: SituacaoColunasPdf =
    minimas === 'nenhuma'
      ? 'colunas_demais'
      : resultadoPdf.some((c) => c.espremida)
        ? 'espremidas'
        : resultadoPdf.some((c) => c.valoresIguais)
          ? 'valores_iguais'
          : resultadoPdf.some((c) => c.tituloCortado)
            ? 'titulos_cortados'
            : 'cabem';
  return { orientacao: layout.orientacao, util, minimas, situacao, colunas: resultadoPdf };
}

/** Teto dos nomes de coluna no aviso (o resto sai como "e mais N"). */
const TETO_COLUNAS_NO_AVISO = 4;

/**
 * O aviso do construtor para o PDF (null quando as colunas cabem), com os títulos das colunas que saem cortadas:
 * "No PDF, Paciente e Unidade realizadora ficam estreitas: o texto sai cortado em poucas letras. Tire colunas ou exporte
 * em XLSX ou CSV."; "No PDF, o texto de Escolaridade e Protocolo sai cortado, e valores diferentes podem sair iguais.
 * Tire colunas ou exporte em XLSX ou CSV."
 */
export function avisoDasColunasNoPdf(pdf: Pick<ColunasNoPdf, 'situacao' | 'colunas'> | null): string | null {
  if (!pdf || pdf.situacao === 'cabem') return null;
  const lista = (cs: readonly ColunaNoPdf[]) => {
    const nomes = cs.slice(0, TETO_COLUNAS_NO_AVISO).map((c) => c.titulo);
    if (cs.length > TETO_COLUNAS_NO_AVISO) nomes.push(`mais ${cs.length - TETO_COLUNAS_NO_AVISO}`);
    return nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
  };
  const saida = 'Tire colunas ou exporte em XLSX ou CSV.';
  if (pdf.situacao === 'colunas_demais') return `No PDF, as ${pdf.colunas.length} colunas não cabem na página: as datas e os números também saem cortados. ${saida}`;
  if (pdf.situacao === 'espremidas') {
    const cs = pdf.colunas.filter((c) => c.espremida);
    const iguais = pdf.colunas.filter((c) => c.valoresIguais && !c.espremida);
    const tambem = iguais.length ? ` O de ${lista(iguais)} também sai cortado, e valores diferentes podem sair iguais.` : '';
    return `No PDF, ${lista(cs)} ${cs.length === 1 ? 'fica estreita' : 'ficam estreitas'}: o texto sai cortado em poucas letras.${tambem} ${saida}`;
  }
  if (pdf.situacao === 'valores_iguais') return `No PDF, o texto de ${lista(pdf.colunas.filter((c) => c.valoresIguais))} sai cortado, e valores diferentes podem sair iguais. ${saida}`;
  const cs = pdf.colunas.filter((c) => c.tituloCortado);
  return `No PDF, ${cs.length === 1 ? `o título de ${lista(cs)} sai cortado` : `os títulos de ${lista(cs)} saem cortados`}.`;
}

// ─── Relatórios fixos (definição em código) ───────────────────────────────────

export const TIPOS_CAMPO_FORMULARIO = ['periodo', 'datas', 'lista', 'texto', 'sim_nao'] as const;
export type TipoCampoFormulario = (typeof TIPOS_CAMPO_FORMULARIO)[number];

/**
 * Campo do formulário de filtros de um relatório fixo. `periodo` define o período da especificação (de e até, no campo
 * dado); `datas` vira filtro "entre" (ou "a partir de" / "até" com só uma das datas); `lista` vira "é" (OU entre os
 * escolhidos; as opções vêm do catálogo, na enumeração, ou da rota de opções, na referência); `texto` vira "contém";
 * `sim_nao`, "é".
 */
export interface CampoFormulario {
  chave: string;
  rotulo: string;
  tipo: TipoCampoFormulario;
  /** Campo da fonte que o valor filtra (no período, o campo do período). */
  campo: string;
  obrigatorio: boolean;
  /** Lista: aceita mais de um valor. */
  multiplo?: boolean;
  /**
   * Valor inicial: no período, a chave de um dos PERIODOS_RAPIDOS; na lista, o valor ou os valores (a lista múltipla
   * pode abrir com vários: "pendentes" do AG02 = Agendado e Confirmado); nos outros, o valor.
   */
  padrao?: string | boolean | readonly string[] | null;
  ajuda?: string;
  /** Mostra o valor escolhido no cabeçalho do relatório (`descreverFormulario`). Padrão: sim. */
  noCabecalho?: boolean;
}

export interface IntervaloFormulario {
  de?: string | null;
  ate?: string | null;
}
export type ValorFormulario = string | boolean | readonly string[] | IntervaloFormulario | null;
export type ValoresFormulario = Readonly<Record<string, ValorFormulario>>;

export interface DefinicaoRelatorioFixo {
  /** Identificador estável (rota, histórico e auditoria), como "AG02". */
  id: string;
  /** Código mostrado na lista (o do legado, quando houver). */
  codigo: string;
  titulo: string;
  descricao: string;
  /** Agrupa a lista ("Agenda", "Regulação"). */
  categoria: string;
  /** Termos a mais para a busca da lista. */
  palavrasChave: readonly string[];
  /** Permissões a mais (qualquer uma) para ver o relatório, além de relatorios.ler e do acesso à fonte. */
  permissoes: readonly Permission[];
  /** Modelo da especificação (sem o período e os filtros do formulário, que entram por `aplicarFormulario`). */
  especificacao: EspecificacaoRelatorio;
  formulario: readonly CampoFormulario[];
  layout: LayoutRelatorio;
  /**
   * Campos que saem do relatório (das colunas e dos exibidos nos grupos) para quem não pode vê-los ou enquanto estão
   * pendentes, em vez de recusar: as partes do layout que os usam ficam vazias (prefixo, sufixo e separador também). Ex.: o CPF de
   * quem marcou, que a recepção não vê.
   */
  camposOpcionais?: readonly string[];
}

/**
 * Relatórios fixos cadastrados: os AG02 a AG09 do legado (entrega 4), em relatorios-ag.ts. A API começa o registro por
 * eles (RegistroRelatoriosFixos); a tela mostra os que o papel vê (`situacaoDoFixo`).
 */
export const RELATORIOS_FIXOS: readonly DefinicaoRelatorioFixo[] = RELATORIOS_AG;
export { AG02, AG03, AG04, AG05, AG07, AG08, AG09, RELATORIOS_AG } from './relatorios-ag';

export function relatorioFixo(id: string, registro: readonly DefinicaoRelatorioFixo[] = RELATORIOS_FIXOS): DefinicaoRelatorioFixo | undefined {
  return registro.find((r) => r.id === id);
}

/**
 * Tira da especificação os campos opcionais que a fonte do usuário não traz (sem acesso ou pendentes). `fonte` é a do
 * catálogo do usuário (`catalogoPermitido`).
 */
export function semCamposOpcionais(spec: EspecificacaoRelatorio, fonte: Pick<FonteCatalogo, 'campos'>, opcionais: readonly string[] = []): EspecificacaoRelatorio {
  const fora = (chave: string) => opcionais.includes(chave) && !campoDaFonte(fonte, chave);
  return {
    ...spec,
    colunas: spec.colunas?.filter((c) => !fora(c.campo)),
    agrupamentos: spec.agrupamentos?.map((g) => ({ ...g, exibir: g.exibir?.filter((x) => !fora(x)) })),
  };
}

/** Campos que a definição usa: os da especificação (`camposUsados`) e os do formulário, sem repetir. */
export function camposDaDefinicao(def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'formulario'>): string[] {
  return [...new Set([...camposUsados(def.especificacao), ...def.formulario.map((f) => f.campo)])];
}

/** Pendências que impedem o relatório fixo de rodar: campos pendentes da especificação e do formulário (os opcionais não contam). */
export function pendenciasDaDefinicao(def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'formulario' | 'camposOpcionais'>): { campo: string; rotulo: string; pendencia: PendenciaCampo }[] {
  const fonte = fonteDoCatalogo(def.especificacao.fonte);
  return camposDaDefinicao(def).flatMap((chave) => {
    const c = campoDaFonte(fonte, chave);
    return c?.pendencia && !def.camposOpcionais?.includes(chave) ? [{ campo: chave, rotulo: c.rotulo, pendencia: c.pendencia }] : [];
  });
}

export type SituacaoRelatorioFixo = { visivel: false } | { visivel: true; disponivel: boolean; motivos: string[] };

/**
 * Situação do relatório fixo para quem tem estas permissões (a lista, o detalhe e a execução usam). Invisível sem
 * relatorios.ler, sem uma das `permissoes` da definição ou sem acesso à fonte (também a fonte que uma chave desligada da
 * instituição tirou do catálogo; a lista não mostra; o detalhe e a execução dão 404). Visível e indisponível quando
 * usa, fora dos campos opcionais, campo pendente ("Código do atendimento: previsto na entrega 3.") ou campo que o papel
 * não vê; os motivos vão para `ResumoRelatorioFixo.motivos`.
 */
export function situacaoDoFixo(def: DefinicaoRelatorioFixo, permissoes: readonly Permission[], opcoes: { chaves?: ChavesDoCatalogo } = {}): SituacaoRelatorioFixo {
  if (!permissoes.includes('relatorios.ler') || !temAlgumaPermissao(permissoes, def.permissoes)) return { visivel: false };
  const doUsuario = catalogoPermitido(permissoes, { incluirPendentes: true, chaves: opcoes.chaves }).find((f) => f.chave === def.especificacao.fonte);
  if (!doUsuario) return { visivel: false };
  const completa = fonteDoCatalogo(def.especificacao.fonte);
  const motivos = camposDaDefinicao(def).flatMap((chave) => {
    if (def.camposOpcionais?.includes(chave)) return [];
    const c = campoDaFonte(completa, chave);
    if (c?.pendencia) return [`${c.rotulo}: previsto na entrega ${c.pendencia.entrega}.`];
    return campoDaFonte(doUsuario, chave) ? [] : [`Seu papel não tem acesso ao campo ${c?.rotulo ?? chave}.`];
  });
  return { visivel: true, disponivel: motivos.length === 0, motivos };
}

const ehIntervalo = (v: ValorFormulario | undefined): v is IntervaloFormulario => typeof v === 'object' && v !== null && !Array.isArray(v);
const intervaloDe = (v: ValorFormulario | undefined): IntervaloFormulario => (ehIntervalo(v) ? v : {});
const listaDe = (v: ValorFormulario | undefined): string[] => (Array.isArray(v) ? [...v] : typeof v === 'string' && v ? [v] : []);

/** Valores iniciais do formulário (o período padrão resolvido para hoje). */
export function valoresIniciaisFormulario(def: Pick<DefinicaoRelatorioFixo, 'formulario'>, hoje: string): Record<string, ValorFormulario> {
  const valores: Record<string, ValorFormulario> = {};
  for (const f of def.formulario) {
    if (f.tipo === 'periodo' || f.tipo === 'datas') {
      const atalho = PERIODOS_RAPIDOS.find((p) => p.chave === f.padrao);
      valores[f.chave] = atalho ? (({ de, ate }) => ({ de, ate }))(resolverPeriodo(atalho.periodo, hoje)) : { de: null, ate: null };
    } else if (f.tipo === 'lista') valores[f.chave] = Array.isArray(f.padrao) ? [...f.padrao] : typeof f.padrao === 'string' ? [f.padrao] : [];
    else valores[f.chave] = Array.isArray(f.padrao) ? null : (f.padrao ?? null);
  }
  return valores;
}

const maiusculaInicial = (s: string) => (s[0]?.toUpperCase() ?? '') + s.slice(1);

/**
 * Erros do formulário por campo (chave → mensagem), para a validação em tempo real; vazio quando está tudo certo. Os
 * valores da lista e do texto passam pela mesma conferência dos filtros (enumeração fechada, id da referência, máscara).
 */
export function validarFormulario(def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'formulario'>, valores: ValoresFormulario): Record<string, string> {
  const fonte = fonteDoCatalogo(def.especificacao.fonte);
  const erros: Record<string, string> = {};
  const conferir = (f: CampoFormulario, lista: readonly string[]) => {
    const campo = campoDaFonte(fonte, f.campo);
    const problema = campo ? lista.map((x) => problemaDoValor(campo, x)).find((p) => p !== null) : null;
    if (problema) erros[f.chave] = maiusculaInicial(problema);
  };
  for (const f of def.formulario) {
    const v = valores[f.chave];
    if (f.tipo === 'periodo' || f.tipo === 'datas') {
      const { de, ate } = intervaloDe(v);
      if (v != null && !ehIntervalo(v)) erros[f.chave] = 'Informe as datas.';
      else if (f.tipo === 'periodo' && (f.obrigatorio || de || ate) && (!de || !ate)) erros[f.chave] = 'Informe a data inicial e a final.';
      else if (f.obrigatorio && !de && !ate) erros[f.chave] = 'Informe ao menos uma das datas.';
      else if ((de && !dataValida(de)) || (ate && !dataValida(ate))) erros[f.chave] = 'Data inválida.';
      else if (de && ate && de > ate) erros[f.chave] = 'A data final é anterior à inicial.';
      else if (f.tipo === 'periodo' && de && ate && diasEntreDatas(de, ate) + 1 > LIMITES_RELATORIO.diasPeriodo) erros[f.chave] = 'O período vai até 2 anos.';
    } else if (f.tipo === 'lista') {
      const lista = listaDe(v);
      if (v != null && !Array.isArray(v) && typeof v !== 'string') erros[f.chave] = 'Escolha na lista.';
      else if (f.obrigatorio && lista.length === 0) erros[f.chave] = 'Escolha ao menos um.';
      else if (!f.multiplo && lista.length > 1) erros[f.chave] = 'Escolha só um.';
      else if (lista.length > LIMITES_RELATORIO.valoresPorFiltro) erros[f.chave] = `No máximo ${LIMITES_RELATORIO.valoresPorFiltro}.`;
      else conferir(f, lista);
    } else if (f.tipo === 'texto') {
      if (v != null && typeof v !== 'string') erros[f.chave] = 'Informe um texto.';
      else if (f.obrigatorio && !v?.trim()) erros[f.chave] = 'Preencha este campo.';
      else if (v && v.trim().length > LIMITES_RELATORIO.tamanhoTexto) erros[f.chave] = `Até ${LIMITES_RELATORIO.tamanhoTexto} caracteres.`;
      else if (v && CONTROLE.test(v)) erros[f.chave] = 'Texto com caractere inválido.';
      else if (v?.trim()) conferir(f, [v]);
    } else if (v != null && typeof v !== 'boolean') erros[f.chave] = 'Escolha sim ou não.';
    else if (f.obrigatorio && v == null) erros[f.chave] = 'Escolha sim ou não.';
  }
  return erros;
}

/** Especificação do relatório fixo com o formulário aplicado (período e filtros). Confira antes com `validarFormulario`. */
export function aplicarFormulario(def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'formulario'>, valores: ValoresFormulario): EspecificacaoRelatorio {
  const filtros: FiltroRelatorio[] = [...(def.especificacao.filtros ?? [])];
  let periodo = def.especificacao.periodo ?? null;
  for (const f of def.formulario) {
    const v = valores[f.chave];
    if (f.tipo === 'periodo') {
      const { de, ate } = intervaloDe(v);
      if (de && ate) periodo = { tipo: 'absoluto', campo: f.campo, de, ate };
    } else if (f.tipo === 'datas') {
      const { de, ate } = intervaloDe(v);
      if (de && ate) filtros.push({ campo: f.campo, operador: 'entre', valores: [de, ate] });
      else if (de) filtros.push({ campo: f.campo, operador: 'maior_igual', valores: [de] });
      else if (ate) filtros.push({ campo: f.campo, operador: 'menor_igual', valores: [ate] });
    } else if (f.tipo === 'lista') {
      const lista = listaDe(v);
      if (lista.length) filtros.push({ campo: f.campo, operador: 'igual', valores: lista });
    } else if (f.tipo === 'texto') {
      if (typeof v === 'string' && v.trim()) filtros.push({ campo: f.campo, operador: 'contem', valores: [v.trim()] });
    } else if (typeof v === 'boolean') filtros.push({ campo: f.campo, operador: 'igual', valores: [v] });
  }
  return { ...def.especificacao, filtros, periodo };
}

/**
 * Os valores do formulário de uma execução do relatório fixo (repetir do histórico): o caminho de volta do
 * `aplicarFormulario`, a partir da especificação gravada (normalizada). Tira os filtros fixos da definição; cada campo
 * do formulário, na ordem, pega o primeiro filtro que sobrou do campo dele com o operador do tipo (o período, o absoluto
 * no campo dele; as datas, "entre", "a partir de" ou "até"; a lista, "é"; o texto, "contém"; o sim ou não, "é"). O
 * valor volta como foi gravado: no campo com máscara, o texto só com os dígitos. O campo sem filtro fica vazio (na
 * execução ele estava vazio), não no padrão. `completo`: a mesma fonte, todos os filtros fixos achados, nenhum filtro
 * sobrando e o período obrigatório achado; senão a definição mudou desde a execução (a tela pede para conferir).
 */
export function formularioDaExecucao(
  def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'formulario'>,
  spec: Pick<EspecificacaoNormalizada, 'fonte' | 'periodo' | 'filtros'>,
): { valores: Record<string, ValorFormulario>; completo: boolean } {
  const fixa = normalizarEspecificacao(def.especificacao);
  let completo = spec.fonte === fixa.fonte;
  const restantes = [...spec.filtros];
  const mesmo = (a: FiltroNormalizado, b: FiltroNormalizado) => a.campo === b.campo && a.operador === b.operador && JSON.stringify(a.valores) === JSON.stringify(b.valores);
  for (const f of fixa.filtros) {
    const i = restantes.findIndex((r) => mesmo(r, f));
    if (i < 0) completo = false;
    else restantes.splice(i, 1);
  }
  const tirar = (campo: string, operadores: readonly Operador[]) => {
    const i = restantes.findIndex((r) => r.campo === campo && operadores.includes(r.operador));
    return i < 0 ? undefined : restantes.splice(i, 1)[0];
  };
  const valores: Record<string, ValorFormulario> = {};
  for (const f of def.formulario) {
    if (f.tipo === 'periodo') {
      const p = spec.periodo;
      const achou = p?.tipo === 'absoluto' && p.campo === f.campo;
      valores[f.chave] = achou ? { de: p.de, ate: p.ate } : { de: null, ate: null };
      if (!achou && f.obrigatorio) completo = false;
    } else if (f.tipo === 'datas') {
      const x = tirar(f.campo, ['entre', 'maior_igual', 'menor_igual']);
      const [a = null, b = null] = (x?.valores ?? []).map(String);
      valores[f.chave] = x?.operador === 'entre' ? { de: a, ate: b } : x?.operador === 'maior_igual' ? { de: a, ate: null } : x ? { de: null, ate: a } : { de: null, ate: null };
    } else if (f.tipo === 'lista') valores[f.chave] = tirar(f.campo, ['igual'])?.valores.map(String) ?? [];
    else if (f.tipo === 'texto') {
      const v = tirar(f.campo, ['contem'])?.valores[0];
      valores[f.chave] = typeof v === 'string' ? v : null;
    } else {
      const v = tirar(f.campo, ['igual'])?.valores[0];
      valores[f.chave] = typeof v === 'boolean' ? v : null;
    }
  }
  if (restantes.length) completo = false;
  return { valores, completo };
}

const TIPOS_DO_FORMULARIO: Record<TipoCampoFormulario, readonly TipoCampo[]> = {
  periodo: ['data', 'data_hora'],
  datas: ['data', 'data_hora'],
  lista: ['enumeracao', 'referencia'],
  texto: ['texto', 'codigo'],
  sim_nao: ['booleano'],
};

/**
 * Confere uma definição fixa contra o catálogo inteiro (com os pendentes): a especificação com o formulário inicial
 * aplicado, o layout e os campos do formulário. Vazio: definição boa.
 */
export function validarDefinicaoFixa(def: DefinicaoRelatorioFixo, hoje: string): ErroEspecificacao[] {
  const erros: ErroEspecificacao[] = [];
  const erro = (caminho: string, mensagem: string) => void erros.push({ codigo: 'DEFINICAO_INVALIDA', caminho, mensagem });
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(def.id)) erro('id', 'Identificador com letras, números, _ ou - (até 40).');
  const fonte = fonteDoCatalogo(def.especificacao.fonte);
  const chaves = new Set<string>();
  def.formulario.forEach((f, i) => {
    if (chaves.has(f.chave)) erro(`formulario.${i}.chave`, `Chave repetida: ${f.chave}.`);
    chaves.add(f.chave);
    const c = campoDaFonte(fonte, f.campo);
    if (!c) erro(`formulario.${i}.campo`, `Campo desconhecido: ${f.campo}.`);
    else if (!TIPOS_DO_FORMULARIO[f.tipo].includes(c.tipo)) erro(`formulario.${i}.tipo`, `O campo ${c.rotulo} não serve para "${f.tipo}".`);
    else if (f.tipo === 'periodo' && !fonte?.camposPeriodo.includes(f.campo)) erro(`formulario.${i}.campo`, `O período não pode ser por ${c.rotulo}.`);
    if ((f.tipo === 'periodo' || f.tipo === 'datas') && f.padrao != null && !PERIODOS_RAPIDOS.some((p) => p.chave === f.padrao)) erro(`formulario.${i}.padrao`, `Período padrão desconhecido: ${String(f.padrao)}.`);
    if (Array.isArray(f.padrao) && f.tipo !== 'lista') erro(`formulario.${i}.padrao`, 'Só a lista abre com mais de um valor.');
    if (f.tipo === 'lista' && f.padrao != null && c) {
      const padrao = listaDe(f.padrao as ValorFormulario);
      const problema = padrao.map((v) => problemaDoValor(c, v)).find((x) => x !== null);
      if (typeof f.padrao === 'boolean' || (Array.isArray(f.padrao) && padrao.length === 0)) erro(`formulario.${i}.padrao`, 'O padrão da lista é um valor ou uma lista de valores.');
      else if (!f.multiplo && padrao.length > 1) erro(`formulario.${i}.padrao`, 'A lista de um valor só abre com um valor.');
      else if (padrao.length > LIMITES_RELATORIO.valoresPorFiltro || new Set(padrao).size !== padrao.length) erro(`formulario.${i}.padrao`, 'Padrão com valor repetido ou com valores demais.');
      else if (problema) erro(`formulario.${i}.padrao`, `Padrão inválido: ${problema}`);
    }
  });
  if (def.formulario.filter((f) => f.tipo === 'periodo').length > 1) erro('formulario', 'O formulário tem um período só.');
  const opcionais = def.camposOpcionais ?? [];
  const e = def.especificacao;
  const usosFixos = new Set<string>([
    ...(e.filtros ?? []).map((f) => f.campo),
    ...(e.filtrosDoDetalhe ?? []).map((f) => f.campo),
    ...(e.agrupamentos ?? []).map((g) => g.campo),
    ...(e.totalizadores ?? []).flatMap((t) => [...(t.campo ? [t.campo] : []), ...(t.condicoes ?? []).map((f) => f.campo)]),
    ...(e.ordenacao ?? []).map((o) => o.campo),
    ...def.formulario.map((f) => f.campo),
  ]);
  opcionais.forEach((c, i) => {
    if (usosFixos.has(c)) erro(`camposOpcionais.${i}`, `O campo opcional ${c} só pode estar nas colunas ou nos exibidos dos grupos.`);
  });
  const valores = valoresIniciaisFormulario(def, hoje);
  for (const f of def.formulario) if (f.tipo === 'periodo' && f.obrigatorio && !intervaloDe(valores[f.chave]).de) valores[f.chave] = { de: hoje, ate: hoje };
  const r = validarEspecificacao(aplicarFormulario(def, valores), CATALOGO_RELATORIOS, { hoje, incluirPendentes: true });
  if (!r.ok) return [...erros, ...r.erros];
  return [...erros, ...validarLayout(def.layout, r.especificacao)];
}

// ─── Valores, descrição dos filtros, arquivo e busca ──────────────────────────

/** Valor de uma célula do resultado: data AAAA-MM-DD (ou AAAA-MM, AAAA no grupo por mês e ano), data e hora AAAA-MM-DDTHH:MM no fuso da instituição, hora HH:MM, enumeração pelo código, referência pelo nome. */
export type ValorCelula = string | number | boolean | null;

/** O que a formatação precisa saber da coluna (o campo do catálogo e a coluna do resultado servem). */
export interface FormatoValor {
  tipo: TipoCampo;
  valores?: readonly ValorEnumeracao[];
  mascara?: MascaraCampo;
  casasDecimais?: number;
}

const formatadores = new Map<number, Intl.NumberFormat>();
/** Número no padrão brasileiro ("1.234,50"). */
export function formatarNumero(valor: number, casasDecimais?: number | null): string {
  const casas = casasDecimais ?? (Number.isInteger(valor) ? 0 : 2);
  let f = formatadores.get(casas);
  if (!f) formatadores.set(casas, (f = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })));
  return f.format(valor);
}

const MASCARAS: Record<MascaraCampo, (v: string) => string> = { cpf: mascaraCpf, cns: mascaraCns, telefone: mascaraTelefone, cep: mascaraCep };

/**
 * Valor como a tela e o PDF mostram (o XLSX guarda número como número e data como data; o CSV usa este texto, menos nos
 * números, que saem sem separador de milhar). `comoValor`: a enumeração sai pelo código.
 */
export function formatarValor(valor: ValorCelula, formato: FormatoValor, opcoes: { comoValor?: boolean } = {}): string {
  if (valor === null || valor === '') return '';
  if (typeof valor === 'boolean') return valor ? 'Sim' : 'Não';
  if (typeof valor === 'number') return formato.tipo === 'numero' ? formatarNumero(valor, formato.casasDecimais) : String(valor);
  switch (formato.tipo) {
    case 'data':
      return formatarData(valor);
    case 'data_hora': {
      const [data, hora] = valor.split('T');
      return hora ? `${formatarData(data ?? '')} ${hora.slice(0, 5)}` : formatarData(valor);
    }
    case 'enumeracao':
      return opcoes.comoValor ? valor : (formato.valores?.find((v) => v.valor === valor)?.rotulo ?? valor);
    default:
      return formato.mascara ? MASCARAS[formato.mascara](valor) : valor;
  }
}

const juntarOu = (itens: string[]) => (itens.length <= 1 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} ou ${itens[itens.length - 1]}`);

/** Valor de um filtro em português: a referência pelo nome; a enumeração aberta fora do catálogo (o tipo de vaga da instituição), pelo nome do cadastro, quando veio. */
function textoDoValorFiltro(v: ValorFiltro, campo: CampoCatalogo | undefined, nomes: Readonly<Record<string, string>>): string {
  if (campo?.tipo === 'referencia') return nomes[String(v)] ?? 'item removido';
  if (campo?.tipo === 'enumeracao' && typeof v === 'string' && nomes[v] && !campo.valores?.some((x) => x.valor === v)) return nomes[v];
  return formatarValor(v, campo ?? { tipo: 'texto' });
}

/**
 * Um filtro em português ("Situação é Agendado ou Confirmado"). `nomes`: nome de cada id das referências (e de cada
 * código da enumeração aberta que o cadastro da instituição nomeia, como o tipo de vaga).
 */
export function descreverFiltro(f: FiltroNormalizado, fonte: Pick<FonteCatalogo, 'campos'> | undefined, nomes: Readonly<Record<string, string>> = {}): string {
  const campo = campoDaFonte(fonte, f.campo);
  const tipo = campo?.tipo ?? 'texto';
  const rotulo = campo?.rotulo ?? f.campo;
  const valor = (v: ValorFiltro) => textoDoValorFiltro(v, campo, nomes);
  const op = rotuloOperador(f.operador, tipo);
  switch (ARIDADE_OPERADOR[f.operador]) {
    case 'nenhum':
      return `${rotulo} ${op}`;
    case 'dois':
      return `${rotulo} entre ${valor(f.valores[0] ?? '')} e ${valor(f.valores[1] ?? '')}`;
    default:
      return `${rotulo} ${op} ${juntarOu(f.valores.map(valor))}`;
  }
}

/** Período e filtros em português (os do detalhe com "No detalhe: "), para o cabeçalho do PDF, os chips da tela e o histórico. */
export function descreverFiltros(spec: EspecificacaoNormalizada, opcoes: { hoje: string; nomes?: Readonly<Record<string, string>> }): string[] {
  const fonte = fonteDoCatalogo(spec.fonte);
  const linhas: string[] = [];
  if (spec.periodo) linhas.push(`${campoDaFonte(fonte, spec.periodo.campo)?.rotulo ?? 'Período'}: ${descreverPeriodo(spec.periodo, opcoes.hoje)}`);
  for (const f of spec.filtros) linhas.push(descreverFiltro(f, fonte, opcoes.nomes));
  for (const f of spec.filtrosDoDetalhe ?? []) linhas.push(`No detalhe: ${descreverFiltro(f, fonte, opcoes.nomes)}`);
  return linhas;
}

/**
 * O formulário preenchido em português, com os rótulos do formulário, para o cabeçalho do relatório fixo (no lugar de
 * `descreverFiltros`, que repetiria os filtros fixos da definição): um item por campo preenchido, menos os com
 * `noCabecalho: false` ("Data do agendamento: 01/03/2026", "Data de digitação: a partir de 01/02/2026", "Situação:
 * Agendado ou Confirmado"). O período vazio mostra o da definição, quando houver.
 */
export function descreverFormulario(def: Pick<DefinicaoRelatorioFixo, 'especificacao' | 'formulario'>, valores: ValoresFormulario, opcoes: { hoje: string; nomes?: Readonly<Record<string, string>> }): string[] {
  const fonte = fonteDoCatalogo(def.especificacao.fonte);
  const linhas: string[] = [];
  for (const f of def.formulario) {
    if (f.noCabecalho === false) continue;
    const v = valores[f.chave];
    const campo = campoDaFonte(fonte, f.campo);
    let texto = '';
    if (f.tipo === 'periodo' || f.tipo === 'datas') {
      const { de, ate } = intervaloDe(v);
      if (de && ate) texto = de === ate ? formatarData(de) : `${formatarData(de)} a ${formatarData(ate)}`;
      else if (de) texto = `a partir de ${formatarData(de)}`;
      else if (ate) texto = `até ${formatarData(ate)}`;
      else if (f.tipo === 'periodo' && def.especificacao.periodo) texto = descreverPeriodo(def.especificacao.periodo, opcoes.hoje);
    } else if (f.tipo === 'lista') texto = juntarOu(listaDe(v).map((x) => textoDoValorFiltro(x, campo, opcoes.nomes ?? {})));
    else if (f.tipo === 'texto') texto = typeof v === 'string' ? v.trim() : '';
    else if (typeof v === 'boolean') texto = v ? 'Sim' : 'Não';
    if (texto) linhas.push(`${f.rotulo}: ${texto}`);
  }
  return linhas;
}

/** Texto para comparar na busca: sem acento, minúsculas, só letras e números separados por um espaço. */
export function chaveDeBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Todos os termos da busca aparecem em algum dos textos (sem acento e sem caixa); busca vazia aceita tudo. */
export function correspondeBusca(textos: readonly (string | null | undefined)[], busca: string): boolean {
  const termos = chaveDeBusca(busca).split(' ').filter(Boolean);
  if (termos.length === 0) return true;
  const alvo = textos.map((t) => (t ? chaveDeBusca(t) : '')).join(' ');
  return termos.every((t) => alvo.includes(t));
}

// ─── Exportação ───────────────────────────────────────────────────────────────

/**
 * Formatos de exportação. CSV para o Excel em português (BOM, ";", CRLF, proteção contra fórmula); XLSX com fflate;
 * PDF com pdf-lib, no layout do relatório. Regras em docs/RELATORIOS.md.
 */
export const FORMATOS_EXPORTACAO = {
  pdf: { rotulo: 'PDF', extensao: 'pdf', tipoConteudo: 'application/pdf' },
  xlsx: { rotulo: 'Excel (XLSX)', extensao: 'xlsx', tipoConteudo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  csv: { rotulo: 'CSV (Excel em português)', extensao: 'csv', tipoConteudo: 'text/csv; charset=utf-8' },
} as const;
export type FormatoExportacao = keyof typeof FORMATOS_EXPORTACAO;
export const LISTA_FORMATOS_EXPORTACAO = ['pdf', 'xlsx', 'csv'] as const satisfies readonly FormatoExportacao[];

/** Nome do arquivo baixado: título sem acento em minúsculas e a data ("agendamentos-por-unidade_2026-03-01.pdf"). */
export function nomeArquivoRelatorio(titulo: string, formato: FormatoExportacao, data: string): string {
  const base = chaveDeBusca(titulo).replace(/ /g, '-').slice(0, 60).replace(/-+$/, '') || 'relatorio';
  return `${base}_${data}.${FORMATOS_EXPORTACAO[formato].extensao}`;
}

/**
 * Cabeçalhos da resposta da exportação (o arquivo vem no corpo, com Content-Type do formato e Content-Disposition com o
 * nome de `nomeArquivoRelatorio`). X-Total-Rows já é exposto pelo CORS da API; X-Execucao-Id entra na lista exposta.
 */
export const CABECALHOS_EXPORTACAO = { linhas: 'X-Total-Rows', execucao: 'X-Execucao-Id' } as const;

/**
 * O logotipo da instituição no canto esquerdo do cabeçalho de todas as páginas do PDF dos relatórios (docs/RELATORIOS.md,
 * decisão 104), trocado em Administração > Instituição (parametros.gerir; GET, PUT e DELETE /admin/logo): PNG ou JPEG,
 * até 300 KB e até 600 pixels no lado maior. O pdf-lib abre o PNG a cada PDF (o JPEG entra como veio): os limites
 * seguram esse custo. A API confere o arquivo pelo conteúdo, não pelo nome.
 */
export const LOGOTIPO_RELATORIOS = { tipos: ['image/png', 'image/jpeg'], bytes: 307_200, ladoMaximo: 600 } as const;
export type TipoLogotipo = (typeof LOGOTIPO_RELATORIOS.tipos)[number];
const NOME_DO_TIPO: Record<TipoLogotipo, string> = { 'image/png': 'PNG', 'image/jpeg': 'JPEG' };
const kb = (bytes: number) => Math.ceil(bytes / 1024);
const milhar = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/**
 * PUT /admin/logo: o tipo e o arquivo em base64 (sem quebras de linha). O base64 de 300 KB tem 409.600 caracteres: o teto
 * do texto deixa folga para o arquivo pouco maior que o limite receber a mensagem com o tamanho dele (LOGOTIPO_INVALIDO).
 */
export const pedidoLogotipoSchema = z.object({
  tipo: z.enum(LOGOTIPO_RELATORIOS.tipos),
  conteudoBase64: z
    .string()
    .min(8)
    .max(420_000, `O arquivo passa de ${kb(LOGOTIPO_RELATORIOS.bytes)} KB, o limite.`)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'O arquivo não veio em base64.'),
});
export type PedidoLogotipo = z.infer<typeof pedidoLogotipoSchema>;

/** O logotipo gravado (GET, PUT e DELETE /admin/logo respondem `{ logotipo }`; null: sem logotipo). */
export interface LogotipoInstituicao {
  tipo: TipoLogotipo;
  /** Em pixels, lidos do cabeçalho do arquivo. */
  largura: number;
  altura: number;
  bytes: number;
  sha256: string;
  atualizadoEm: string;
  /** Quem enviou; null quando a equipe gravou pela plataforma, sem usuário da instituição. */
  atualizadoPor: { id: string; nome: string } | null;
  conteudoBase64: string;
}
export interface RespostaLogotipo {
  logotipo: LogotipoInstituicao | null;
}

/** As mensagens do 400 LOGOTIPO_INVALIDO; a tela confere o tipo e o tamanho antes de enviar, com as mesmas. */
export const MENSAGENS_LOGOTIPO = {
  tipo: 'Envie um arquivo PNG ou JPEG.',
  ilegivel: 'Não foi possível ler a imagem. Salve de novo como PNG ou JPEG e envie.',
  tipoTrocado: (real: TipoLogotipo, enviado: TipoLogotipo) => `O arquivo é ${NOME_DO_TIPO[real]}, mas foi enviado como ${NOME_DO_TIPO[enviado]}. Envie com o tipo do arquivo.`,
  tamanho: (bytes: number) => `O arquivo tem ${milhar(kb(bytes))} KB; o limite é ${kb(LOGOTIPO_RELATORIOS.bytes)} KB.`,
  pixels: (largura: number, altura: number) => `A imagem tem ${milhar(largura)} × ${milhar(altura)} pixels; o limite é ${LOGOTIPO_RELATORIOS.ladoMaximo} pixels no lado maior. Reduza a imagem e envie de novo.`,
} as const;

/** O tipo pela assinatura do arquivo (os primeiros bytes), não pelo nome: PNG (89 50 4E 47 0D 0A 1A 0A) ou JPEG (FF D8 FF). */
export function tipoDoLogotipo(bytes: Uint8Array): TipoLogotipo | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= png.length && png.every((b, i) => bytes[i] === b)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

/**
 * A primeira conferência do arquivo, a da tela antes de enviar (a API repete e confere também os pixels e se o PDF abre a
 * imagem): o tipo pela assinatura e o tamanho.
 */
export function conferirArquivoDoLogotipo(bytes: Uint8Array): { ok: true; tipo: TipoLogotipo } | { ok: false; erro: string } {
  const tipo = tipoDoLogotipo(bytes);
  if (!tipo) return { ok: false, erro: MENSAGENS_LOGOTIPO.tipo };
  if (bytes.length > LOGOTIPO_RELATORIOS.bytes) return { ok: false, erro: MENSAGENS_LOGOTIPO.tamanho(bytes.length) };
  return { ok: true, tipo };
}

/** "PNG · 480 × 160 pixels · 42 KB" (a tela acrescenta quando e quem enviou). */
export function resumoDoLogotipo(l: Pick<LogotipoInstituicao, 'tipo' | 'largura' | 'altura' | 'bytes'>): string {
  return `${NOME_DO_TIPO[l.tipo]} · ${milhar(l.largura)} × ${milhar(l.altura)} pixels · ${milhar(kb(l.bytes))} KB`;
}

/** Começo de texto que a planilha leria como fórmula (=, +, -, @, tabulação, retorno e o sinal de menos −). */
const FORMULA = /^[=+\-@\t\r−]/;

/** Texto de uma célula do CSV: apóstrofo antes do que a planilha leria como fórmula; aspas com ; " ou quebra de linha. */
export function textoCsv(texto: string): string {
  const s = FORMULA.test(texto) ? `'${texto}` : texto;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Célula do CSV a partir do valor do resultado. Número com vírgula decimal e sem separador de milhar, nas casas da
 * coluna, e sem apóstrofo (nem o negativo: é número, não fórmula); o resto como a tela mostra (`formatarValor`, com as
 * máscaras de CPF, CNS e telefone, que mantêm os zeros à esquerda), protegido por `textoCsv`.
 */
export function celulaCsv(valor: ValorCelula, formato: FormatoValor): string {
  if (typeof valor === 'number' && formato.tipo === 'numero') {
    if (!Number.isFinite(valor)) return '';
    return valor.toFixed(formato.casasDecimais ?? (Number.isInteger(valor) ? 0 : 2)).replace('.', ',');
  }
  return textoCsv(formatarValor(valor, formato));
}

/** Arquivo CSV para o Excel em português: BOM, ";" entre as colunas e CRLF no fim de cada linha (as células já prontas). */
export function montarCsv(linhas: readonly (readonly string[])[]): string {
  return `﻿${linhas.map((l) => `${l.join(';')}\r\n`).join('')}`;
}

// ─── Erros da API ─────────────────────────────────────────────────────────────

/**
 * Códigos de erro das rotas de relatório (DomainError: código, mensagem, status e detalhes). Além destes, valem os
 * gerais: VALIDACAO 400 (corpo fora do formato), PROIBIDO 403 (sem a permissão da rota) e MODULO_DESLIGADO 403.
 */
export const ERROS_RELATORIO = {
  /** Detalhes: ErroEspecificacao[]. */
  ESPECIFICACAO_INVALIDA: { status: 400, mensagem: 'O relatório tem itens a corrigir.' },
  /** Detalhes: ErroEspecificacao[]. */
  FONTE_NAO_PERMITIDA: { status: 403, mensagem: 'Seu papel não tem acesso a esta fonte de dados.' },
  /** Detalhes: ErroEspecificacao[]. */
  CAMPO_NAO_PERMITIDO: { status: 403, mensagem: 'O relatório usa um campo que o seu papel não vê.' },
  /** Detalhes: { campo: chave do formulário, mensagem }[]. */
  FORMULARIO_INVALIDO: { status: 400, mensagem: 'Confira os filtros do relatório.' },
  RELATORIO_NAO_ENCONTRADO: { status: 404, mensagem: 'Relatório não encontrado.' },
  /** Também para o modelo de outra pessoa que não está compartilhado (não revela que existe). */
  MODELO_NAO_ENCONTRADO: { status: 404, mensagem: 'Modelo não encontrado.' },
  MODELO_SEM_ACESSO: { status: 403, mensagem: 'Só quem criou o modelo pode alterá-lo.' },
  MODELO_NOME_DUPLICADO: { status: 409, mensagem: 'Você já tem um modelo com este nome.' },
  MODELO_ALTERADO: { status: 409, mensagem: 'O modelo foi alterado em outro lugar. Recarregue e tente de novo.' },
  PAGINA_INVALIDA: { status: 400, mensagem: 'Página fora do relatório.' },
  /** Detalhes: `DetalhesLinhasDemais` ({ linhas, teto, formato, motivo }); o PDF recusado pelo peso vem com MENSAGEM_PDF_GRANDE. */
  LINHAS_DEMAIS: { status: 422, mensagem: 'O relatório passa do limite de linhas do formato. Use um período ou filtro menor.' },
  CONSULTA_DEMORADA: { status: 422, mensagem: 'A consulta demorou demais. Use um período ou filtro menor.' },
  CONSULTA_FALHOU: { status: 422, mensagem: 'Não foi possível gerar o relatório. Tente de novo; se continuar, avise o suporte.' },
  /** IA de relatórios desligada na instituição (settings.iaRelatoriosEnabled). Nada é gravado. */
  IA_DESATIVADA: { status: 403, mensagem: 'A IA de relatórios está desligada nesta instituição.' },
  /**
   * Sem provedor configurado no servidor (detalhes { motivo: 'SEM_PROVEDOR' }; nada é gravado) ou provedor fora do ar ou
   * no limite dele ({ motivo: 'PROVEDOR', pedidoId }).
   */
  IA_INDISPONIVEL: { status: 503, mensagem: 'A IA de relatórios está indisponível no momento. Tente de novo em instantes.' },
  /** Detalhes: { limite: 'usuario' | 'instituicao', maximo, tenteDeNovoEm (ISO), segundos, pedidoId }. */
  LIMITE_IA: { status: 429, mensagem: 'Você chegou ao limite de pedidos à IA. Tente de novo mais tarde.' },
  /** Detalhes: { pedidoId, tentativas, erros: ErroEspecificacao[] (os da última tentativa, com o caminho da resposta). */
  IA_NAO_MONTOU: { status: 422, mensagem: 'A IA não conseguiu montar um relatório válido com esse pedido. Reformule o pedido ou monte pelos campos.' },
  /** Detalhes: { pedidoId }. */
  IA_RECUSOU: { status: 422, mensagem: 'A IA não pôde atender a esse pedido. Descreva só o relatório que você quer: os dados, os filtros e o período.' },
  /** Detalhes: { pedidoId }. */
  IA_DEMOROU: { status: 503, mensagem: 'A IA demorou demais para responder. Tente de novo em instantes.' },
  /**
   * `pedidoIa` que não vale para a execução: não existe ou é de outra pessoa (motivo NAO_ENCONTRADO), não montou
   * (NAO_MONTADO) ou a especificação executada não é a que a IA montou (ESPECIFICACAO_DIFERENTE). Detalhes: { motivo }.
   */
  PEDIDO_IA_INVALIDO: { status: 400, mensagem: 'O pedido à IA informado não vale para esta execução. Depois de mudar o relatório, execute sem o pedido (origem AVULSO).' },
} as const;
export type CodigoErroRelatorio = keyof typeof ERROS_RELATORIO;

/** Mensagem curta de uma lista de erros: a do primeiro e quantos mais. */
export function mensagemDosErros(erros: readonly { mensagem: string }[]): string {
  if (erros.length === 0) return ERROS_RELATORIO.ESPECIFICACAO_INVALIDA.mensagem;
  const resto = erros.length - 1;
  return resto ? `${erros[0]?.mensagem} (e mais ${resto} ${resto === 1 ? 'item' : 'itens'} a corrigir)` : (erros[0]?.mensagem ?? '');
}

/** Como a API responde a uma validação recusada: a falta de acesso vira 403; o resto, 400 com todos os erros nos detalhes. */
export function erroDaValidacao(erros: readonly ErroEspecificacao[]): { codigo: 'ESPECIFICACAO_INVALIDA' | 'FONTE_NAO_PERMITIDA' | 'CAMPO_NAO_PERMITIDO'; status: number; mensagem: string } {
  const acesso = erros.find((e) => e.codigo === 'FONTE_NAO_PERMITIDA') ?? erros.find((e) => e.codigo === 'CAMPO_NAO_PERMITIDO');
  if (acesso) {
    const codigo = acesso.codigo as 'FONTE_NAO_PERMITIDA' | 'CAMPO_NAO_PERMITIDO';
    return { codigo, status: ERROS_RELATORIO[codigo].status, mensagem: acesso.mensagem };
  }
  return { codigo: 'ESPECIFICACAO_INVALIDA', status: ERROS_RELATORIO.ESPECIFICACAO_INVALIDA.status, mensagem: mensagemDosErros(erros) };
}

// ─── Rotas da API ─────────────────────────────────────────────────────────────

/** Rota da API de relatórios. */
export interface RotaRelatorio {
  metodo: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  caminho: string;
  /** Qualquer uma delas (RequirePermission na rota). */
  permissoes: readonly Permission[];
  /** Conferida no serviço, além de uma das `permissoes`: também uma destas (403 PROIBIDO). */
  exigeTambem?: readonly Permission[];
}

/**
 * Rotas (prefixo /api), todas com @ModuloAtivo('relatorios'); `permissoes` é "qualquer uma" (RequirePermission). A
 * exportação pede, além de relatorios.exportar, o acesso de leitura da execução equivalente (`exigeTambem`). A
 * permissão da fonte e dos campos é conferida pela validação, com o catálogo do usuário; o escopo, pelo serviço.
 */
export const ROTAS_RELATORIOS = {
  catalogo: { metodo: 'GET', caminho: '/relatorios/catalogo', permissoes: ['relatorios.ler', 'relatorios.personalizar'] },
  opcoes: { metodo: 'GET', caminho: '/relatorios/opcoes/:lista', permissoes: ['relatorios.ler', 'relatorios.personalizar'] },
  executar: { metodo: 'POST', caminho: '/relatorios/executar', permissoes: ['relatorios.personalizar'] },
  exportar: { metodo: 'POST', caminho: '/relatorios/exportar', permissoes: ['relatorios.exportar'], exigeTambem: ['relatorios.personalizar'] },
  modelos: { metodo: 'GET', caminho: '/relatorios/modelos', permissoes: ['relatorios.ler', 'relatorios.personalizar'] },
  criarModelo: { metodo: 'POST', caminho: '/relatorios/modelos', permissoes: ['relatorios.personalizar'] },
  modelo: { metodo: 'GET', caminho: '/relatorios/modelos/:id', permissoes: ['relatorios.ler', 'relatorios.personalizar'] },
  alterarModelo: { metodo: 'PATCH', caminho: '/relatorios/modelos/:id', permissoes: ['relatorios.personalizar'] },
  duplicarModelo: { metodo: 'POST', caminho: '/relatorios/modelos/:id/duplicar', permissoes: ['relatorios.personalizar'] },
  excluirModelo: { metodo: 'DELETE', caminho: '/relatorios/modelos/:id', permissoes: ['relatorios.personalizar', 'relatorios.compartilhar'] },
  compartilharModelo: { metodo: 'POST', caminho: '/relatorios/modelos/:id/compartilhar', permissoes: ['relatorios.compartilhar'] },
  executarModelo: { metodo: 'POST', caminho: '/relatorios/modelos/:id/executar', permissoes: ['relatorios.ler', 'relatorios.personalizar'] },
  exportarModelo: { metodo: 'POST', caminho: '/relatorios/modelos/:id/exportar', permissoes: ['relatorios.exportar'], exigeTambem: ['relatorios.ler', 'relatorios.personalizar'] },
  fixos: { metodo: 'GET', caminho: '/relatorios/fixos', permissoes: ['relatorios.ler'] },
  fixo: { metodo: 'GET', caminho: '/relatorios/fixos/:id', permissoes: ['relatorios.ler'] },
  executarFixo: { metodo: 'POST', caminho: '/relatorios/fixos/:id/executar', permissoes: ['relatorios.ler'] },
  exportarFixo: { metodo: 'POST', caminho: '/relatorios/fixos/:id/exportar', permissoes: ['relatorios.exportar'], exigeTambem: ['relatorios.ler'] },
  historico: { metodo: 'GET', caminho: '/relatorios/historico', permissoes: ['relatorios.ler', 'relatorios.personalizar'] },
  montarComIa: { metodo: 'POST', caminho: '/relatorios/ia/montar', permissoes: ['relatorios.personalizar'] },
} as const satisfies Record<string, RotaRelatorio>;
export type NomeRotaRelatorio = keyof typeof ROTAS_RELATORIOS;

/** O usuário passa pela rota: uma das `permissoes` e, quando há, uma das `exigeTambem`. */
export function podeUsarRota(rota: RotaRelatorio, permissoes: readonly Permission[]): boolean {
  return rota.permissoes.some((p) => permissoes.includes(p)) && (!rota.exigeTambem || rota.exigeTambem.some((p) => permissoes.includes(p)));
}

const textoCurto = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => !CONTROLE.test(s), 'Texto com caractere inválido (de controle)');
const nomeModelo = z
  .string()
  .trim()
  .min(1, 'Informe o nome')
  .max(LIMITES_RELATORIO.nomeModelo)
  .refine((s) => !CONTROLE.test(s), 'Texto com caractere inválido (de controle)');
const pagina = z.number().int().min(1).max(PAGINA_MAXIMA_RELATORIO).nullish();
const formato = z.enum(LISTA_FORMATOS_EXPORTACAO);
/** De onde veio a especificação avulsa: o construtor ou a IA (o histórico e a auditoria guardam). */
const origemAvulsa = z.enum(['AVULSO', 'IA']).nullish();
/**
 * O pedido à IA que montou a especificação (id de report_ai_requests): vai com a origem IA e só com ela. A API confere
 * que é do próprio usuário, que montou e que a especificação é a montada (400 PEDIDO_IA_INVALIDO).
 */
const pedidoIa = z.string().regex(UUID, 'Id do pedido à IA inválido').nullish();
const origemComPedido = (p: { origem?: 'AVULSO' | 'IA' | null; pedidoIa?: string | null }) => (p.origem === 'IA') === !!p.pedidoIa;
const MSG_ORIGEM_IA = 'A origem IA vai com o id do pedido à IA (pedidoIa), e o pedidoIa só com a origem IA.';
export const valorFormularioSchema = z.union([z.string(), z.boolean(), z.array(z.string()), z.strictObject({ de: z.string().nullish(), ate: z.string().nullish() }), z.null()]);

/** POST /relatorios/executar. A especificação passa por `validarEspecificacao` (erros com código e caminho). */
export const pedidoExecutarSchema = z
  .strictObject({ especificacao: z.unknown(), pagina, titulo: textoCurto(LIMITES_RELATORIO.titulo).nullish(), origem: origemAvulsa, pedidoIa })
  .refine(origemComPedido, { message: MSG_ORIGEM_IA, path: ['pedidoIa'] });
/** POST /relatorios/exportar. */
export const pedidoExportarSchema = z
  .strictObject({ especificacao: z.unknown(), formato, titulo: textoCurto(LIMITES_RELATORIO.titulo).nullish(), origem: origemAvulsa, pedidoIa })
  .refine(origemComPedido, { message: MSG_ORIGEM_IA, path: ['pedidoIa'] });
/**
 * POST /relatorios/ia/montar: o pedido em linguagem natural, de 5 a 1.000 caracteres (a quebra de linha e a tabulação
 * passam; os outros caracteres de controle, não).
 */
export const pedidoMontarIaSchema = z.strictObject({
  pedido: z
    .string()
    .trim()
    .min(LIMITES_RELATORIO.ia.pedidoMinimo, `Descreva o relatório (ao menos ${LIMITES_RELATORIO.ia.pedidoMinimo} caracteres).`)
    .max(LIMITES_RELATORIO.ia.pedido, `O pedido vai até ${numeroBr(LIMITES_RELATORIO.ia.pedido)} caracteres.`)
    .refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(s), 'Texto com caractere inválido (de controle)'),
});
/** POST /relatorios/modelos. */
export const pedidoCriarModeloSchema = z.strictObject({
  nome: nomeModelo,
  descricao: textoCurto(LIMITES_RELATORIO.descricaoModelo).nullish(),
  especificacao: z.unknown(),
  compartilhado: z.boolean().nullish(),
});
/** PATCH /relatorios/modelos/:id (com a versão lida: outra alteração no meio dá MODELO_ALTERADO). */
export const pedidoAlterarModeloSchema = z.strictObject({
  versao: z.number().int().min(1),
  nome: nomeModelo.optional(),
  descricao: textoCurto(LIMITES_RELATORIO.descricaoModelo).nullish(),
  especificacao: z.unknown().optional(),
});
/** POST /relatorios/modelos/:id/duplicar (sem nome: "<nome> (cópia)"). */
export const pedidoDuplicarModeloSchema = z.strictObject({ nome: nomeModelo.nullish() });
/** POST /relatorios/modelos/:id/compartilhar. */
export const pedidoCompartilharModeloSchema = z.strictObject({ compartilhado: z.boolean(), versao: z.number().int().min(1).nullish() });
/** POST /relatorios/modelos/:id/executar (o período, quando vem, troca o do modelo nesta execução). */
export const pedidoExecutarModeloSchema = z.strictObject({ pagina, periodo: periodoSchema.nullish() });
/** POST /relatorios/modelos/:id/exportar. */
export const pedidoExportarModeloSchema = z.strictObject({ formato, periodo: periodoSchema.nullish() });
/** POST /relatorios/fixos/:id/executar (valores: chave do campo do formulário → valor). */
export const pedidoExecutarFixoSchema = z.strictObject({ valores: z.record(z.string(), valorFormularioSchema), pagina });
/** POST /relatorios/fixos/:id/exportar. */
export const pedidoExportarFixoSchema = z.strictObject({ valores: z.record(z.string(), valorFormularioSchema), formato });
/** GET /relatorios/modelos?busca=&escopo=&fonte= */
export const consultaModelosSchema = z.object({ busca: textoCurto(100).optional(), escopo: z.enum(['meus', 'compartilhados', 'todos']).optional(), fonte: z.enum(FONTES_RELATORIO).optional() });
/** GET /relatorios/fixos?busca= */
export const consultaFixosSchema = z.object({ busca: textoCurto(100).optional() });
/** GET /relatorios/historico?busca=&pagina= (só as execuções do próprio usuário). */
export const consultaHistoricoSchema = z.object({ busca: textoCurto(100).optional(), pagina: z.coerce.number().int().min(1).max(PAGINA_MAXIMA_HISTORICO).optional() });
/** GET /relatorios/opcoes/:lista?busca=&limite= */
export const consultaOpcoesSchema = z.object({ busca: textoCurto(100).optional(), limite: z.coerce.number().int().min(1).max(200).optional() });

export type PedidoExecutar = z.infer<typeof pedidoExecutarSchema>;
export type PedidoExportar = z.infer<typeof pedidoExportarSchema>;
export type PedidoMontarIa = z.infer<typeof pedidoMontarIaSchema>;
export type PedidoCriarModelo = z.infer<typeof pedidoCriarModeloSchema>;
export type PedidoAlterarModelo = z.infer<typeof pedidoAlterarModeloSchema>;
export type PedidoDuplicarModelo = z.infer<typeof pedidoDuplicarModeloSchema>;
export type PedidoCompartilharModelo = z.infer<typeof pedidoCompartilharModeloSchema>;
export type PedidoExecutarModelo = z.infer<typeof pedidoExecutarModeloSchema>;
export type PedidoExportarModelo = z.infer<typeof pedidoExportarModeloSchema>;
export type PedidoExecutarFixo = z.infer<typeof pedidoExecutarFixoSchema>;
export type PedidoExportarFixo = z.infer<typeof pedidoExportarFixoSchema>;

/** GET /relatorios/catalogo. */
export interface RespostaCatalogo {
  versao: typeof VERSAO_ESPECIFICACAO;
  /** Hoje (AAAA-MM-DD) e o fuso da instituição: a tela resolve o período relativo e valida igual à API. */
  hoje: string;
  fusoHorario: string;
  /** Nome da instituição (cabeçalho do PDF). */
  instituicao: string;
  /** Unidade da sessão (o escopo `unidade` usa esta). */
  unidade: { id: string; nome: string };
  fontes: FontePermitida[];
  /**
   * As fontes que o papel abriria e que uma chave desligada da instituição tirou do catálogo (a regulação própria
   * desligada tira as Solicitações à regulação), com a mensagem: a tela avisa os modelos salvos e o histórico delas.
   */
  fontesDesligadas: FonteDesligada[];
  /** As chaves da instituição, para a tela validar igual à API (`validarEspecificacao(..., { hoje, chaves })`). */
  chaves: ChavesDoCatalogo;
  /** Formatos que o usuário pode baixar (vazio sem relatorios.exportar). */
  formatos: FormatoExportacao[];
  pode: { personalizar: boolean; compartilhar: boolean; exportar: boolean; rede: boolean };
  tetos: typeof TETO_LINHAS_RELATORIO;
  tamanhoPagina: number;
  limites: typeof LIMITES_RELATORIO;
  /**
   * A IA que monta a especificação (POST /relatorios/ia/montar): disponível ou não, por quê e os limites. Sem
   * relatorios.personalizar ou com a IA desligada na instituição, o painel some; sem provedor no servidor, aparece
   * desativado, com a mensagem.
   */
  ia: DisponibilidadeIa;
}

/** Item de GET /relatorios/opcoes/:lista (só o que está no escopo do usuário; o valor é o id). */
export interface OpcaoLista {
  valor: string;
  rotulo: string;
  /** Complemento ("CNES 1234567", "Cardiologia · UBS Centro"). */
  detalhe: string | null;
}
export interface RespostaOpcoes {
  itens: OpcaoLista[];
}

/**
 * Coluna do resultado (`colunasDoResultado`): as dos grupos e exibidos que não são colunas do detalhe, por nível, e
 * depois as do detalhe ou, no sintético, os totalizadores (`totalizadoresDoResultado`).
 */
export interface ColunaResultado extends FormatoValor {
  /** Campo, `chaveDoGrupo` (grupo por data) ou id do totalizador. */
  chave: string;
  rotulo: string;
  origem: 'campo' | 'grupo' | 'totalizador';
  /** Nível (1 a 4) do grupo, na coluna de grupo. */
  nivel: number | null;
  granularidade: Granularidade | null;
  unidadeMedida?: string;
}

/**
 * Grupo do resultado (a página traz os grupos que a tocam, com os totais do grupo inteiro), em pré-ordem: cada grupo
 * antes dos de dentro, na ordem das linhas. No sintético, os grupos são os níveis de fora e as linhas, o último nível.
 */
export interface GrupoResultado {
  nivel: number;
  /** Valores dos grupos até este nível (chave de `chaveDoGrupo` e exibidos), que o cabeçalho lê por `chaveDaParte`. */
  valores: Record<string, ValorCelula>;
  /** Índice (base 0, no relatório inteiro) da primeira linha do grupo; no grupo vazio, o da linha seguinte. */
  inicio: number;
  /** Linhas do grupo (0 no grupo vazio). */
  linhas: number;
  /**
   * Totais do grupo (id do totalizador → valor): número, ou a data, a data e hora ou a hora no menor e no maior desses
   * tipos (no formato da célula); vazio (null) na média, no menor e no maior sem linha e no derivado sem divisor.
   */
  totais: Record<string, ValorCelula>;
}

/** POST .../executar. */
export interface ResultadoRelatorio {
  /** Id da execução (report_runs; repetido no cabeçalho X-Execucao-Id da exportação). */
  execucaoId: string;
  titulo: string;
  especificacao: EspecificacaoNormalizada;
  /** Período resolvido (o relativo, na data da execução). */
  periodo: { de: string; ate: string } | null;
  escopo: { tipo: EscopoRelatorio; unidade: { id: string; nome: string } | null };
  /** `colunasDoResultado(especificacao)`. */
  colunas: ColunaResultado[];
  /** `totalizadoresDoResultado(especificacao)`: rótulo e formato dos totais (rodapés e total geral). */
  totalizadores: ColunaResultado[];
  /** Linhas da página (chave da coluna → valor). */
  linhas: Record<string, ValorCelula>[];
  pagina: number;
  tamanhoPagina: number;
  /** Linhas do relatório inteiro (depois do limite da especificação). */
  totalLinhas: number;
  /** Páginas disponíveis na tela (até o teto). */
  paginas: number;
  /** Passou do teto da tela: as linhas acima dele não aparecem (os totais são de todas). */
  truncado: boolean;
  grupos: GrupoResultado[];
  /** null quando a especificação não pede o total geral ou não tem totalizador. Valores como em `GrupoResultado.totais`. */
  totalGeral: Record<string, ValorCelula> | null;
  /** `descreverFormulario` no relatório fixo; `descreverFiltros` nos outros. */
  filtrosDescritos: string[];
  layout: LayoutRelatorio;
  avisos: string[];
  /** Data e hora da geração (ISO, UTC). */
  geradoEm: string;
  ms: number;
}

export interface PessoaResumo {
  id: string;
  nome: string;
}

/** Item de GET /relatorios/modelos. */
export interface ResumoModeloRelatorio {
  id: string;
  nome: string;
  descricao: string | null;
  fonte: FonteRelatorio;
  modo: ModoRelatorio;
  compartilhado: boolean;
  dono: PessoaResumo;
  /** O usuário é o dono (pode alterar, excluir e compartilhar). */
  meu: boolean;
  versao: number;
  alteradoEm: string;
  /** Roda com o catálogo do usuário (falso: sem acesso, campo pendente ou campo que saiu do catálogo; `motivo` diz qual). */
  disponivel: boolean;
  motivo: string | null;
  /**
   * Por que não roda: `acesso` (fonte ou campo que o papel não vê) ou `ajuste` (campo que saiu ou mudou no catálogo,
   * ou outro item a corrigir: o dono edita o modelo). Nulo quando roda.
   */
  impedimento: 'acesso' | 'ajuste' | null;
}
export interface ListaModelosRelatorio {
  itens: ResumoModeloRelatorio[];
}

/** GET /relatorios/modelos/:id (e a resposta de criar, alterar, duplicar e compartilhar). */
export interface ModeloRelatorio extends ResumoModeloRelatorio {
  especificacao: EspecificacaoNormalizada;
  criadoEm: string;
  alteradoPor: PessoaResumo | null;
}

/** Item de GET /relatorios/fixos (só os que o usuário pode ver). */
export interface ResumoRelatorioFixo {
  id: string;
  codigo: string;
  titulo: string;
  descricao: string;
  categoria: string;
  fonte: FonteRelatorio;
  orientacao: OrientacaoPagina;
  /** `situacaoDoFixo`: falso quando usa campo pendente ou que o papel não vê (um motivo por campo em `motivos`). */
  disponivel: boolean;
  motivos: string[];
}
export interface ListaRelatoriosFixos {
  itens: ResumoRelatorioFixo[];
}
/** GET /relatorios/fixos/:id: a definição para montar o formulário (com os valores iniciais) e o layout. */
export interface DetalheRelatorioFixo extends ResumoRelatorioFixo {
  palavrasChave: string[];
  formulario: CampoFormulario[];
  valoresIniciais: Record<string, ValorFormulario>;
  layout: LayoutRelatorio;
  especificacao: EspecificacaoRelatorio;
}

export type AcaoExecucao = 'EXECUTAR' | 'EXPORTAR';
export type OrigemExecucao = 'FIXO' | 'MODELO' | 'AVULSO' | 'IA';

/**
 * Item de GET /relatorios/historico: as execuções (só as da primeira página; a troca de página também é gravada, com
 * a página, mas não repete o item) e as exportações do próprio usuário, da mais nova para a mais antiga.
 */
export interface ExecucaoRelatorio {
  id: string;
  em: string;
  acao: AcaoExecucao;
  formato: FormatoExportacao | null;
  origem: OrigemExecucao;
  relatorioId: string | null;
  modeloId: string | null;
  titulo: string;
  fonte: FonteRelatorio;
  /** Para repetir a execução. */
  especificacao: EspecificacaoNormalizada;
  periodo: { de: string; ate: string } | null;
  linhas: number | null;
  truncado: boolean;
  ok: boolean;
  /** Código do erro, quando não deu certo. */
  erro: string | null;
  ms: number;
}
export interface HistoricoRelatorios {
  itens: ExecucaoRelatorio[];
  pagina: number;
  temMais: boolean;
}

// ─── Auditoria ────────────────────────────────────────────────────────────────

/**
 * Ações na trilha encadeada da instituição (AuditService.record, na mesma transação que grava report_runs,
 * report_models ou report_ai_requests). entityType "ReportRun" (execução e exportação; entityId = id da execução),
 * "ReportModel" (modelos; entityId = id do modelo) ou "ReportAiRequest" (pedido à IA, `iaMontar`, com PedidoIaAuditoria;
 * entityId = id do pedido). `recusar`: a especificação pediu fonte ou campo que o papel não vê (403).
 */
export const ACOES_AUDITORIA_RELATORIO = {
  executar: 'relatorio.executar',
  exportar: 'relatorio.exportar',
  recusar: 'relatorio.recusado',
  modeloCriar: 'relatorio.modelo.criar',
  modeloAlterar: 'relatorio.modelo.alterar',
  modeloDuplicar: 'relatorio.modelo.duplicar',
  modeloCompartilhar: 'relatorio.modelo.compartilhar',
  modeloExcluir: 'relatorio.modelo.excluir',
  iaMontar: 'relatorio.ia_montar',
} as const;
export type AcaoAuditoriaRelatorio = (typeof ACOES_AUDITORIA_RELATORIO)[keyof typeof ACOES_AUDITORIA_RELATORIO];

/** Filtro como vai à trilha: nos campos pessoais e clínicos, os valores saem (fica a quantidade). */
export interface FiltroAuditoria {
  campo: string;
  operador: Operador;
  valores: ValorFiltro[] | null;
  quantidade: number;
}

/**
 * Conteúdo (payload) da entrada de execução ou exportação na trilha. Quem (usuário, papel, unidade da sessão), o IP e o
 * 2FA a trilha já grava em colunas próprias; a especificação inteira fica em report_runs, ligada pelo id e pelo hash.
 */
export interface ResumoAuditoriaRelatorio {
  execucaoId: string;
  acao: AcaoExecucao;
  origem: OrigemExecucao;
  relatorioId: string | null;
  modeloId: string | null;
  fonte: FonteRelatorio;
  modo: ModoRelatorio;
  escopo: EscopoRelatorio;
  /** Unidade do escopo (a da sessão, no escopo `unidade`; null na rede). */
  unidadeEscopo: string | null;
  /** Período resolvido (o relativo, na data da execução). */
  periodo: { campo: string; de: string; ate: string } | null;
  filtros: FiltroAuditoria[];
  /** Campos usados (`camposUsados`). */
  campos: string[];
  /** Os pessoais e clínicos entre eles: o dado sensível que a execução tocou. */
  camposSensiveis: string[];
  formato: FormatoExportacao | null;
  /** Página vista (na execução); null na exportação. */
  pagina: number | null;
  linhas: number | null;
  truncado: boolean;
  ok: boolean;
  /** Código do erro (ERROS_RELATORIO), quando não deu certo. */
  erro: string | null;
  ms: number;
  /** sha256 (hex) do JSON da especificação normalizada, calculado na API. */
  especificacaoHash: string;
  /** Na origem IA: o pedido à IA que montou a especificação (report_ai_requests). Ausente nas outras origens. */
  pedidoIa?: string;
}

/**
 * Conteúdo de relatorio.recusado: a validação recusou fonte ou campo que o papel não vê (403). Só a trilha
 * (recordStandalone), sem report_runs. Os erros são os de acesso (FONTE_NAO_PERMITIDA e CAMPO_NAO_PERMITIDO), com o
 * caminho e a mensagem, que nomeia o campo pelo rótulo do catálogo.
 */
export interface RecusaAuditoriaRelatorio {
  origem: OrigemExecucao;
  relatorioId: string | null;
  modeloId: string | null;
  /** Na origem IA: o pedido à IA (report_ai_requests). Ausente nas outras origens. */
  pedidoIa?: string;
  fonte: FonteRelatorio;
  erros: ErroEspecificacao[];
}

/** Conteúdo das ações de modelo (entityType "ReportModel", entityId = id do modelo). */
export interface ModeloAuditoriaRelatorio {
  modeloId: string;
  nome: string;
  fonte: FonteRelatorio;
  compartilhado: boolean;
  /** Versão depois da ação (na exclusão, a última). */
  versao: number;
  /** sha256 (hex) da especificação normalizada guardada. */
  especificacaoHash: string;
  /** Na duplicação: o modelo de origem. */
  duplicadoDe: string | null;
  /** Na exclusão ou ao tirar o compartilhamento de modelo de outra pessoa: o dono. */
  donoId: string | null;
}

export type DadosAuditoriaRelatorio = Omit<ResumoAuditoriaRelatorio, 'fonte' | 'modo' | 'periodo' | 'filtros' | 'campos' | 'camposSensiveis'> & {
  periodo: { de: string; ate: string } | null;
};

/** Monta o payload da trilha a partir da especificação normalizada e do que a execução apurou. */
export function resumoParaAuditoria(spec: EspecificacaoNormalizada, dados: DadosAuditoriaRelatorio): ResumoAuditoriaRelatorio {
  const fonte = fonteDoCatalogo(spec.fonte);
  const sensivel = (chave: string) => (campoDaFonte(fonte, chave)?.sensibilidade ?? 'administrativo') !== 'administrativo';
  const campos = camposUsados(spec);
  return {
    ...dados,
    fonte: spec.fonte,
    modo: spec.modo,
    periodo: spec.periodo && dados.periodo ? { campo: spec.periodo.campo, de: dados.periodo.de, ate: dados.periodo.ate } : null,
    filtros: spec.filtros.map((f) => ({ campo: f.campo, operador: f.operador, valores: sensivel(f.campo) ? null : [...f.valores], quantidade: f.valores.length })),
    campos,
    camposSensiveis: campos.filter(sensivel),
  };
}

// ─── IA que monta a especificação (entrega 6) ─────────────────────────────────

export * from './relatorios-ia';
