import {
  CRITERIOS_IDENTIDADE,
  ENTIDADES_MIGRACAO,
  EXTRAS_MIGRACAO,
  LIMITE_ARQUIVO_MIGRACAO_BYTES,
  MOTIVOS_AVISO,
  MOTIVOS_RECUSA,
  ROTULO_CODIFICACAO_MIGRACAO,
  ROTULO_SEPARADOR,
  SISTEMA_LEGADO,
  type CampoDePara,
  type CodificacaoMigracao,
  type ContagensMigracao,
  type DeParaValores,
  type DetalheMigracao,
  type EntidadeMigracao,
  type EntidadeMigracaoInfo,
  type EstruturaArquivo,
  type ExtraMigracao,
  type LinhaConferencia,
  type MapeamentoColunas,
  type ResumoMigracao,
  type TabelaConferencia,
} from '@omnisaude/shared';

/*
 * Regras da tela Administração > Migração do legado (o assistente em etapas e o histórico), sem React: a etapa de cada
 * situação da importação, as mensagens do arquivo e do mapeamento, os números da prévia e a explicação da conferência.
 */

export const ETAPAS = [
  { chave: 'ENTIDADE', rotulo: 'Entidade' },
  { chave: 'MODELO', rotulo: 'Modelo' },
  { chave: 'ARQUIVO', rotulo: 'Arquivo' },
  { chave: 'MAPEAMENTO', rotulo: 'Mapeamento' },
  { chave: 'PREVIA', rotulo: 'Prévia' },
  { chave: 'APLICACAO', rotulo: 'Aplicação' },
  { chave: 'CONFERENCIA', rotulo: 'Conferência' },
] as const;
export type EtapaAssistente = (typeof ETAPAS)[number]['chave'];

/** Índice da etapa (0 a 6). */
export const indiceDaEtapa = (e: EtapaAssistente) => ETAPAS.findIndex((x) => x.chave === e);

/**
 * Etapa do assistente: antes do envio, a que a pessoa escolheu (entidade, modelo ou arquivo); com a importação aberta,
 * a da situação dela (a descartada volta ao arquivo, para enviar outro).
 */
export function etapaDaImportacao(d: Pick<DetalheMigracao, 'status'> | null, manual: EtapaAssistente): EtapaAssistente {
  if (!d) return manual;
  switch (d.status) {
    case 'RECEBIDA':
      return 'MAPEAMENTO';
    case 'PROCESSANDO':
    case 'PREVIA':
      return 'PREVIA';
    case 'APLICANDO':
      return 'APLICACAO';
    case 'APLICADA':
      return 'CONFERENCIA';
    default:
      return 'ARQUIVO';
  }
}

/** Etapas que a pessoa pode abrir pelo indicador: antes do envio, as três primeiras; depois, só a atual (e o mapeamento da prévia pronta). */
export function etapasNavegaveis(d: Pick<DetalheMigracao, 'status' | 'processamento'> | null): EtapaAssistente[] {
  if (!d || d.status === 'DESCARTADA') return ['ENTIDADE', 'MODELO', 'ARQUIVO'];
  if (d.status === 'PREVIA' && !d.processamento) return ['MAPEAMENTO', 'PREVIA'];
  return [];
}

/** A importação está trabalhando no servidor agora (a tela acompanha). */
export const emAndamento = (r: Pick<ResumoMigracao, 'status' | 'processamento'>) => r.status === 'PROCESSANDO' || !!r.processamento;
/** Aplicação que parou no meio (o servidor reiniciou ou deu erro): retoma de onde parou (ou é encerrada). */
export const interrompida = (r: Pick<ResumoMigracao, 'status' | 'processamento'>) => r.status === 'APLICANDO' && !r.processamento;
/** Aplicação encerrada no meio (descartada depois de começar): o que foi gravado ficou. */
export const encerrada = (r: Pick<ResumoMigracao, 'status'> & { aplicacaoIniciadaEm?: string | null }) => r.status === 'DESCARTADA' && !!r.aplicacaoIniciadaEm;

