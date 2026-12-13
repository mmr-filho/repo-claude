import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient as TenantClient } from '../generated/tenant/client';
import { hashPassword } from '../passwords';
import { criarEncaminhamentosDemo } from './encaminhamentos';
import { DEMO_PASSWORD, DEMO_TENANT, STAFF, UNITS } from './fixtures';

export interface ComplementoDemo {
  unidades: string[];
  profissionais: string[];
  lotacoes: string[];
  /** Destinos de encaminhamento criados (códigos), só na demonstração sem nenhum encaminhamento nem destino da gestão. */
  destinos: string[];
  /** Encaminhamentos de exemplo criados (protocolos), junto com os destinos. */
  encaminhamentos: string[];
}

/**
 * Completa uma instituição de demonstração já populada com as unidades, os profissionais e as lotações que a carga atual
 * cria e que faltam nela. A carga só roda em instituição vazia, e a demonstração ganha pessoas novas ao longo das semanas:
 * sem isto, o ambiente publicado ficava sem os acessos novos da tabela do README. Só cria e inclui: não muda nome, senha
 * nem lotação de quem já existe, e não recria o que foi desativado (unidade, pessoa ou lotação que já existe fica como está).
 * Os destinos e os encaminhamentos de exemplo (criarEncaminhamentosDemo) entram só na demonstração que não tem nenhum
 * encaminhamento nem destino da gestão: a que já tem (inclusive o destino desativado) fica como está.
 */
export async function completarDemo(db: TenantClient, o: { agora?: Date } = {}): Promise<ComplementoDemo> {
  const feito: ComplementoDemo = { unidades: [], profissionais: [], lotacoes: [], destinos: [], encaminhamentos: [] };
  const unidades = await db.unit.findMany({ select: { id: true, cnes: true, ibgeCode: true } });
  const porCnes = new Map(unidades.map((u) => [u.cnes, u.id]));
  const ibge = unidades[0]?.ibgeCode ?? DEMO_TENANT.ibgeCode;
  for (const u of UNITS) {
    if (porCnes.has(u.cnes)) continue;
    const criada = await db.unit.create({ data: { cnes: u.cnes, name: u.name, type: u.type, ibgeCode: ibge } });
    porCnes.set(u.cnes, criada.id);
    feito.unidades.push(u.name);
  }
  const unitId = (key: string) => porCnes.get(UNITS.find((u) => u.key === key)!.cnes)!;
  // A preceptoria (entrega 3) só entra na lotação criada aqui: a de quem já existe fica como está (a gestão habilita).
  const preceptoria = async (a: (typeof STAFF)[number]['assignments'][number]) => ({
    preceptor: a.preceptor ?? false,
    defaultPreceptorId: a.preceptorPadrao ? ((await db.user.findUnique({ where: { cpf: STAFF.find((x) => x.key === a.preceptorPadrao)!.cpf }, select: { id: true } }))?.id ?? null) : null,
  });
  let passwordHash: string | undefined;
  for (const s of STAFF) {
    const existente = await db.user.findUnique({ where: { cpf: s.cpf }, select: { id: true, assignments: { select: { unitId: true, role: true } } } });
    if (!existente) {
      passwordHash ??= await hashPassword(DEMO_PASSWORD);
      await db.user.create({
        data: {
          cpf: s.cpf,
          cns: s.cns,
          name: s.name,
          email: `${s.key}@demo.omnisaude.dev`,
          passwordHash,
          assignments: {
            create: await Promise.all(s.assignments.map(async (a) => ({ unitId: unitId(a.unit), role: a.role, cbo: a.cbo, council: s.council ?? null, ...(await preceptoria(a)) }))),
          },
        },
      });
      feito.profissionais.push(s.name);
      continue;
    }
    for (const a of s.assignments) {
      const id = unitId(a.unit);
      if (existente.assignments.some((x) => x.unitId === id && x.role === a.role)) continue;
      await db.userAssignment.create({ data: { userId: existente.id, unitId: id, role: a.role, cbo: a.cbo, council: s.council ?? null, ...(await preceptoria(a)) } });
      feito.lotacoes.push(`${s.name} (${a.role})`);
    }
  }
  const exemplos = await criarEncaminhamentosDemo(db, { agora: o.agora, fuso: DEMO_TENANT.timeZone });
  feito.destinos = exemplos.destinos;
  feito.encaminhamentos = exemplos.encaminhamentos;
  return feito;
}

/** Abre o banco da instituição de demonstração, completa e fecha. */
export async function completarDemoNoBanco(connectionString: string, o: { agora?: Date } = {}): Promise<ComplementoDemo> {
  const db = new TenantClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    return await completarDemo(db, o);
  } finally {
    await db.$disconnect();
  }
}
