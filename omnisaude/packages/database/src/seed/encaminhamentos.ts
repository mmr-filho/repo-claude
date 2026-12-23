import {
  completeCpf,
  dentroDoHorizonte,
  diaDaSemana,
  feriadoNacional,
  fechamentosDoDia,
  gerarDia,
  instanteLocal,
  localDateString,
  modoDoTurno,
  normalizarCid,
  primeiraVagaLivre,
  protocoloEncaminhamento,
  reservasDoDia,
  situacaoDepoisDoAcompanhamento,
  SITUACOES_ATIVAS,
  SITUACOES_QUE_OCUPAM,
  somarDias,
  tipoDoAtendimentoDaAgenda,
  validarAcompanhamento,
  verificarProtocolo,
  type AgendamentoDoDia,
  type BloqueioVigente,
  type DiaGerado,
  type FeriadoCadastrado,
  type SituacaoAgendamento,
  type SituacaoEncaminhamento,
  type VagaComOcupacao,
  type VersaoDaGrade,
} from '@omnisaude/shared';
import { appendAudit } from '../audit';
import type { Prisma, PrismaClient as TenantClient, Role } from '../generated/tenant/client';
import { DEMO_TENANT, DESTINOS_DEMO, ENCAMINHAMENTOS_DEMO, PATIENTS, STAFF, UNITS, type AtorDemo, type EncaminhamentoDemo, type MomentoDemo, type PassoEncaminhamentoDemo, type SoapDemo, type UnitKey } from './fixtures';

/**
 * Destinos e encaminhamentos sintéticos da demonstração (Fase 1, entrega 3), para a fonte "Encaminhamentos" do construtor
 * de relatórios (entrega 5) ter dados na demonstração publicada. A carga (seedDemo) cria tudo na instituição nova; a
 * complementação da partida (completarDemo) cria o mesmo na demonstração já populada só quando ela não tem nenhum
 * encaminhamento nem destino da gestão (os destinos que a migração 0038 trouxe, intocados, não contam): nunca duplica,
 * nunca muda nem recria o que existe ou foi desativado.
 *
 * Os dados seguem as regras do serviço de encaminhamentos (EncaminhamentosService, apps/api): o protocolo
 * ENC-AAAA-NNNNNN com a sequência referrals_code_seq, a situação inicial pela via, o histórico em referral_events (o
 * usuário, o papel e a unidade da sessão, a situação de antes e de depois), a prioridade, o CBO do destino e o de quem
 * encaminha, as pendências do protocolo pelos exames da pessoa e o interno marcado como a marcação faz: o primeiro horário
 * livre da grade com os fechamentos, a linha do dia, o canal ENCAMINHADO, a unidade de quem encaminha como solicitante e o
 * evento MARCADO com o protocolo. O atendimento de origem fica encerrado com o registro assinado (a trilha de auditoria,
 * como o histórico clínico da carga). Tudo numa transação com uma trava consultiva: duas partidas ao mesmo tempo esperam
 * uma pela outra, e a segunda acha o que a primeira criou. O que falta na demonstração (a pessoa falecida ou unificada, a
 * agenda encerrada, o horário livre) tira só o encaminhamento que dependia dele; sem nenhum, nada fica gravado.
 */

type Tx = Prisma.TransactionClient;

export interface EncaminhamentosDaDemo {
  /** Códigos dos destinos criados no catálogo. */
  destinos: string[];
  /** Protocolos dos encaminhamentos criados, na ordem da emissão. */
  encaminhamentos: string[];
  /** Por que não criou nada (nulo quando criou). */
  motivo: string | null;
}

/** Quem faz, como a sessão da API: o usuário, a unidade e o papel e o CBO da lotação ativa nela. */
interface Ator {
  usuarioId: string;
  unidadeId: string;
  papel: Role;
  cbo: string;
}

interface Destino {
  id: string;
  code: string;
  name: string;
  route: string;
  cbo: string | null;
  unitId: string | null;
  slotType: string | null;
  protocol: string | null;
}

interface AgendaDoDestino {
  id: string;
  codigo: number;
  unidadeId: string;
  profissionalId: string;
  cbo: string;
  horizonteDias: number;
  versoes: VersaoDaGrade[];
  profissionalAtivo: boolean;
  /** A lotação ativa do profissional da agenda na unidade dela (o papel e o CBO do registro do atendimento). */
  lotacao: { papel: Role; cbo: string } | null;
}

interface Marcacao {
  agenda: AgendaDoDestino;
  data: string;
  dia: DiaGerado;
  vaga: VagaComOcupacao;
  posicao: number;
}

type Ocupacao = AgendamentoDoDia & { agendaId: string; data: string };

const MINUTO = 60_000;
/** Dias corridos em que a marcação procura o primeiro horário livre do destino. */
const DIAS_DE_BUSCA = 30;
/** O agendamento do passado com a chegada ou a falta: o horário terminou (a falta é lançada 3 horas depois dele). */
const DEPOIS_DO_HORARIO = 3 * 60 * MINUTO;
const DESTINO = { id: true, code: true, name: true, route: true, cbo: true, unitId: true, slotType: true, protocol: true } as const;

/** Desfaz a transação sem erro: a demonstração não tem o que os encaminhamentos pedem. */
class SemDados extends Error {}

