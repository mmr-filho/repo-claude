import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { fusoHorarioValido, isValidCnes, isValidCpf, MODULOS, onlyDigits, UNIT_TYPES } from '@omnisaude/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { clientIp, Public } from '../../core/context';
import { textoSemControle, zv } from '../../core/zod';
import { PlatformService } from './platform.service';

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });
/** Lista de módulos: chaves de MODULOS (@omnisaude/shared); nula, ou ausente na criação, = todos. */
const modulosSchema = z.array(z.enum(MODULOS)).max(MODULOS.length);
const vazioComoNulo = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v);
const tenantSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{2,39}$/),
  name: z.string().min(3),
  kind: z.enum(['PREFEITURA', 'CONSORCIO', 'ESTADO', 'OUTRO']),
  cnpj: z.string().regex(/^\d{14}$/),
  ibgeCode: z.string().regex(/^\d{6,7}$/),
  uf: z.string().length(2),
  timeZone: z.string().trim().refine(fusoHorarioValido, 'Fuso horário desconhecido: use o nome IANA, como America/Araguaina').optional(),
  /** Unidade inicial: o primeiro gestor fica lotado nela. */
  unidade: z.object({
    nome: textoSemControle(120, { min: 3 }),
    tipo: z.enum(UNIT_TYPES),
    cnes: z.preprocess(vazioComoNulo, z.string().trim().refine(isValidCnes, 'CNES tem 7 dígitos').nullable().optional()),
  }),
  /** Primeiro gestor (papel GESTOR), com senha provisória mostrada uma única vez na resposta. */
  gestor: z.object({
    nome: textoSemControle(120, { min: 5 }),
    cpf: z
      .string()
      .trim()
      .refine((v) => isValidCpf(onlyDigits(v)), 'CPF inválido'),
    email: z.preprocess(vazioComoNulo, z.string().trim().email('E-mail inválido').nullable().optional()),
  }),
  modulos: modulosSchema.optional(),
});
/** Recuperação do acesso do gestor: o CPF dele (com ou sem pontuação). */
const senhaGestorSchema = z.object({
  cpf: z
    .string()
    .trim()
    .refine((v) => isValidCpf(onlyDigits(v)), 'CPF inválido'),
});
const updateSchema = z.object({
  status: z.enum(['ATIVO', 'SUSPENSO', 'ENCERRADO']).optional(),
  settings: z
    .object({
      aiEnabled: z.boolean().optional(),
      whatsappEnabled: z.boolean().optional(),
      rndsEnabled: z.boolean().optional(),
      icpBrasilEnabled: z.boolean().optional(),
      appointmentReminderHours: z.number().int().min(1).max(168).optional(),
      accrMaxWaitMinutes: z.record(z.enum(['VERMELHO', 'LARANJA', 'AMARELO', 'VERDE', 'AZUL']), z.number().int().min(0)).optional(),
      assistantEnabled: z.boolean().optional(),
      assistantName: z.string().trim().min(2).max(40).optional(),
      assistantFaq: z
        .array(z.object({ pergunta: z.string().trim().min(3).max(200), resposta: z.string().trim().min(3).max(1000) }))
        .max(50)
        .optional(),
      /** Módulos ligados; null volta a todos. */
      modulos: modulosSchema.nullable().optional(),
      /** Integrações no simulador do container (só a demonstração e instituições de treino). */
      simulador: z.boolean().optional(),
      /** Ditado clínico e comando de voz (o reconhecimento de voz do navegador envia o áudio a terceiros). */
      ditadoEnabled: z.boolean().optional(),
      /** Regulação própria no atendimento e no menu (desligada, só os encaminhamentos; as rotas da regulação continuam). */
      regulacaoEnabled: z.boolean().optional(),
      /** IA que monta a especificação do construtor de relatórios (entrega 6; também precisa da chave do provedor). */
      iaRelatoriosEnabled: z.boolean().optional(),
    })
    .optional(),
});

/** Rotas da plataforma usam uma sessão própria (não a dos tenants), verificada em cada chamada. */
@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body(zv(loginSchema)) body: z.infer<typeof loginSchema>, @Req() req: Request) {
    return this.platform.login(body.email, body.password, clientIp(req));
  }

  @Public()
  @Get('tenants')
  async list(@Headers('authorization') authz?: string) {
    await this.platform.verify(authz);
    return this.platform.list();
  }

  /** Cria a instituição com a unidade inicial e o primeiro gestor; a senha provisória vem só nesta resposta. */
  @Public()
  @Post('tenants')
  async create(@Headers('authorization') authz: string | undefined, @Body(zv(tenantSchema)) body: z.infer<typeof tenantSchema>, @Req() req: Request) {
    const actor = await this.platform.verify(authz);
    return this.platform.create(actor, body, clientIp(req));
  }

  @Public()
  @Patch('tenants/:id')
  async update(@Headers('authorization') authz: string | undefined, @Param('id', ParseUUIDPipe) id: string, @Body(zv(updateSchema)) body: z.infer<typeof updateSchema>, @Req() req: Request) {
    const actor = await this.platform.verify(authz);
    return this.platform.update(actor, id, body, clientIp(req));
  }

  /**
   * Recuperação do acesso: nova senha provisória para o gestor da instituição (troca obrigatória no acesso seguinte e
   * sessões abertas encerradas), devolvida só nesta resposta. 404 sem dizer se falta a instituição ou o gestor.
   */
  @Public()
  @Post('tenants/:slug/gestores/senha')
  @HttpCode(200)
  async novaSenhaDoGestor(@Headers('authorization') authz: string | undefined, @Param('slug') slug: string, @Body(zv(senhaGestorSchema)) body: z.infer<typeof senhaGestorSchema>, @Req() req: Request) {
    const actor = await this.platform.verify(authz);
    return this.platform.novaSenhaDoGestor(actor, slug, body.cpf, clientIp(req));
  }
}