/** O que a aplicação já gravou, em uma frase ("3 novos, 1 alterado e 2 vinculados"). */
export function gravadoAteAgora(r: Pick<ContagensMigracao, 'novos' | 'alterados' | 'vinculados'> | null, entidade: EntidadeMigracao = 'PESSOAS'): string {
  // Nas pessoas, cada linha é um cadastro; nas outras entidades, o registro delas (a agenda, o dia, o agendamento).
  if (!r || !(r.novos + r.alterados + r.vinculados)) return entidade === 'PESSOAS' ? 'nenhum cadastro novo, alterado ou vinculado até aqui' : 'nada novo, alterado ou vinculado até aqui';
  const partes = [`${n(r.novos)} ${r.novos === 1 ? 'novo' : 'novos'}`, `${n(r.alterados)} ${r.alterados === 1 ? 'alterado' : 'alterados'}`, `${n(r.vinculados)} ${r.vinculados === 1 ? 'vinculado' : 'vinculados'}`];
  return `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

/** Situação para o selo do histórico. */
export function situacaoDaImportacao(r: Pick<ResumoMigracao, 'status' | 'processamento' | 'expirada' | 'confere'> & { aplicacaoIniciadaEm?: string | null }): {
  rotulo: string;
  tom: 'slate' | 'blue' | 'green' | 'amber' | 'red';
} {
  if (interrompida(r)) return { rotulo: 'Aplicação interrompida', tom: 'amber' };
  if (encerrada(r)) return { rotulo: 'Aplicação encerrada no meio', tom: 'amber' };
  switch (r.status) {
    case 'RECEBIDA':
      return { rotulo: 'Arquivo recebido', tom: 'slate' };
    case 'PROCESSANDO':
      return { rotulo: 'Gerando a prévia', tom: 'blue' };
    case 'PREVIA':
      return { rotulo: 'Prévia pronta', tom: 'blue' };
    case 'APLICANDO':
      return { rotulo: 'Aplicando', tom: 'blue' };
    case 'APLICADA':
      return r.confere === false ? { rotulo: 'Aplicada: conferência com diferença', tom: 'red' } : { rotulo: 'Aplicada', tom: 'green' };
    default:
      return { rotulo: r.expirada ? 'Expirada' : 'Descartada', tom: 'slate' };
  }
}

const EXTENSOES = /\.(csv|txt|xlsx)$/i;

/** Problema do arquivo escolhido, para a mensagem no campo (null: pode enviar). */
export function conferirArquivoMigracao(arquivo: { name: string; size: number } | null): string | null {
  if (!arquivo) return 'Escolha o arquivo exportado do sistema anterior';
  if (/\.xls$/i.test(arquivo.name)) return 'Planilha no formato antigo (.xls): abra no Excel e salve como .xlsx ou CSV';
  if (!EXTENSOES.test(arquivo.name)) return 'Envie um arquivo CSV, TXT ou XLSX';
  if (!arquivo.size) return 'O arquivo está vazio';
  if (arquivo.size > LIMITE_ARQUIVO_MIGRACAO_BYTES) return `O arquivo passa de ${fmtBytes(LIMITE_ARQUIVO_MIGRACAO_BYTES)}: separe em arquivos menores`;
  return null;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} KB`;
  return `${(n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

/** Consulta do envio do arquivo. */
export function consultaDoEnvio(q: { entidade: EntidadeMigracao; nome: string; sistema: string; codificacao: CodificacaoMigracao | '' }): string {
  const p = new URLSearchParams({ entidade: q.entidade, nome: q.nome, sistema: q.sistema });
  if (q.codificacao) p.set('codificacao', q.codificacao);
  return `?${p.toString()}`;
}

/** "B" para a coluna 1 (a letra da planilha). */
export function letraDaColuna(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Texto da opção de uma coluna do arquivo no seletor do mapeamento: letra, cabeçalho e exemplos. */
export function rotuloDaColuna(c: EstruturaArquivo['colunas'][number]): string {
  return `${letraDaColuna(c.indice)} · ${c.cabecalho}${c.exemplos.length ? ` (ex.: ${c.exemplos.slice(0, 2).join(', ')})` : ''}`;
}

/** Colunas do arquivo que nenhum campo lê (para a pessoa conferir se faltou mapear alguma). */
export function colunasNaoLidas(estrutura: EstruturaArquivo, mapeamento: MapeamentoColunas): string[] {
  const usadas = new Set(Object.values(mapeamento).filter((i): i is number => i !== null && i !== undefined));
  return estrutura.colunas.filter((c) => !usadas.has(c.indice)).map((c) => c.cabecalho);
}

/** Como o arquivo foi lido, numa frase. */
export function descricaoDoArquivo(e: EstruturaArquivo): string {
  const partes = [e.formato === 'XLSX' ? `Planilha XLSX${e.planilha ? `, folha "${e.planilha}"` : ''}` : 'CSV'];
  if (e.codificacao) partes.push(ROTULO_CODIFICACAO_MIGRACAO[e.codificacao]);
  if (e.separador) partes.push(`separador ${ROTULO_SEPARADOR[e.separador] ?? e.separador}`);
  partes.push(`${e.colunas.length} coluna(s)`, `cabeçalho na linha ${e.linhaCabecalho}`);
  return partes.join(' · ');
}

const n = (v: number) => v.toLocaleString('pt-BR');

type NumeroDaPrevia = { chave: string; rotulo: string; valor: number; dica?: string; tom: 'default' | 'good' | 'warn' | 'bad' };

/** Números próprios que pedem atenção (ficam em destaque quando aparecem). */
const EXTRAS_DE_ATENCAO: ReadonlySet<ExtraMigracao> = new Set(['conflitos', 'afetados', 'remarcacoesSemOrigem', 'encerradas', 'semLigacao']);

/**
 * Os números da prévia (ou do resultado), na ordem da tela. As entidades da agenda não têm as possíveis duplicidades
 * (são da unificação de pessoas) e trazem os números próprios delas (EXTRAS_MIGRACAO: do passado, de hoje em diante,
 * os conflitos...), só os que aparecem; nas agendas, os números contam as agendas (cada uma reúne as linhas dos turnos).
 */
export function numerosDaPrevia(c: ContagensMigracao, entidade: EntidadeMigracao = 'PESSOAS'): NumeroDaPrevia[] {
  if (entidade !== 'PESSOAS') {
    const duplicados = c.duplicadosNoArquivo + c.duplicadosNaBase;
    const extras = (Object.keys(EXTRAS_MIGRACAO) as ExtraMigracao[])
      .filter((k) => (c.extras?.[k] ?? 0) > 0)
      .map((k): NumeroDaPrevia => ({ chave: k, rotulo: EXTRAS_MIGRACAO[k].rotulo, valor: c.extras![k]!, dica: EXTRAS_MIGRACAO[k].dica, tom: EXTRAS_DE_ATENCAO.has(k) ? 'warn' : 'default' }));
    return [
      { chave: 'linhas', rotulo: 'Linhas do arquivo', valor: c.linhas, ...(entidade === 'AGENDAS' ? { dica: 'Uma por turno; os outros números contam as agendas' } : {}), tom: 'default' },
      { chave: 'novos', rotulo: 'Novos', valor: c.novos, dica: 'Entram agora no OmniSaúde', tom: 'good' },
      { chave: 'alterados', rotulo: 'Alterados', valor: c.alterados, dica: 'Mudaram no legado desde a última importação', tom: 'default' },
      { chave: 'iguais', rotulo: 'Iguais', valor: c.iguais, dica: 'Sem mudança desde a última importação', tom: 'default' },
      { chave: 'vinculados', rotulo: 'Já existiam', valor: c.vinculados, dica: 'Achados no OmniSaúde pelo código: vinculados, sem duplicar', tom: 'default' },
      { chave: 'recusados', rotulo: 'Recusados', valor: c.recusados, dica: 'Não entram: corrija no arquivo', tom: c.recusados ? 'bad' : 'default' },
      { chave: 'duplicados', rotulo: 'Duplicados', valor: duplicados, dica: 'Código repetido no arquivo: vale a primeira linha', tom: duplicados ? 'warn' : 'default' },
      { chave: 'avisos', rotulo: 'Entram com aviso', valor: c.comAviso, dica: 'Entram com uma ressalva: veja os motivos', tom: c.comAviso ? 'warn' : 'default' },
      ...extras,
    ];
  }
  return [
    { chave: 'linhas', rotulo: 'Linhas do arquivo', valor: c.linhas, tom: 'default' },
    { chave: 'novos', rotulo: 'Novos', valor: c.novos, dica: 'Cadastros que serão criados', tom: 'good' },
    { chave: 'alterados', rotulo: 'Alterados', valor: c.alterados, dica: 'Mudaram no legado desde a última importação', tom: 'default' },
    { chave: 'iguais', rotulo: 'Iguais', valor: c.iguais, dica: 'Já importados, sem mudança', tom: 'default' },
    { chave: 'vinculados', rotulo: 'Já cadastrados', valor: c.vinculados, dica: 'Existiam no OmniSaúde: vinculados, sem duplicar', tom: 'default' },
    { chave: 'recusados', rotulo: 'Recusados', valor: c.recusados, dica: 'Não entram: corrija no arquivo', tom: c.recusados ? 'bad' : 'default' },
    {
      chave: 'duplicados',
      rotulo: 'Duplicados',
      valor: c.duplicadosNoArquivo + c.duplicadosNaBase,
      dica: `${n(c.duplicadosNoArquivo)} no arquivo, ${n(c.duplicadosNaBase)} na base`,
      tom: c.duplicadosNoArquivo + c.duplicadosNaBase ? 'warn' : 'default',
    },
    { chave: 'possiveis', rotulo: 'Possíveis duplicidades', valor: c.possiveisDuplicidades, dica: 'Mesmo nome e nascimento, sem a mãe', tom: c.possiveisDuplicidades ? 'warn' : 'default' },
    { chave: 'avisos', rotulo: 'Entram com aviso', valor: c.comAviso, dica: 'Algum campo ficou vazio ou cortado', tom: c.comAviso ? 'warn' : 'default' },
  ];
}

/** Motivos de recusa e de aviso, com a contagem, do mais frequente ao menos. */
export function motivosContados(c: ContagensMigracao): { recusa: { motivo: string; texto: string; quantidade: number }[]; aviso: { motivo: string; texto: string; quantidade: number }[] } {
  const lista = (r: Partial<Record<string, number>>, textos: Record<string, string>) =>
    Object.entries(r)
      .filter(([, q]) => (q ?? 0) > 0)
      .map(([motivo, q]) => ({ motivo, texto: textos[motivo] ?? motivo, quantidade: q ?? 0 }))
      .sort((a, b) => b.quantidade - a.quantidade);
  return { recusa: lista(c.motivosRecusa, MOTIVOS_RECUSA), aviso: lista(c.motivosAviso, MOTIVOS_AVISO) };
}

export const textoDoCriterio = (c: keyof typeof CRITERIOS_IDENTIDADE) => CRITERIOS_IDENTIDADE[c];

/** Percentual da aplicação (0 a 100). */
export function percentual(p: { processados: number; total: number } | null): number {
  if (!p || !p.total) return 0;
  return Math.min(100, Math.round((p.processados / p.total) * 100));
}

/** O que explica a diferença de uma categoria da conferência, em português. */
export function explicacaoDaLinha(l: LinhaConferencia): string {
  if (!l.diferenca && !l.naoExplicada) return 'Sem diferença';
  const partes: string[] = [];
  if (l.recusados) partes.push(`${n(l.recusados)} recusada(s)`);
  if (l.duplicados) partes.push(`${n(l.duplicados)} duplicada(s)`);
  if (l.unificados) partes.push(`${n(l.unificados)} unificada(s) depois`);
  if (l.saldoOutraCategoria > 0) partes.push(`${n(l.saldoOutraCategoria)} em outra categoria no OmniSaúde`);
  if (l.saldoOutraCategoria < 0) partes.push(`${n(-l.saldoOutraCategoria)} vinda(s) de outra categoria`);
  if (l.naoExplicada) partes.push(`${n(l.naoExplicada)} sem explicação`);
  return partes.join(', ');
}

/** Frase para o leitor de tela quando a importação muda de situação. */
export function anuncioDaImportacao(d: Pick<DetalheMigracao, 'status' | 'contagens' | 'resultado' | 'progresso' | 'processamento' | 'erro' | 'conferencia'> & { aplicacaoIniciadaEm?: string | null }): string {
  if (d.erro && !d.processamento && (d.status === 'RECEBIDA' || d.status === 'APLICANDO')) return d.erro.mensagem;
  switch (d.status) {
    case 'RECEBIDA':
      return 'Arquivo recebido. Confira o mapeamento das colunas.';
    case 'PROCESSANDO':
      return 'Gerando a prévia.';
    case 'PREVIA':
      return d.contagens ? `Prévia pronta: ${n(d.contagens.novos)} novos, ${n(d.contagens.alterados)} alterados, ${n(d.contagens.recusados)} recusados.` : 'Prévia pronta.';
    case 'APLICANDO':
      return `Aplicando: ${percentual(d.progresso)}%.`;
    case 'APLICADA':
      return d.conferencia ? `Aplicada. Conferência: ${d.conferencia.totais.confere ? 'confere' : 'há diferença sem explicação'}.` : 'Aplicada.';
    default:
      return encerrada(d) ? 'Aplicação encerrada no meio: o que já foi gravado ficou.' : 'Importação descartada.';
  }
}

/** Erros do mapeamento devolvidos pela API (400 com path "mapeamento.<campo>") por campo. */
export function errosDaApiNoMapeamento(details: unknown): Record<string, string> {
  if (!Array.isArray(details)) return {};
  const r: Record<string, string> = {};
  for (const d of details as { path?: string; message?: string }[]) if (d.path?.startsWith('mapeamento.') && d.message) r[d.path.slice('mapeamento.'.length)] = d.message;
  return r;
}

/**
 * O aviso antes do envio quando a entidade de que esta depende ainda não foi aplicada no sistema escolhido (a API
 * recusa o arquivo, 422 DEPENDENCIA_PENDENTE): a ordem é pessoas, agendas (e as cotas do dia), agendamentos,
 * atendimentos e encaminhamentos.
 */
export function dependenciaPendente(info: Pick<EntidadeMigracaoInfo, 'rotulo' | 'depende' | 'dependenciaAplicadaEm'> | null, sistema: string): string | null {
  if (!info?.depende || !info.dependenciaAplicadaEm || info.dependenciaAplicadaEm.includes(sistema)) return null;
  const dep = ENTIDADES_MIGRACAO[info.depende].rotulo.toLowerCase();
  const rotuloSistema = SISTEMA_LEGADO[sistema as keyof typeof SISTEMA_LEGADO] ?? sistema;
  return `Ainda não há importação de ${dep} aplicada do ${rotuloSistema}. Aplique a de ${dep} antes: ${info.rotulo.toLowerCase()} acham os códigos do sistema anterior nela, e o arquivo é recusado até lá.`;
}

/**
 * O aviso do modelo de cada entidade: o modelo é genérico (os campos exatos do sistema anterior ainda serão conferidos)
 * e os valores das tabelas de lá se ligam aos do OmniSaúde no de-para da prévia.
 */
export function avisoDoModelo(entidade: EntidadeMigracao): string {
  const falta = 'Um campo que faltar entra no modelo, sem mudar o que já foi importado.';
  switch (entidade) {
    case 'PESSOAS':
      return 'Este é o modelo genérico. Os campos exatos do sistema anterior serão conferidos com os prints da tela Pessoa: um campo que faltar entra no modelo, sem mudar o que já foi importado.';
    case 'ATENDIMENTOS':
      return `Este é o modelo genérico: sem os prints da tela de atendimento do sistema anterior, as colunas são as que o OmniSaúde guarda. A situação e o tipo de lá são ligados aos do OmniSaúde no de-para da prévia, e o de-para fica guardado para os próximos arquivos. O histórico importado não gera produção nem mensagem para a pessoa. ${falta}`;
    case 'ENCAMINHAMENTOS':
      return `Este é o modelo genérico: as colunas são as do encaminhamento do OmniSaúde. O destino, a prioridade e a situação de lá são ligados aos do OmniSaúde no de-para da prévia, e o de-para fica guardado para os próximos arquivos; o destino que faltar é cadastrado antes, no catálogo de destinos dos encaminhamentos. Cada encaminhamento ganha o protocolo do OmniSaúde, sem mensagem para a pessoa. ${falta}`;
    default:
      return `Este é o modelo genérico, montado com os relatórios da agenda do sistema anterior. Os valores das tabelas de lá (o tipo de vaga, a situação, o dia da semana) são ligados aos do OmniSaúde no de-para da prévia, e o de-para fica guardado para os próximos arquivos. ${falta}`;
  }
}

/** O que fazer com os avisos decididos na aplicação, por entidade (também estão no CSV das pendências). */
export function avisoDaAplicacao(entidade: EntidadeMigracao): string {
  const csv = 'Também estão no CSV das pendências.';
  switch (entidade) {
    case 'ATENDIMENTOS':
      return `Entraram com ressalva: o atendimento sem a ligação com o agendamento conta como "Sem Agenda" (confira o agendamento no sistema anterior), e o que o OmniSaúde mudou depois da importação ficou como estava. ${csv}`;
    case 'ENCAMINHAMENTOS':
      return `Entraram com ressalva: quem encaminhou sem usuário no OmniSaúde fica guardado no encaminhamento (o nome e o CPF), e o que o OmniSaúde acompanhou depois da importação ficou como estava. ${csv}`;
    default:
      return `Entraram com ressalva: confira na agenda (os conflitos aparecem nos afetados). ${csv}`;
  }
}

/** O código escolhido para um valor do de-para: o mudado agora na tela ou, sem mudança, o da prévia. */
export function codigoDoDePara(escolha: DeParaValores, campo: string, v: { chave: string; codigo: string | null }): string | null {
  const m = escolha[campo];
  return m && Object.hasOwn(m, v.chave) ? (m[v.chave] ?? null) : v.codigo;
}

/** Quantos valores do de-para ficam sem correspondência (as linhas com eles são recusadas). */
export function valoresSemCorrespondencia(campos: readonly CampoDePara[], escolha: DeParaValores): number {
  return campos.reduce((t, c) => t + c.valores.filter((v) => codigoDoDePara(escolha, c.campo, v) === null).length, 0);
}

/** Número digitado do relatório do legado ("1.234" ou "1234"; vazio ou inválido: null). */
export function numeroDoLegado(texto: string): number | null {
  const t = texto.replace(/[.\s]/g, '').trim();
  return /^\d{1,9}$/.test(t) ? Number(t) : null;
}

/**
 * A comparação de uma coluna de uma tabela da conferência com os números do relatório do legado digitados: por linha
 * (o mês) e no total, a diferença OmniSaúde − legado (null: o número do legado não foi digitado). O total do legado é
 * a soma dos meses digitados (todos digitados; senão, fica sem comparação).
 */
export function comparacaoComLegado(
  tabela: Pick<TabelaConferencia, 'colunas' | 'linhas' | 'total'>,
  coluna: string,
  digitados: Record<string, string>,
): { linhas: { chave: string; rotulo: string; omni: number | null; legado: number | null; diferenca: number | null }[]; total: { omni: number | null; legado: number | null; diferenca: number | null } } {
  const i = tabela.colunas.findIndex((c) => c.chave === coluna);
  const linhas = tabela.linhas.map((l) => {
    const omni = i < 0 ? null : (l.valores[i] ?? null);
    const legado = numeroDoLegado(digitados[l.chave] ?? '');
    return { chave: l.chave, rotulo: l.rotulo, omni, legado, diferenca: omni !== null && legado !== null ? omni - legado : null };
  });
  const omni = i < 0 ? null : (tabela.total[i] ?? null);
  const todos = linhas.length > 0 && linhas.every((l) => l.legado !== null);
  const legado = todos ? linhas.reduce((t, l) => t + l.legado!, 0) : null;
  return { linhas, total: { omni, legado, diferenca: omni !== null && legado !== null ? omni - legado : null } };
}

/** A diferença com o legado, em português. */
export function textoDaDiferenca(d: number | null): string {
  if (d === null) return '—';
  if (!d) return 'Confere';
  return d > 0 ? `${n(d)} a mais no OmniSaúde` : `${n(-d)} a menos no OmniSaúde`;
}
