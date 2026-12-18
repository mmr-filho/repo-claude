import {
  cboLabel,
  EVENTOS_AGENDAMENTO,
  horarioParaPaciente,
  localDateString,
  MODOS_AGENDA,
  NOMES_DIAS_SEMANA,
  diaDaSemana,
  rotuloDaVaga,
  telefonesParaAvisar,
  type CanalAgendamento,
  type ComprovanteAgendamento,
  type DetalheAgendamento,
  type EventoAgendamento,
  type EventoDoAgendamento,
  type ItemListaEspera,
  type UsuarioRef,
  type VagaOfertada,
} from '@omnisaude/shared';
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { toWinAnsi } from '../signatures/pdf';
import { carregarUsuarios, itensDeAgendamento, nomeDe, pacienteRef, unidadeRef } from './apresentacao';
import type { Db } from './vagas.service';

/**
 * As respostas dos agendamentos (agenda-api.ts, etapa AGENDAMENTOS): o detalhe com o histórico (DetalheAgendamento,
 * EventoDoAgendamento), o comprovante (ComprovanteAgendamento e o PDF), a lista de espera (ItemListaEspera) e o texto do
 * aviso do lote (Aviso). O detalhe traz os telefones (é onde se liga para a pessoa); o comprovante, só nome, CNS,
 * nascimento e prontuário; o aviso, nenhum dado de saúde (nem o profissional, nem a especialidade, nem o tipo de vaga).
 */

const dataTexto = (d: Date) => d.toISOString().slice(0, 10);
const usuario = (usuarios: ReadonlyMap<string, UsuarioRef>, id: string | null | undefined): UsuarioRef | null => (id ? (usuarios.get(id) ?? { id, nome: '' }) : null);

/** Os eventos dos agendamentos, do mais antigo para o mais novo. */
export async function eventosDosAgendamentos(db: Db, ids: readonly string[]): Promise<Map<string, EventoDoAgendamento[]>> {
  const out = new Map<string, EventoDoAgendamento[]>();
  if (!ids.length) return out;
  const rows = await db.appointmentEvent.findMany({ where: { appointmentId: { in: [...ids] } }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
  const [usuarios, unidades] = await Promise.all([
    carregarUsuarios(
      db,
      rows.map((r) => r.userId),
    ),
    db.unit.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.unitId).filter((x): x is string => !!x))] } }, select: { id: true, cnes: true, name: true, external: true } }),
  ]);
  const unidade = new Map(unidades.map((u) => [u.id, unidadeRef(u)]));
  for (const r of rows) {
    const e: EventoDoAgendamento = {
      id: r.id,
      tipo: r.kind as EventoAgendamento,
      rotulo: EVENTOS_AGENDAMENTO[r.kind as EventoAgendamento] ?? r.kind,
      em: r.at.toISOString(),
      usuario: usuario(usuarios, r.userId),
      papel: r.role,
      unidade: r.unitId ? (unidade.get(r.unitId) ?? { id: r.unitId, cnes: '', nome: '', externa: false }) : null,
      canal: r.channel as CanalAgendamento,
      motivo: r.reason,
      dados: (r.data ?? {}) as Record<string, unknown>,
    };
    out.set(r.appointmentId, [...(out.get(r.appointmentId) ?? []), e]);
  }
  return out;
}

/**
 * O agendamento com a pessoa (telefones e nome civil), quem marcou, o encaixe, o cancelamento, a falta, a solicitação
 * da regulação, o código anterior e o histórico, na ordem pedida.
 */
