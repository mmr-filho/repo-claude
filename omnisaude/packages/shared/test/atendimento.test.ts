import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CANAIS_AGENDAMENTO, CANAIS_DA_EQUIPE, DIAS_PARA_DESFAZER_FALTA, EVENTOS_AGENDAMENTO, EVENTOS_COM_MOTIVO } from '../src/agenda';
import { AUDITORIA_ATENDIMENTO, codigoDoCancelamento, ERROS_ATENDIMENTO, ROTAS_ALTERADAS, ROTAS_ATENDIMENTO, ROTAS_DA_SESSAO_DO_ACADEMICO } from '../src/atendimento-api';
import {
  ACOES_ACOMPANHAMENTO,
  acoesDoAtendimento,
  acoesDoEncaminhamento,
  acoesDoFechamento,
  atendimentoRealizado,
  chaveDeBusca,
  chegadaPermitida,
  chegadaTardiaPermitida,
  codigoDoDestino,
  competenciaDoLancamento,
  conferirEncerramento,
  conferirLoteDeChegadas,
  consultaAutomatica,
  consultaDaSigtap,
  consultaDoCid,
  decidirChegada,
  desfechoPermitido,
  diaDaEmissao,
  DIAS_DATA_PASSADA,
  EVENTOS_ENCAMINHAMENTO,
  FILTROS_DO_DIA,
  formatarCid,
  instrumentoDoProcedimento,
  LIMITE_CHEGADAS_POR_LOTE,
  linhasDaAssinatura,
  normalizarCid,
  ORIGENS_PRODUCAO,
  passaNoFiltroDoDia,
  PAPEIS_CLINICOS,
  podeEmitirAtestado,
  podeImprimir,
  podeInformarCidPrincipal,
  podeValidarRegistro,
  preceptorElegivel,
  preceptorSugerido,
  procedimentosParaProducao,
  profissaoDoCbo,
  protocoloEncaminhamento,
  protocoloEncaminhamentoValido,
  proximaCompetencia,
  receitaDoItem,
  recusaDoCancelamento,
  REGRAS_PRE_GLOSA,
  REGRAS_QUE_BLOQUEIAM,
  separarReceitas,
  situacaoAntesDaChegada,
  situacaoDepoisDoAcompanhamento,
  situacaoDoRegistro,
  situacaoExibidaDoAtendimento,
  situacaoExibidaDoEncaminhamento,
  situacaoNoDia,
  SITUACOES_ABERTAS,
  SITUACOES_ATENDIMENTO,
  SITUACOES_DA_VIA,
  SITUACOES_ENCAMINHAMENTO,
  SITUACOES_NO_DIA,
  tipoDoAtendimentoDaAgenda,
  validarAcompanhamento,
  validarComentarioDevolucao,
  validarDataPassada,
  validarDestino,
  validarEncaminhamento,
  validarFechamento,
  validarMotivo,
  validarProcedimentos,
  VIAS_DA_RECEITA,
  visivelAoAcademico,
  type AtendimentoAbertoDaPessoa,
  type AtendimentoParaAcoes,
  type AtorDoAtendimento,
  type EntradaDestino,
  type RegistroDoAtendimento,
  type SituacaoNoDia,
} from '../src/atendimento';
import { competencia, localDateString } from '../src/dates';
import { moduloDoMenu } from '../src/modulos';
import { PERMISSIONS, ROLE_PERMISSIONS, ROLES, roleHasPermission, type Role } from '../src/roles';

const HOJE = '2026-12-10';
const MEDICO = 'u-medico';
const ENFERMEIRA = 'u-enfermeira';
const ACADEMICO = 'u-academico';
const RECEPCAO = 'u-recepcao';

const ator = (usuarioId: string, papel: Role, preceptor = false): AtorDoAtendimento => ({ usuarioId, papel, permissoes: ROLE_PERMISSIONS[papel], preceptor });

const soap = (r: Partial<RegistroDoAtendimento> = {}): RegistroDoAtendimento => ({ tipo: 'SOAP', status: 'RASCUNHO', autorId: MEDICO, ...r });

const atendimento = (a: Partial<AtendimentoParaAcoes> = {}): AtendimentoParaAcoes => ({
  situacao: 'EM_ATENDIMENTO',
  tipo: 'AMBULATORIAL',
  responsavelId: MEDICO,
  academicoId: null,
  criadoPor: RECEPCAO,
  agendamento: { id: 'ag-1', data: HOJE },
  registros: [],
  temPrescricao: false,
  temExameColetado: false,
  temEncaminhamentoAtivo: false,
  temInternacao: false,
  temProducaoExportada: false,
  temProducaoIndividual: false,
  regulacaoRealizada: false,
  ...a,
});

