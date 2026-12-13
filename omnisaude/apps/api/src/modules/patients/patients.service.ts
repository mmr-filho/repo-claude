import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { TenantPrisma } from '@omnisaude/database';
import {
  ageInYears,
  fromZonedParts,
  interpretarBusca,
  isValidCns,
  isValidCpf,
  lerDataCivil,
  localDateString,
  MSG_PESSOA,
  NACIONALIDADE_BRASILEIRA,
  normalizarTelefone,
  normalizePersonName,
  onlyDigits,
  personNameKey,
  SISTEMA_LEGADO,
  STATUS_SOLICITACAO,
  STATUS_TFD,
  STATUS_SOLICITACAO_LEITO,
  TIPO_LEITO,
  type SituacaoCadastro,
} from '@omnisaude/shared';
import { AuditService } from '../../core/audit.service';
import { APP_CONFIG, type AppConfig } from '../../core/config';
import type { RequestContext } from '../../core/context';
import { DomainError, notFound } from '../../core/errors';
import { autorDaSessao, cancelarPorObito } from '../agenda/eventos';
import { ehConflitoPassageiro } from '../endemias/erros-banco';
import { suspenderMensagensDeFalecidos } from '../integrations/mensagens-falecido';
import { TerritorioService } from '../territorio/territorio.service';
import type { DuplicatesInput, ListaInput, ObitoInput, PatientInput, SituacaoInput } from './patients.schemas';

export function patientSummary(p: {
  id: string;
  name: string;
  socialName: string | null;
  cns: string | null;
  cpf: string | null;
  birthDate: Date;
  sex: string;
  motherName: string | null;
  deceasedAt?: Date | null;
  status?: string;
}) {
  return {
    id: p.id,
    name: p.socialName ?? p.name,
    civilName: p.name,
    cns: p.cns,
    cpf: p.cpf,
    birthDate: p.birthDate.toISOString().slice(0, 10),
    age: ageInYears(p.birthDate),
    sex: p.sex,
    motherName: p.motherName,
    /** Data do óbito (AAAA-MM-DD), para as listas marcarem a pessoa falecida. */
    deceasedAt: p.deceasedAt ? p.deceasedAt.toISOString().slice(0, 10) : null,
    /** Situação do cadastro (ativo ou inativo). */
    status: (p.status ?? 'ATIVO') as SituacaoCadastro,
  };
}

/** Item da lista de pessoas: o resumo mais o que a recepção confere na lista (telefone, código antigo, motivo). */
function pessoaItem(p: Parameters<typeof patientSummary>[0] & { phone: string | null; legacyCode: string | null; legacySource: string | null; statusReason: string | null }) {
  return { ...patientSummary(p), phone: p.phone, legacyCode: p.legacyCode, legacySource: p.legacySource, statusReason: p.status === 'INATIVO' ? p.statusReason : null };
}

/** Erro de formato num campo, no mesmo corpo do 400 da validação (a tela mostra a mensagem no próprio campo). */
const campoInvalido = (path: string, message: string) => new DomainError('VALIDACAO', 'Dados inválidos', HttpStatus.BAD_REQUEST, [{ path, message }]);

/** Data civil (AAAA-MM-DD) como a coluna date a grava: meia-noite UTC. */
const dataCivil = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const fmtData = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('/');

/** Repetições da unificação que o banco desfez por impasse com outra unificação simultânea. */
const NOVAS_TENTATIVAS_UNIFICACAO = 3;

const ENCOUNTER_STATUS: Record<string, string> = {
  ABERTO: 'aguardando',
  TRIADO: 'classificado',
  EM_ATENDIMENTO: 'em atendimento',
  ENCERRADO: 'encerrado',
  CANCELADO: 'cancelado',
  EVADIU: 'evasão',
};
const APPOINTMENT_STATUS: Record<string, string> = {
  AGENDADO: 'agendado',
  CONFIRMADO: 'confirmado',
  CANCELADO: 'cancelado',
  FALTOU: 'faltou',
  ATENDIDO: 'atendido',
  REMARCADO: 'remarcado',
};

@Injectable()
export class PatientsService {
  private readonly logger = new Logger(PatientsService.name);

  constructor(
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly territorio: TerritorioService,
  ) {}

  /**
   * Busca rápida (campo de busca da recepção, da agenda e do cabeçalho): até 20 pessoas pelo nome civil ou social sem
   * acento (cada palavra, em qualquer ordem), CPF, CNS, nascimento (dd/mm/aaaa), telefone ou código do sistema anterior.
   * As falecidas vêm por último, marcadas.
   */
  async search(ctx: RequestContext, q: string, limit = 20) {
    const busca = this.ondeBusca(q);
    if (!busca) return [];
    const rows = await ctx.db.patient.findMany({ where: { AND: [busca, { mergedIntoId: null }] }, take: limit, orderBy: [{ deceasedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }, { id: 'asc' }] });
    return rows.map((r) => ({ ...patientSummary(r), legacyCode: r.legacyCode }));
  }

  /** Lista paginada do módulo Pessoas: a busca livre, os filtros da busca avançada e os atalhos de situação e óbito. */
  async lista(ctx: RequestContext, f: ListaInput) {
    const and: TenantPrisma.PatientWhereInput[] = [{ mergedIntoId: null }];
    if (f.busca) {
      const busca = this.ondeBusca(f.busca);
      if (busca) and.push(busca);
    }
    if (f.mae) {
      const palavras = personNameKey(f.mae).split(' ').filter(Boolean);
      if (palavras.length) and.push({ AND: palavras.map((w) => ({ motherNameKey: { contains: w } })) });
    }
    const nascimento = f.nascimento ? lerDataCivil(f.nascimento) : null;
    if (nascimento) and.push({ birthDate: dataCivil(nascimento) });
    if (f.telefone) and.push({ OR: this.ondeTelefone(onlyDigits(f.telefone)) });
    if (f.codigoLegado) and.push({ legacyCode: { equals: f.codigoLegado, mode: 'insensitive' } });
    if (f.situacao) and.push({ status: f.situacao });
    if (f.falecidos === 'excluir') and.push({ deceasedAt: null });
    if (f.falecidos === 'somente') and.push({ deceasedAt: { not: null } });
    const where = { AND: and };
    const orderBy: TenantPrisma.PatientOrderByWithRelationInput[] = f.ordem === 'recentes' ? [{ createdAt: 'desc' }, { id: 'desc' }] : [{ name: 'asc' }, { id: 'asc' }];
    const [total, rows] = await Promise.all([ctx.db.patient.count({ where }), ctx.db.patient.findMany({ where, orderBy, skip: (f.pagina - 1) * f.porPagina, take: f.porPagina })]);
    return { total, pagina: f.pagina, porPagina: f.porPagina, itens: rows.map(pessoaItem) };
  }

