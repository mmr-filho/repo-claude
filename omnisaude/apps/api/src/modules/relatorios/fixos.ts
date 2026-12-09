import { Injectable } from '@nestjs/common';
import { localDateString } from '@omnisaude/shared';
import { RELATORIOS_FIXOS, validarDefinicaoFixa, type DefinicaoRelatorioFixo } from '@omnisaude/shared/relatorios';

/**
 * Registro dos relatórios fixos (docs/RELATORIOS.md, "Relatórios fixos"): começa com `RELATORIOS_FIXOS` (vazio nesta
 * etapa; os AG entram na entrega 4, depois de confirmados com a UNIRG). `registrar` acrescenta uma definição conferida
 * por `validarDefinicaoFixa`: é por ele que os testes montam os relatórios de teste (com dados sintéticos).
 */
@Injectable()
export class RegistroRelatoriosFixos {
  private readonly definicoes = new Map<string, DefinicaoRelatorioFixo>(RELATORIOS_FIXOS.map((d) => [d.id, d]));

  listar(): DefinicaoRelatorioFixo[] {
    return [...this.definicoes.values()];
  }

  buscar(id: string): DefinicaoRelatorioFixo | undefined {
    return this.definicoes.get(id);
  }

  /** Acrescenta (ou troca) uma definição; a que não passa por `validarDefinicaoFixa` é recusada. */
  registrar(def: DefinicaoRelatorioFixo, hoje = localDateString(new Date())) {
    const erros = validarDefinicaoFixa(def, hoje);
    if (erros.length) throw new Error(`Definição ${def.id} inválida: ${erros.map((e) => `${e.caminho}: ${e.mensagem}`).join('; ')}`);
    this.definicoes.set(def.id, def);
  }

  /** Tira uma definição registrada (os testes). */
  remover(id: string) {
    this.definicoes.delete(id);
  }
}