export async function detalhesDeAgendamento(db: Db, ids: readonly string[], opcoes: { fuso: string; agora: Date; podeMarcar: boolean; fimDoTurno?: ReadonlyMap<string, Date | null> }): Promise<DetalheAgendamento[]> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return [];
  const [itens, rows, eventos, solicitacoes] = await Promise.all([
    itensDeAgendamento(db, unicos, opcoes),
    db.appointment.findMany({
      where: { id: { in: unicos } },
      select: {
        id: true,
        createdBy: true,
        createdAt: true,
        extraAuthorizedBy: true,
        extraReason: true,
        cancelledAt: true,
        cancelledBy: true,
        cancelChannel: true,
        cancelReason: true,
        noShowAt: true,
        noShowBy: true,
        legacySource: true,
        legacyCode: true,
        patient: { select: { name: true, phone: true, landlinePhone: true, messagePhone: true } },
      },
    }),
    eventosDosAgendamentos(db, unicos),
    db.regulationRequest.findMany({ where: { appointmentId: { in: unicos } }, select: { id: true, protocol: true, appointmentId: true } }),
  ]);
  const porId = new Map(rows.map((r) => [r.id, r]));
  const usuarios = await carregarUsuarios(
    db,
    rows.flatMap((r) => [r.createdBy, r.extraAuthorizedBy, r.cancelledBy, r.noShowBy]),
  );
  const regulacao = new Map(solicitacoes.map((s) => [s.appointmentId!, { id: s.id, protocolo: s.protocol }]));
  const detalhes = itens.map((item): DetalheAgendamento => {
    const r = porId.get(item.id)!;
    return {
      ...item,
      paciente: { ...item.paciente, nomeCivil: r.patient.name, telefones: telefonesParaAvisar(r.patient) },
      marcadoPor: usuario(usuarios, r.createdBy),
      marcadoEm: r.createdAt.toISOString(),
      encaixeAutorizadoPor: usuario(usuarios, r.extraAuthorizedBy),
      motivoEncaixe: r.extraReason,
      canceladoEm: r.cancelledAt?.toISOString() ?? null,
      canceladoPor: usuario(usuarios, r.cancelledBy),
      canalCancelamento: (r.cancelChannel as CanalAgendamento | null) ?? null,
      motivoCancelamento: r.cancelReason,
      faltaEm: r.noShowAt?.toISOString() ?? null,
      faltaPor: usuario(usuarios, r.noShowBy),
      regulacao: regulacao.get(item.id) ?? null,
      legado: r.legacySource && r.legacyCode ? { sistema: r.legacySource, codigo: r.legacyCode } : null,
      eventos: eventos.get(item.id) ?? [],
    };
  });
  const ordem = new Map(ids.map((id, i) => [id, i]));
  return detalhes.sort((a, b) => (ordem.get(a.id) ?? 0) - (ordem.get(b.id) ?? 0));
}

// ─── Lista de espera ──────────────────────────────────────────────────────────

/**
 * Os itens da lista de espera com a pessoa (PacienteRef: sem CPF nem telefones, com o prontuário na unidade da lista) e,
 * quando houve oferta, a vaga oferecida: a agenda, o dia, o início, a ficha e se era encaixe do agendamento cancelado,
 * sem a pessoa que cancelou. O agendamento que não existe mais (a coluna não tem chave estrangeira) dá null.
 */
