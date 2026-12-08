import { describe, expect, it } from 'vitest';
import {
  chaveDeCategoria,
  COLUNAS_PESSOAS,
  colunasDaEntidade,
  ENTIDADES_DISPONIVEIS,
  ENTIDADES_MIGRACAO,
  errosDoMapeamento,
  EXEMPLO_DOCUMENTOS,
  faixaEtaria,
  idadeEm,
  isEntidadeMigracao,
  isValidCns,
  isValidCpf,
  MOTIVOS_AVISO,
  MOTIVOS_RECUSA,
  normalizarCabecalho,
  PREFIXO_EXEMPLO,
  ROLE_PERMISSIONS,
} from '../src';

/*
 * Fase 1, entrega 1 (migração do legado): o registro das entidades, o modelo de pessoas (colunas, sinônimos e a linha
 * de exemplo sintética), as regras do mapeamento e as faixas da conferência.
 */

describe('entidades da migração', () => {
  it('pessoas nesta entrega; agendas, agendamentos, atendimentos e encaminhamentos registrados para as próximas', () => {
    expect(ENTIDADES_DISPONIVEIS).toEqual(['PESSOAS']);
    expect(Object.entries(ENTIDADES_MIGRACAO).map(([k, v]) => [k, v.entrega])).toEqual([
      ['PESSOAS', 1],
      ['AGENDAS', 2],
      ['AGENDAMENTOS', 2],
      ['ATENDIMENTOS', 3],
      ['ENCAMINHAMENTOS', 3],
    ]);
    expect(isEntidadeMigracao('PESSOAS')).toBe(true);
    expect(isEntidadeMigracao('toString')).toBe(false);
    expect(colunasDaEntidade('AGENDAS')).toEqual([]);
  });

  it('só a gestão tem a permissão de importar', () => {
    const com = Object.entries(ROLE_PERMISSIONS)
      .filter(([, p]) => p.includes('migracao.importar'))
      .map(([r]) => r);
    expect(com).toEqual(['GESTOR']);
  });
});

describe('modelo de pessoas', () => {
  it('campos únicos; cada cabeçalho reconhecido leva a um campo só (sem sinônimo repetido)', () => {
    const campos = COLUNAS_PESSOAS.map((c) => c.campo);
    expect(new Set(campos).size).toBe(campos.length);
    const dono = new Map<string, string>();
    for (const c of COLUNAS_PESSOAS)
      for (const s of [c.campo, ...c.sinonimos].map(normalizarCabecalho)) {
        expect(dono.get(s) ?? c.campo, `"${s}" em ${dono.get(s)} e ${c.campo}`).toBe(c.campo);
        dono.set(s, c.campo);
      }
    expect(COLUNAS_PESSOAS.filter((c) => c.obrigatoria).map((c) => c.campo)).toEqual(['codigo_legado', 'nome', 'data_nascimento', 'sexo']);
  });

  it('linha de exemplo sintética: código marcado, CPF e CNS com dígitos certos, explicação e formato em todas as colunas', () => {
    expect(COLUNAS_PESSOAS[0]!.exemplo.startsWith(PREFIXO_EXEMPLO)).toBe(true);
    expect(isValidCpf(EXEMPLO_DOCUMENTOS.cpf)).toBe(true);
    expect(isValidCns(EXEMPLO_DOCUMENTOS.cns)).toBe(true);
    for (const c of COLUNAS_PESSOAS) {
      expect(c.descricao.length, c.campo).toBeGreaterThan(10);
      expect(c.formato.length, c.campo).toBeGreaterThan(2);
      // O CSV do modelo usa ponto e vírgula: a explicação não pode ter um.
      expect(`${c.rotulo}${c.descricao}${c.formato}${c.exemplo}`, c.campo).not.toContain(';');
    }
    expect(Object.keys(MOTIVOS_RECUSA)).toContain('LINHA_EXEMPLO');
    expect(Object.keys(MOTIVOS_AVISO)).toContain('TELEFONE_INVALIDO');
  });
});

describe('mapeamento', () => {
  it('cabeçalho comparado sem acento, caixa e pontuação', () => {
    expect(normalizarCabecalho('  Nº do Cartão SUS ')).toBe('no_do_cartao_sus');
    expect(normalizarCabecalho('Data de Nascimento')).toBe('data_de_nascimento');
    expect(normalizarCabecalho('E-mail')).toBe('e_mail');
  });

  it('obrigatório sem coluna, coluna repetida e coluna fora do arquivo', () => {
    const base = { codigo_legado: 0, nome: 1, data_nascimento: 2, sexo: 3 };
    expect(errosDoMapeamento(COLUNAS_PESSOAS, base, 4)).toEqual({});
    expect(Object.keys(errosDoMapeamento(COLUNAS_PESSOAS, { ...base, sexo: null }, 4))).toEqual(['sexo']);
    expect(errosDoMapeamento(COLUNAS_PESSOAS, { ...base, nome_mae: 1 }, 4)).toEqual({ nome_mae: 'A mesma coluna já está em "Nome civil"' });
    expect(errosDoMapeamento(COLUNAS_PESSOAS, { ...base, cpf: 9 }, 4)).toEqual({ cpf: 'Coluna fora do arquivo' });
  });
});

describe('conferência', () => {
  it('idade completa e faixa etária na data de referência', () => {
    expect(idadeEm('2000-12-08', '2026-12-08')).toBe(26);
    expect(idadeEm('2000-12-09', '2026-12-08')).toBe(25);
    expect(faixaEtaria('2026-06-01', '2026-12-08')).toBe('00');
    expect(faixaEtaria('2022-12-08', '2026-12-08')).toBe('01-04');
    expect(faixaEtaria('1946-12-08', '2026-12-08')).toBe('80+');
    expect(faixaEtaria(null, '2026-12-08')).toBe('SEM_DATA');
    expect(faixaEtaria('2027-01-01', '2026-12-08')).toBe('SEM_DATA');
  });

  it('categoria de texto livre: sem acento, com os números; vazio é "não informado"', () => {
    expect(chaveDeCategoria('  São José ')).toBe('SAO JOSE');
    expect(chaveDeCategoria('Setor 1')).not.toBe(chaveDeCategoria('Setor 2'));
    expect(chaveDeCategoria('')).toBe('NAO_INFORMADO');
    expect(chaveDeCategoria(null)).toBe('NAO_INFORMADO');
  });
});
