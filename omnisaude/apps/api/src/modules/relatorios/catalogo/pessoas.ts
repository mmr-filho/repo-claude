import type { FonteSql } from './tipos';

/** Fonte pessoas: o cadastro da rede (bi.rel_pessoas, sem os unificados). Escopo sempre da rede, como a tela de Pessoas. */
export const PESSOAS_SQL: FonteSql = {
  chave: 'pessoas',
  de: 'bi.rel_pessoas r',
  relacoes: ['bi.rel_pessoas'],
  id: ['id'],
  campos: {
    codigo: { valor: 'codigo' },
    nome: { valor: 'nome', chave: ['nome_chave', 'nome_social_chave'], ordem: ['nome_social_chave', 'nome_chave'] },
    nome_civil: { valor: 'nome_civil', chave: ['nome_chave'] },
    nome_social: { valor: 'nome_social', chave: ['nome_social_chave'] },
    cpf: { valor: 'cpf' },
    cns: { valor: 'cns' },
    data_nascimento: { valor: 'data_nascimento', data: 'civil' },
    idade: { derivado: { tipo: 'idade', nascimento: 'data_nascimento', referencia: null } },
    faixa_etaria: { derivado: { tipo: 'faixa_etaria', nascimento: 'data_nascimento', referencia: null } },
    sexo: { valor: 'sexo' },
    raca_cor: { valor: 'raca_cor' },
    nome_mae: { valor: 'nome_mae', chave: ['nome_mae_chave'] },
    telefone: { valor: 'telefone' },
    telefone_fixo: { valor: 'telefone_fixo' },
    telefone_recado: { valor: 'telefone_recado' },
    municipio: { valor: 'municipio', chave: ['municipio_chave'] },
    uf: { valor: 'uf' },
    municipio_ibge: { valor: 'municipio_ibge' },
    bairro: { valor: 'bairro', chave: ['bairro_chave'] },
    situacao_cadastro: { valor: 'situacao_cadastro' },
    falecido: { valor: 'falecido' },
    // O óbito é gravado à 00:00 UTC: a view entrega a data civil, sem fuso.
    data_obito: { valor: 'data_obito', data: 'civil' },
    bolsa_familia: { valor: 'bolsa_familia' },
    sistema_origem: { valor: 'sistema_origem' },
    cadastrado_em: { valor: 'cadastrado_em', data: 'instante' },
    atualizado_em: { valor: 'atualizado_em', data: 'instante' },
  },
};