export async function itensListaEspera(
  db: Db,
  entradas: readonly { id: string; unitId: string; cbo: string; patientId: string; priority: number; reason: string | null; status: string; offeredAppointmentId: string | null; createdAt: Date }[],
  agora: Date,
): Promise<ItemListaEspera[]> {
  if (!entradas.length) return [];
  const pacientes = [...new Set(entradas.map((e) => e.patientId))];
  const ofertados = [...new Set(entradas.flatMap((e) => (e.offeredAppointmentId ? [e.offeredAppointmentId] : [])))];
  const [pessoas, prontuarios, ofertas] = await Promise.all([
    db.patient.findMany({ where: { id: { in: pacientes } }, select: { id: true, name: true, socialName: true, cns: true, birthDate: true, sex: true, deceasedAt: true, legacyCode: true } }),
    db.patientRecord.findMany({
      where: { patientId: { in: pacientes }, unitId: { in: [...new Set(entradas.map((e) => e.unitId))] } },
      orderBy: [{ createdAt: 'asc' }, { number: 'asc' }],
      select: { patientId: true, unitId: true, number: true },
    }),
    ofertados.length
      ? db.appointment.findMany({
          where: { id: { in: ofertados } },
          select: { id: true, date: true, startsAt: true, ticket: true, extra: true, schedule: { select: { id: true, code: true, name: true } } },
        })
      : [],
  ]);
  const vaga = new Map<string, VagaOfertada>(
    ofertas.map((a) => [a.id, { agenda: { id: a.schedule.id, codigo: a.schedule.code, nome: a.schedule.name }, data: dataTexto(a.date), inicio: a.startsAt.toISOString(), ficha: a.ticket, encaixe: a.extra }]),
  );
  const pessoa = new Map(pessoas.map((p) => [p.id, p]));
  const prontuario = new Map<string, string>();
  for (const p of prontuarios) if (!prontuario.has(`${p.patientId}|${p.unitId}`)) prontuario.set(`${p.patientId}|${p.unitId}`, p.number);
  return entradas.flatMap((e) => {
    const p = pessoa.get(e.patientId);
    if (!p) return [];
    return [
      {
        id: e.id,
        paciente: pacienteRef(p, prontuario.get(`${e.patientId}|${e.unitId}`) ?? null, agora),
        cbo: e.cbo,
        prioridade: e.priority,
        motivo: e.reason,
        situacao: e.status as ItemListaEspera['situacao'],
        ofertadoAgendamentoId: e.offeredAppointmentId,
        vagaOfertada: e.offeredAppointmentId ? (vaga.get(e.offeredAppointmentId) ?? null) : null,
        criadoEm: e.createdAt.toISOString(),
      },
    ];
  });
}

// ─── Aviso do lote ────────────────────────────────────────────────────────────

const ddmm = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}`;
const semPontoFinal = (s: string) => s.trim().replace(/[.!?;:,\s]+$/, '');

/** "12/01 às 07:20" ou, na ficha, "12/01 às 07:00, ficha 5" (horarioParaPaciente). */
function quandoParaPaciente(v: { inicio: Date; ficha: number | null }, fuso: string): string {
  return `${ddmm(localDateString(v.inicio, fuso))} às ${horarioParaPaciente(v, fuso)}`;
}

/**
 * O texto do aviso do remanejamento ou do cancelamento em lote: a data e a hora de antes e de depois, a unidade e o
 * motivo, sem o profissional, a especialidade nem o tipo de vaga (o telefone de recado pode ser de outra pessoa).
 */
export function textoDoAviso(a: { unidade: string; antes: { inicio: Date; ficha: number | null }; depois: { inicio: Date; ficha: number | null } | null; motivo: string }, fuso: string): string {
  const de = `Sua consulta de ${quandoParaPaciente(a.antes, fuso)} na ${a.unidade}`;
  const motivo = `Motivo: ${semPontoFinal(a.motivo)}.`;
  if (a.depois) return `${de} foi remarcada para ${quandoParaPaciente(a.depois, fuso)}. ${motivo}`;
  return `${de} foi cancelada. ${motivo} Procure a unidade para marcar de novo.`;
}

// ─── Comprovante ──────────────────────────────────────────────────────────────

/** Os dados do comprovante: sem CPF nem telefone da pessoa (o papel sai da unidade com ela). */
export async function comprovanteDoAgendamento(db: Db, id: string, opcoes: { fuso: string; agora: Date; instituicao: string; emitidoPor: string }): Promise<ComprovanteAgendamento | null> {
  const a = await db.appointment.findUnique({
    where: { id },
    include: {
      schedule: { select: { id: true, code: true, name: true, cbo: true, instructions: true, professionalId: true, unit: { select: { id: true, cnes: true, name: true, external: true, address: true, phone: true } } } },
      patient: { select: { name: true, socialName: true, cns: true, birthDate: true } },
      slotType: { select: { label: true } },
    },
  });
  if (!a) return null;
  const [profissional, lotacao, prontuario] = await Promise.all([
    db.user.findUnique({ where: { id: a.professionalId }, select: { name: true, socialName: true } }),
    db.userAssignment.findFirst({ where: { userId: a.professionalId, unitId: a.unitId, council: { not: null } }, orderBy: [{ active: 'desc' }], select: { council: true } }),
    db.patientRecord.findFirst({ where: { patientId: a.patientId, unitId: a.unitId }, orderBy: [{ createdAt: 'asc' }, { number: 'asc' }], select: { number: true } }),
  ]);
  const u = a.schedule.unit;
  return {
    instituicao: opcoes.instituicao,
    unidade: { ...unidadeRef(u), endereco: u.address, telefone: u.phone },
    codigo: a.code,
    data: dataTexto(a.date),
    rotulo: rotuloDaVaga({ inicio: a.startsAt, ficha: a.ticket }, opcoes.fuso),
    inicio: a.startsAt.toISOString(),
    modo: a.ticket !== null ? 'ORDEM_CHEGADA' : 'HORA_MARCADA',
    tipo: a.slotType.label,
    encaixe: a.extra,
    agenda: { id: a.schedule.id, codigo: a.schedule.code, nome: a.schedule.name },
    profissional: { nome: profissional ? nomeDe(profissional) : '', ocupacao: cboLabel(a.schedule.cbo) ?? null, conselho: lotacao?.council ?? null },
    paciente: { nome: nomeDe(a.patient), cns: a.patient.cns, nascimento: dataTexto(a.patient.birthDate), prontuario: prontuario?.number ?? null },
    orientacoes: a.schedule.instructions,
    emitidoEm: opcoes.agora.toISOString(),
    emitidoPor: opcoes.emitidoPor,
  };
}

const PAGINA = { largura: 595.28, altura: 841.89, margem: 56 } as const;
const ddmmaaaa = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}/${data.slice(0, 4)}`;

