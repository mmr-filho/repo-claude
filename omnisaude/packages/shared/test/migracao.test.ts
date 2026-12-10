import { describe, expect, it } from 'vitest';
import {
  chaveDeCategoria,
  chaveDoValor,
  COLUNAS_AGENDAMENTOS,
  COLUNAS_AGENDAS,
  COLUNAS_ATENDIMENTOS,
  COLUNAS_COTAS_DIA,
  COLUNAS_ENCAMINHAMENTOS,
  COLUNAS_PESSOAS,
  colunasDaEntidade,
  dependenciaDaEntidade,
  ENTIDADES_DISPONIVEIS,
  ENTIDADES_MIGRACAO,
  errosDoMapeamento,
  EXEMPLO_DOCUMENTOS,
  faixaEtaria,
  gruposDaEntidade,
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
 * Fase 1, entregas 1 a 3 (migração do legado): o registro das entidades e a ordem delas, os modelos de pessoas, das
 * agendas, das cotas do dia, dos agendamentos, dos atendimentos e dos encaminhamentos (colunas, sinônimos e a linha de
 * exemplo sintética), as regras do mapeamento e do de-para e as faixas da conferência.
 */

describe('entidades da migração', () => {
  it('todas disponíveis: pessoas (entrega 1), agendas, cotas do dia e agendamentos (entrega 2), atendimentos e encaminhamentos (entrega 3)', () => {
    expect(ENTIDADES_DISPONIVEIS).toEqual(['PESSOAS', 'AGENDAS', 'COTAS_DIA', 'AGENDAMENTOS', 'ATENDIMENTOS', 'ENCAMINHAMENTOS']);
    expect(Object.entries(ENTIDADES_MIGRACAO).map(([k, v]) => [k, v.entrega])).toEqual([
      ['PESSOAS', 1],
      ['AGENDAS', 2],
      ['COTAS_DIA', 2],
      ['AGENDAMENTOS', 2],
      ['ATENDIMENTOS', 3],
      ['ENCAMINHAMENTOS', 3],
    ]);
    expect(isEntidadeMigracao('PESSOAS')).toBe(true);
    expect(isEntidadeMigracao('COTAS_DIA')).toBe(true);
    expect(isEntidadeMigracao('toString')).toBe(false);
    expect(colunasDaEntidade('AGENDAS')).toBe(COLUNAS_AGENDAS);
    expect(colunasDaEntidade('ATENDIMENTOS')).toBe(COLUNAS_ATENDIMENTOS);
    expect(colunasDaEntidade('ENCAMINHAMENTOS')).toBe(COLUNAS_ENCAMINHAMENTOS);
  });

  it('a ordem: pessoas, agendas, as cotas do dia (opcional), agendamentos, atendimentos e encaminhamentos, cada uma depois da anterior', () => {
    expect(dependenciaDaEntidade('PESSOAS')).toBeNull();
    expect(dependenciaDaEntidade('AGENDAS')).toBe('PESSOAS');
    expect(dependenciaDaEntidade('COTAS_DIA')).toBe('AGENDAS');
    // Os agendamentos não exigem as cotas do dia (o legado pode não exportar o AG04).
    expect(dependenciaDaEntidade('AGENDAMENTOS')).toBe('AGENDAS');
    // O atendimento liga o agendamento importado; o encaminhamento, o atendimento importado.
    expect(dependenciaDaEntidade('ATENDIMENTOS')).toBe('AGENDAMENTOS');
    expect(dependenciaDaEntidade('ENCAMINHAMENTOS')).toBe('ATENDIMENTOS');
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

describe('modelos da agenda', () => {
  const modelos = { AGENDAS: COLUNAS_AGENDAS, COTAS_DIA: COLUNAS_COTAS_DIA, AGENDAMENTOS: COLUNAS_AGENDAMENTOS };

  it('campos únicos e sinônimos sem dono repetido em cada modelo; as obrigatórias', () => {
    for (const [nome, colunas] of Object.entries(modelos)) {
      const campos = colunas.map((c) => c.campo);
      expect(new Set(campos).size, nome).toBe(campos.length);
      const dono = new Map<string, string>();
      for (const c of colunas)
        for (const s of [c.campo, ...c.sinonimos].map(normalizarCabecalho)) {
          expect(dono.get(s) ?? c.campo, `${nome}: "${s}" em ${dono.get(s)} e ${c.campo}`).toBe(c.campo);
          dono.set(s, c.campo);
        }
    }
    expect(COLUNAS_AGENDAS.filter((c) => c.obrigatoria).map((c) => c.campo)).toEqual(['codigo_agenda', 'unidade', 'cpf_profissional', 'cbo', 'vigencia_de', 'dia_semana', 'inicio', 'fim']);
    expect(COLUNAS_COTAS_DIA.filter((c) => c.obrigatoria).map((c) => c.campo)).toEqual(['codigo_agenda', 'data', 'cotas']);
    expect(COLUNAS_AGENDAMENTOS.filter((c) => c.obrigatoria).map((c) => c.campo)).toEqual(['codigo_agendamento', 'codigo_agenda', 'codigo_paciente', 'data', 'hora_inicio', 'situacao']);
    // Os grupos do modelo, na ordem em que aparecem (as telas agrupam por eles).
    expect(gruposDaEntidade(COLUNAS_AGENDAS)).toEqual(['Agenda', 'Vigência e turno', 'Cotas e reservas']);
    expect(gruposDaEntidade(COLUNAS_AGENDAMENTOS)).toEqual(['Agendamento', 'Solicitante e digitação', 'Cancelamento e remarcação']);
  });

  it('linha de exemplo sintética: os códigos marcados, explicação e formato em todas as colunas, sem ponto e vírgula', () => {
    expect(COLUNAS_AGENDAS[0]!.exemplo.startsWith(PREFIXO_EXEMPLO)).toBe(true);
    expect(COLUNAS_COTAS_DIA[0]!.exemplo.startsWith(PREFIXO_EXEMPLO)).toBe(true);
    expect(COLUNAS_AGENDAMENTOS[0]!.exemplo.startsWith(PREFIXO_EXEMPLO)).toBe(true);
    expect(isValidCpf(COLUNAS_AGENDAS.find((c) => c.campo === 'cpf_profissional')!.exemplo)).toBe(true);
    for (const c of [...COLUNAS_AGENDAS, ...COLUNAS_COTAS_DIA, ...COLUNAS_AGENDAMENTOS]) {
      expect(c.descricao.length, c.campo).toBeGreaterThan(10);
      expect(c.formato.length, c.campo).toBeGreaterThan(2);
      expect(`${c.rotulo}${c.descricao}${c.formato}${c.exemplo}`, c.campo).not.toContain(';');
    }
    for (const m of ['VALOR_SEM_DE_PARA', 'AGENDA_NAO_IMPORTADA', 'PESSOA_NAO_IMPORTADA', 'COTAS_DE_DIA_FUTURO']) expect(Object.keys(MOTIVOS_RECUSA)).toContain(m);
    for (const m of ['FORA_DA_GRADE', 'ACIMA_DAS_VAGAS', 'COTA_ESGOTADA', 'UNIDADE_SOLICITANTE_CRIADA']) expect(Object.keys(MOTIVOS_AVISO)).toContain(m);
  });

  it('a chave do valor do de-para: sem acento, maiúsculas e espaços simples', () => {
    expect(chaveDoValor('  Não  compareceu ')).toBe('NAO COMPARECEU');
    expect(chaveDoValor('Segunda-feira')).toBe('SEGUNDA-FEIRA');
    expect(chaveDoValor('')).toBe('');
  });
});

describe('modelos do atendimento', () => {
  const modelos = { ATENDIMENTOS: COLUNAS_ATENDIMENTOS, ENCAMINHAMENTOS: COLUNAS_ENCAMINHAMENTOS };

  it('campos únicos e sinônimos sem dono repetido em cada modelo; as obrigatórias e os grupos', () => {
    for (const [nome, colunas] of Object.entries(modelos)) {
      const campos = colunas.map((c) => c.campo);
      expect(new Set(campos).size, nome).toBe(campos.length);
      const dono = new Map<string, string>();
      for (const c of colunas)
        for (const s of [c.campo, ...c.sinonimos].map(normalizarCabecalho)) {
          expect(dono.get(s) ?? c.campo, `${nome}: "${s}" em ${dono.get(s)} e ${c.campo}`).toBe(c.campo);
          dono.set(s, c.campo);
        }
    }
    expect(COLUNAS_ATENDIMENTOS.filter((c) => c.obrigatoria).map((c) => c.campo)).toEqual(['codigo_atendimento', 'codigo_paciente', 'inicio', 'situacao', 'unidade', 'cpf_profissional']);
    expect(COLUNAS_ENCAMINHAMENTOS.filter((c) => c.obrigatoria).map((c) => c.campo)).toEqual(['codigo_encaminhamento', 'data', 'codigo_paciente', 'destino', 'unidade']);
    expect(gruposDaEntidade(COLUNAS_ATENDIMENTOS)).toEqual(['Atendimento', 'Profissional e unidade']);
    expect(gruposDaEntidade(COLUNAS_ENCAMINHAMENTOS)).toEqual(['Encaminhamento', 'Profissional e unidade', 'Acompanhamento']);
    // O cabeçalho do AG09 ("Código do Atendimento") e o do agendamento importado chegam sozinhos aos campos.
    expect(COLUNAS_ATENDIMENTOS.find((c) => c.sinonimos.includes('codigo_do_atendimento'))!.campo).toBe('codigo_atendimento');
    expect(COLUNAS_ATENDIMENTOS.find((c) => c.sinonimos.includes('codigo_do_agendamento'))!.campo).toBe('codigo_agendamento');
  });

  it('linha de exemplo sintética: os códigos marcados, CPF com dígitos certos, explicação e formato em todas as colunas, sem ponto e vírgula', () => {
    for (const colunas of Object.values(modelos)) {
      expect(colunas[0]!.exemplo.startsWith(PREFIXO_EXEMPLO)).toBe(true);
      for (const c of colunas) {
        expect(c.descricao.length, c.campo).toBeGreaterThan(10);
        expect(c.formato.length, c.campo).toBeGreaterThan(2);
        expect(`${c.rotulo}${c.descricao}${c.formato}${c.exemplo}`, c.campo).not.toContain(';');
      }
    }
    expect(isValidCpf(COLUNAS_ATENDIMENTOS.find((c) => c.campo === 'cpf_profissional')!.exemplo)).toBe(true);
    expect(isValidCpf(COLUNAS_ENCAMINHAMENTOS.find((c) => c.campo === 'cpf_solicitante')!.exemplo)).toBe(true);
    // O atendimento e o encaminhamento do exemplo apontam para a pessoa, o agendamento e o atendimento do exemplo.
    expect(COLUNAS_ATENDIMENTOS.find((c) => c.campo === 'codigo_agendamento')!.exemplo.startsWith(PREFIXO_EXEMPLO)).toBe(true);
    expect(COLUNAS_ENCAMINHAMENTOS.find((c) => c.campo === 'codigo_atendimento')!.exemplo.startsWith(PREFIXO_EXEMPLO)).toBe(true);
    for (const m of ['ATENDIMENTO_NAO_IMPORTADO', 'AGENDAMENTO_NAO_IMPORTADO', 'AGENDAMENTO_DE_OUTRA_PESSOA', 'REGISTRO_DE_OUTRA_PESSOA', 'DATA_FUTURA']) expect(Object.keys(MOTIVOS_RECUSA)).toContain(m);
    for (const m of ['AGENDAMENTO_COM_OUTRO_ATENDIMENTO', 'AGENDAMENTO_EM_OUTRA_SITUACAO', 'HORA_DESCONHECIDA', 'CID_INVALIDO', 'SOLICITANTE_NAO_ENCONTRADO', 'MUDOU_NO_OMNISAUDE'])
      expect(Object.keys(MOTIVOS_AVISO)).toContain(m);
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
