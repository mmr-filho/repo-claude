import { Inject, Injectable } from '@nestjs/common';
import type { MasterClient } from '@omnisaude/database';
import { readFileSync } from 'node:fs';
import { APP_CONFIG, type AppConfig } from '../../core/config';
import { MASTER_DB, TenantsService } from '../../core/database';
import { rndsEndpoints } from '@omnisaude/fhir';
import { StorageService } from '../../core/storage.service';

export interface WhatsAppConfig {
  baseUrl: string;
  apiVersion?: string;
  phoneNumberId: string;
  accessToken: string;
  appSecret?: string;
  verifyToken?: string;
}

export interface RndsConfig {
  authUrl: string;
  ehrUrl: string;
  /** homologacao, producao ou simulado (servidor de mocks). */
  environment: 'homologacao' | 'producao' | 'simulado' | 'personalizado';
  uf?: string;
  /** CNS do profissional em nome de quem as requisições são feitas (cabeçalho Authorization). */
  requesterCns?: string;
  /** Compatibilidade com o simulador e configurações antigas. */
  requesterCpf?: string;
  /** Identificador do solicitante credenciado (compõe o identificador dos documentos). */
  requesterId: string;
  /** CNES da central de regulação, autora dos registros de regulação assistencial (RIRA). */
  regulatorCnes?: string;
  tls?: { pfx: Buffer; passphrase?: string };
}

type Kind = 'WHATSAPP' | 'RNDS' | 'SEFAZ' | 'ESUS_PEC';

/**
 * Configuração das integrações por tenant: tenant_integrations (master) com o segredo referenciado por nome
 * de variável de ambiente (secretRef), e as variáveis globais como padrão. O simulador do container (MOCKS_URL) vale
 * só para a instituição com o indicador `simulador` ligado (a demonstração); para ela, as URLs e credenciais reais do
 * container não valem, e para as demais o simulador nunca é chamado. Sem configuração, cada integração devolve null,
 * e quem a usa responde que ela não está configurada para a instituição.
 */
@Injectable()
export class IntegrationConfigService {
  private readonly cache = new Map<string, { at: number; value: { enabled: boolean; config: Record<string, unknown>; secretRef: string | null } | null }>();

  constructor(
    @Inject(MASTER_DB) private readonly master: MasterClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly storage: StorageService,
    private readonly tenants: TenantsService,
  ) {}

  /** Indicador do simulador nas preferências da instituição (catálogo em cache, invalidado quando a plataforma salva). */
  async simulador(tenantId: string): Promise<boolean> {
    return (await this.tenants.resolve(tenantId)).settings.simulador;
  }

  /**
   * De onde vêm os padrões da instituição: `simulador` diz se ela usa o simulador; `mocks` é o endereço dele, só quando
   * ligado e com MOCKS_URL no container; `reais` diz se valem as variáveis reais do container (só fora do simulador).
   */
  private async origem(tenantId: string): Promise<{ simulador: boolean; mocks: string | null; reais: boolean }> {
    const simulador = await this.simulador(tenantId);
    const mocks = simulador && this.config.MOCKS_URL ? this.config.MOCKS_URL.replace(/\/+$/, '') : null;
    return { simulador, mocks, reais: !simulador };
  }