/** Quebra o texto em linhas que cabem na largura (WinAnsi: o que a fonte padrão não tem vira "?"). */
function linhas(texto: string, fonte: PDFFont, tamanho: number, largura: number): string[] {
  const out: string[] = [];
  for (const paragrafo of toWinAnsi(texto).split('\n')) {
    let linha = '';
    for (const palavra of paragrafo.split(/\s+/).filter(Boolean)) {
      const candidata = linha ? `${linha} ${palavra}` : palavra;
      if (fonte.widthOfTextAtSize(candidata, tamanho) <= largura || !linha) linha = candidata;
      else {
        out.push(linha);
        linha = palavra;
      }
    }
    out.push(linha);
  }
  return out;
}

/**
 * O comprovante em PDF (pdf-lib, fontes padrão): a unidade com o endereço e o telefone, o código, o dia e o horário
 * como a pessoa lê (na ficha, o começo do turno e a ficha), o tipo, o profissional com o conselho, a pessoa (nome, CNS,
 * nascimento e prontuário: sem CPF nem telefone) e as orientações da agenda.
 */
export async function pdfDoComprovante(c: ComprovanteAgendamento, fuso: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(toWinAnsi(`Comprovante de agendamento ${c.codigo}`));
  doc.setCreator('OmniSaúde');
  doc.setProducer('OmniSaúde');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  const largura = PAGINA.largura - PAGINA.margem * 2;
  let pagina: PDFPage = doc.addPage([PAGINA.largura, PAGINA.altura]);
  let y = PAGINA.altura - PAGINA.margem;
  const escrever = (texto: string, o: { tamanho?: number; negrito?: boolean; centro?: boolean; cor?: [number, number, number]; depois?: number } = {}) => {
    const tamanho = o.tamanho ?? 11;
    const fonte = o.negrito ? negrito : regular;
    for (const linha of linhas(texto, fonte, tamanho, largura)) {
      if (y - tamanho * 1.4 < PAGINA.margem) {
        pagina = doc.addPage([PAGINA.largura, PAGINA.altura]);
        y = PAGINA.altura - PAGINA.margem;
      }
      const x = o.centro ? PAGINA.margem + (largura - fonte.widthOfTextAtSize(linha, tamanho)) / 2 : PAGINA.margem;
      pagina.drawText(linha, { x, y: y - tamanho, size: tamanho, font: fonte, color: rgb(...(o.cor ?? [0.1, 0.1, 0.1])) });
      y -= tamanho * 1.4;
    }
    y -= o.depois ?? 0;
  };
  const linhaHorizontal = () => {
    y -= 6;
    pagina.drawLine({ start: { x: PAGINA.margem, y }, end: { x: PAGINA.largura - PAGINA.margem, y }, thickness: 0.6, color: rgb(0.6, 0.6, 0.6) });
    y -= 10;
  };
  const campo = (rotulo: string, valor: string) => escrever(`${rotulo}: ${valor}`);

  escrever(c.instituicao, { tamanho: 10, centro: true, cor: [0.35, 0.35, 0.35] });
  escrever(c.unidade.nome, { tamanho: 13, negrito: true, centro: true });
  const contato = [c.unidade.endereco, c.unidade.telefone ? `Telefone ${c.unidade.telefone}` : null, `CNES ${c.unidade.cnes}`].filter(Boolean).join(' · ');
  escrever(contato, { tamanho: 9, centro: true, cor: [0.35, 0.35, 0.35], depois: 10 });
  escrever('COMPROVANTE DE AGENDAMENTO', { tamanho: 15, negrito: true, centro: true, depois: 2 });
  escrever(`Agendamento nº ${c.codigo}`, { tamanho: 10, centro: true, cor: [0.35, 0.35, 0.35] });
  linhaHorizontal();

  const inicio = new Date(c.inicio);
  const ficha = c.modo === 'ORDEM_CHEGADA' ? Number(c.rotulo.replace(/\D/g, '')) || null : null;
  escrever(`${NOMES_DIAS_SEMANA[diaDaSemana(c.data)]}, ${ddmmaaaa(c.data)}`, { tamanho: 14, negrito: true });
  if (ficha !== null) {
    const chegada = horarioParaPaciente({ inicio, ficha }, fuso).split(',')[0]!;
    escrever(`Ficha ${ficha} · chegar a partir das ${chegada} (ordem de chegada)`, { tamanho: 13, negrito: true, depois: 4 });
  } else escrever(`Horário: ${horarioParaPaciente({ inicio, ficha: null }, fuso)} (${MODOS_AGENDA.HORA_MARCADA.toLowerCase()})`, { tamanho: 13, negrito: true, depois: 4 });
  campo('Tipo', `${c.tipo}${c.encaixe ? ' (encaixe)' : ''}`);
  campo('Agenda', c.agenda.nome);
  campo('Profissional', [c.profissional.nome, c.profissional.ocupacao, c.profissional.conselho].filter(Boolean).join(' · '));
  linhaHorizontal();

  escrever('Pessoa', { negrito: true, tamanho: 12, depois: 2 });
  campo('Nome', c.paciente.nome);
  campo('Nascimento', ddmmaaaa(c.paciente.nascimento));
  campo('CNS', c.paciente.cns ?? 'não informado');
  if (c.paciente.prontuario) campo('Prontuário', c.paciente.prontuario);
  linhaHorizontal();

  escrever('Orientações', { negrito: true, tamanho: 12, depois: 2 });
  escrever(c.orientacoes?.trim() || 'Chegue com antecedência e traga documento com foto e o cartão do SUS.', { depois: 4 });
  escrever('Se não puder comparecer, avise a unidade para a vaga ir para outra pessoa.', { tamanho: 10, cor: [0.3, 0.3, 0.3] });
  linhaHorizontal();
  const emitido = new Date(c.emitidoEm);
  escrever(`Emitido em ${ddmmaaaa(localDateString(emitido, fuso))} às ${horarioParaPaciente({ inicio: emitido, ficha: null }, fuso)} por ${c.emitidoPor}.`, { tamanho: 9, cor: [0.4, 0.4, 0.4] });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}