const dataDb = (data: string) => new Date(`${data}T00:00:00.000Z`);
const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const depois = (d: Date, minutos: number) => new Date(d.getTime() + minutos * MINUTO);
const json = (v: Record<string, unknown>) => v as Prisma.InputJsonObject;

/** O instante `horario` do n-ésimo dia útil (sem sábado, domingo nem feriado nacional) depois (n > 0) ou antes (n < 0) de `agora`. */
export function diaUtilDaDemo(agora: Date, n: number, horario: string, fuso: string = DEMO_TENANT.timeZone): Date {
  let data = localDateString(agora, fuso);
  for (let k = 0; k < Math.abs(n); ) {
    data = somarDias(data, Math.sign(n));
    if (diaDaSemana(data) % 6 !== 0 && !feriadoNacional(data)) k++;
  }
  return instanteLocal(data, horario, fuso);
}

/**
 * Cria os destinos e os encaminhamentos da demonstração (ENCAMINHAMENTOS_DEMO, relativos a `agora`) se a instituição não
 * tem nenhum encaminhamento nem destino da gestão; senão, não faz nada e diz o motivo.
 */
export async function criarEncaminhamentosDemo(db: TenantClient, o: { agora?: Date; fuso?: string } = {}): Promise<EncaminhamentosDaDemo> {
  const agora = o.agora ?? new Date();
  const fuso = o.fuso ?? DEMO_TENANT.timeZone;
  try {
    return await db.$transaction((tx) => carga(tx, agora, fuso), { maxWait: 60_000, timeout: 300_000 });
  } catch (err) {
    if (err instanceof SemDados) return { destinos: [], encaminhamentos: [], motivo: err.message };
    throw err;
  }
}

/**
 * A instituição já tem encaminhamento ou destino da gestão: o criado ou alterado (inclusive desativado) pela tela, que
 * grava quem criou e muda updated_at. Os destinos da migração 0038 não têm autor e nunca mudaram.
 */
async function impedimento(tx: Tx): Promise<string | null> {
  if (await tx.referral.findFirst({ select: { id: true } })) return 'a instituição já tem encaminhamentos';
  const [daGestao] = await tx.$queryRaw<{ code: string }[]>`
    SELECT code FROM referral_destinations WHERE created_by IS NOT NULL OR updated_at <> created_at LIMIT 1`;
  if (daGestao) return 'a instituição já tem destinos cadastrados ou alterados pela gestão';
  const repetido = await tx.referralDestination.findFirst({ where: { code: { in: DESTINOS_DEMO.map((d) => d.code) } }, select: { code: true } });
  if (repetido) return `o destino ${repetido.code} já existe no catálogo`;
  return null;
}