describe('registro do acadêmico e realizado', () => {
  it('segue o registro do rascunho ao envio, à devolução, ao reenvio e à validação', () => {
    expect(situacaoDoRegistro({ status: 'RASCUNHO' })).toBe('RASCUNHO');
    expect(situacaoDoRegistro({ status: 'RASCUNHO', enviadoEm: '2026-12-10T12:00:00Z' })).toBe('AGUARDANDO_PRECEPTOR');
    expect(situacaoDoRegistro({ status: 'RASCUNHO', enviadoEm: '2026-12-10T12:00:00Z', devolvidoEm: '2026-12-10T13:00:00Z' })).toBe('DEVOLVIDO');
    expect(situacaoDoRegistro({ status: 'RASCUNHO', enviadoEm: '2026-12-10T14:00:00Z', devolvidoEm: '2026-12-10T13:00:00Z' })).toBe('AGUARDANDO_PRECEPTOR');
    expect(situacaoDoRegistro({ status: 'ASSINADO' })).toBe('ASSINADO');
    expect(situacaoDoRegistro({ status: 'ASSINADO', enviadoEm: '2026-12-10T14:00:00Z', validadoPor: MEDICO })).toBe('VALIDADO');
  });

  it('é realizado o encerrado com registro assinado e nada com o preceptor; o atestado sozinho não conta', () => {
    const assinado = soap({ status: 'ASSINADO' });
    expect(atendimentoRealizado({ situacao: 'ENCERRADO', registros: [assinado] })).toBe(true);
    expect(atendimentoRealizado({ situacao: 'EM_ATENDIMENTO', registros: [assinado] })).toBe(false);
    expect(atendimentoRealizado({ situacao: 'EVADIU', registros: [assinado] })).toBe(false);
    expect(atendimentoRealizado({ situacao: 'ENCERRADO', registros: [{ tipo: 'ATESTADO', status: 'ASSINADO' }] })).toBe(false);
    const doAcademico = soap({ autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z' });
    expect(atendimentoRealizado({ situacao: 'ENCERRADO', registros: [assinado, doAcademico] })).toBe(false);
    const devolvido = soap({ autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z', devolvidoEm: '2026-12-10T13:00:00Z' });
    expect(atendimentoRealizado({ situacao: 'ENCERRADO', registros: [assinado, devolvido] })).toBe(false);
    // O rascunho que ninguém enviou (deixado antes da 0038, na internação ou na alta) não tira o realizado.
    expect(atendimentoRealizado({ situacao: 'ENCERRADO', registros: [assinado, soap({ tipo: 'EVOLUCAO' })] })).toBe(true);
    expect(atendimentoRealizado({ situacao: 'ENCERRADO', registros: [soap({ tipo: 'EVOLUCAO' })] })).toBe(false);
    expect(situacaoExibidaDoAtendimento({ situacao: 'ENCERRADO', registros: [assinado] })).toBe('REALIZADO');
    expect(situacaoExibidaDoAtendimento({ situacao: 'ENCERRADO', registros: [doAcademico] })).toBe('AGUARDANDO_PRECEPTOR');
    expect(situacaoExibidaDoAtendimento({ situacao: 'ENCERRADO', registros: [] })).toBe('ENCERRADO_SEM_REGISTRO');
    expect(situacaoExibidaDoAtendimento({ situacao: 'EVADIU', registros: [] })).toBe('EVADIU');
    expect(situacaoExibidaDoAtendimento({ situacao: 'TRIADO', registros: [] })).toBe('TRIADO');
    expect(SITUACOES_ABERTAS).toEqual(['ABERTO', 'TRIADO', 'EM_ATENDIMENTO']);
    expect(Object.keys(SITUACOES_ATENDIMENTO)).toEqual(['ABERTO', 'TRIADO', 'EM_ATENDIMENTO', 'ENCERRADO', 'CANCELADO', 'EVADIU']);
  });

  it('encerra sem rascunho e com registro assinado ou enviado ao preceptor; a evasão dispensa o registro', () => {
    expect(conferirEncerramento({ registros: [soap()], desfecho: 'ALTA' })).toMatchObject({ ok: false, recusa: 'RASCUNHOS_PENDENTES' });
    expect(conferirEncerramento({ registros: [], desfecho: 'ALTA' })).toMatchObject({ ok: false, recusa: 'SEM_REGISTRO' });
    expect(conferirEncerramento({ registros: [{ tipo: 'ATESTADO', status: 'ASSINADO' }], desfecho: 'ALTA' })).toMatchObject({ ok: false, recusa: 'SEM_REGISTRO' });
    expect(conferirEncerramento({ registros: [], desfecho: 'EVASAO' })).toEqual({ ok: true, realizado: false });
    expect(conferirEncerramento({ registros: [soap({ status: 'ASSINADO' })], desfecho: 'ALTA' })).toEqual({ ok: true, realizado: true });
    const enviado = soap({ autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z' });
    expect(conferirEncerramento({ registros: [enviado], desfecho: 'ALTA' })).toEqual({ ok: true, realizado: false });
    const devolvido = soap({ autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z', devolvidoEm: '2026-12-10T13:00:00Z' });
    expect(conferirEncerramento({ registros: [devolvido], desfecho: 'ALTA' })).toEqual({ ok: true, realizado: false });
  });
});

describe('cancelamento e chegada desfeita', () => {
  it('cancela só o que não aconteceu, até o prazo da chegada', () => {
    expect(recusaDoCancelamento(atendimento(), HOJE, MEDICO)).toBeNull();
    expect(recusaDoCancelamento(atendimento({ situacao: 'ENCERRADO' }), HOJE, MEDICO)).toBe('NAO_ABERTO');
    expect(recusaDoCancelamento(atendimento({ situacao: 'EVADIU' }), HOJE, MEDICO)).toBe('NAO_ABERTO');
    expect(recusaDoCancelamento(atendimento({ registros: [soap({ status: 'ASSINADO' })] }), HOJE, MEDICO)).toBe('REGISTRO_ASSINADO');
    expect(recusaDoCancelamento(atendimento({ registros: [{ tipo: 'ATESTADO', status: 'ASSINADO' }] }), HOJE, MEDICO)).toBe('REGISTRO_ASSINADO');
    expect(recusaDoCancelamento(atendimento({ registros: [soap({ autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z' })] }), HOJE, MEDICO)).toBe('REGISTRO_ASSINADO');
    // O rascunho nunca enviado de quem cancela é descartado junto; o de outro profissional impede (a recepção que fecha o
    // dia não apaga a evolução que o médico esqueceu).
    expect(recusaDoCancelamento(atendimento({ registros: [soap()] }), HOJE, MEDICO)).toBeNull();
    expect(recusaDoCancelamento(atendimento({ registros: [soap()] }), HOJE, RECEPCAO)).toBe('RASCUNHO_DE_OUTRO');
    expect(recusaDoCancelamento(atendimento({ registros: [soap({ autorId: undefined })] }), HOJE, RECEPCAO)).toBe('RASCUNHO_DE_OUTRO');
    // A regulação que já deu o agendamento como realizado não deixa desfazer a chegada (a RNDS já foi avisada).
    expect(recusaDoCancelamento(atendimento({ regulacaoRealizada: true }), HOJE, MEDICO)).toBe('REGULACAO_REALIZADA');
    expect(recusaDoCancelamento(atendimento({ regulacaoRealizada: true, agendamento: null }), HOJE, MEDICO)).toBeNull();
    expect(recusaDoCancelamento(atendimento({ temPrescricao: true }), HOJE, MEDICO)).toBe('PRESCRICAO');
    expect(recusaDoCancelamento(atendimento({ temExameColetado: true }), HOJE, MEDICO)).toBe('EXAME_COLETADO');
    expect(recusaDoCancelamento(atendimento({ temEncaminhamentoAtivo: true }), HOJE, MEDICO)).toBe('ENCAMINHAMENTO');
    expect(recusaDoCancelamento(atendimento({ temInternacao: true }), HOJE, MEDICO)).toBe('INTERNACAO');
    expect(recusaDoCancelamento(atendimento({ temProducaoExportada: true }), HOJE, MEDICO)).toBe('PRODUCAO_EXPORTADA');
    expect(recusaDoCancelamento(atendimento({ temProducaoIndividual: true }), HOJE, MEDICO)).toBe('PRODUCAO_INDIVIDUAL');
    expect(recusaDoCancelamento(atendimento({ agendamento: { id: 'a', data: '2026-12-03' } }), HOJE, MEDICO)).toBeNull();
    expect(recusaDoCancelamento(atendimento({ agendamento: { id: 'a', data: '2026-12-02' } }), HOJE, MEDICO)).toBe('PRAZO');
    // Sem agendamento, não há prazo (o avulso aberto há dias pode ser cancelado).
    expect(recusaDoCancelamento(atendimento({ agendamento: null }), HOJE, MEDICO)).toBeNull();
  });

  it('devolve o agendamento à situação de antes da chegada', () => {
    expect(situacaoAntesDaChegada(null)).toBe('AGENDADO');
    expect(situacaoAntesDaChegada('2026-12-09T10:00:00Z')).toBe('CONFIRMADO');
  });
});

describe('quem faz o quê no atendimento', () => {
  it('dá ao médico o atendimento inteiro, e o cancelamento só no que abriu ou de que é o responsável', () => {
    const aguardando = atendimento({ situacao: 'ABERTO', responsavelId: null });
    const acoes = acoesDoAtendimento(aguardando, ator(MEDICO, 'MEDICO'), HOJE);
    expect(acoes).toMatchObject({ assumir: true, assumirComoAcademico: false, registrar: true, prescrever: true, solicitarExame: true, encaminhar: true, atestado: true });
    expect(acoes.cancelar).toBe(false);
    const meu = acoesDoAtendimento(atendimento({ registros: [soap({ status: 'ASSINADO' })] }), ator(MEDICO, 'MEDICO'), HOJE);
    expect(meu).toMatchObject({ encerrar: true, evasao: true, cancelar: false, desfazerChegada: false });
    expect(meu.motivos.cancelar).toBe('Há registro clínico assinado ou enviado ao preceptor: o atendimento aconteceu (encerre-o)');
    expect(acoesDoAtendimento(atendimento(), ator(MEDICO, 'MEDICO'), HOJE)).toMatchObject({
      encerrar: false,
      cancelar: true,
      desfazerChegada: true,
      motivos: { encerrar: 'Não há registro clínico assinado nem enviado ao preceptor neste atendimento' },
    });
    const deOutro = acoesDoAtendimento(atendimento({ responsavelId: 'u-outro' }), ator(MEDICO, 'MEDICO'), HOJE);
    expect(deOutro.cancelar).toBe(false);
    // O atendimento que um acadêmico conduz não se assume: o preceptor muda pela troca.
    expect(acoesDoAtendimento({ ...aguardando, academicoId: ACADEMICO }, ator(MEDICO, 'MEDICO'), HOJE).assumir).toBe(false);
  });

  it('dá à enfermagem o encerramento só do que é dela, o pedido de exame e o encaminhamento, sem atestado nem receita', () => {
    const dela = atendimento({ responsavelId: ENFERMEIRA, registros: [soap({ autorId: ENFERMEIRA, status: 'ASSINADO' })] });
    expect(acoesDoAtendimento(dela, ator(ENFERMEIRA, 'ENFERMAGEM'), HOJE)).toMatchObject({ encerrar: true, solicitarExame: true, encaminhar: true, atestado: false, prescrever: false, comprovante: true });
    const doMedico = atendimento({ registros: [soap({ status: 'ASSINADO' })] });
    expect(acoesDoAtendimento(doMedico, ator(ENFERMEIRA, 'ENFERMAGEM'), HOJE).encerrar).toBe(false);
    expect(roleHasPermission('ENFERMAGEM', 'prontuario.encerrar')).toBe(false);
    expect(roleHasPermission('ENFERMAGEM', 'prontuario.encerrar_proprio')).toBe(true);
    expect(podeEmitirAtestado('ENFERMAGEM')).toBe(false);
    // Como na consulta de enfermagem: alta, encaminhamento e evasão; internação, transferência e óbito são do médico.
    const enfermeira = ator(ENFERMEIRA, 'ENFERMAGEM');
    expect((['ALTA', 'ENCAMINHAMENTO', 'EVASAO', 'INTERNACAO', 'TRANSFERENCIA', 'OBITO'] as const).map((d) => desfechoPermitido(enfermeira, d))).toEqual([true, true, true, false, false, false]);
    expect(desfechoPermitido(ator('u-multi', 'MULTIPROFISSIONAL'), 'TRANSFERENCIA')).toBe(true);
  });

  it('deixa o acadêmico só no atendimento que conduz: registra, envia ao preceptor e encerra, sem prescrever nem documentos', () => {
    const aguardando = atendimento({ situacao: 'TRIADO', responsavelId: null });
    expect(acoesDoAtendimento(aguardando, ator(ACADEMICO, 'ACADEMICO'), HOJE)).toMatchObject({ assumir: false, assumirComoAcademico: true, registrar: false });
    const deOutroAcademico = atendimento({ situacao: 'TRIADO', academicoId: 'u-outro-academico' });
    expect(acoesDoAtendimento(deOutroAcademico, ator(ACADEMICO, 'ACADEMICO'), HOJE).assumirComoAcademico).toBe(false);
    const conduz = atendimento({ academicoId: ACADEMICO, registros: [soap({ autorId: ACADEMICO })] });
    expect(acoesDoAtendimento(conduz, ator(ACADEMICO, 'ACADEMICO'), HOJE)).toMatchObject({
      registrar: true,
      enviarAoPreceptor: true,
      encerrar: false,
      prescrever: false,
      solicitarExame: false,
      encaminhar: false,
      atestado: false,
      comprovante: false,
      cancelar: false,
      trocarPreceptor: true,
    });
    const enviado = atendimento({ academicoId: ACADEMICO, registros: [soap({ autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z' })] });
    expect(acoesDoAtendimento(enviado, ator(ACADEMICO, 'ACADEMICO'), HOJE)).toMatchObject({ encerrar: true, enviarAoPreceptor: false });
    // Devolvido depois do encerramento: o acadêmico volta a registrar (corrige) e reenvia.
    const devolvido = atendimento({
      situacao: 'ENCERRADO',
      academicoId: ACADEMICO,
      registros: [soap({ autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z', devolvidoEm: '2026-12-10T13:00:00Z' })],
    });
    expect(acoesDoAtendimento(devolvido, ator(ACADEMICO, 'ACADEMICO'), HOJE)).toMatchObject({ registrar: true, enviarAoPreceptor: true, encerrar: false });
    expect(acoesDoAtendimento(conduz, ator('u-outro-academico', 'ACADEMICO'), HOJE)).toMatchObject({ registrar: false, encerrar: false, enviarAoPreceptor: false });
  });

  it('dá à recepção e à gestão o cancelamento de qualquer atendimento e o encerramento administrativo do dia', () => {
    const qualquer = atendimento({ criadoPor: 'u-outro', responsavelId: 'u-outro' });
    expect(acoesDoAtendimento(qualquer, ator(RECEPCAO, 'RECEPCAO'), HOJE)).toMatchObject({ cancelar: true, desfazerChegada: true, encerrar: false, evasao: true, registrar: false, assumir: false });
    const assinado = atendimento({ registros: [soap({ status: 'ASSINADO' })] });
    expect(acoesDoAtendimento(assinado, ator('u-gestor', 'GESTOR'), HOJE)).toMatchObject({ encerrar: true, cancelar: false });
    expect([desfechoPermitido(ator(RECEPCAO, 'RECEPCAO'), 'ALTA'), desfechoPermitido(ator(RECEPCAO, 'RECEPCAO'), 'EVASAO'), desfechoPermitido(ator(RECEPCAO, 'RECEPCAO'), 'OBITO')]).toEqual([true, true, false]);
    expect([desfechoPermitido(ator(ACADEMICO, 'ACADEMICO'), 'ENCAMINHAMENTO'), desfechoPermitido(ator(ACADEMICO, 'ACADEMICO'), 'INTERNACAO')]).toEqual([true, false]);
    expect(desfechoPermitido(ator(MEDICO, 'MEDICO'), 'OBITO')).toBe(true);
    expect(desfechoPermitido(ator('u-farmacia', 'FARMACIA'), 'ALTA')).toBe(false);
  });

  it('não dá a internação (o leito ocupado) a quem só fecha o dia, à enfermagem nem ao acadêmico: ela se encerra pela alta do leito', () => {
    const motivo = 'O paciente está internado: o atendimento se encerra pela alta do leito, em Leitos';
    const internacao = (a: Partial<AtendimentoParaAcoes> = {}) =>
      atendimento({ tipo: 'INTERNACAO', temInternacao: true, agendamento: null, criadoPor: 'u-nir', registros: [soap({ tipo: 'EVOLUCAO', status: 'ASSINADO' })], ...a });
    const fechada = { encerrar: false, evasao: false, motivos: { encerrar: motivo, evasao: motivo } };
    // A recepção e a gestão (atendimento.gerar) e a enfermagem responsável (prontuario.encerrar_proprio), com e sem registro.
    for (const quem of [ator(RECEPCAO, 'RECEPCAO'), ator('u-gestor', 'GESTOR'), ator(ENFERMEIRA, 'ENFERMAGEM')]) {
      expect(acoesDoAtendimento(internacao({ responsavelId: quem.usuarioId }), quem, HOJE), quem.papel).toMatchObject(fechada);
      expect(acoesDoAtendimento(internacao({ responsavelId: quem.usuarioId, registros: [] }), quem, HOJE), quem.papel).toMatchObject(fechada);
    }
    // O que virou internação conta pelo tipo ou pela internação ligada; o acadêmico que conduzia também não encerra.
    expect(acoesDoAtendimento(internacao({ tipo: 'URGENCIA' }), ator('u-gestor', 'GESTOR'), HOJE)).toMatchObject(fechada);
    expect(acoesDoAtendimento(internacao({ temInternacao: false }), ator('u-gestor', 'GESTOR'), HOJE)).toMatchObject(fechada);
    const conduzida = internacao({ academicoId: ACADEMICO, registros: [soap({ tipo: 'EVOLUCAO', autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z' })] });
    expect(acoesDoAtendimento(conduzida, ator(ACADEMICO, 'ACADEMICO'), HOJE)).toMatchObject(fechada);
    // Na lista do fechamento do dia, as três ações ficam com o motivo (o cancelamento já recusava a internação).
    expect(acoesDoFechamento(acoesDoAtendimento(internacao({ registros: [] }), ator(RECEPCAO, 'RECEPCAO'), HOJE))).toEqual({
      permitidas: ['MANTER'],
      sugerida: 'MANTER',
      motivos: { ENCERRAR: motivo, CANCELAR: 'O atendimento virou internação', EVASAO: motivo },
    });
    // O médico e a equipe multiprofissional (prontuario.encerrar) continuam encerrando: o óbito aciona a vigilância.
    const doMedico = acoesDoAtendimento(internacao(), ator(MEDICO, 'MEDICO'), HOJE);
    expect([doMedico.encerrar, doMedico.evasao, doMedico.motivos.encerrar, doMedico.motivos.evasao]).toEqual([true, true, undefined, undefined]);
    expect(acoesDoAtendimento(internacao(), ator('u-multi', 'MULTIPROFISSIONAL'), HOJE)).toMatchObject({ encerrar: true, evasao: true });
    // Encerrada pela alta, não há o que dizer; o atendimento que não virou internação segue como antes.
    const encerrada = acoesDoAtendimento(internacao({ situacao: 'ENCERRADO' }), ator('u-gestor', 'GESTOR'), HOJE);
    expect([encerrada.encerrar, encerrada.evasao, encerrada.motivos.encerrar, encerrada.motivos.evasao]).toEqual([false, false, undefined, undefined]);
    expect(acoesDoAtendimento(atendimento({ registros: [soap({ status: 'ASSINADO' })] }), ator('u-gestor', 'GESTOR'), HOJE)).toMatchObject({ encerrar: true, evasao: true });
    expect(ERROS_ATENDIMENTO.INTERNACAO_ATIVA).toEqual({ status: 422, mensagem: motivo });
  });

  it('deixa o CID principal do encerramento só com o médico e a equipe multiprofissional (o acadêmico, a enfermagem e quem fecha o dia encerram sem ele)', () => {
    const papeis = ['MEDICO', 'MULTIPROFISSIONAL', 'ENFERMAGEM', 'ACADEMICO', 'RECEPCAO', 'GESTOR', 'FATURAMENTO'] as const;
    expect(papeis.map((p) => [p, podeInformarCidPrincipal(ator(`u-${p}`, p))])).toEqual([
      ['MEDICO', true],
      ['MULTIPROFISSIONAL', true],
      ['ENFERMAGEM', false],
      ['ACADEMICO', false],
      ['RECEPCAO', false],
      ['GESTOR', false],
      ['FATURAMENTO', false],
    ]);
    // Mesmo com prontuario.encerrar na lista, o acadêmico não informa: o diagnóstico dele vale com a validação do preceptor.
    expect(podeInformarCidPrincipal({ papel: 'ACADEMICO', permissoes: ['prontuario.encerrar'] })).toBe(false);
  });

  it('deixa o preceptor validar o registro enviado do atendimento de que é o responsável, nunca o próprio', () => {
    const a = atendimento({ academicoId: ACADEMICO });
    const enviado = soap({ autorId: ACADEMICO, enviadoEm: '2026-12-10T12:00:00Z' });
    expect(podeValidarRegistro(ator(MEDICO, 'MEDICO', true), a, enviado)).toBe(true);
    expect(podeValidarRegistro(ator(MEDICO, 'MEDICO', false), a, enviado)).toBe(false);
    expect(podeValidarRegistro(ator('u-outro-medico', 'MEDICO', true), a, enviado)).toBe(false);
    expect(podeValidarRegistro(ator(MEDICO, 'MEDICO', true), a, soap({ autorId: ACADEMICO }))).toBe(false);
    expect(podeValidarRegistro(ator(MEDICO, 'MEDICO', true), a, { ...enviado, autorId: MEDICO })).toBe(false);
    expect(podeValidarRegistro(ator(MEDICO, 'MEDICO', true), { ...a, situacao: 'CANCELADO' }, enviado)).toBe(false);
    expect(podeValidarRegistro(ator(ENFERMEIRA, 'ENFERMAGEM', true), { ...a, responsavelId: ENFERMEIRA }, enviado)).toBe(true);
    // Validado, o registro passa ao preceptor (o autor) e guarda quem escreveu.
    expect(situacaoDoRegistro({ ...enviado, autorId: MEDICO, academicoId: ACADEMICO, status: 'ASSINADO', validadoPor: MEDICO })).toBe('VALIDADO');
  });

  it('mostra ao acadêmico só o que conduz e os aguardando da profissão dele', () => {
    const academico = { usuarioId: ACADEMICO, cbo: '225125' };
    const da = (a: Partial<Parameters<typeof visivelAoAcademico>[0]>) => visivelAoAcademico({ situacao: 'ABERTO', academicoId: null, cboDaAgenda: '225125', ...a }, academico);
    expect(da({})).toBe(true);
    expect(da({ situacao: 'TRIADO', cboDaAgenda: '225120' })).toBe(true);
    expect(da({ cboDaAgenda: null })).toBe(true);
    expect(da({ cboDaAgenda: '223505' })).toBe(false);
    expect(da({ situacao: 'EM_ATENDIMENTO' })).toBe(false);
    expect(da({ academicoId: 'u-outro-academico' })).toBe(false);
    expect(da({ situacao: 'ENCERRADO', academicoId: ACADEMICO, cboDaAgenda: '223505' })).toBe(true);
    expect(visivelAoAcademico({ situacao: 'ABERTO', academicoId: null, cboDaAgenda: null }, { usuarioId: ACADEMICO, cbo: '999999' })).toBe(false);
  });
});

describe('preceptor da mesma profissão', () => {
  it('acha a profissão pela família do CBO; técnico e administrativo não têm', () => {
    expect([profissaoDoCbo('225125'), profissaoDoCbo('225270'), profissaoDoCbo('223505'), profissaoDoCbo('251510'), profissaoDoCbo('223605')]).toEqual([
      'MEDICINA',
      'MEDICINA',
      'ENFERMAGEM',
      'PSICOLOGIA',
      'FISIOTERAPIA',
    ]);
    expect([profissaoDoCbo('322205'), profissaoDoCbo('422105'), profissaoDoCbo('')]).toEqual([null, null, null]);
  });

  it('elege o preceptor habilitado, ativo, de papel clínico e da mesma profissão, e sugere o da agenda ou o padrão', () => {
    const academico = { usuarioId: ACADEMICO, cbo: '225125' };
    const base = { usuarioId: MEDICO, papel: 'MEDICO' as Role, cbo: '225120', ativa: true, preceptor: true };
    expect(preceptorElegivel(base, academico)).toBe(true);
    expect(preceptorElegivel({ ...base, preceptor: false }, academico)).toBe(false);
    expect(preceptorElegivel({ ...base, ativa: false }, academico)).toBe(false);
    expect(preceptorElegivel({ ...base, papel: 'GESTOR' }, academico)).toBe(false);
    expect(preceptorElegivel({ ...base, cbo: '223505', papel: 'ENFERMAGEM' }, academico)).toBe(false);
    expect(preceptorElegivel({ ...base, usuarioId: ACADEMICO }, academico)).toBe(false);
    const elegiveis = [{ usuarioId: MEDICO }, { usuarioId: 'u-medica-2' }];
    expect(preceptorSugerido({ elegiveis, profissionalDaAgenda: 'u-medica-2', preceptorPadrao: MEDICO })).toBe('u-medica-2');
    expect(preceptorSugerido({ elegiveis, profissionalDaAgenda: 'u-nao-elegivel', preceptorPadrao: MEDICO })).toBe(MEDICO);
    expect(preceptorSugerido({ elegiveis, profissionalDaAgenda: null, preceptorPadrao: null })).toBeNull();
  });
});

describe('textos, data passada e competência', () => {
  it('pede o motivo e o comentário com mensagem no campo', () => {
    expect(validarMotivo('')).toEqual([{ campo: 'motivo', mensagem: 'Informe o motivo' }]);
    expect(validarMotivo('ab')).toEqual([{ campo: 'motivo', mensagem: 'Escreva ao menos 3 caracteres' }]);
    expect(validarMotivo('x'.repeat(501))).toEqual([{ campo: 'motivo', mensagem: 'Até 500 caracteres' }]);
    expect(validarMotivo('Chegada registrada na pessoa errada')).toEqual([]);
    expect(validarComentarioDevolucao(' ')).toEqual([{ campo: 'comentario', mensagem: 'Diga ao acadêmico o que corrigir' }]);
  });

  it('aceita o registro com data passada até o prazo, com horário sem agendamento e com motivo', () => {
    const ok = { data: '2026-12-03', horario: '08:30', motivo: 'Sistema fora do ar na unidade' };
    expect(DIAS_DATA_PASSADA).toBe(DIAS_PARA_DESFAZER_FALTA);
    expect(validarDataPassada(ok, HOJE)).toEqual([]);
    expect(validarDataPassada({ ...ok, data: HOJE }, HOJE)).toEqual([{ campo: 'data', mensagem: 'Para hoje, registre o atendimento normalmente' }]);
    expect(validarDataPassada({ ...ok, data: '2026-12-02' }, HOJE)).toEqual([{ campo: 'data', mensagem: 'Só até 7 dias atrás' }]);
    expect(validarDataPassada({ ...ok, horario: null }, HOJE)).toEqual([{ campo: 'horario', mensagem: 'Informe o horário do atendimento (HH:MM)' }]);
    expect(validarDataPassada({ ...ok, horario: null, agendamentoId: 'ag-1' }, HOJE)).toEqual([]);
    expect(validarDataPassada({ ...ok, motivo: '' }, HOJE)).toEqual([{ campo: 'motivo', mensagem: 'Informe o motivo' }]);
    expect(validarDataPassada({ ...ok, data: '2026-02-30' }, HOJE)).toEqual([{ campo: 'data', mensagem: 'Informe a data do atendimento' }]);
  });

  it('lança a produção atrasada na competência seguinte ainda aberta', () => {
    expect([proximaCompetencia('202611'), proximaCompetencia('202612')]).toEqual(['202612', '202701']);
    expect(competenciaDoLancamento('202611', [])).toBe('202611');
    expect(competenciaDoLancamento('202611', ['202611'])).toBe('202612');
    expect(competenciaDoLancamento('202611', ['202611', '202612'])).toBe('202701');
  });

  it('usa o fuso da instituição perto da meia-noite, na virada do mês e do ano', () => {
    const fuso = 'America/Araguaina';
    // Começou às 23:50 de 30/11 em Araguaína (02:50 UTC de 01/12) e foi assinado depois da meia-noite: fica em novembro.
    const inicio = new Date('2026-12-01T02:50:00Z');
    expect(localDateString(inicio, fuso)).toBe('2026-11-30');
    expect(competencia(inicio, fuso)).toBe('202611');
    expect(competenciaDoLancamento(competencia(inicio, fuso), [])).toBe('202611');
    // Com novembro já exportado no BPA, vai para dezembro (o performed_at continua o dia verdadeiro).
    expect(competenciaDoLancamento(competencia(inicio, fuso), ['202611'])).toBe('202612');
    // Às 22:00 de 31/12 em Araguaína (01:00 UTC de 01/01) o protocolo ainda é do ano que termina.
    const emissao = new Date('2027-01-01T01:00:00Z');
    expect(protocoloEncaminhamento(Number(localDateString(emissao, fuso).slice(0, 4)), 123)).toBe('ENC-2026-000123');
    // O lote preparado às 23:59 e enviado à 00:01: o agendamento de ontem já não chega.
    const hojeNoEnvio = localDateString(new Date('2026-12-10T03:01:00Z'), fuso);
    expect(hojeNoEnvio).toBe('2026-12-10');
    expect(chegadaPermitida({ situacao: 'AGENDADO', data: '2026-12-09' }, hojeNoEnvio)).toBe(false);
    // O registro de ontem, feito à 00:01, é de data passada; às 23:59 do mesmo dia, ainda é de hoje.
    const motivo = { horario: '08:30', motivo: 'Sistema fora do ar na unidade' };
    expect(validarDataPassada({ ...motivo, data: '2026-12-09' }, hojeNoEnvio)).toEqual([]);
    expect(validarDataPassada({ ...motivo, data: '2026-12-09' }, localDateString(new Date('2026-12-10T02:59:00Z'), fuso))).toEqual([{ campo: 'data', mensagem: 'Para hoje, registre o atendimento normalmente' }]);
  });
});

describe('chegada com atendimento aberto', () => {
  const aberto = (a: Partial<AtendimentoAbertoDaPessoa> = {}): AtendimentoAbertoDaPessoa => ({
    id: 'e-1',
    codigo: 10,
    situacao: 'ABERTO',
    tipo: 'AMBULATORIAL',
    data: HOJE,
    responsavelId: null,
    agendamento: null,
    ...a,
  });
  const chegada = (abertos: AtendimentoAbertoDaPessoa[]) => decidirChegada({ abertos, hoje: HOJE, tipoDaAgenda: 'AMBULATORIAL', profissionalDaAgenda: MEDICO });

  it('abre, liga o avulso de hoje ou recusa', () => {
    expect(chegada([])).toEqual({ acao: 'ABRIR' });
    expect(chegada([aberto()])).toEqual({ acao: 'LIGAR', atendimentoId: 'e-1' });
    expect(chegada([aberto({ responsavelId: MEDICO })])).toEqual({ acao: 'LIGAR', atendimentoId: 'e-1' });
    expect(chegada([aberto({ responsavelId: 'u-outro' })])).toMatchObject({ acao: 'RECUSAR' });
    expect(chegada([aberto({ tipo: 'URGENCIA' })])).toMatchObject({ acao: 'RECUSAR' });
    expect(chegada([aberto({ tipo: 'ODONTOLOGICO' })])).toMatchObject({ acao: 'RECUSAR' });
    expect(chegada([aberto({ data: '2026-12-09' })])).toMatchObject({ acao: 'RECUSAR', atendimento: { id: 'e-1' } });
    // Duas consultas no mesmo dia: o atendimento da outra não conta.
    expect(chegada([aberto({ agendamento: { id: 'ag-2', data: HOJE } })])).toEqual({ acao: 'ABRIR' });
    expect(chegada([aberto({ agendamento: { id: 'ag-0', data: '2026-12-09' } })])).toMatchObject({ acao: 'RECUSAR' });
  });

  it('abre o odontológico na agenda de saúde bucal', () => {
    expect([tipoDoAtendimentoDaAgenda('223208'), tipoDoAtendimentoDaAgenda('322405'), tipoDoAtendimentoDaAgenda('225125')]).toEqual(['ODONTOLOGICO', 'ODONTOLOGICO', 'AMBULATORIAL']);
  });
});

describe('Gerar Atendimentos: o dia, a chegada em lote e o fechamento', () => {
  it('mostra a situação no dia e os filtros rápidos cobrem todas, sem repetir', () => {
    expect(situacaoNoDia('AGENDADO', null)).toBe('AGENDADO');
    expect(situacaoNoDia('FALTOU', null)).toBe('FALTOU');
    expect(situacaoNoDia('ATENDIDO', 'ABERTO')).toBe('CHEGOU');
    expect(situacaoNoDia('ATENDIDO', 'TRIADO')).toBe('CHEGOU');
    expect(situacaoNoDia('ATENDIDO', 'EM_ATENDIMENTO')).toBe('EM_ATENDIMENTO');
    expect(situacaoNoDia('ATENDIDO', 'REALIZADO')).toBe('REALIZADO');
    expect(situacaoNoDia('ATENDIDO', 'EVADIU')).toBe('EVASAO');
    expect(situacaoNoDia('ATENDIDO', 'CANCELADO')).toBe('CANCELADO');
    const situacoes = Object.keys(SITUACOES_NO_DIA) as SituacaoNoDia[];
    for (const s of situacoes) {
      expect(passaNoFiltroDoDia(s, 'TODOS')).toBe(true);
      const filtros = (Object.keys(FILTROS_DO_DIA) as (keyof typeof FILTROS_DO_DIA)[]).filter((f) => f !== 'TODOS' && passaNoFiltroDoDia(s, f));
      expect(filtros, s).toHaveLength(1);
    }
  });

  it('registra a chegada no dia; a tardia só da falta de hoje sem atendimento nem remarcação', () => {
    expect(chegadaPermitida({ situacao: 'AGENDADO', data: HOJE }, HOJE)).toBe(true);
    expect(chegadaPermitida({ situacao: 'CONFIRMADO', data: HOJE }, HOJE)).toBe(true);
    expect(chegadaPermitida({ situacao: 'AGENDADO', data: '2026-12-11' }, HOJE)).toBe(false);
    expect(chegadaPermitida({ situacao: 'FALTOU', data: HOJE }, HOJE)).toBe(false);
    const falta = { situacao: 'FALTOU' as const, data: HOJE, temAtendimento: false, remarcacaoAtiva: false, foraDaSolicitacao: false };
    expect(chegadaTardiaPermitida(falta, HOJE)).toBe(true);
    expect(chegadaTardiaPermitida({ ...falta, foraDaSolicitacao: true }, HOJE)).toBe(false);
    expect(chegadaTardiaPermitida({ ...falta, temAtendimento: true }, HOJE)).toBe(false);
    expect(chegadaTardiaPermitida({ ...falta, data: '2026-12-09' }, HOJE)).toBe(false);
    expect(chegadaTardiaPermitida({ ...falta, remarcacaoAtiva: true }, HOJE)).toBe(false);
    expect(chegadaTardiaPermitida({ ...falta, situacao: 'CANCELADO' }, HOJE)).toBe(false);
  });

  it('confere o lote: sem repetir, ao menos um e até o limite', () => {
    expect(conferirLoteDeChegadas(['a', 'b', 'a'])).toEqual({ ids: ['a', 'b'], erro: null });
    expect(conferirLoteDeChegadas([]).erro).toBe('Escolha ao menos um agendado');
    expect(conferirLoteDeChegadas(Array.from({ length: LIMITE_CHEGADAS_POR_LOTE + 1 }, (_, i) => `a${i}`)).erro).toBe('Até 200 chegadas por vez');
  });

  it('sugere o encerramento quando há registro e explica por que as outras ações não valem', () => {
    const recepcao = ator(RECEPCAO, 'RECEPCAO');
    const assinado = acoesDoAtendimento(atendimento({ registros: [soap({ status: 'ASSINADO' })] }), recepcao, HOJE);
    expect(acoesDoFechamento(assinado)).toEqual({
      permitidas: ['ENCERRAR', 'EVASAO', 'MANTER'],
      sugerida: 'ENCERRAR',
      motivos: { CANCELAR: 'Há registro clínico assinado ou enviado ao preceptor: o atendimento aconteceu (encerre-o)' },
    });
    const vazio = acoesDoAtendimento(atendimento(), recepcao, HOJE);
    expect(acoesDoFechamento(vazio)).toMatchObject({ permitidas: ['CANCELAR', 'EVASAO', 'MANTER'], sugerida: 'MANTER' });
    const comRascunho = acoesDoAtendimento(atendimento({ registros: [soap()] }), recepcao, HOJE);
    expect(acoesDoFechamento(comRascunho).motivos.EVASAO).toBe('Assine ou descarte os registros em rascunho antes de encerrar (o do acadêmico vai ao preceptor)');
  });

  it('fecha o dia que chegou, até o prazo da agenda', () => {
    expect(validarFechamento({ data: HOJE }, HOJE)).toEqual([]);
    expect(validarFechamento({ data: '2026-12-11' }, HOJE)).toEqual([{ campo: 'data', mensagem: 'O dia ainda não chegou' }]);
    expect(validarFechamento({ data: '2026-12-02' }, HOJE)).toEqual([{ campo: 'data', mensagem: 'Só os últimos 7 dias' }]);
    expect(validarFechamento({ data: '' }, HOJE)).toEqual([{ campo: 'data', mensagem: 'Informe o dia' }]);
  });
});

describe('procedimentos e crítica', () => {
  it('valida os procedimentos informados', () => {
    expect(validarProcedimentos([{ codigo: '0301010072', quantidade: 1 }])).toEqual([]);
    expect(validarProcedimentos([{ codigo: '030101', quantidade: 1 }])).toEqual([{ campo: 'procedimentos.0.codigo', mensagem: 'Escolha o procedimento na SIGTAP (10 dígitos)' }]);
    expect(
      validarProcedimentos([
        { codigo: '0301010072', quantidade: 1 },
        { codigo: '0301010072', quantidade: 0, cid: 'Z00' },
      ]),
    ).toEqual([
      { campo: 'procedimentos.1.codigo', mensagem: 'Procedimento repetido: some a quantidade' },
      { campo: 'procedimentos.1.quantidade', mensagem: 'Quantidade de 1 a 999' },
    ]);
    expect(validarProcedimentos([{ codigo: '0301010072', quantidade: 1, cid: 'XYZ' }])).toEqual([{ campo: 'procedimentos.0.cid', mensagem: 'CID inválido (letra e 2 ou 3 números, como J18 ou J189)' }]);
    expect(validarProcedimentos(Array.from({ length: 21 }, (_, i) => ({ codigo: String(301010000 + i).padStart(10, '0'), quantidade: 1 })))[0]?.campo).toBe('procedimentos');
  });

  it('escolhe o instrumento, bloqueia só o que não existe ou não é de BPA e não lança a consulta duas vezes', () => {
    expect([instrumentoDoProcedimento(['BPA_I', 'BPA_C']), instrumentoDoProcedimento(['BPA_C']), instrumentoDoProcedimento(['AIH']), instrumentoDoProcedimento([])]).toEqual(['BPA_I', 'BPA_C', null, 'BPA_I']);
    expect(REGRAS_QUE_BLOQUEIAM).toEqual(['PROCEDIMENTO_INEXISTENTE', 'INSTRUMENTO_INCOMPATIVEL']);
    expect(Object.keys(REGRAS_PRE_GLOSA)).toHaveLength(10);
    const itens = [
      { codigo: '0301010072', quantidade: 1 },
      { codigo: '0214010015', quantidade: 2 },
    ];
    expect(procedimentosParaProducao(itens, '0301010072')).toEqual([{ codigo: '0214010015', quantidade: 2 }]);
    expect(procedimentosParaProducao(itens, null)).toHaveLength(2);
  });

  it('lança a consulta pelo CBO de quem assina: médico, nível superior e o técnico sem consulta', () => {
    expect(consultaAutomatica('225125', false)).toBe('0301010072');
    expect(consultaAutomatica('225125', true)).toBe('0301060061');
    expect(consultaAutomatica('223505', false)).toBe('0301010048');
    expect(consultaAutomatica('251510', true)).toBe('0301010048');
    expect(consultaAutomatica('322205', false)).toBeNull();
  });
});

describe('busca sem acento: CID-10 e SIGTAP', () => {
  it('monta a chave como a do banco', () => {
    expect(chaveDeBusca('Diabetes mellitus não-insulino-dependente')).toBe('DIABETES MELLITUS NAO INSULINO DEPENDENTE');
    expect(chaveDeBusca('  Coração, ÓRGÃOS  e açúcar ')).toBe('CORACAO ORGAOS E ACUCAR');
    expect(chaveDeBusca('E11 – Diabetes')).toBe('E11 DIABETES');
    expect(chaveDeBusca('Saúde')).toBe('SAUDE');
    expect([chaveDeBusca(''), chaveDeBusca('—'), chaveDeBusca(null)]).toEqual([null, null, null]);
  });

  it('entende o código e as palavras do CID e da SIGTAP', () => {
    expect([normalizarCid('j18.9'), normalizarCid('CID10:A00'), normalizarCid('J1'), normalizarCid('18.9')]).toEqual(['J189', 'A00', null, null]);
    expect([formatarCid('J189'), formatarCid('A00')]).toEqual(['J18.9', 'A00']);
    expect(consultaDoCid('j18.9')).toEqual({ tipo: 'CODIGO', prefixo: 'J189' });
    expect(consultaDoCid('J1')).toEqual({ tipo: 'CODIGO', prefixo: 'J1' });
    expect(consultaDoCid('pneumonia bacteriana')).toEqual({ tipo: 'TEXTO', termos: ['PNEUMONIA', 'BACTERIANA'] });
    expect(consultaDoCid('a')).toEqual({ tipo: 'VAZIA' });
    expect(consultaDaSigtap('03.01.01.007-2')).toEqual({ tipo: 'CODIGO', prefixo: '0301010072' });
    expect(consultaDaSigtap('consulta médica')).toEqual({ tipo: 'TEXTO', termos: ['CONSULTA', 'MEDICA'] });
    expect(consultaDaSigtap('ab')).toEqual({ tipo: 'VAZIA' });
  });
});

describe('documentos impressos', () => {
  it('separa a receita comum e a de controle especial, as duas em duas vias, e o que fica fora do sistema', () => {
    expect([receitaDoItem(null), receitaDoItem('C1'), receitaDoItem('C5'), receitaDoItem('B1'), receitaDoItem('A1'), receitaDoItem('C2')]).toEqual([
      'COMUM',
      'CONTROLE_ESPECIAL',
      'CONTROLE_ESPECIAL',
      'FORMULARIO_PROPRIO',
      'FORMULARIO_PROPRIO',
      'FORMULARIO_PROPRIO',
    ]);
    const itens = [
      { nome: 'dipirona', lista: null },
      { nome: 'sertralina', lista: 'C1' as const },
      { nome: 'clonazepam', lista: 'B1' as const },
      { nome: 'amoxicilina', lista: undefined },
    ];
    const r = separarReceitas(itens);
    expect(r.COMUM.map((i) => i.nome)).toEqual(['dipirona', 'amoxicilina']);
    expect(r.CONTROLE_ESPECIAL.map((i) => i.nome)).toEqual(['sertralina']);
    expect(r.FORMULARIO_PROPRIO.map((i) => i.nome)).toEqual(['clonazepam']);
    expect([VIAS_DA_RECEITA.COMUM.length, VIAS_DA_RECEITA.CONTROLE_ESPECIAL.length]).toEqual([2, 2]);
  });

  it('diz quem imprime cada documento; o acadêmico não imprime', () => {
    const pode = (papel: Role) => (['RECEITA', 'PEDIDO_EXAME', 'ATESTADO', 'COMPROVANTE', 'GUIA_REFERENCIA'] as const).map((t) => podeImprimir(t, { papel, permissoes: ROLE_PERMISSIONS[papel] }));
    expect(pode('MEDICO')).toEqual([true, true, true, true, true]);
    expect(pode('ENFERMAGEM')).toEqual([false, true, false, true, true]);
    expect(pode('MULTIPROFISSIONAL')).toEqual([false, true, true, true, true]);
    expect(pode('RECEPCAO')).toEqual([false, false, false, true, true]);
    expect(pode('ACADEMICO')).toEqual([false, false, false, false, false]);
  });

  it('termina o documento com o espaço da assinatura à mão e do carimbo', () => {
    expect(linhasDaAssinatura({ nome: 'Ana Teste', conselho: 'CRM-TO 0000', cbo: '225125' }).slice(-2)).toEqual(['Ana Teste · CRM-TO 0000 · CBO 225125', 'Assinatura e carimbo']);
    expect(linhasDaAssinatura({ nome: 'Ana Teste', cbo: '223505' }).at(-2)).toBe('Ana Teste · CBO 223505');
  });
});

describe('encaminhamentos', () => {
  const interno: EntradaDestino = { codigo: 'PSICOLOGIA', nome: 'Psicologia', tipo: 'SERVICO', via: 'INTERNO', cbo: '251510', tipoVaga: 'PRIMEIRA_CONSULTA' };

  it('gera e reconhece o protocolo e o código do destino', () => {
    expect(protocoloEncaminhamento(2026, 123)).toBe('ENC-2026-000123');
    expect(protocoloEncaminhamento(2027, 1234567)).toBe('ENC-2027-1234567');
    expect([protocoloEncaminhamentoValido('ENC-2026-000123'), protocoloEncaminhamentoValido('ENC-26-1'), protocoloEncaminhamentoValido('REG-2026-000001')]).toEqual([true, false, false]);
    expect(codigoDoDestino('Psicologia clínica')).toBe('PSICOLOGIA_CLINICA');
    expect(codigoDoDestino('1ª consulta de nutrição')).toBe('D_1_CONSULTA_DE_NUTRICAO');
  });

  it('valida o destino como os CHECK do banco', () => {
    expect(validarDestino(interno)).toEqual([]);
    expect(validarDestino({ ...interno, cbo: null, tipoVaga: null })).toEqual([
      { campo: 'cbo', mensagem: 'O interno precisa do CBO das agendas em que marca' },
      { campo: 'tipoVaga', mensagem: 'Escolha o tipo de vaga em que o encaminhamento marca' },
    ]);
    expect(validarDestino({ codigo: 'CARDIOLOGIA', nome: 'Cardiologia', tipo: 'ESPECIALIDADE', via: 'EXTERNO', cbo: '225120', protocolo: 'CARDIOLOGIA' })).toEqual([]);
    expect(validarDestino({ codigo: 'CARDIOLOGIA', nome: 'Cardiologia', tipo: 'ESPECIALIDADE', via: 'EXTERNO', unidadeId: 'u1', tipoVaga: 'RETORNO' }).map((e) => e.campo)).toEqual(['unidadeId', 'tipoVaga']);
    expect(validarDestino({ ...interno, codigo: 'psi', nome: ' ', cbo: '2515', protocolo: 'NAO_EXISTE', ordem: -1 }).map((e) => e.campo)).toEqual(['codigo', 'nome', 'cbo', 'protocolo', 'ordem']);
  });

  it('valida o encaminhamento: destino ativo, a justificativa, a prioridade e o CID', () => {
    const e = { destinoId: 'd1', motivo: 'Ansiedade com prejuízo funcional há 6 meses', prioridade: 'VERDE' as const, cid: 'F41.1' };
    expect(validarEncaminhamento(e, { ativo: true })).toEqual([]);
    expect(validarEncaminhamento(e, { ativo: false })).toEqual([{ campo: 'destinoId', mensagem: 'Destino desativado no catálogo' }]);
    expect(validarEncaminhamento(e, null)).toEqual([{ campo: 'destinoId', mensagem: 'Escolha o destino' }]);
    expect(validarEncaminhamento({ ...e, motivo: 'curto' }, { ativo: true })).toEqual([{ campo: 'motivo', mensagem: 'Escreva ao menos 10 caracteres' }]);
    expect(validarEncaminhamento({ ...e, motivo: '' }, { ativo: true })).toEqual([{ campo: 'motivo', mensagem: 'Escreva o motivo do encaminhamento (a justificativa clínica)' }]);
    expect(validarEncaminhamento({ ...e, prioridade: 'ROXA' as never, cid: '1' }, { ativo: true }).map((x) => x.campo)).toEqual(['prioridade', 'cid']);
  });

  it('mostra o interno agendado pelo agendamento e acompanha o externo até a contrarreferência', () => {
    const agendado = { via: 'INTERNO' as const, situacao: 'AGENDADO' as const };
    expect(situacaoExibidaDoEncaminhamento(agendado, { situacao: 'ATENDIDO', realizado: true })).toBe('REALIZADO');
    expect(situacaoExibidaDoEncaminhamento(agendado, { situacao: 'ATENDIDO', realizado: false })).toBe('AGENDADO');
    expect(situacaoExibidaDoEncaminhamento(agendado, { situacao: 'FALTOU', realizado: false })).toBe('NAO_COMPARECEU');
    expect(situacaoExibidaDoEncaminhamento(agendado, { situacao: 'CANCELADO', realizado: false })).toBe('AGENDAMENTO_CANCELADO');
    expect(situacaoExibidaDoEncaminhamento({ via: 'EXTERNO', situacao: 'EMITIDO' }, null)).toBe('EMITIDO');
    expect(situacaoDepoisDoAcompanhamento('EMITIDO', 'MARCADO_FORA')).toBe('AGENDADO');
    expect(situacaoDepoisDoAcompanhamento('AGENDADO', 'DESMARCADO_FORA')).toBe('EMITIDO');
    expect(situacaoDepoisDoAcompanhamento('AGENDADO', 'REALIZADO')).toBe('REALIZADO');
    expect(situacaoDepoisDoAcompanhamento('REALIZADO', 'CONTRARREFERENCIA')).toBe('CONTRARREFERENCIA');
    expect(situacaoDepoisDoAcompanhamento('EMITIDO', 'CONTRARREFERENCIA')).toBe('CONTRARREFERENCIA');
    expect(situacaoDepoisDoAcompanhamento('EMITIDO', 'DESMARCADO_FORA')).toBeNull();
    expect(situacaoDepoisDoAcompanhamento('CANCELADO', 'REALIZADO')).toBeNull();
    expect(situacaoDepoisDoAcompanhamento('CANCELADO', 'OBSERVACAO')).toBe('CANCELADO');
  });

  it('valida o acompanhamento do externo', () => {
    const agora = new Date('2026-12-10T15:00:00Z');
    const emissao = { criadoEm: '2026-12-08T13:00:00Z', inicioDoAtendimento: null, fuso: 'America/Sao_Paulo' };
    expect(validarAcompanhamento({ acao: 'MARCADO_FORA', em: '2026-12-20T13:00:00Z', local: 'Hospital Regional', codigoExterno: '123456' }, 'EMITIDO', agora, emissao)).toEqual([]);
    expect(validarAcompanhamento({ acao: 'MARCADO_FORA' }, 'EMITIDO', agora, emissao)).toEqual([{ campo: 'em', mensagem: 'Informe a data e a hora marcadas' }]);
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-11T13:00:00Z' }, 'AGENDADO', agora, emissao)).toEqual([{ campo: 'em', mensagem: 'A realização não pode ser no futuro' }]);
    expect(validarAcompanhamento({ acao: 'CONTRARREFERENCIA', texto: '' }, 'REALIZADO', agora, emissao)).toEqual([{ campo: 'texto', mensagem: 'Escreva o texto' }]);
    expect(validarAcompanhamento({ acao: 'DESMARCADO_FORA', texto: 'Desmarcado pela central' }, 'EMITIDO', agora, emissao)).toEqual([{ campo: 'acao', mensagem: 'Não vale com o encaminhamento guia emitida' }]);
    expect(validarAcompanhamento({ acao: 'MARCADO_FORA', em: 'ontem' }, 'EMITIDO', agora, emissao)).toEqual([{ campo: 'em', mensagem: 'Data e hora inválidas' }]);
  });

  it('a realização e a data marcada não podem ser antes do dia da emissão (PENDENCIAS-204)', () => {
    const agora = new Date('2026-12-10T15:00:00Z');
    // Emitido em 08/12/2026 às 10:00 (São Paulo), sem atendimento de origem (o importado): vale o registro.
    const emissao = { criadoEm: '2026-12-08T13:00:00Z', inicioDoAtendimento: null, fuso: 'America/Sao_Paulo' };
    const realizacao = [{ campo: 'em', mensagem: 'A realização não pode ser antes da emissão do encaminhamento (08/12/2026)' }];
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-07T20:00:00Z' }, 'AGENDADO', agora, emissao)).toEqual(realizacao);
    // Pelo dia: no mesmo dia, uma hora anterior à da emissão (08:00, antes das 10:00) passa.
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-08T11:00:00Z' }, 'AGENDADO', agora, emissao)).toEqual([]);
    // A data da contrarreferência também (conferida sempre que vem).
    expect(validarAcompanhamento({ acao: 'CONTRARREFERENCIA', em: '2026-12-07T20:00:00Z', texto: 'Avaliado e liberado.' }, 'REALIZADO', agora, emissao)).toEqual(realizacao);
    expect(validarAcompanhamento({ acao: 'CONTRARREFERENCIA', texto: 'Avaliado e liberado.' }, 'REALIZADO', agora, emissao)).toEqual([]);
    // A data marcada, com a mensagem dela.
    expect(validarAcompanhamento({ acao: 'MARCADO_FORA', em: '2026-12-07T13:00:00Z' }, 'EMITIDO', agora, emissao)).toEqual([
      { campo: 'em', mensagem: 'A data marcada não pode ser antes da emissão do encaminhamento (08/12/2026)' },
    ]);
    expect(validarAcompanhamento({ acao: 'MARCADO_FORA', em: '2026-12-08T11:00:00Z' }, 'EMITIDO', agora, emissao)).toEqual([]);
    // A observação e a desmarcação não têm data.
    expect(validarAcompanhamento({ acao: 'OBSERVACAO', texto: 'A central pediu o exame de novo.' }, 'REALIZADO', agora, emissao)).toEqual([]);

    // O dia no fuso da instituição, não em UTC: 02:30Z do dia 8 é 23:30 do dia 7 em São Paulo.
    const tarde = { ...emissao, criadoEm: '2026-12-08T02:30:00Z' };
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-07T12:00:00Z' }, 'AGENDADO', agora, tarde)).toEqual([]);
    const madrugada = { ...emissao, criadoEm: '2026-12-08T03:30:00Z' };
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-08T02:00:00Z' }, 'AGENDADO', agora, madrugada)).toEqual(realizacao);
  });

  it('a data com o dia fora dos anos da tela (1900 a 2200) é inválida e não escapa da regra da emissão pelo texto do dia (PENDENCIAS-204)', () => {
    const agora = new Date('2026-12-10T15:00:00Z');
    const emissao = { criadoEm: '2026-12-08T13:00:00Z', inicioDoAtendimento: null, fuso: 'America/Sao_Paulo' };
    const invalida = [{ campo: 'em', mensagem: 'Data e hora inválidas' }];
    // O dia do ano 26 sairia "26-12-05", que no texto fica depois de "2026-12-08"; o do ano -2026 (2027 a.C.),
    // "2027-06-01", com o número da era; o ano 10000 é 31/12/9999 em São Paulo.
    for (const em of ['0026-12-05T12:00:00.000Z', '0999-12-31T12:00:00.000Z', '-002026-06-01T12:00:00.000Z', '1899-06-01T12:00:00.000Z', '2201-06-01T12:00:00.000Z', '+010000-01-01T00:00:00.000Z']) {
      expect(validarAcompanhamento({ acao: 'MARCADO_FORA', em, local: 'Hospital Regional' }, 'EMITIDO', agora, emissao), em).toEqual(invalida);
      expect(validarAcompanhamento({ acao: 'REALIZADO', em }, 'AGENDADO', agora, emissao), em).toEqual(invalida);
      expect(validarAcompanhamento({ acao: 'CONTRARREFERENCIA', em, texto: 'Avaliado e liberado.' }, 'REALIZADO', agora, emissao), em).toEqual(invalida);
    }
    // Os extremos: a data marcada no último dia de 2200 (no fuso) vale; a realização de 1900 é só antes da emissão.
    expect(validarAcompanhamento({ acao: 'MARCADO_FORA', em: '2201-01-01T02:00:00.000Z' }, 'EMITIDO', agora, emissao)).toEqual([]);
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '1900-06-01T12:00:00.000Z' }, 'AGENDADO', agora, emissao)).toEqual([
      { campo: 'em', mensagem: 'A realização não pode ser antes da emissão do encaminhamento (08/12/2026)' },
    ]);
  });

  it('a emissão é o dia mais antigo entre o registro e o início do atendimento de origem (o com data passada ou o aberto de um dia anterior)', () => {
    const fuso = 'America/Sao_Paulo';
    expect(diaDaEmissao({ criadoEm: '2026-12-08T13:00:00Z', inicioDoAtendimento: null, fuso })).toBe('2026-12-08');
    expect(diaDaEmissao({ criadoEm: '2026-12-08T13:00:00Z', inicioDoAtendimento: '2026-12-08T12:40:00Z', fuso })).toBe('2026-12-08');
    // O atendimento com data passada (03/12) registrado em 08/12, com o encaminhamento feito nele no registro.
    const passada = { criadoEm: new Date('2026-12-08T13:00:00Z'), inicioDoAtendimento: new Date('2026-12-03T12:00:00Z'), fuso };
    expect(diaDaEmissao(passada)).toBe('2026-12-03');
    expect(diaDaEmissao({ ...passada, criadoEm: 'inválida' })).toBe('2026-12-03');
    expect(diaDaEmissao({ criadoEm: 'inválida', inicioDoAtendimento: null, fuso })).toBeNull();
    const agora = new Date('2026-12-10T15:00:00Z');
    // Realizado em 05/12, entre o atendimento e o registro: vale.
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-05T13:00:00Z' }, 'EMITIDO', agora, passada)).toEqual([]);
    // Antes dele, a mensagem diz de onde vem o dia: o detalhe e a guia mostram "Emitido em 08/12/2026".
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-02T13:00:00Z' }, 'EMITIDO', agora, passada)).toEqual([
      { campo: 'em', mensagem: 'A realização não pode ser antes do início do atendimento de origem (03/12/2026)' },
    ]);
    expect(validarAcompanhamento({ acao: 'MARCADO_FORA', em: '2026-12-02T13:00:00Z' }, 'EMITIDO', agora, passada)).toEqual([
      { campo: 'em', mensagem: 'A data marcada não pode ser antes do início do atendimento de origem (03/12/2026)' },
    ]);
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-02T13:00:00Z' }, 'EMITIDO', agora, { ...passada, criadoEm: 'inválida' })).toEqual([
      { campo: 'em', mensagem: 'A realização não pode ser antes do início do atendimento de origem (03/12/2026)' },
    ]);
    // O atendimento do mesmo dia do registro (começado antes da hora dele): a emissão, como no detalhe.
    const mesmoDia = { criadoEm: '2026-12-08T13:00:00Z', inicioDoAtendimento: '2026-12-08T12:40:00Z', fuso };
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-07T13:00:00Z' }, 'EMITIDO', agora, mesmoDia)).toEqual([
      { campo: 'em', mensagem: 'A realização não pode ser antes da emissão do encaminhamento (08/12/2026)' },
    ]);
    // O aberto desde 01/12 que recebe o encaminhamento em 20/12: vale o dia dele, sem limite de dias.
    const abertoDesde = { criadoEm: '2026-12-20T13:00:00Z', inicioDoAtendimento: '2026-12-01T12:00:00Z', fuso };
    expect(validarAcompanhamento({ acao: 'REALIZADO', em: '2026-12-02T13:00:00Z' }, 'EMITIDO', new Date('2026-12-21T15:00:00Z'), abertoDesde)).toEqual([]);
  });

  it('diz o que a equipe faz com cada encaminhamento', () => {
    const recepcao = ROLE_PERMISSIONS.RECEPCAO;
    const medico = ROLE_PERMISSIONS.MEDICO;
    const viva = { falecida: false };
    // A pessoa falecida não é agendada (o óbito cancelou o agendamento): o encaminhamento só se cancela.
    expect(acoesDoEncaminhamento({ via: 'INTERNO', situacao: 'AGENDADO' }, 'AGENDAMENTO_CANCELADO', recepcao, { falecida: true })).toMatchObject({ agendar: false, cancelar: true });
    expect(acoesDoEncaminhamento({ via: 'INTERNO', situacao: 'AGUARDANDO_VAGA' }, 'AGUARDANDO_VAGA', medico, viva)).toEqual({ agendar: true, imprimirGuia: false, acompanhar: [], cancelar: true });
    expect(acoesDoEncaminhamento({ via: 'INTERNO', situacao: 'AGENDADO' }, 'NAO_COMPARECEU', recepcao, viva).agendar).toBe(true);
    expect(acoesDoEncaminhamento({ via: 'INTERNO', situacao: 'AGENDADO' }, 'REALIZADO', recepcao, viva)).toEqual({ agendar: false, imprimirGuia: false, acompanhar: [], cancelar: false });
    expect(acoesDoEncaminhamento({ via: 'EXTERNO', situacao: 'EMITIDO' }, 'EMITIDO', recepcao, viva)).toEqual({
      agendar: false,
      imprimirGuia: true,
      acompanhar: ['MARCADO_FORA', 'REALIZADO', 'CONTRARREFERENCIA', 'OBSERVACAO'],
      cancelar: true,
    });
    expect(acoesDoEncaminhamento({ via: 'EXTERNO', situacao: 'CANCELADO' }, 'CANCELADO', recepcao, viva)).toEqual({ agendar: false, imprimirGuia: false, acompanhar: ['OBSERVACAO'], cancelar: false });
    expect(acoesDoEncaminhamento({ via: 'EXTERNO', situacao: 'EMITIDO' }, 'EMITIDO', ROLE_PERMISSIONS.FARMACIA, viva)).toEqual({ agendar: false, imprimirGuia: false, acompanhar: [], cancelar: false });
    expect(Object.keys(ACOES_ACOMPANHAMENTO)).toEqual(['MARCADO_FORA', 'DESMARCADO_FORA', 'REALIZADO', 'CONTRARREFERENCIA', 'OBSERVACAO']);
  });
});

describe('papéis, permissões e menu', () => {
  it('cria o acadêmico sem busca de pessoas nem prontuário fora do atendimento', () => {
    expect(ROLES).toContain('ACADEMICO');
    expect([...ROLE_PERMISSIONS.ACADEMICO].sort()).toEqual(['libras.acionar', 'pop.consultar', 'prontuario.encerrar_proprio', 'prontuario.evoluir']);
    for (const p of ['paciente.ler', 'prontuario.ler', 'prontuario.encerrar', 'prescricao.emitir', 'exame.solicitar', 'encaminhamento.registrar', 'fila.chamar'] as const)
      expect(roleHasPermission('ACADEMICO', p)).toBe(false);
  });

  it('dá a chegada em lote e o fechamento à recepção e à gestão, o catálogo à gestão e a validação a quem atende', () => {
    for (const papel of ['RECEPCAO', 'GESTOR'] as const) {
      expect(roleHasPermission(papel, 'atendimento.gerar')).toBe(true);
      expect(roleHasPermission(papel, 'atendimento.cancelar')).toBe(true);
      expect(roleHasPermission(papel, 'encaminhamento.ler')).toBe(true);
    }
    expect(ROLES.filter((r) => roleHasPermission(r, 'encaminhamento.destinos'))).toEqual(['GESTOR']);
    expect(ROLES.filter((r) => roleHasPermission(r, 'prontuario.validar')).every((r) => (PAPEIS_CLINICOS as readonly Role[]).includes(r))).toBe(true);
    expect(ROLES.filter((r) => roleHasPermission(r, 'atendimento.data_passada'))).toEqual(['ENFERMAGEM', 'MEDICO', 'MULTIPROFISSIONAL']);
    expect(ROLES.filter((r) => roleHasPermission(r, 'encaminhamento.registrar'))).toEqual(['ENFERMAGEM', 'MEDICO', 'MULTIPROFISSIONAL']);
    expect(roleHasPermission('ENFERMAGEM', 'exame.solicitar')).toBe(true);
  });

  it('põe Gerar Atendimentos no atendimento e Encaminhamentos no módulo de encaminhamentos e regulação', () => {
    expect(moduloDoMenu('/atendimentos/gerar')).toBe('atendimento');
    expect(moduloDoMenu('/atendimentos/validacao')).toBe('atendimento');
    expect(moduloDoMenu('/encaminhamentos')).toBe('regulacao');
    expect(moduloDoMenu('/regulacao')).toBe('regulacao');
  });

  it('acrescenta à agenda a chegada desfeita (com motivo) e o canal do encaminhamento interno', () => {
    expect(EVENTOS_AGENDAMENTO.CHEGADA_ANULADA).toBe('Chegada desfeita');
    expect(EVENTOS_COM_MOTIVO).toContain('CHEGADA_ANULADA');
    expect(CANAIS_AGENDAMENTO.ENCAMINHADO).toBe('Encaminhamento interno');
    expect(CANAIS_DA_EQUIPE).not.toContain('ENCAMINHADO');
  });
});

describe('contrato das rotas', () => {
  it('tem o catálogo sem repetição, com permissões que existem e a etapa pelo caminho', () => {
    const chaves = [...ROTAS_ATENDIMENTO, ...ROTAS_ALTERADAS].map((r) => `${r.metodo} ${r.caminho}`);
    expect(new Set(chaves).size).toBe(chaves.length);
    for (const r of [...ROTAS_ATENDIMENTO, ...ROTAS_ALTERADAS]) {
      expect(r.permissoes.length).toBeGreaterThan(0);
      for (const p of r.permissoes) expect(PERMISSIONS).toContain(p);
      // O acadêmico só entra onde uma das permissões é dele.
      if (r.academico) expect(r.permissoes.some((p) => roleHasPermission('ACADEMICO', p))).toBe(true);
    }
    for (const r of ROTAS_ATENDIMENTO) {
      const fluxos = r.caminho.startsWith('/atendimento/dia') || r.caminho.startsWith('/encaminhamentos');
      expect(r.etapa, r.caminho).toBe(fluxos ? 'API-FLUXOS' : 'API-ATENDIMENTO');
    }
    expect(ROTAS_ATENDIMENTO.filter((r) => r.etapa === 'API-ATENDIMENTO')).toHaveLength(24);
    expect(ROTAS_ATENDIMENTO.filter((r) => r.etapa === 'API-FLUXOS')).toHaveLength(15);
    expect(ROTAS_ALTERADAS.map((r) => `${r.etapa} ${r.metodo} ${r.caminho}`)).toContain('API-ATENDIMENTO POST /reception/check-in');
    expect(ROTAS_ALTERADAS.filter((r) => r.etapa === 'API-ATENDIMENTO')).toHaveLength(15);
    expect(ROTAS_ALTERADAS.filter((r) => r.etapa === 'API-FLUXOS').map((r) => r.caminho)).toEqual(['/patients/:id/merge']);
    // A prescrição e os pedidos de exame só no atendimento aberto, com a trava: o cancelamento não deixa nenhum para trás.
    const alteradas = ROTAS_ALTERADAS.map((r) => `${r.metodo} ${r.caminho}`);
    for (const c of ['POST /clinical/encounters/:id/prescriptions', 'POST /clinical/encounters/:id/exams', 'POST /clinical/encounters/:id/protocol-exams']) expect(alteradas).toContain(c);
    expect(ROTAS_ALTERADAS.filter((r) => r.academico).map((r) => `${r.metodo} ${r.caminho}`)).toEqual([
      'GET /clinical/encounters/:id',
      'POST /clinical/encounters/:id/notes',
      'PATCH /clinical/notes/:id',
      'DELETE /clinical/notes/:id',
      'POST /clinical/encounters/:id/close',
      'GET /pops',
      'GET /pops/:id',
    ]);
    // As rotas da sessão do acadêmico não repetem as do catálogo.
    const daSessao = ROTAS_DA_SESSAO_DO_ACADEMICO.map((r) => `${r.metodo} ${r.caminho}`);
    expect(daSessao.filter((c) => chaves.includes(c))).toEqual([]);
    expect(daSessao).toContain('GET /auth/me');
    // Validar documento está no menu de todos; o certificado digital, não (o acadêmico não assina).
    expect(daSessao).toContain('POST /signatures/validate');
    expect(daSessao.filter((c) => c.includes('/signatures/certificates') || c === 'POST /signatures/sign')).toEqual([]);
    // A chegada tardia muda a chegada da agenda: é da etapa que muda a chegada, ao lado de desfazer a chegada.
    expect(ROTAS_ATENDIMENTO.find((r) => r.caminho.endsWith('/chegada-tardia'))).toMatchObject({ etapa: 'API-ATENDIMENTO', caminho: '/atendimento/agendamentos/:id/chegada-tardia', entrada: 'ChegadaTardia' });
    expect(ROTAS_ATENDIMENTO.filter((r) => r.academico).map((r) => r.caminho)).toEqual([
      '/atendimento/lista',
      '/atendimento/encounters/:id',
      '/atendimento/notes/:id/procedimentos',
      '/atendimento/procedimentos/critica',
      '/atendimento/sigtap',
      '/atendimento/cid',
      '/atendimento/preceptores',
      '/atendimento/encounters/:id/academico',
      '/atendimento/encounters/:id/preceptor',
      '/atendimento/notes/:id/enviar',
    ]);
  });

  it('tem os erros com o status e a mensagem', () => {
    expect(ERROS_ATENDIMENTO.ATENDIMENTO_ABERTO.status).toBe(409);
    expect(ERROS_ATENDIMENTO.SEM_REGISTRO).toEqual({ status: 422, mensagem: 'Não há registro clínico assinado nem enviado ao preceptor neste atendimento' });
    expect(codigoDoCancelamento('PRAZO')).toBe('CANCELAMENTO_PRAZO');
    expect(ERROS_ATENDIMENTO.CANCELAMENTO_PRAZO).toEqual({ status: 422, mensagem: 'A chegada só se desfaz até 7 dias depois do agendamento' });
    expect(ERROS_ATENDIMENTO.ACADEMICO_NAO_ASSINA.status).toBe(403);
    expect(ERROS_ATENDIMENTO.CANCELAMENTO_RASCUNHO_DE_OUTRO.status).toBe(422);
    expect(ERROS_ATENDIMENTO.CANCELAMENTO_REGULACAO_REALIZADA.status).toBe(422);
    expect(Object.keys(AUDITORIA_ATENDIMENTO).every((a) => /^[a-z0-9]+\.[a-z_]+$/.test(a))).toBe(true);
  });
});

describe('paridade com a migração 0038', () => {
  const sql = readFileSync(new URL('../../database/prisma/tenant/migrations/0038_atendimento/migration.sql', import.meta.url), 'utf8');
  const lista = (restricao: string): string[] => {
    const trecho = sql.slice(sql.indexOf(`CONSTRAINT ${restricao} CHECK`));
    const dentro = trecho.slice(trecho.indexOf('IN (') + 4, trecho.indexOf(')', trecho.indexOf('IN (')));
    return [...dentro.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]!);
  };

  it('tem nos CHECK os mesmos códigos das regras', () => {
    expect(lista('referral_events_tipo').sort()).toEqual(Object.keys(EVENTOS_ENCAMINHAMENTO).sort());
    expect(lista('referrals_situacao').sort()).toEqual(Object.keys(SITUACOES_ENCAMINHAMENTO).sort());
    expect(lista('production_records_origem').sort()).toEqual(Object.keys(ORIGENS_PRODUCAO).sort());
    expect(lista('appointment_events_tipo').sort()).toEqual(Object.keys(EVENTOS_AGENDAMENTO).sort());
    expect(lista('appointment_events_canal').sort()).toEqual(Object.keys(CANAIS_AGENDAMENTO).sort());
    expect(lista('appointments_canal').sort()).toEqual(Object.keys(CANAIS_AGENDAMENTO).sort());
    const interno = sql.match(/WHEN 'INTERNO' THEN status IN \(([^)]*)\)/)![1]!;
    expect([...interno.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])).toEqual([...SITUACOES_DA_VIA.INTERNO]);
    const externo = sql.match(/ELSE status IN \(([^)]*)\)/)![1]!;
    expect([...externo.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1])).toEqual([...SITUACOES_DA_VIA.EXTERNO]);
  });

  it('não muda migração publicada nem cita o papel novo na mesma transação', () => {
    const semComentarios = sql
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n');
    expect(semComentarios.match(/'ACADEMICO'/g)).toHaveLength(1);
    expect(semComentarios).not.toMatch(/\bDROP TABLE\b/);
  });
});