  /** Filtro do texto da busca (null quando não há o que buscar). */
  private ondeBusca(q: string): TenantPrisma.PatientWhereInput | null {
    const b = interpretarBusca(q);
    switch (b.tipo) {
      case 'VAZIA':
        return null;
      case 'NASCIMENTO':
        return { birthDate: dataCivil(b.nascimento) };
      case 'DOCUMENTO': {
        const or: TenantPrisma.PatientWhereInput[] = [{ legacyCode: { equals: b.texto, mode: 'insensitive' } }];
        if (b.digitos !== b.texto) or.push({ legacyCode: b.digitos });
        if (b.digitos.length === 11) or.push({ cpf: b.digitos });
        if (b.digitos.length === 15) or.push({ cns: b.digitos });
        if (b.digitos.length >= 8 && b.digitos.length <= 13) or.push(...this.ondeTelefone(b.digitos));
        return { OR: or };
      }
      case 'CODIGO':
        return { legacyCode: { equals: b.texto, mode: 'insensitive' } };
      case 'NOME': {
        // Cada palavra em qualquer posição ("maria silva" acha "Maria da Silva"); as de uma letra só contam sozinhas.
        const todas = b.chave.split(' ');
        const palavras = todas.length > 1 ? todas.filter((w) => w.length > 1) : todas;
        const nome: TenantPrisma.PatientWhereInput = {
          OR: [{ AND: palavras.map((w) => ({ nameKey: { contains: w } })) }, { AND: palavras.map((w) => ({ socialNameKey: { contains: w } })) }, { legacyCode: { equals: b.texto, mode: 'insensitive' } }],
        };
        return b.nascimento ? { AND: [nome, { birthDate: dataCivil(b.nascimento) }] } : nome;
      }
    }
  }

  /**
   * Celular, fixo ou recado terminados nos dígitos (com ou sem o DDD). O +55 e o 0 da discagem saem, como no cadastro
   * (normalizarTelefone): "+55 63 99876-0201" e "063 99876-0201" acham o 63998760201 gravado.
   */
  private ondeTelefone(digitos: string): TenantPrisma.PatientWhereInput[] {
    const fins = [...new Set([digitos, normalizarTelefone(digitos) ?? ''])].filter((d) => d.length >= 8 && d.length <= 11);
    if (!fins.length) return [{ id: { in: [] } }];
    return fins.flatMap((d) => [{ phone: { endsWith: d } }, { landlinePhone: { endsWith: d } }, { messagePhone: { endsWith: d } }]);
  }

  /** Endereço a partir do CEP (ViaCEP). */
  async lookupCep(cep: string) {
    const digits = onlyDigits(cep);
    if (digits.length !== 8) throw new DomainError('CEP_INVALIDO', 'CEP deve ter 8 dígitos');
    let res: Response;
    try {
      res = await fetch(`${this.config.CEP_API_URL.replace(/\/$/, '')}/${digits}/json/`, { signal: AbortSignal.timeout(8_000), headers: { accept: 'application/json' } });
    } catch {
      throw new DomainError('CEP_INDISPONIVEL', 'Consulta de CEP indisponível no momento; preencha o endereço manualmente', HttpStatus.BAD_GATEWAY);
    }
    if (!res.ok) throw new DomainError('CEP_INDISPONIVEL', `Consulta de CEP respondeu HTTP ${res.status}`, HttpStatus.BAD_GATEWAY);
    const data = (await res.json()) as { erro?: boolean; logradouro?: string; bairro?: string; localidade?: string; uf?: string; ibge?: string };
    if (data.erro) throw notFound('CEP');
    return { cep: digits, street: data.logradouro || null, district: data.bairro || null, city: data.localidade || null, uf: data.uf || null, ibgeCode: data.ibge || null };
  }

