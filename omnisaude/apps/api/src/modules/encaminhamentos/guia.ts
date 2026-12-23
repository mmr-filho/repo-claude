import type { TenantPrisma } from '@omnisaude/database';
import { cboLabel, ESPECIALIDADE_POR_CODIGO, ESPECIALIDADES, formatarCid, linhasDaAssinatura, PRIORIDADES, ROLE_LABELS, TIPOS_DOCUMENTO, zonedParts, type PrioridadeRegulacao, type Role } from '@omnisaude/shared';
import type { DocumentModel } from '../signatures/pdf';

/**
 * A guia de referência do encaminhamento externo (docs/ATENDIMENTO.md, seção 5.4): o papel que a pessoa leva à regulação
 * do município. renderDocument com a unidade de quem encaminha; a pessoa (nome, CNS, nascimento, sexo, nome da mãe,
 * telefone e município: o que a regulação pede para marcar; o CPF só sem o CNS); o destino, a prioridade, o motivo, o
 * CID, os critérios e os exames do protocolo, as pendências da emissão, as orientações do destino, o profissional que
 * pediu e linhasDaAssinatura, com o texto compacto (cabe numa folha com o rodapé nos casos comuns). Com mais texto, a
 * assinatura, a faixa e o rodapé passam juntos para a folha seguinte (assinaturaComORodape, PENDENCIAS-153), em vez de
 * o traço ficar numa folha e o nome e o carimbo na outra. Sem certificado: o rodapé de renderDocument diz que não tem
 * assinatura digital.
 */

type Db = TenantPrisma.TransactionClient;

export const SELECT_GUIA = {
  id: true,
  code: true,
  protocol: true,
  createdAt: true,
  unitId: true,
  route: true,
  status: true,
  patientId: true,
  destinationName: true,
  cbo: true,
  priority: true,
  reason: true,
  cid: true,
  criteria: true,
  protocolIssues: true,
  requesterId: true,
  requesterCbo: true,
  patient: { select: { name: true, socialName: true, cpf: true, cns: true, birthDate: true, sex: true, motherName: true, phone: true, city: true, uf: true } },
  destination: { select: { protocol: true, instructions: true } },
} satisfies TenantPrisma.ReferralSelect;

export type EncaminhamentoDaGuia = TenantPrisma.ReferralGetPayload<{ select: typeof SELECT_GUIA }>;

const SEXOS: Record<string, string> = { M: 'Masculino', F: 'Feminino' };

const doisDigitos = (n: number) => String(n).padStart(2, '0');

/** "31/12/2026 22:00" no fuso da instituição. */
function dataHora(d: Date, fuso: string): string {
  const p = zonedParts(d, fuso);
  return `${doisDigitos(p.day)}/${doisDigitos(p.month)}/${p.year} ${doisDigitos(p.hour)}:${doisDigitos(p.minute)}`;
}

/** O telefone com DDD como se escreve ("(63) 99999-0000"); o que não tiver 10 ou 11 dígitos sai como está. */
function telefone(t: string | null): string | null {
  const d = (t ?? '').replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return t?.trim() || null;
}

/** A pessoa no cabeçalho: o nome (o social, com o civil ao lado), o nascimento e o CNS (o CPF só sem o CNS). */
function pessoaDaGuia(p: EncaminhamentoDaGuia['patient']): NonNullable<DocumentModel['patient']> {
  const nome = p.socialName ? `${p.socialName} (nome civil: ${p.name})` : p.name;
  return { name: nome, cpf: p.cns ? null : p.cpf, cns: p.cns, birthDate: p.birthDate };
}

/** O profissional que pediu: a lotação na unidade do encaminhamento (o conselho, o CBO da emissão e o papel). */
async function profissionalDaGuia(db: Db, r: EncaminhamentoDaGuia, quemImprime: { name: string }): Promise<DocumentModel['professional']> {
  const u = r.requesterId ? await db.user.findUnique({ where: { id: r.requesterId }, include: { assignments: { where: { unitId: r.unitId } } } }) : null;
  if (!u) return { name: quemImprime.name, council: null, cbo: r.requesterCbo ?? '', roleLabel: '' };
  const lotacao = u.assignments.find((a) => a.active && a.cbo === r.requesterCbo) ?? u.assignments.find((a) => a.active) ?? u.assignments[0];
  const papel = lotacao?.role as Role | undefined;
  return { name: u.socialName ?? u.name, council: lotacao?.council ?? null, cbo: r.requesterCbo ?? lotacao?.cbo ?? '', roleLabel: papel ? (ROLE_LABELS[papel] ?? papel) : '' };
}

