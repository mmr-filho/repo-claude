import type { ColunaResultado, EspecificacaoNormalizada, FormatoExportacao, LayoutRelatorio } from '@omnisaude/shared/relatorios';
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
}

/** Escritor de um formato: recebe o resumo e as linhas (EscritorRelatorio) e devolve o arquivo no fim. */
export interface EscritorArquivo extends EscritorRelatorio {
  readonly formato: FormatoExportacao;
  arquivo(): Promise<Buffer> | Buffer;
}