  async get(ctx: RequestContext, id: string) {
    const include = {
      allergies: true,
      conditions: { where: { active: true } },
      family: { include: { household: true, responsible: true, members: { where: { mergedIntoId: null }, orderBy: { birthDate: 'asc' as const } } } },
    };
    let p = await ctx.db.patient.findUnique({ where: { id }, include });
    if (!p) throw notFound('Paciente');
    // Cadastro unificado: devolve o que ficou, avisando de onde veio.
    const redirectedFromId = p.mergedIntoId ? id : null;
    if (p.mergedIntoId) {
      p = await ctx.db.patient.findUnique({ where: { id: p.mergedIntoId }, include });
      if (!p) throw notFound('Paciente');
    }
    const h = p.family?.household;
    // Nomes de quem registrou o óbito e de quem mudou a situação (usuários do próprio banco da instituição).
    const autores = [p.deceasedRecordedBy, p.statusChangedBy].filter((x): x is string => !!x);
    const nomes = new Map(autores.length ? (await ctx.db.user.findMany({ where: { id: { in: autores } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]) : []);
    const autor = (userId: string | null) => (userId ? { id: userId, name: nomes.get(userId) ?? null } : null);
    return {
      ...patientSummary(p),
      fatherName: p.fatherName,
      racaCor: p.racaCor,
      etnia: p.etnia,
      nationality: p.nationality,
      phone: p.phone,
      landlinePhone: p.landlinePhone,
      messagePhone: p.messagePhone,
      messageContact: p.messageContact,
      whatsappOptIn: p.whatsappOptIn,
      email: p.email,
      guardian: p.guardianName ? { name: p.guardianName, cpf: p.guardianCpf, relationship: p.guardianRelationship } : null,
      legacyCode: p.legacyCode,
      legacySource: p.legacySource,
      statusReason: p.statusReason,
      statusChangedAt: p.statusChangedAt,
      statusChangedBy: autor(p.statusChangedBy),
      deceased: p.deceasedAt
        ? {
            date: p.deceasedAt.toISOString().slice(0, 10),
            source: p.deceasedSource,
            notes: p.deceasedNotes,
            recordedAt: p.deceasedRecordedAt,
            recordedBy: autor(p.deceasedRecordedBy),
          }
        : null,
      rg: p.rg,
      rgIssuer: p.rgIssuer,
      rgUf: p.rgUf,
      nis: p.nis,
      birthIbgeCode: p.birthIbgeCode,
      education: p.education,
      workSituation: p.workSituation,
      occupationCbo: p.occupationCbo,
      homeless: p.homeless,
      bolsaFamilia: p.bolsaFamilia,
      kinship: p.kinship,
      address: { cep: p.cep, street: p.street, number: p.number, complement: p.complement, district: p.district, city: p.city, uf: p.uf, ibgeCode: p.ibgeCode, referencePoint: p.referencePoint },
      cadsusSyncedAt: p.cadsusSyncedAt,
      redirectedFromId,
      family: p.family
        ? {
            id: p.family.id,
            householdId: p.family.householdId,
            recordNumber: p.family.recordNumber,
            incomeBracket: p.family.incomeBracket,
            responsible: p.family.responsible ? patientSummary(p.family.responsible) : null,
            members: p.family.members.map((m) => ({ ...patientSummary(m), kinship: m.kinship })),
            household: h
              ? {
                  id: h.id,
                  addressLine: [h.street, h.number, h.complement, h.district].filter(Boolean).join(', ') || null,
                  cep: h.cep,
                  city: h.city,
                  uf: h.uf,
                  dwellingType: h.dwellingType,
                  tenure: h.tenure,
                  waterSupply: h.waterSupply,
                  waterTreatment: h.waterTreatment,
                  sewage: h.sewage,
                  garbage: h.garbage,
                  electricity: h.electricity,
                  rooms: h.rooms,
                  microArea: h.microArea,
                  teamId: h.teamId,
                  unitId: h.unitId,
                }
              : null,
          }
        : null,
      allergies: p.allergies.map((a) => ({ id: a.id, substance: a.substance, reaction: a.reaction, severity: a.severity })),
      conditions: p.conditions.map((c) => ({ id: c.id, system: c.system, code: c.code, description: c.description, lineOfCare: c.lineOfCare, onsetAt: c.onsetAt ? c.onsetAt.toISOString().slice(0, 10) : null })),
    };
  }

  /**
   * Possíveis duplicidades: mesmo CPF ou CNS, ou mesmo nome e data de nascimento. Vale com o que houver (a recepção
   * confere enquanto digita): CPF ou CNS só entram completos e válidos, e o nome só com o nascimento.
   */
  async findDuplicates(ctx: RequestContext, input: Omit<DuplicatesInput, 'excludeId'>, excludeId?: string | null) {
    const cpf = input.cpf ? onlyDigits(input.cpf) : '';
    const cns = input.cns ? onlyDigits(input.cns) : '';
    const or: TenantPrisma.PatientWhereInput[] = [];
    const nascimento = input.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(input.birthDate) ? dataCivil(input.birthDate) : null;
    const chave = input.name ? personNameKey(input.name) : '';
    if (chave.length >= 3 && nascimento && !Number.isNaN(nascimento.getTime())) or.push({ nameKey: chave, birthDate: nascimento });
    if (isValidCpf(cpf)) or.push({ cpf });
    if (isValidCns(cns)) or.push({ cns });
    if (!or.length) return [];
    const rows = await ctx.db.patient.findMany({ where: { OR: or, mergedIntoId: null, ...(excludeId ? { id: { not: excludeId } } : {}) }, take: 10, orderBy: { name: 'asc' } });
    const motivo = (r: (typeof rows)[number]) => (cpf && r.cpf === cpf ? 'CPF' : cns && r.cns === cns ? 'CNS' : 'NOME_NASCIMENTO');
    // CPF e CNS (impedem o cadastro) primeiro.
    return rows.map((r) => ({ ...patientSummary(r), reason: motivo(r) as 'CPF' | 'CNS' | 'NOME_NASCIMENTO' })).sort((a, b) => Number(a.reason === 'NOME_NASCIMENTO') - Number(b.reason === 'NOME_NASCIMENTO'));
  }

  /**
   * Valores que não cabem na coluna (NIS em char(11), CEP em char(8), telefones extras em 11 dígitos) param aqui com
   * 400 e a mensagem do campo, e não com o erro 500 do banco. A rota já confere o formato; aqui passa também o que vem
   * do app do ACS. Só os campos enviados: o que já está gravado não impede mudar outro campo.
   */
  private conferirTamanhos(input: Partial<PatientInput>) {
    if (input.nis && onlyDigits(input.nis).length > 11) throw campoInvalido('nis', MSG_PESSOA.nis);
    if (input.address?.cep && onlyDigits(input.address.cep).length > 8) throw campoInvalido('address.cep', MSG_PESSOA.cep);
    for (const campo of ['landlinePhone', 'messagePhone'] as const) {
      const v = input[campo];
      if (v && !normalizarTelefone(v) && onlyDigits(v).length > 11) throw campoInvalido(campo, MSG_PESSOA.telefone);
    }
  }

  private normalize(input: PatientInput) {
    const cpf = input.cpf ? onlyDigits(input.cpf) : null;
    const cns = input.cns ? onlyDigits(input.cns) : null;
    if (cpf && !isValidCpf(cpf)) throw new DomainError('CPF_INVALIDO', 'CPF inválido');
    if (cns && !isValidCns(cns)) throw new DomainError('CNS_INVALIDO', 'CNS inválido');
    const birth = new Date(input.birthDate);
    if (Number.isNaN(birth.getTime()) || birth > new Date()) throw new DomainError('NASCIMENTO_INVALIDO', 'Data de nascimento inválida');
    const name = normalizePersonName(input.name);
    // Telefone: só dígitos, com DDD e sem o 55; o que não for telefone válido (gravado antes da regra) fica como estava.
    const fone = (v: string | null | undefined) => (v?.trim() ? (normalizarTelefone(v) ?? onlyDigits(v)) || null : null);
    const g = input.guardian;
    const guardianCpf = g?.cpf ? onlyDigits(g.cpf) || null : null;
    if (guardianCpf && !isValidCpf(guardianCpf)) throw campoInvalido('guardian.cpf', MSG_PESSOA.responsavelCpf);
    if (guardianCpf && guardianCpf === cpf) throw campoInvalido('guardian.cpf', MSG_PESSOA.responsavelMesmoCpf);
    const racaCor = input.racaCor ?? '99';
    const legacyCode = input.legacyCode?.trim() || null;
    return {
      cpf,
      cns,
      name,
      nameKey: personNameKey(name),
      socialName: input.socialName ? normalizePersonName(input.socialName) : null,
      motherName: input.motherName ? normalizePersonName(input.motherName) : null,
      fatherName: input.fatherName ? normalizePersonName(input.fatherName) : null,
      birthDate: birth,
      sex: input.sex,
      racaCor,
      // A etnia só vale para raça/cor indígena (05): com outra raça/cor, fica vazia (o BPA e o e-SUS fazem o mesmo).
      etnia: racaCor === '05' ? input.etnia?.trim() || null : null,
      nationality: input.nationality?.trim() || NACIONALIDADE_BRASILEIRA,
      phone: fone(input.phone),
      landlinePhone: fone(input.landlinePhone),
      messagePhone: fone(input.messagePhone),
      messageContact: input.messageContact?.trim() || null,
      whatsappOptIn: input.whatsappOptIn ?? false,
      email: input.email?.trim() || null,
      cep: input.address?.cep ? onlyDigits(input.address.cep) || null : null,
      street: input.address?.street?.trim() || null,
      number: input.address?.number?.trim() || null,
      complement: input.address?.complement?.trim() || null,
      district: input.address?.district?.trim() || null,
      city: input.address?.city?.trim() || null,
      uf: input.address?.uf ?? null,
      ibgeCode: input.address?.ibgeCode ? onlyDigits(input.address.ibgeCode) || null : null,
      referencePoint: input.address?.referencePoint?.trim() || null,
      rg: input.rg?.trim() || null,
      rgIssuer: input.rgIssuer?.trim().toUpperCase() || null,
      rgUf: input.rgUf ?? null,
      nis: input.nis ? onlyDigits(input.nis) || null : null,
      birthIbgeCode: input.birthIbgeCode ?? null,
      education: input.education ?? null,
      workSituation: input.workSituation ?? null,
      occupationCbo: input.occupationCbo ?? null,
      homeless: input.homeless ?? false,
      bolsaFamilia: input.bolsaFamilia ?? false,
      guardianName: g?.name ? normalizePersonName(g.name) : null,
      guardianCpf: g?.name ? guardianCpf : null,
      guardianRelationship: g?.name ? g.relationship : null,
      // O código antigo vem com o sistema de origem; sem a origem, é o Assessor Público (o legado da Fase 1).
      legacyCode,
      legacySource: legacyCode ? (input.legacySource ?? 'ASSESSOR_PUBLICO') : null,
    };
  }

  /** O código do sistema anterior é de uma pessoa só (por sistema de origem). */
  private async conferirCodigoLegado(ctx: RequestContext, data: { legacyCode: string | null; legacySource: string | null }, excludeId?: string) {
    if (!data.legacyCode || !data.legacySource) return;
    const outro = await ctx.db.patient.findFirst({ where: { legacySource: data.legacySource, legacyCode: data.legacyCode, ...(excludeId ? { id: { not: excludeId } } : {}) } });
    if (!outro) return;
    const sistema = SISTEMA_LEGADO[data.legacySource as keyof typeof SISTEMA_LEGADO] ?? data.legacySource;
    throw new DomainError('CODIGO_LEGADO_EM_USO', `O código ${data.legacyCode} (${sistema}) já está no cadastro de ${outro.socialName ?? outro.name}`, HttpStatus.CONFLICT, { patient: patientSummary(outro) });
  }

  async create(ctx: RequestContext, input: PatientInput) {
    this.conferirTamanhos(input);
    const data = this.normalize(input);
    const duplicates = await this.findDuplicates(ctx, { ...data, birthDate: input.birthDate });
    const hard = duplicates.filter((d) => d.reason !== 'NOME_NASCIMENTO');
    // Códigos próprios: a tela separa a duplicidade (mostra os cadastros) dos outros conflitos.
    if (hard.length) throw new DomainError('PACIENTE_DUPLICADO', 'Já existe cadastro com este CPF ou CNS', HttpStatus.CONFLICT, { duplicates: hard });
    if (duplicates.length && !input.confirmNotDuplicate) {
      throw new DomainError('POSSIVEL_DUPLICIDADE', 'Possível duplicidade: confirme que é outra pessoa', HttpStatus.CONFLICT, { duplicates, needsConfirmation: true });
    }
    await this.conferirCodigoLegado(ctx, data);
    return ctx.db.$transaction(async (tx) => {
      const p = await tx.patient.create({ data: { ...data, cadsusSyncedAt: input.cadsusValidated ? new Date() : null } });
      await this.audit.record(ctx, tx, { action: 'paciente.cadastrar', entityType: 'Patient', entityId: p.id, payload: data });
      return patientSummary(p);
    });
  }

  async update(ctx: RequestContext, id: string, input: Partial<PatientInput>) {
    const current = await ctx.db.patient.findUnique({ where: { id } });
    if (!current) throw notFound('Paciente');
    this.conferirTamanhos(input);
    const address = {
      cep: current.cep,
      street: current.street,
      number: current.number,
      complement: current.complement,
      district: current.district,
      city: current.city,
      uf: current.uf as PatientInput['rgUf'],
      ibgeCode: current.ibgeCode,
      referencePoint: current.referencePoint,
    };
    const merged = this.normalize({
      ...{
        name: current.name,
        birthDate: current.birthDate.toISOString().slice(0, 10),
        sex: current.sex,
        cpf: current.cpf,
        cns: current.cns,
        motherName: current.motherName,
        fatherName: current.fatherName,
        socialName: current.socialName,
        racaCor: current.racaCor as PatientInput['racaCor'],
        etnia: current.etnia,
        nationality: current.nationality,
        phone: current.phone,
        landlinePhone: current.landlinePhone,
        messagePhone: current.messagePhone,
        messageContact: current.messageContact,
        whatsappOptIn: current.whatsappOptIn,
        email: current.email,
        rg: current.rg,
        rgIssuer: current.rgIssuer,
        rgUf: current.rgUf as PatientInput['rgUf'],
        nis: current.nis,
        birthIbgeCode: current.birthIbgeCode,
        education: current.education,
        workSituation: current.workSituation,
        occupationCbo: current.occupationCbo,
        homeless: current.homeless,
        bolsaFamilia: current.bolsaFamilia,
        guardian: current.guardianName ? { name: current.guardianName, cpf: current.guardianCpf, relationship: current.guardianRelationship as NonNullable<PatientInput['guardian']>['relationship'] } : null,
        legacyCode: current.legacyCode,
        legacySource: current.legacySource as PatientInput['legacySource'],
        address,
      },
      ...input,
      ...(input.address ? { address: { ...address, ...input.address } } : {}),
    } as PatientInput);
    const dupes = (await this.findDuplicates(ctx, { ...merged, birthDate: merged.birthDate.toISOString().slice(0, 10) }, id)).filter((d) => d.reason !== 'NOME_NASCIMENTO');
    if (dupes.length) throw new DomainError('PACIENTE_DUPLICADO', 'O CPF ou o CNS já pertence a outro cadastro', HttpStatus.CONFLICT, { duplicates: dupes });
    await this.conferirCodigoLegado(ctx, merged, id);
    return ctx.db.$transaction(async (tx) => {
      const p = await tx.patient.update({ where: { id }, data: merged });
      await this.audit.record(ctx, tx, { action: 'paciente.atualizar', entityType: 'Patient', entityId: id, payload: merged });
      return patientSummary(p);
    });
  }

  /**
   * Registra o óbito (data, fonte, observação e quem registrou). A pessoa deixa de receber agendamento (a agenda
   * recusa), os agendamentos dela a partir da data do óbito são cancelados, as mensagens agendadas do WhatsApp
   * (confirmações, lembretes, avisos e o convite da pesquisa de satisfação; a resposta da ouvidoria continua) são
   * suspensas e ela sai da lista de espera (ofertas de vaga). Tudo numa transação, com a trilha de auditoria.
   */
  async registrarObito(ctx: RequestContext, id: string, input: ObitoInput) {
    await this.ensure(ctx, id);
    const atual = await ctx.db.patient.findUniqueOrThrow({ where: { id }, select: { birthDate: true, deceasedAt: true } });
    if (atual.deceasedAt) throw new DomainError('OBITO_JA_REGISTRADO', `O óbito já está registrado (${fmtData(atual.deceasedAt)}). Para corrigir, desfaça o registro e registre de novo.`, HttpStatus.CONFLICT);
    if (input.data > localDateString(new Date(), ctx.tenant.timeZone)) throw new DomainError('DATA_OBITO_FUTURA', 'A data do óbito não pode ser depois de hoje');
    const data = dataCivil(input.data);
    if (data < atual.birthDate) throw new DomainError('DATA_OBITO_ANTES_DO_NASCIMENTO', `A data do óbito é anterior ao nascimento (${fmtData(atual.birthDate)})`);
    const [y, m, d] = input.data.split('-').map(Number) as [number, number, number];
    const inicioDoDia = fromZonedParts({ year: y, month: m, day: d, hour: 0, minute: 0, second: 0 }, ctx.tenant.timeZone);
    const agora = new Date();
    const efeitos = await ctx.db.$transaction(async (tx) => {
      // Só grava se ninguém registrou o óbito (ou unificou o cadastro) entre a leitura e aqui.
      const gravado = await tx.patient.updateMany({
        where: { id, deceasedAt: null, mergedIntoId: null },
        data: { deceasedAt: data, deceasedSource: input.fonte, deceasedNotes: input.observacao?.trim() || null, deceasedRecordedAt: agora, deceasedRecordedBy: ctx.session.userId },
      });
      if (!gravado.count) throw new DomainError('OBITO_JA_REGISTRADO', 'O cadastro acabou de mudar (óbito registrado ou unificação): abra de novo', HttpStatus.CONFLICT);
      // Depois do UPDATE da pessoa (a trava da marcação): cancela com o evento CANCELADO (canal SISTEMA, quem registrou).
      const agendamentos = await cancelarPorObito(tx, { pacienteId: id, desde: inicioDoDia, agora, autor: autorDaSessao(ctx.session) });
      const mensagens = await suspenderMensagensDeFalecidos(tx, [id]);
      const espera = await tx.waitlistEntry.updateMany({ where: { patientId: id, status: { in: ['AGUARDANDO', 'OFERTADO'] } }, data: { status: 'DESISTIU' } });
      const resultado = { agendamentosCancelados: agendamentos.length, mensagensSuspensas: mensagens.length, saiuDaListaDeEspera: espera.count };
      await this.audit.record(ctx, tx, {
        action: 'paciente.obito.registrar',
        entityType: 'Patient',
        entityId: id,
        payload: { data: input.data, fonte: input.fonte, observacao: input.observacao ?? null, ...resultado, agendamentos },
      });
      return resultado;
    });
    return { patient: await this.get(ctx, id), ...efeitos };
  }

  /** Desfaz o registro do óbito feito por engano (com o motivo na trilha). Agendamentos e mensagens canceladas não voltam. */
  async desfazerObito(ctx: RequestContext, id: string, motivo: string) {
    await this.ensure(ctx, id);
    const atual = await ctx.db.patient.findUniqueOrThrow({ where: { id }, select: { deceasedAt: true, deceasedSource: true, deceasedNotes: true, deceasedRecordedAt: true, deceasedRecordedBy: true } });
    if (!atual.deceasedAt) throw new DomainError('SEM_OBITO', 'Não há óbito registrado neste cadastro', HttpStatus.CONFLICT);
    await ctx.db.$transaction(async (tx) => {
      const desfeito = await tx.patient.updateMany({
        where: { id, deceasedAt: atual.deceasedAt },
        data: { deceasedAt: null, deceasedSource: null, deceasedNotes: null, deceasedRecordedAt: null, deceasedRecordedBy: null },
      });
      if (!desfeito.count) throw new DomainError('SEM_OBITO', 'O cadastro acabou de mudar: abra de novo', HttpStatus.CONFLICT);
      await this.audit.record(ctx, tx, {
        action: 'paciente.obito.desfazer',
        entityType: 'Patient',
        entityId: id,
        payload: {
          motivo,
          anterior: { data: atual.deceasedAt!.toISOString().slice(0, 10), fonte: atual.deceasedSource, observacao: atual.deceasedNotes, registradoEm: atual.deceasedRecordedAt, registradoPor: atual.deceasedRecordedBy },
        },
      });
    });
    return this.get(ctx, id);
  }

  /** Situação do cadastro (ativo ou inativo, com motivo), com quem mudou e quando. */
  async mudarSituacao(ctx: RequestContext, id: string, input: SituacaoInput) {
    await this.ensure(ctx, id);
    const atual = await ctx.db.patient.findUniqueOrThrow({ where: { id }, select: { status: true, statusReason: true } });
    const motivo = input.motivo?.trim() || null;
    await ctx.db.$transaction(async (tx) => {
      await tx.patient.update({ where: { id }, data: { status: input.situacao, statusReason: motivo, statusChangedAt: new Date(), statusChangedBy: ctx.session.userId } });
      await this.audit.record(ctx, tx, { action: 'paciente.situacao', entityType: 'Patient', entityId: id, payload: { de: atual.status, para: input.situacao, motivo, motivoAnterior: atual.statusReason } });
    });
    return this.get(ctx, id);
  }

  async addAllergy(ctx: RequestContext, patientId: string, input: { substance: string; reaction?: string; severity?: string }) {
    await this.ensure(ctx, patientId);
    return ctx.db.patientAllergy.create({ data: { patientId, substance: input.substance.trim().toLowerCase(), reaction: input.reaction, severity: input.severity, recordedBy: ctx.session.userId } });
  }

  async addCondition(ctx: RequestContext, patientId: string, input: { system: 'CID10' | 'CID11' | 'CIAP2'; code: string; description: string; lineOfCare?: string; onsetAt?: string }) {
    await this.ensure(ctx, patientId);
    return ctx.db.patientCondition.create({
      data: { patientId, system: input.system, code: input.code.toUpperCase(), description: input.description, lineOfCare: (input.lineOfCare as never) ?? null, onsetAt: input.onsetAt ? new Date(input.onsetAt) : null },
    });
  }

  /** Inativa (com data do desfecho) ou reativa uma condição. A gestação encerrada aqui define o puerpério nos indicadores. */
  async updateCondition(ctx: RequestContext, patientId: string, conditionId: string, input: { active?: boolean; resolvedAt?: string | null }) {
    await this.ensure(ctx, patientId);
    const c = await ctx.db.patientCondition.findFirst({ where: { id: conditionId, patientId } });
    if (!c) throw notFound('Condição');
    const active = input.active ?? c.active;
    const resolvedAt = active ? null : input.resolvedAt ? new Date(input.resolvedAt) : (c.resolvedAt ?? new Date(new Date().toISOString().slice(0, 10)));
    return ctx.db.$transaction(async (tx) => {
      const row = await tx.patientCondition.update({ where: { id: conditionId }, data: { active, resolvedAt } });
      await this.audit.record(ctx, tx, { action: active ? 'condicao.reativar' : 'condicao.resolver', entityType: 'Patient', entityId: patientId, payload: { conditionId, code: c.code, resolvedAt } });
      return row;
    });
  }

  /**
   * Linha do tempo única do paciente em toda a rede do tenant (UBS, UPA, hospital, farmácia).
   * O acesso é registrado na trilha de auditoria (LGPD).
   */
  async timeline(ctx: RequestContext, patientId: string) {
    await this.ensure(ctx, patientId);
    const db = ctx.db;
    const [encounters, prescriptions, dispensations, exams, vaccinations, appointments, regulations, tfds, leitos] = await Promise.all([
      db.encounter.findMany({
        where: { patientId },
        orderBy: { startedAt: 'desc' },
        take: 100,
        include: { unit: true, triages: { orderBy: { classifiedAt: 'desc' }, take: 1 }, notes: { where: { status: 'ASSINADO' }, orderBy: { signedAt: 'asc' } } },
      }),
      db.prescription.findMany({ where: { patientId }, orderBy: { signedAt: 'desc' }, take: 50, include: { items: true } }),
      db.dispensation.findMany({ where: { patientId }, orderBy: { dispensedAt: 'desc' }, take: 50, include: { items: true } }),
      db.examRequest.findMany({ where: { patientId }, orderBy: { requestedAt: 'desc' }, take: 50 }),
      db.vaccination.findMany({ where: { patientId }, orderBy: { appliedAt: 'desc' } }),
      db.appointment.findMany({ where: { patientId }, orderBy: { startsAt: 'desc' }, take: 30, include: { schedule: true } }),
      db.regulationRequest.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, take: 30 }),
      db.tfdProcess.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, take: 20 }),
      db.bedRequest.findMany({ where: { patientId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    ]);
    const units = new Map((await db.unit.findMany()).map((u) => [u.id, u.name]));
    const users = new Map((await db.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const productIds = [...new Set(dispensations.flatMap((d) => d.items.map((i) => i.productId)))];
    const products = new Map((await db.product.findMany({ where: { id: { in: productIds } } })).map((p) => [p.id, p.description]));

    type Event = { at: Date; type: string; unit?: string; title: string; detail?: unknown; id: string };
    const events: Event[] = [];
    for (const e of encounters) {
      events.push({
        at: e.startedAt,
        type: 'ATENDIMENTO',
        id: e.id,
        unit: e.unit.name,
        title: `${e.kind === 'URGENCIA' ? 'Atendimento de urgência' : e.kind === 'INTERNACAO' ? 'Internação' : e.kind === 'ODONTOLOGICO' ? 'Atendimento odontológico' : 'Atendimento'} – ${ENCOUNTER_STATUS[e.status] ?? e.status}`,
        detail: {
          kind: e.kind,
          status: e.status,
          mainCid: e.mainCid,
          outcome: e.outcome,
          riskColor: e.triages[0]?.riskColor ?? null,
          notes: e.notes.map((n) => ({
            id: n.id,
            kind: n.kind,
            author: users.get(n.authorId),
            role: n.role,
            signedAt: n.signedAt,
            subjective: n.subjective,
            objective: n.objective,
            assessment: n.assessment,
            plan: n.plan,
            auditHash: n.auditHash,
          })),
        },
      });
    }
    for (const p of prescriptions) {
      events.push({
        at: p.signedAt,
        type: 'PRESCRICAO',
        id: p.id,
        title: `Prescrição ${p.kind.toLowerCase()} (${p.items.length} itens)`,
        detail: {
          prescriber: users.get(p.prescriberId),
          status: p.status,
          items: p.items.map((i) => ({ description: i.description, dose: i.dose, doseUnit: i.doseUnit, route: i.route, frequencyHours: i.frequencyHours, durationDays: i.durationDays })),
        },
      });
    }
    for (const d of dispensations) {
      events.push({
        at: d.dispensedAt,
        type: 'DISPENSACAO',
        id: d.id,
        unit: units.get(d.unitId),
        title: 'Dispensação de medicamentos',
        detail: { items: d.items.map((i) => ({ product: products.get(i.productId), quantity: i.quantity })) },
      });
    }
    for (const x of exams) {
      events.push({ at: x.resultAt ?? x.requestedAt, type: 'EXAME', id: x.id, title: x.name, detail: { status: x.status, result: x.resultValue, unit: x.resultUnit, text: x.resultText } });
    }
    for (const v of vaccinations) {
      events.push({ at: v.appliedAt, type: 'VACINA', id: v.id, unit: units.get(v.unitId), title: `${v.vaccineName} (${v.dose})`, detail: { lot: v.lot } });
    }
    for (const a of appointments) {
      events.push({ at: a.startsAt, type: 'AGENDAMENTO', id: a.id, unit: units.get(a.unitId), title: `${a.schedule.name} – ${APPOINTMENT_STATUS[a.status] ?? a.status}`, detail: { kind: a.kind, status: a.status } });
    }
    for (const r of regulations) {
      events.push({
        at: r.createdAt,
        type: 'REGULACAO',
        id: r.id,
        unit: units.get(r.unitId),
        title: `${r.procedureName} – ${STATUS_SOLICITACAO[r.status] ?? r.status}`,
        detail: {
          protocol: r.protocol,
          kind: r.kind,
          specialty: r.specialty,
          status: r.status,
          priority: r.priority,
          decisionAt: r.decisionAt,
          decisionReason: r.decisionReason,
          providerUnit: r.providerUnitId ? units.get(r.providerUnitId) : null,
        },
      });
    }
    for (const t of tfds) {
      events.push({
        at: t.createdAt,
        type: 'TFD',
        id: t.id,
        unit: units.get(t.unitId),
        title: `TFD ${t.destinationCity}/${t.destinationUf} – ${STATUS_TFD[t.status] ?? t.status}`,
        detail: { protocol: t.protocol, status: t.status, procedureName: t.procedureName, appointmentAt: t.appointmentAt, destination: `${t.destinationCity}/${t.destinationUf}` },
      });
    }
    for (const l of leitos) {
      events.push({
        at: l.createdAt,
        type: 'LEITO',
        id: l.id,
        unit: units.get(l.originUnitId),
        title: `Vaga de leito: ${TIPO_LEITO[l.bedKind as keyof typeof TIPO_LEITO] ?? l.bedKind} – ${STATUS_SOLICITACAO_LEITO[l.status] ?? l.status}`,
        detail: { protocol: l.protocol, status: l.status, priority: l.priority, specialty: l.specialty, destinationUnit: l.destinationUnitId ? units.get(l.destinationUnitId) : null, news2: l.news2 },
      });
    }
    events.sort((a, b) => b.at.getTime() - a.at.getTime());
    await this.audit.recordStandalone(ctx, { action: 'paciente.prontuario.visualizar', entityType: 'Patient', entityId: patientId, payload: { events: events.length } });
    return { patient: await this.get(ctx, patientId), events };
  }

  /** Dados da pulseira de identificação (nome, nascimento, CNS, mãe, alergias) e o código lido à beira do leito. */
  async wristband(ctx: RequestContext, patientId: string) {
    const p = await this.get(ctx, patientId);
    return {
      name: p.name,
      birthDate: p.birthDate,
      cns: p.cns,
      motherName: p.motherName,
      allergies: p.allergies.map((a) => a.substance),
      code: `PAC:${p.id}`,
    };
  }

  async ensure(ctx: RequestContext, id: string) {
    const p = await ctx.db.patient.findUnique({ where: { id }, select: { id: true, mergedIntoId: true } });
    if (!p) throw notFound('Paciente');
    if (p.mergedIntoId) throw new DomainError('PACIENTE_UNIFICADO', 'Este cadastro foi unificado em outro; use o cadastro que ficou', HttpStatus.CONFLICT, { mergedIntoId: p.mergedIntoId });
  }

  /** Grupos de cadastros com o mesmo nome e data de nascimento (candidatos a unificação). */
  async duplicateCandidates(ctx: RequestContext, limit = 50) {
    const groups = await ctx.db.$queryRaw<{ name_key: string; birth_date: Date; n: bigint }[]>`
      SELECT name_key, birth_date, count(*) AS n FROM patients
      WHERE merged_into_id IS NULL
      GROUP BY name_key, birth_date HAVING count(*) > 1
      ORDER BY n DESC, name_key LIMIT ${limit}`;
    const out = [];
    for (const g of groups) {
      const rows = await ctx.db.patient.findMany({
        where: { nameKey: g.name_key, birthDate: g.birth_date, mergedIntoId: null },
        include: { _count: { select: { encounters: true, appointments: true, prescriptions: true, vaccinations: true, dispensations: true, documents: true } } },
        orderBy: { createdAt: 'asc' },
      });
      out.push({
        key: `${g.name_key}|${g.birth_date.toISOString().slice(0, 10)}`,
        name: rows[0]?.name ?? g.name_key,
        birthDate: g.birth_date.toISOString().slice(0, 10),
        patients: rows.map((r) => ({
          ...patientSummary(r),
          phone: r.phone,
          email: r.email,
          address: [r.street, r.number, r.district].filter(Boolean).join(', ') || null,
          cadsusSyncedAt: r.cadsusSyncedAt,
          createdAt: r.createdAt,
          counts: r._count,
          records: Object.values(r._count).reduce((a, b) => a + b, 0),
        })),
      });
    }
    return out;
  }

  /**
   * Unifica dois cadastros da mesma pessoa: tudo o que estava ligado ao duplicado (atendimentos, prescrições,
   * vacinas, dispensações, documentos...) passa ao que fica; campos vazios do que fica são completados; o
   * duplicado deixa de aparecer nas buscas e passa a redirecionar.
   */
  async merge(ctx: RequestContext, survivorId: string, duplicateId: string) {
    // O cadastro unificado no duplicado por outra unificação enquanto esta esperava a vez não estava na leitura da trava
    // ordenada e só é travado ao passar para o que fica, fora da ordem: três unificações simultâneas ainda podem se
    // esperar em roda. O banco desfaz uma delas, que é repetida do começo, com os cadastros lidos de novo (ela passa, ou
    // recebe 404 ou 409), em vez de responder 500.
    for (let tentativa = 0; ; tentativa++) {
      try {
        return await this.unificar(ctx, survivorId, duplicateId);
      } catch (err) {
        if (tentativa >= NOVAS_TENTATIVAS_UNIFICACAO || !ehConflitoPassageiro(err)) throw err;
        await new Promise((r) => setTimeout(r, 25 * 2 ** tentativa + Math.random() * 25));
      }
    }
  }

  private async unificar(ctx: RequestContext, survivorId: string, duplicateId: string) {
    if (survivorId === duplicateId) throw new DomainError('MESMO_CADASTRO', 'Escolha dois cadastros diferentes');
    // Leitura de antes da trava: só para o 404 rápido. Os campos são combinados com a leitura feita depois da trava.
    const sel = { id: true, mergedIntoId: true } as const;
    const [fica, sai] = await Promise.all([ctx.db.patient.findUnique({ where: { id: survivorId }, select: sel }), ctx.db.patient.findUnique({ where: { id: duplicateId }, select: sel })]);
    if (!fica || fica.mergedIntoId) throw notFound('Cadastro que fica');
    if (!sai || sai.mergedIntoId) throw notFound('Cadastro duplicado');
    const fillable = [
      'cpf',
      'cns',
      'socialName',
      'motherName',
      'fatherName',
      'phone',
      'email',
      'cep',
      'street',
      'number',
      'complement',
      'district',
      'city',
      'uf',
      'ibgeCode',
      'rg',
      'rgIssuer',
      'rgUf',
      'nis',
      'birthIbgeCode',
      'education',
      'workSituation',
      'occupationCbo',
      'etnia',
      'landlinePhone',
      'messagePhone',
      'messageContact',
      'referencePoint',
    ] as const;
    // Campos que só fazem sentido juntos: passam em grupo, quando o que fica não tem o primeiro deles.
    const grupos = [
      ['guardianName', 'guardianCpf', 'guardianRelationship'],
      ['deceasedAt', 'deceasedSource', 'deceasedNotes', 'deceasedRecordedAt', 'deceasedRecordedBy'],
    ] as const;
    const { r, familias } = await ctx.db.$transaction(async (tx) => {
      // Os dois cadastros e os já unificados no duplicado (que passam ao que fica logo abaixo) travados num comando só, na
      // ordem dos ids: a unificação no sentido contrário, ou a que trava um desses cadastros e espera um dos dois, espera
      // sem impasse (travar os unificados só depois deixava três unificações simultâneas se esperando em roda, e o banco
      // desfazia uma delas). Os dois são conferidos de novo: outra unificação pode ter entrado depois da leitura e
      // deixaria uma cadeia (ou um ciclo) de unificações.
      const travados = await tx.$queryRaw<{ id: string; merged_into_id: string | null }[]>`
        SELECT id, merged_into_id FROM patients WHERE id IN (${fica.id}::uuid, ${sai.id}::uuid) OR merged_into_id = ${sai.id}::uuid ORDER BY id FOR UPDATE`;
      const par = travados.filter((p) => p.id === fica.id || p.id === sai.id);
      if (par.length !== 2 || par.some((p) => p.merged_into_id)) throw new DomainError('PACIENTE_UNIFICADO', 'Um dos cadastros acabou de ser unificado em outro: confira e tente de novo', HttpStatus.CONFLICT);
      // Os dois lidos de novo, já travados: outra unificação no mesmo cadastro que fica pode ter gravado entre a leitura de
      // antes e a trava. Com a leitura de antes, a segunda completava o que fica por cima do que a primeira trouxe (o CPF
      // do primeiro duplicado sumia) e tirava dele a família que tinha acabado de ganhar.
      const s = await tx.patient.findUniqueOrThrow({ where: { id: fica.id } });
      const d = await tx.patient.findUniqueOrThrow({ where: { id: sai.id } });
      const fill: Record<string, unknown> = {};
      for (const f of fillable) if (s[f] == null && d[f] != null) fill[f] = d[f];
      // O óbito registrado no duplicado vale para a pessoa (é a mesma); o responsável legal, se o que fica não tem um.
      for (const g of grupos) if (s[g[0]] == null && d[g[0]] != null) for (const f of g) fill[f] = d[f];
      // O código do sistema anterior é único por sistema: sai do duplicado antes de ir para o que fica (como o CPF e o
      // CNS). Se o que fica já tem o seu, o do duplicado continua no cadastro unificado, que redireciona.
      const levaCodigo = s.legacyCode == null && d.legacyCode != null;
      if (levaCodigo) {
        fill.legacyCode = d.legacyCode;
        fill.legacySource = d.legacySource;
      }
      if (s.racaCor === '99' && d.racaCor !== '99') fill.racaCor = d.racaCor;
      // CPF e CNS são únicos: saem do duplicado antes de irem para o que fica.
      await tx.patient.update({
        where: { id: d.id },
        data: { cpf: null, cns: null, familyId: null, kinship: null, mergedIntoId: s.id, mergedAt: new Date(), ...(levaCodigo ? { legacyCode: null, legacySource: null } : {}) },
      });
      const moved: Record<string, number> = {};
      // Os cadastros já unificados no duplicado passam a apontar para o que fica: a unificação é sempre de um salto só,
      // como a seguem os joins do bloqueio, a varredura e o redirecionamento do cadastro.
      moved.mergedPatients = (await tx.patient.updateMany({ where: { mergedIntoId: d.id }, data: { mergedIntoId: s.id } })).count;
      const where = { where: { patientId: d.id }, data: { patientId: s.id } };
      moved.allergies = (await tx.patientAllergy.updateMany(where)).count;
      moved.conditions = (await tx.patientCondition.updateMany(where)).count;
      moved.documents = (await tx.patientDocument.updateMany(where)).count;
      // Os prontuários de cada unidade (o número é da unidade: o do duplicado continua valendo para a pessoa).
      moved.patientRecords = (await tx.patientRecord.updateMany(where)).count;
      moved.appointments = (await tx.appointment.updateMany(where)).count;
      moved.waitlist = (await tx.waitlistEntry.updateMany(where)).count;
      moved.tickets = (await tx.ticket.updateMany(where)).count;
      moved.encounters = (await tx.encounter.updateMany(where)).count;
      moved.prescriptions = (await tx.prescription.updateMany(where)).count;
      moved.examRequests = (await tx.examRequest.updateMany(where)).count;
      moved.vaccinations = (await tx.vaccination.updateMany(where)).count;
      moved.admissions = (await tx.admission.updateMany(where)).count;
      moved.stockMovements = (await tx.stockMovement.updateMany(where)).count;
      moved.dispensations = (await tx.dispensation.updateMany(where)).count;
      moved.administrations = (await tx.administration.updateMany(where)).count;
      moved.popExecutions = (await tx.popExecution.updateMany(where)).count;
      moved.production = (await tx.productionRecord.updateMany(where)).count;
      moved.messages = (await tx.messageLog.updateMany(where)).count;
      moved.activeSearch = (await tx.activeSearchCase.updateMany(where)).count;
      // Registros criados nos módulos seguintes (regulação, leitos, TFD, transporte, campo do ACS, programas, e-SUS,
      // documentos assinados, app do cidadão, assistente, ouvidoria e satisfação) também passam para quem fica.
      moved.regulationRequests = (await tx.regulationRequest.updateMany(where)).count;
      // Os encaminhamentos da entrega 3 (o interno e o externo, com o histórico, que segue o encaminhamento).
      moved.referrals = (await tx.referral.updateMany(where)).count;
      moved.bedRequests = (await tx.bedRequest.updateMany(where)).count;
      moved.aihRequests = (await tx.aihRequest.updateMany(where)).count;
      moved.tfdProcesses = (await tx.tfdProcess.updateMany(where)).count;
      moved.transportPassengers = (await tx.transportPassenger.updateMany(where)).count;
      moved.homeVisits = (await tx.homeVisit.updateMany(where)).count;
      moved.stratifications = (await tx.riskStratification.updateMany(where)).count;
      moved.esusRecords = (await tx.esusRecord.updateMany(where)).count;
      moved.signedDocuments = (await tx.signedDocument.updateMany(where)).count;
      moved.citizenAccessCodes = (await tx.citizenAccessCode.updateMany(where)).count;
      moved.assistantConversations = (await tx.assistantConversation.updateMany(where)).count;
      moved.ombudsmanCases = (await tx.ombudsmanCase.updateMany(where)).count;
      moved.surveys = (await tx.satisfactionSurvey.updateMany(where)).count;
      await tx.family.updateMany({ where: { responsibleId: d.id }, data: { responsibleId: s.id } });
      await tx.patient.update({
        where: { id: s.id },
        data: {
          ...fill,
          familyId: s.familyId ?? d.familyId,
          kinship: s.kinship ?? d.kinship,
          whatsappOptIn: s.whatsappOptIn || d.whatsappOptIn,
          cadsusSyncedAt: s.cadsusSyncedAt ?? d.cadsusSyncedAt,
        },
      });
      await this.audit.record(ctx, tx, { action: 'paciente.unificar', entityType: 'Patient', entityId: s.id, payload: { duplicateId: d.id, moved, filled: Object.keys(fill) } });
      return { r: { survivorId: s.id, duplicateId: d.id, moved, filled: Object.keys(fill) }, familias: [s.familyId, d.familyId].filter((x): x is string => !!x) };
    });
    // Depois do commit: o caso do duplicado (e o do que fica, se ganhou a família do outro) passa a morar no domicílio da
    // família que ficou (as famílias são as da leitura de depois da trava). O gancho de posição do território refaz na
    // hora o retrato na ordem de bloqueio. Nunca lança: a unificação já foi gravada, e a varredura periódica recupera uma
    // falha.
    if (familias.length)
      try {
        const casas = await ctx.db.family.findMany({ where: { id: { in: familias } }, select: { householdId: true } });
        await this.territorio.imoveisPosicionados(
          ctx,
          casas.map((c) => c.householdId),
        );
      } catch (err) {
        this.logger.error(`Aviso da unificação ao território: ${(err as Error).message}`);
      }
    return r;
  }
}