async function carga(tx: Tx, agora: Date, fuso: string): Promise<EncaminhamentosDaDemo> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('omnisaude_demo_encaminhamentos'))`;
  const motivo = await impedimento(tx);
  if (motivo) return { destinos: [], encaminhamentos: [], motivo };
  const momento = (m: MomentoDemo) => diaUtilDaDemo(agora, m[0], m[1], fuso);

  // ── A demonstração: unidades, equipe (lotações ativas) e pessoas (sem as falecidas e as unificadas) ──
  const unidades = await tx.unit.findMany({ where: { cnes: { in: UNITS.map((u) => u.cnes) } }, select: { id: true, cnes: true } });
  const unidade = new Map<UnitKey, string>();
  for (const u of UNITS) {
    const r = unidades.find((x) => x.cnes === u.cnes);
    if (r) unidade.set(u.key, r.id);
  }
  const usuarios = await tx.user.findMany({ where: { cpf: { in: STAFF.map((s) => s.cpf) } }, select: { id: true, cpf: true, assignments: { where: { active: true }, select: { unitId: true, role: true, cbo: true } } } });
  const ator = ([chave, uk]: AtorDemo): Ator | null => {
    const s = STAFF.find((x) => x.key === chave);
    const u = s && usuarios.find((x) => x.cpf === s.cpf);
    const unidadeId = unidade.get(uk);
    const papel = s?.assignments.find((a) => a.unit === uk)?.role;
    const l = u && u.assignments.find((x) => x.unitId === unidadeId && x.role === papel);
    return u && l && unidadeId ? { usuarioId: u.id, unidadeId, papel: l.role, cbo: l.cbo } : null;
  };
  const pessoas = await tx.patient.findMany({ where: { cpf: { in: PATIENTS.map((p) => completeCpf(p.cpfBase)) } }, select: { id: true, cpf: true, deceasedAt: true, mergedIntoId: true } });
  const paciente = new Map<string, string>();
  for (const p of PATIENTS) {
    const r = pessoas.find((x) => x.cpf === completeCpf(p.cpfBase));
    if (r && !r.deceasedAt && !r.mergedIntoId) paciente.set(p.key, r.id);
  }
  const usuarioDe = (chave: string) => usuarios.find((x) => x.cpf === STAFF.find((s) => s.key === chave)?.cpf)?.id ?? null;

  // ── Destinos: os da gestão da demonstração e os externos da migração 0038 que os encaminhamentos usam ──
  const destinos: string[] = [];
  const cadastroEm = momento([-20, '08:00']);
  for (const d of DESTINOS_DEMO) {
    const unitId = d.unit ? unidade.get(d.unit) : null;
    if (unitId === undefined) continue;
    await tx.referralDestination.create({
      data: {
        code: d.code,
        name: d.name,
        kind: d.kind,
        route: d.route,
        cbo: d.cbo,
        unitId,
        slotType: d.slotType ?? null,
        protocol: d.protocol ?? null,
        instructions: d.instructions,
        sortOrder: d.sortOrder,
        createdBy: usuarioDe('gestora'),
        createdAt: cadastroEm,
        updatedAt: cadastroEm,
      },
      select: { id: true },
    });
    destinos.push(d.code);
  }
  const lidos = await tx.referralDestination.findMany({ where: { code: { in: [...new Set(ENCAMINHAMENTOS_DEMO.map((e) => e.destino))] }, active: true }, select: DESTINO });
  const destino = new Map<string, Destino>(lidos.map((d) => [d.code, d]));

  // ── Encaminhamentos, na ordem da emissão (o código da sequência cresce com o tempo) ──
  const encaminhamentos: string[] = [];
  const roteiro = [...ENCAMINHAMENTOS_DEMO].sort((a, b) => momento(a.emitido).getTime() - momento(b.emitido).getTime());
  for (const e of roteiro) {
    const pacienteId = paciente.get(e.paciente);
    const quem = ator(e.por);
    const d = destino.get(e.destino);
    const atores = (e.passos ?? []).map((p) => ('por' in p ? ator(p.por) : null));
    if (!pacienteId || !quem || !d || (e.passos ?? []).some((p, i) => 'por' in p && !atores[i])) continue;
    const emitidoEm = momento(e.emitido);
    // A marcação na emissão: o mesmo instante (um milissegundo depois, para o histórico ficar na ordem).
    const marcadoEm = new Date(emitidoEm.getTime() + 1);
    let marcacao: Marcacao | null = null;
    if (e.marcarAPartirDe) {
      if (d.route !== 'INTERNO') throw new Error(`Roteiro da demonstração: ${e.chave} marca num destino externo`);
      const passado = (e.passos ?? []).some((p) => p.acao === 'CHEGADA' || p.acao === 'FALTA');
      marcacao = await procurarVaga(tx, { destino: d, pacienteId, solicitanteId: quem.unidadeId, marcadoEm, aPartirDe: momento(e.marcarAPartirDe), agora, fuso, passado });
      if (!marcacao) continue;
    }
    const protocolo = await encaminhar(tx, { e, d, pacienteId, quem, emitidoEm, marcadoEm, marcacao, atores, momento, fuso, abertoPor: ator(['recepcao', e.por[1]])?.usuarioId ?? quem.usuarioId });
    encaminhamentos.push(protocolo);
  }
  if (!encaminhamentos.length) throw new SemDados('a demonstração não tem as pessoas, a equipe ou as agendas dos encaminhamentos de exemplo');
  return { destinos, encaminhamentos, motivo: null };
}

/** Grava um encaminhamento do roteiro, com o atendimento de origem, a marcação e o que acontece depois. Devolve o protocolo. */
async function encaminhar(
  tx: Tx,
  a: {
    e: EncaminhamentoDemo;
    d: Destino;
    pacienteId: string;
    quem: Ator;
    emitidoEm: Date;
    marcadoEm: Date;
    marcacao: Marcacao | null;
    atores: (Ator | null)[];
    momento: (m: MomentoDemo) => Date;
    fuso: string;
    abertoPor: string;
  },
): Promise<string> {
  const { e, d, pacienteId, quem, emitidoEm, marcacao } = a;
  const cid = normalizarCid(e.cid);
  const urgencia = UNITS.find((u) => u.key === e.por[1])?.type === 'UPA';
  const inicioDoAtendimento = depois(emitidoEm, -15);
  const atendimento = await tx.encounter.create({
    data: {
      unitId: quem.unidadeId,
      patientId: pacienteId,
      kind: urgencia ? 'URGENCIA' : 'AMBULATORIAL',
      status: 'ENCERRADO',
      responsibleId: quem.usuarioId,
      mainCid: cid,
      outcome: 'ENCAMINHAMENTO',
      startedAt: inicioDoAtendimento,
      endedAt: depois(emitidoEm, 10),
      endedBy: quem.usuarioId,
      createdBy: a.abertoPor,
      createdAt: depois(emitidoEm, -15),
    },
    select: { id: true },
  });
  await registroAssinado(tx, { atendimentoId: atendimento.id, autor: quem, cid, soap: e.soap, assinadoEm: depois(emitidoEm, 8) });

  const [{ codigo }] = await tx.$queryRaw<{ codigo: number }[]>`SELECT nextval('referrals_code_seq')::int AS codigo`;
  const protocolo = protocoloEncaminhamento(Number(localDateString(emitidoEm, a.fuso).slice(0, 4)), codigo);
  const pendencias = d.protocol
    ? verificarProtocolo({ tipo: 'CONSULTA', codigo: d.protocol, criterios: [...e.criterios], prioridade: e.prioridade, justificativa: e.motivo }, await examesDoPaciente(tx, pacienteId, emitidoEm), emitidoEm).pendencias
    : [];
  const inicial: SituacaoEncaminhamento = d.route === 'EXTERNO' ? 'EMITIDO' : 'AGUARDANDO_VAGA';
  const { id } = await tx.referral.create({
    data: {
      code: codigo,
      protocol: protocolo,
      patientId: pacienteId,
      encounterId: atendimento.id,
      unitId: quem.unidadeId,
      destinationId: d.id,
      destinationName: d.name,
      route: d.route,
      cbo: d.cbo,
      requesterId: quem.usuarioId,
      requesterCbo: /^\d{6}$/.test(quem.cbo) ? quem.cbo : null,
      priority: e.prioridade,
      reason: e.motivo,
      cid,
      criteria: [...e.criterios],
      protocolIssues: pendencias,
      status: inicial,
      createdBy: quem.usuarioId,
      createdAt: emitidoEm,
      updatedAt: emitidoEm,
    },
    select: { id: true },
  });
  const evento = (x: { tipo: string; em: Date; por: Ator | null; de: SituacaoEncaminhamento | null; para: SituacaoEncaminhamento | null; observacao?: string | null; dados: Record<string, unknown> }) =>
    tx.referralEvent.create({
      data: {
        referralId: id,
        kind: x.tipo,
        at: x.em,
        userId: x.por?.usuarioId ?? null,
        role: x.por?.papel ?? null,
        unitId: x.por?.unidadeId ?? null,
        fromStatus: x.de,
        toStatus: x.para,
        notes: x.observacao?.trim() || null,
        data: json(x.dados),
      },
      select: { id: true },
    });
  const mudar = (data: Prisma.ReferralUncheckedUpdateInput) => tx.referral.update({ where: { id }, data, select: { id: true } });
  await evento({ tipo: 'CRIADO', em: emitidoEm, por: quem, de: null, para: inicial, dados: { atendimentoId: atendimento.id, destinoId: d.id, via: d.route, prioridade: e.prioridade } });

  let situacao: SituacaoEncaminhamento = inicial;
  let agendamentoId: string | null = null;
  if (marcacao) {
    agendamentoId = await marcar(tx, { m: marcacao, tipo: d.slotType!, pacienteId, quem, marcadoEm: a.marcadoEm, encaminhamento: { id, protocolo } });
    await mudar({ appointmentId: agendamentoId, status: 'AGENDADO', updatedAt: a.marcadoEm });
    await evento({
      tipo: 'AGENDADO',
      em: a.marcadoEm,
      por: quem,
      de: situacao,
      para: 'AGENDADO',
      dados: { agendamentoId, agendaId: marcacao.agenda.id, inicio: marcacao.vaga.inicio.toISOString() },
    });
    situacao = 'AGENDADO';
  }

  let ultimo = a.marcadoEm;
  for (const [i, p] of (e.passos ?? []).entries()) {
    const por = a.atores[i] ?? null;
    if (p.acao === 'CHEGADA' || p.acao === 'FALTA' || p.acao === 'CANCELADO_PELO_PACIENTE') {
      if (!marcacao || !agendamentoId) throw new Error(`Roteiro da demonstração: ${e.chave} muda um agendamento que não existe`);
      ultimo = await mudarAgendamento(tx, { passo: p, por, agendamentoId, m: marcacao, pacienteId, cid, momento: a.momento });
      continue;
    }
    const em = a.momento(p.em);
    if (em < ultimo) throw new Error(`Roteiro da demonstração: ${e.chave} tem um passo antes do anterior`);
    ultimo = em;
    if (p.acao === 'CANCELADO') {
      let agendamentoCancelado: string | null = null;
      if (agendamentoId && marcacao) {
        // O interno agendado desmarca primeiro o agendamento (o canal ENCAMINHADO, quem cancelou o encaminhamento).
        const ag = await tx.appointment.findUniqueOrThrow({ where: { id: agendamentoId }, select: { status: true, date: true } });
        if (SITUACOES_ATIVAS.includes(ag.status as SituacaoAgendamento) && dataTexto(ag.date) >= localDateString(em, a.fuso)) {
          await tx.appointment.update({
            where: { id: agendamentoId },
            data: { status: 'CANCELADO', cancelledAt: em, cancelledBy: por!.usuarioId, cancelChannel: 'ENCAMINHADO', cancelReason: p.motivo, updatedAt: em },
            select: { id: true },
          });
          await eventoDoAgendamento(tx, { agendamentoId, tipo: 'CANCELADO', em, por, canal: 'ENCAMINHADO', motivo: p.motivo, dados: { lote: null, ofertadaA: null } });
          agendamentoCancelado = agendamentoId;
        }
      }
      await mudar({ status: 'CANCELADO', cancelledAt: em, cancelledBy: por!.usuarioId, cancelReason: p.motivo, updatedAt: em });
      await evento({ tipo: 'CANCELADO', em, por, de: situacao, para: 'CANCELADO', observacao: p.motivo, dados: { agendamentoCancelado, agendamentoMantido: null } });
      situacao = 'CANCELADO';
      continue;
    }
    // O acompanhamento do externo, com as regras da tela e da API (situacaoDepoisDoAcompanhamento e validarAcompanhamento,
    // com o registro do passo como o agora): a realização não é depois do registro, e ela e a data marcada não são de
    // antes do dia da emissão (o mais antigo entre o encaminhamento e o início do atendimento de origem).
    const para: SituacaoEncaminhamento | null = d.route === 'EXTERNO' ? situacaoDepoisDoAcompanhamento(situacao, p.acao) : null;
    if (!para) throw new Error(`Roteiro da demonstração: ${e.chave} não pode registrar ${p.acao} com o encaminhamento ${situacao}`);
    const informado = p.acao === 'MARCADO_FORA' ? a.momento(p.marcadoPara) : p.acao === 'REALIZADO' ? a.momento(p.realizadoEm) : null;
    const recusa = validarAcompanhamento(
      {
        acao: p.acao,
        em: informado?.toISOString() ?? null,
        local: p.acao === 'MARCADO_FORA' ? p.local : null,
        codigoExterno: p.acao === 'MARCADO_FORA' ? p.codigoExterno : null,
        texto: p.acao === 'CONTRARREFERENCIA' ? p.texto : null,
      },
      situacao,
      em,
      { criadoEm: emitidoEm, inicioDoAtendimento, fuso: a.fuso },
    );
    if (recusa.length) throw new Error(`Roteiro da demonstração: ${e.chave} não pode registrar ${p.acao}: ${recusa.map((r) => r.mensagem).join('; ')}`);
    const mudou = para !== situacao ? { de: situacao, para } : { de: null, para: null };
    if (p.acao === 'MARCADO_FORA') {
      const marcadoPara = a.momento(p.marcadoPara);
      await mudar({ status: para, externalScheduledAt: marcadoPara, externalPlace: p.local, externalCode: p.codigoExterno, updatedAt: em });
      await evento({ tipo: p.acao, em, por, ...mudou, dados: { em: marcadoPara.toISOString(), local: p.local, codigoExterno: p.codigoExterno } });
    } else if (p.acao === 'REALIZADO') {
      const realizadoEm = a.momento(p.realizadoEm);
      await mudar({ status: para, performedAt: realizadoEm, updatedAt: em });
      await evento({ tipo: p.acao, em, por, ...mudou, dados: { em: realizadoEm.toISOString() } });
    } else {
      const atual = await tx.referral.findUniqueOrThrow({ where: { id }, select: { performedAt: true } });
      const realizadoEm = atual.performedAt ?? em;
      await mudar({ status: para, counterReferralAt: em, counterReferral: p.texto, performedAt: realizadoEm, updatedAt: em });
      await evento({ tipo: p.acao, em, por, ...mudou, observacao: p.texto, dados: { realizadoEm: realizadoEm.toISOString() } });
    }
    situacao = para;
  }
  return protocolo;
}

/** O registro SOAP assinado (rascunho, trilha de auditoria e assinatura), como o histórico clínico da carga. */
async function registroAssinado(tx: Tx, a: { atendimentoId: string; autor: { usuarioId: string; unidadeId: string; papel: Role; cbo: string }; cid: string | null; soap: SoapDemo; assinadoEm: Date }) {
  const nota = await tx.clinicalNote.create({
    data: {
      encounterId: a.atendimentoId,
      authorId: a.autor.usuarioId,
      role: a.autor.papel,
      cbo: a.autor.cbo,
      kind: 'SOAP',
      subjective: a.soap.s,
      objective: a.soap.o,
      assessment: a.soap.a,
      plan: a.soap.p,
      codes: a.cid ? [a.cid] : [],
      createdAt: a.assinadoEm,
    },
    select: { id: true },
  });
  const { hash } = await appendAudit(tx, {
    userId: a.autor.usuarioId,
    unitId: a.autor.unidadeId,
    role: a.autor.papel,
    ip: '10.0.0.10',
    mfa: true,
    action: 'prontuario.assinar',
    entityType: 'ClinicalNote',
    entityId: nota.id,
    payload: { encounterId: a.atendimentoId, soap: a.soap },
  });
  await tx.clinicalNote.update({ where: { id: nota.id }, data: { status: 'ASSINADO', signedAt: a.assinadoEm, auditHash: hash }, select: { id: true } });
}

/** Exames pedidos ou com resultado nos 12 meses antes da emissão (a verificação do protocolo, como o serviço faz). */
async function examesDoPaciente(tx: Tx, pacienteId: string, emitidoEm: Date) {
  const rows = await tx.examRequest.findMany({
    where: { patientId: pacienteId, status: { not: 'CANCELADO' }, requestedAt: { gte: new Date(emitidoEm.getTime() - 366 * 1440 * MINUTO), lte: emitidoEm } },
    select: { sigtapCode: true, analyte: true, requestedAt: true, resultAt: true },
  });
  return rows.map((x) => ({ sigtapCode: x.sigtapCode, analito: x.analyte, at: x.resultAt ?? x.requestedAt }));
}

// ─── Marcação no destino interno ──────────────────────────────────────────────

/** As agendas ativas do destino (a unidade e o CBO dele), com a grade, o profissional ativo e lotado e a lotação dele. */
async function agendasDoDestino(tx: Tx, d: Destino): Promise<AgendaDoDestino[]> {
  if (!d.unitId || !d.cbo) return [];
  const rows = await tx.schedule.findMany({
    where: { unitId: d.unitId, cbo: d.cbo, active: true },
    select: {
      id: true,
      code: true,
      unitId: true,
      professionalId: true,
      cbo: true,
      bookingHorizonDays: true,
      versions: {
        orderBy: { number: 'asc' },
        select: {
          id: true,
          number: true,
          validFrom: true,
          validTo: true,
          discardedAt: true,
          rules: {
            orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
            select: {
              id: true,
              weekday: true,
              startTime: true,
              endTime: true,
              slotMinutes: true,
              capacity: true,
              tickets: true,
              quotas: { select: { slotType: true, quota: true, type: { select: { sortOrder: true } } } },
              requesters: { orderBy: { quota: 'desc' }, select: { requestingUnitId: true, quota: true } },
            },
          },
        },
      },
    },
    orderBy: [{ name: 'asc' }, { code: 'asc' }],
  });
  const profissionais = [...new Set(rows.map((r) => r.professionalId))];
  const ativos = new Set((await tx.user.findMany({ where: { id: { in: profissionais }, active: true }, select: { id: true } })).map((u) => u.id));
  const lotacoes = await tx.userAssignment.findMany({ where: { userId: { in: profissionais }, unitId: d.unitId, active: true }, select: { userId: true, role: true, cbo: true }, orderBy: { id: 'asc' } });
  return rows.map((s) => {
    const l = lotacoes.find((x) => x.userId === s.professionalId && x.cbo === s.cbo) ?? lotacoes.find((x) => x.userId === s.professionalId) ?? null;
    return {
      id: s.id,
      codigo: s.code,
      unidadeId: s.unitId,
      profissionalId: s.professionalId,
      cbo: s.cbo,
      horizonteDias: s.bookingHorizonDays,
      versoes: s.versions.map((v) => ({
        id: v.id,
        numero: v.number,
        vigenciaDe: dataTexto(v.validFrom),
        vigenciaAte: v.validTo ? dataTexto(v.validTo) : null,
        descartada: v.discardedAt !== null,
        turnos: v.rules.map((r) => ({
          id: r.id,
          diaSemana: r.weekday,
          inicio: r.startTime.trim(),
          fim: r.endTime.trim(),
          modo: modoDoTurno({ fichas: r.tickets }),
          duracaoMin: r.slotMinutes,
          vagasPorHorario: r.capacity,
          fichas: r.tickets,
          cotas: [...r.quotas].sort((x, y) => x.type.sortOrder - y.type.sortOrder || x.slotType.localeCompare(y.slotType)).map((q) => ({ tipo: q.slotType, cota: q.quota })),
          reservas: r.requesters.map((x) => ({ unidadeId: x.requestingUnitId, vagas: x.quota })),
        })),
      })),
      profissionalAtivo: ativos.has(s.professionalId) && l !== null,
      lotacao: l ? { papel: l.role, cbo: l.cbo } : null,
    };
  });
}

/** Os feriados cadastrados (sem os removidos; os recorrentes de qualquer ano) e os bloqueios não desfeitos da unidade no período. */
async function fechamentosDaUnidade(tx: Tx, unidadeId: string, de: string, ate: string, fuso: string): Promise<{ feriados: FeriadoCadastrado[]; bloqueios: BloqueioVigente[] }> {
  const feriados = await tx.holiday.findMany({
    where: { removedAt: null, OR: [{ unitId: null }, { unitId: unidadeId }], AND: [{ OR: [{ date: { gte: dataDb(de), lte: dataDb(ate) } }, { recurring: true, date: { lte: dataDb(ate) } }] }] },
    select: { id: true, date: true, name: true, scope: true, kind: true, closes: true, unitId: true, recurring: true },
    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
  });
  const bloqueios = await tx.scheduleBlock.findMany({
    where: { undoneAt: null, unitId: unidadeId, startsAt: { lt: instanteLocal(ate, '24:00', fuso) }, endsAt: { gt: instanteLocal(de, '00:00', fuso) } },
    select: { id: true, scope: true, kind: true, scheduleId: true, professionalId: true, unitId: true, startsAt: true, endsAt: true, reason: true },
    orderBy: [{ startsAt: 'asc' }, { createdAt: 'asc' }],
  });
  return {
    feriados: feriados.map((f) => ({
      id: f.id,
      data: dataTexto(f.date),
      nome: f.name,
      abrangencia: f.scope as FeriadoCadastrado['abrangencia'],
      tipo: f.kind as FeriadoCadastrado['tipo'],
      fecha: f.closes,
      unidadeId: f.unitId,
      recorrente: f.recurring,
    })),
    bloqueios: bloqueios.map((b) => ({
      id: b.id,
      escopo: b.scope as BloqueioVigente['escopo'],
      tipo: b.kind as BloqueioVigente['tipo'],
      agendaId: b.scheduleId,
      profissionalId: b.professionalId,
      unidadeId: b.unitId,
      inicio: b.startsAt,
      fim: b.endsAt,
      motivo: b.reason,
    })),
  };
}

/**
 * O primeiro horário livre do destino a partir de `aPartirDe` (vagasLivres da API): as agendas ativas com o CBO na unidade
 * do destino, o dia montado pela grade com os fechamentos, os agendamentos que ocupam vaga (os desta carga também) e a
 * conferência da marcação (cota do tipo de vaga, reserva da solicitante, a pessoa já marcada no dia), no instante da
 * marcação. O interno que chega ou falta precisa de um horário que já passou; o que fica agendado, de um que não passou.
 */
async function procurarVaga(tx: Tx, a: { destino: Destino; pacienteId: string; solicitanteId: string; marcadoEm: Date; aPartirDe: Date; agora: Date; fuso: string; passado: boolean }): Promise<Marcacao | null> {
  const agendas = (await agendasDoDestino(tx, a.destino)).filter((x) => x.profissionalAtivo);
  if (!agendas.length || !a.destino.slotType) return null;
  const hoje = localDateString(a.marcadoEm, a.fuso);
  const desde = !a.passado && a.aPartirDe <= a.agora ? depois(a.agora, 1) : a.aPartirDe;
  const primeiro = [localDateString(desde, a.fuso), hoje].sort()[1]!;
  const ultimo = somarDias(primeiro, DIAS_DE_BUSCA);
  const fech = await fechamentosDaUnidade(tx, a.destino.unitId!, primeiro, ultimo, a.fuso);
  const ocupando = await agendamentosQueOcupam(
    tx,
    agendas.map((x) => x.id),
    primeiro,
    ultimo,
  );
  for (let data = primeiro; data <= ultimo; data = somarDias(data, 1)) {
    const livres: Marcacao[] = [];
    for (const agenda of agendas) {
      if (!dentroDoHorizonte(data, hoje, agenda.horizonteDias)) continue;
      const fechamentos = fechamentosDoDia({
        data,
        fuso: a.fuso,
        agenda: { id: agenda.id, profissionalId: agenda.profissionalId, unidadeId: agenda.unidadeId, encerradaAPartirDe: null },
        profissionalAtivo: agenda.profissionalAtivo,
        feriados: fech.feriados,
        bloqueios: fech.bloqueios,
      });
      const dia = gerarDia({ data, fuso: a.fuso, versoes: agenda.versoes, fechamentos });
      if (!dia.versao || dia.fechadoPor) continue;
      const doDia = ocupando.filter((x) => x.agendaId === agenda.id && x.data === data);
      const r = primeiraVagaLivre({ dia, agendamentos: doDia, tipo: a.destino.slotType, solicitanteId: a.solicitanteId, pacienteId: a.pacienteId, agora: a.marcadoEm, fuso: a.fuso, aPartirDe: desde });
      if (r) livres.push({ agenda, data, dia, vaga: r.vaga, posicao: r.posicao });
    }
    const m = livres.sort((x, y) => x.vaga.inicio.getTime() - y.vaga.inicio.getTime() || x.agenda.codigo - y.agenda.codigo)[0];
    if (!m) continue;
    if (a.passado && m.vaga.inicio.getTime() + DEPOIS_DO_HORARIO > a.agora.getTime()) return null;
    return m;
  }
  return null;
}

/** Os agendamentos que ocupam vaga (os ativos, a chegada e a falta) nas agendas e no período. */
async function agendamentosQueOcupam(tx: Tx, agendaIds: string[], de: string, ate: string): Promise<Ocupacao[]> {
  const rows = await tx.appointment.findMany({
    where: { scheduleId: { in: agendaIds }, date: { gte: dataDb(de), lte: dataDb(ate) }, status: { in: [...SITUACOES_QUE_OCUPAM] } },
    select: { id: true, scheduleId: true, date: true, startsAt: true, seat: true, ticket: true, kind: true, requestingUnitId: true, patientId: true, extra: true, status: true },
    orderBy: [{ startsAt: 'asc' }, { seat: 'asc' }, { code: 'asc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    agendaId: r.scheduleId,
    data: dataTexto(r.date),
    inicio: r.startsAt,
    posicao: r.seat,
    ficha: r.ticket,
    tipo: r.kind,
    solicitanteId: r.requestingUnitId,
    pacienteId: r.patientId,
    encaixe: r.extra,
    situacao: r.status as SituacaoAgendamento,
  }));
}

/**
 * Marca como marcarNaTransacao: a linha do dia criada se falta (com os totais e as reservas do dia montado; a que existe
 * fica como está), o agendamento na vaga (a posição e a ficha; o índice appointments_vaga_ocupada segura o resto), o canal
 * ENCAMINHADO, a solicitante e quem marcou, e o evento MARCADO com o id e o protocolo do encaminhamento.
 */
async function marcar(tx: Tx, a: { m: Marcacao; tipo: string; pacienteId: string; quem: Ator; marcadoEm: Date; encaminhamento: { id: string; protocolo: string } }): Promise<string> {
  const { agenda, data, dia, vaga, posicao } = a.m;
  const [criada] = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO schedule_days (id, schedule_id, date, version_id, capacity, blocked, offered, closed_reason, source)
    VALUES (gen_random_uuid(), ${agenda.id}::uuid, ${data}::date, ${dia.versao?.id ?? null}::uuid, ${dia.capacidade}::int, ${dia.bloqueadas}::int, ${dia.oferecidas}::int,
            ${dia.fechadoPor?.descricao ?? null}::text, 'GRADE')
    ON CONFLICT (schedule_id, date) DO NOTHING
    RETURNING id::text AS id`;
  if (criada) {
    const reservas = reservasDoDia(dia);
    if (reservas.length) await tx.scheduleDayRequester.createMany({ data: reservas.map((r) => ({ dayId: criada.id, requestingUnitId: r.unidadeId, quota: r.vagas })) });
  }
  const { id } = await tx.appointment.create({
    data: {
      scheduleId: agenda.id,
      unitId: agenda.unidadeId,
      requestingUnitId: a.quem.unidadeId,
      patientId: a.pacienteId,
      professionalId: agenda.profissionalId,
      date: dataDb(data),
      startsAt: vaga.inicio,
      endsAt: vaga.fim,
      seat: posicao,
      ticket: vaga.ficha,
      kind: a.tipo,
      channel: 'ENCAMINHADO',
      createdBy: a.quem.usuarioId,
      createdAt: a.marcadoEm,
      updatedAt: a.marcadoEm,
    },
    select: { id: true },
  });
  await eventoDoAgendamento(tx, {
    agendamentoId: id,
    tipo: 'MARCADO',
    em: a.marcadoEm,
    por: a.quem,
    canal: 'ENCAMINHADO',
    dados: {
      inicio: vaga.inicio.toISOString(),
      posicao,
      ficha: vaga.ficha,
      solicitanteId: a.quem.unidadeId,
      listaEsperaId: null,
      remarcacaoDe: null,
      encaminhamentoId: a.encaminhamento.id,
      protocolo: a.encaminhamento.protocolo,
    },
  });
  return id;
}