/** O modelo do PDF da guia (renderDocument). */
export async function modeloDaGuia(
  db: Db,
  r: EncaminhamentoDaGuia,
  o: { fuso: string; agora: Date; unidade: { name: string; cnes: string; address: string | null }; quemImprime: { name: string; cpf: string } },
): Promise<DocumentModel> {
  const protocolo = r.destination.protocol ? ESPECIALIDADE_POR_CODIGO[r.destination.protocol] : undefined;
  const prioridade = PRIORIDADES[r.priority as PrioridadeRegulacao];
  const [cid, professional] = await Promise.all([r.cid ? db.cid10.findUnique({ where: { code: r.cid }, select: { description: true } }) : Promise.resolve(null), profissionalDaGuia(db, r, o.quemImprime)]);
  const ocupacao = r.cbo ? cboLabel(r.cbo) : undefined;
  const criterio = (codigo: string) => (protocolo?.criterios.find((c) => c.codigo === codigo) ?? ESPECIALIDADES.flatMap((e) => e.criterios).find((c) => c.codigo === codigo))?.descricao ?? codigo;
  const p = r.patient;
  const municipio = [p.city?.trim(), p.uf?.trim()].filter(Boolean).join('/');

  const sections: DocumentModel['sections'] = [
    {
      heading: 'Encaminhamento',
      paragraphs: [
        `Protocolo ${r.protocol} · emitido em ${dataHora(r.createdAt, o.fuso)}`,
        `Destino: ${r.destinationName}${r.cbo ? ` · CBO ${r.cbo}${ocupacao ? ` (${ocupacao})` : ''}` : ''}`,
        `Prioridade: ${prioridade ? `${prioridade.label} · ${prioridade.descricao}` : r.priority}`,
      ],
    },
    {
      heading: 'Dados da pessoa',
      paragraphs: [`Sexo: ${SEXOS[p.sex] ?? p.sex} · Nome da mãe: ${p.motherName?.trim() || 'não informado'}`, `Telefone: ${telefone(p.phone) ?? 'não informado'} · Município: ${municipio || 'não informado'}`],
    },
    { heading: 'Motivo do encaminhamento', paragraphs: [r.reason, ...(r.cid ? [`CID-10 ${formatarCid(r.cid)}${cid?.description ? ` · ${cid.description}` : ''}`] : [])] },
  ];
  // Os critérios em lista; os exames e as pendências, cada um num parágrafo corrido sob um título só. Com o texto
  // compacto, a guia com o protocolo cabe numa folha, com a assinatura e o rodapé (o número da guia e a orientação de
  // apresentá-la na regulação); com um motivo ou orientações longas, o fim inteiro vai para a folha seguinte.
  if (r.criteria.length) sections.push({ heading: 'Critérios do protocolo', paragraphs: r.criteria.map((c) => `• ${criterio(c)}`) });
  const exames = protocolo?.examesMinimos.length ? `Exames: ${protocolo.examesMinimos.map((e) => `${e.nome} (${e.obrigatorio ? 'obrigatório' : 'recomendado'})`).join('; ')}.` : null;
  const pendencias = r.protocolIssues.length ? `Pendências na emissão: ${r.protocolIssues.join('; ')}.` : null;
  if (exames || pendencias) sections.push({ heading: 'Exames e pendências do protocolo', paragraphs: [exames, pendencias].filter((x): x is string => !!x) });
  if (r.destination.instructions?.trim()) sections.push({ heading: 'Orientações do destino', paragraphs: [r.destination.instructions.trim()] });
  sections.push({ paragraphs: linhasDaAssinatura({ nome: professional.name, conselho: professional.council, cbo: professional.cbo }) });

  return {
    title: TIPOS_DOCUMENTO.GUIA_REFERENCIA,
    unit: { name: o.unidade.name, cnes: o.unidade.cnes.trim(), address: o.unidade.address },
    patient: pessoaDaGuia(p),
    professional,
    issuedAt: o.agora,
    timeZone: o.fuso,
    sections,
    footer: [`Guia de referência ${r.protocol} · encaminhamento nº ${r.code} · apresente esta guia na regulação do município`],
    signer: o.quemImprime,
    compacto: true,
    // A assinatura (a última seção) não se separa da faixa e do rodapé.
    assinaturaComORodape: true,
  };
}
