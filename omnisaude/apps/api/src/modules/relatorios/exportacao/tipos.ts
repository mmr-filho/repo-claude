import type { ColunaResultado, EspecificacaoNormalizada, FormatoExportacao, LayoutRelatorio, TipoLogotipo } from '@omnisaude/shared/relatorios';
import type { EscritorRelatorio } from '../motor';

/** O que todo arquivo leva além das linhas: o cabeçalho do relatório, já em português. */
export interface DadosExportacao {
  instituicao: string;
  titulo: string;
  spec: EspecificacaoNormalizada;
  /** `colunasDoResultado(spec)`. */
  colunas: ColunaResultado[];
  /** `totalizadoresDoResultado(spec)`. */
  totalizadores: ColunaResultado[];
  layout: LayoutRelatorio;
  /** `descreverFormulario` no fixo; `descreverFiltros` nos outros (o período entra aqui). */
  filtrosDescritos: string[];
  /** "Rede" ou "Unidade: UBS Centro". */
  escopo: string;
  /** Data e hora da geração no fuso da instituição ("09/12/2026 14:30"). */
  geradoEm: string;
  usuario: string;
  /**
   * Relatório fixo (AG): o PDF fica como o validado com o legado (a lista longa dos filtros sai depois dos títulos das
   * colunas da primeira página; no construtor, antes deles).
   */
  fixo?: boolean;
  /** O logotipo da instituição no cabeçalho (só no PDF; `lerLogotipo`). Sem ele, o cabeçalho sai só com o nome. */
  logotipo?: LogotipoDoArquivo | null;
}

/** O arquivo do logotipo como foi conferido no envio (Administração > Instituição; docs/RELATORIOS.md, decisão 104). */
export interface LogotipoDoArquivo {
  tipo: TipoLogotipo;
  conteudo: Uint8Array;
  /** O pdf-lib não abriu a imagem: o PDF sai sem ela, e quem montou os dados registra o aviso no log. */
  aoFalhar?: (erro: unknown) => void;
}

/** Escritor de um formato: recebe o resumo e as linhas (EscritorRelatorio) e devolve o arquivo no fim. */
export interface EscritorArquivo extends EscritorRelatorio {
  readonly formato: FormatoExportacao;
  arquivo(): Promise<Buffer> | Buffer;
}