  private async row(tenantId: string, kind: Kind) {
    const key = `${tenantId}:${kind}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    const row = await this.master.tenantIntegration.findUnique({ where: { tenantId_kind: { tenantId, kind } } });
    const value = row ? { enabled: row.enabled, config: (row.config ?? {}) as Record<string, unknown>, secretRef: row.secretRef } : null;
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private secret(ref: string | null | undefined): string | undefined {
    return ref ? process.env[ref] : undefined;
  }

  async whatsapp(tenantId: string): Promise<WhatsAppConfig | null> {
    const row = await this.row(tenantId, 'WHATSAPP');
    if (row && !row.enabled) return null;
    const c = row?.config ?? {};
    const { mocks, reais } = await this.origem(tenantId);
    const baseUrl = (c.baseUrl as string) ?? (reais ? this.config.WHATSAPP_BASE_URL : undefined) ?? (mocks ? `${mocks}/whatsapp` : undefined);
    const phoneNumberId = (c.phoneNumberId as string) ?? (reais ? this.config.WHATSAPP_PHONE_NUMBER_ID : undefined) ?? (mocks ? '000000000000000' : undefined);
    const accessToken = this.secret(row?.secretRef) ?? (reais ? this.config.WHATSAPP_ACCESS_TOKEN : undefined) ?? (mocks ? 'token-de-desenvolvimento' : undefined);
    if (!baseUrl || !phoneNumberId || !accessToken) return null;
    return {
      baseUrl,
      apiVersion: c.apiVersion as string | undefined,
      phoneNumberId,
      accessToken,
      appSecret: this.secret(c.appSecretRef as string) ?? this.config.WHATSAPP_APP_SECRET,
      verifyToken: (c.verifyToken as string) ?? this.config.WHATSAPP_VERIFY_TOKEN,
    };
  }

  async rnds(tenantId: string): Promise<RndsConfig | null> {
    const row = await this.row(tenantId, 'RNDS');
    if (row && !row.enabled) return null;
    const c = row?.config ?? {};
    const { mocks, reais } = await this.origem(tenantId);
    const environment = ((c.environment as string) ?? (reais ? this.config.RNDS_ENVIRONMENT : undefined)) as 'homologacao' | 'producao' | undefined;
    const uf = ((c.uf as string) ?? this.config.RNDS_UF)?.toLowerCase();
    const official = environment ? safeEndpoints(environment, uf) : null;
    let authUrl = (c.authUrl as string) ?? (reais ? this.config.RNDS_AUTH_URL : undefined) ?? official?.authUrl;
    let ehrUrl = (c.ehrUrl as string) ?? (reais ? this.config.RNDS_EHR_URL : undefined) ?? official?.ehrUrl;
    let kind: RndsConfig['environment'] = environment ?? 'personalizado';
    if (!authUrl || !ehrUrl) {
      if (!mocks) return null;
      authUrl = `${mocks}/rnds/auth`;
      ehrUrl = `${mocks}/rnds/ehr`;
      kind = 'simulado';
    }
    // O solicitante (CNS ou CPF do profissional) também serve ao simulador; o certificado do container, só fora dele.
    const requesterCns = (c.requesterCns as string) ?? this.config.RNDS_REQUESTER_CNS;
    const requesterCpf = (c.requesterCpf as string) ?? this.config.RNDS_REQUESTER_CPF;
    if (!requesterCns && !requesterCpf) return null;
    const pfxPath = (c.certPfxPath as string) ?? (reais ? this.config.RNDS_CERT_PFX : undefined);
    const pfx = pfxPath ? await this.certificate(pfxPath) : undefined;
    const passphrase = this.secret(c.certPassphraseRef as string) ?? (reais ? this.config.RNDS_CERT_PASSPHRASE : undefined);
    return {
      authUrl,
      ehrUrl,
      environment: kind,
      uf,
      requesterCns,
      requesterCpf,
      requesterId: (c.requesterId as string) ?? tenantId,
      regulatorCnes: (c.regulatorCnes as string) ?? this.config.RNDS_REGULATOR_CNES,
      tls: pfx ? { pfx, passphrase } : undefined,
    };
  }

  /**
   * Certificado ICP-Brasil: caminho de arquivo, ou "r2:<chave>" para lê-lo do armazenamento de objetos
   * (no Cloudflare Containers não há disco persistente e cada segredo é limitado a poucos KB).
   */
  private async certificate(path: string): Promise<Buffer> {
    return path.startsWith('r2:') ? this.storage.get(path.slice(3)) : readFileSync(path);
  }

  /** PEC e-SUS APS do município: URL da instalação e credencial de integração (senha por referência de segredo). */
  async pec(tenantId: string): Promise<{ url: string; usuario: string; senha: string; simulado: boolean } | null> {
    const row = await this.row(tenantId, 'ESUS_PEC');
    if (row && !row.enabled) return null;
    const c = row?.config ?? {};
    const { mocks, reais } = await this.origem(tenantId);
    const url = (c.url as string) ?? (reais ? this.config.PEC_URL : undefined) ?? (mocks ? `${mocks}/pec` : undefined);
    const usuario = (c.usuario as string) ?? (reais ? this.config.PEC_USUARIO : undefined) ?? (mocks ? 'integracao' : undefined);
    const senha = this.secret(row?.secretRef) ?? (reais ? this.config.PEC_SENHA : undefined) ?? (mocks ? 'integracao' : undefined);
    if (!url || !usuario || !senha) return null;
    return { url, usuario, senha, simulado: !!mocks && url === `${mocks}/pec` };
  }

  /** Endereço da consulta de NF-e destinadas (SEFAZ), sem a barra final; null sem configuração. */
  async sefazUrl(tenantId: string): Promise<string | null> {
    const row = await this.row(tenantId, 'SEFAZ');
    if (row && !row.enabled) return null;
    const { mocks, reais } = await this.origem(tenantId);
    const url = (row?.config.url as string | undefined) ?? (reais ? this.config.SEFAZ_URL : undefined) ?? (mocks ? `${mocks}/sefaz` : undefined);
    return url ? url.replace(/\/+$/, '') : null;
  }
}

function safeEndpoints(environment: 'homologacao' | 'producao', uf?: string): { authUrl: string; ehrUrl: string } | null {
  try {
    return rndsEndpoints(environment, uf);
  } catch {
    return null;
  }
}