/**
 * O que acontece com o agendamento do interno (registrarChegada, falta e a resposta ao lembrete do WhatsApp na API): a
 * chegada abre o atendimento do profissional da agenda, encerrado com o registro assinado (realizado); a falta é lançada
 * pela recepção depois do horário; a pessoa desmarca pelo WhatsApp (sem autor). O encaminhamento continua AGENDADO: a
 * situação exibida segue o agendamento. Devolve o instante do último registro.
 */
async function mudarAgendamento(
  tx: Tx,
  a: {
    passo: PassoEncaminhamentoDemo;
    por: Ator | null;
    agendamentoId: string;
    m: Marcacao;
    pacienteId: string;
    cid: string | null;
    momento: (m: MomentoDemo) => Date;
  },
): Promise<Date> {
  const { passo: p, por, agendamentoId, m } = a;
  if (p.acao === 'CHEGADA') {
    if (!por || por.unidadeId !== m.agenda.unidadeId || !m.agenda.lotacao) throw new Error('Roteiro da demonstração: a chegada é registrada na unidade da agenda');
    const chegada = depois(m.vaga.inicio, -10);
    await tx.appointment.update({ where: { id: agendamentoId }, data: { status: 'ATENDIDO', arrivedAt: chegada, arrivedBy: por.usuarioId, updatedAt: chegada }, select: { id: true } });
    const atendimento = await tx.encounter.create({
      data: {
        unitId: m.agenda.unidadeId,
        patientId: a.pacienteId,
        kind: tipoDoAtendimentoDaAgenda(m.agenda.cbo),
        status: 'ENCERRADO',
        appointmentId: agendamentoId,
        responsibleId: m.agenda.profissionalId,
        mainCid: a.cid,
        outcome: 'ALTA',
        startedAt: chegada,
        endedAt: depois(m.vaga.inicio, 25),
        endedBy: m.agenda.profissionalId,
        createdBy: por.usuarioId,
        createdAt: chegada,
      },
      select: { id: true },
    });
    await eventoDoAgendamento(tx, { agendamentoId, tipo: 'CHEGADA', em: chegada, por, canal: 'RECEPCAO', dados: { atendimentoId: atendimento.id } });
    const profissional = { usuarioId: m.agenda.profissionalId, unidadeId: m.agenda.unidadeId, ...m.agenda.lotacao };
    await registroAssinado(tx, { atendimentoId: atendimento.id, autor: profissional, cid: a.cid, soap: p.soap, assinadoEm: depois(m.vaga.inicio, 20) });
    return depois(m.vaga.inicio, 25);
  }
  if (p.acao === 'FALTA') {
    if (!por || por.unidadeId !== m.agenda.unidadeId) throw new Error('Roteiro da demonstração: a falta é lançada na unidade da agenda');
    const em = new Date(m.vaga.inicio.getTime() + DEPOIS_DO_HORARIO);
    await tx.appointment.update({ where: { id: agendamentoId }, data: { status: 'FALTOU', noShowAt: em, noShowBy: por.usuarioId, updatedAt: em }, select: { id: true } });
    await eventoDoAgendamento(tx, { agendamentoId, tipo: 'FALTA', em, por, canal: 'RECEPCAO', dados: { baixa: false } });
    return em;
  }
  if (p.acao !== 'CANCELADO_PELO_PACIENTE') throw new Error(`Roteiro da demonstração: ${p.acao} não muda o agendamento`);
  const em = a.momento(p.em);
  if (em > m.vaga.inicio) throw new Error('Roteiro da demonstração: a pessoa desmarca antes do horário');
  const motivo = 'Cancelado pelo paciente via WhatsApp';
  await tx.appointment.update({
    where: { id: agendamentoId },
    data: { status: 'CANCELADO', cancelledAt: em, cancelledBy: null, cancelChannel: 'WHATSAPP', cancelReason: motivo, updatedAt: em },
    select: { id: true },
  });
  await eventoDoAgendamento(tx, { agendamentoId, tipo: 'CANCELADO', em, por: null, canal: 'WHATSAPP', motivo, dados: { lote: null, ofertadaA: null } });
  return em;
}

/** O evento do histórico do agendamento (appointment_events): quem (nulo: o cidadão), o canal, o motivo e o que mudou. */
function eventoDoAgendamento(tx: Tx, e: { agendamentoId: string; tipo: string; em: Date; por: Ator | null; canal: string; motivo?: string; dados: Record<string, unknown> }) {
  return tx.appointmentEvent.create({
    data: {
      appointmentId: e.agendamentoId,
      kind: e.tipo,
      at: e.em,
      userId: e.por?.usuarioId ?? null,
      role: e.por?.papel ?? null,
      unitId: e.por?.unidadeId ?? null,
      channel: e.canal,
      reason: e.motivo ?? null,
      data: json(e.dados),
    },
    select: { id: true },
  });
}
