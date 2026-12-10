import type { Modulo, Permission, Role } from '@omnisaude/shared';

export interface Assignment {
  unitId: string;
  unitName: string;
  unitType: string;
  role: Role;
  roleLabel: string;
  cbo: string;
}

export interface Me {
  user: { id: string; name: string; cpf: string; cns: string | null; mfaEnabled: boolean; mustChangePassword: boolean };
  tenant: { id: string; slug: string; name: string; timeZone: string };
  context: { unitId: string; unitName: string; unitType: string; role: Role; roleLabel: string; cbo: string; mfa: boolean };
  permissions: Permission[];
  /**
   * `ditadoEnabled`: ditado clínico e comando de voz (sem o campo, na cópia guardada de uma versão anterior: desligado).
   * `regulacaoEnabled`: a regulação própria (o item Regulação e a solicitação no atendimento); sem o campo: ligada.
   */
  features: { aiEnabled: boolean; whatsappEnabled: boolean; rndsEnabled: boolean; icpBrasilEnabled: boolean; ditadoEnabled?: boolean; regulacaoEnabled?: boolean };
  /** Módulos ligados na instituição (sem o campo, na cópia guardada de uma versão anterior: todos). */
  modulos?: Modulo[];
  assignments: Assignment[];
}

export interface PatientSummary {
  id: string;
  name: string;
  civilName: string;
  cns: string | null;
  cpf: string | null;
  birthDate: string;
  age: number;
  sex: 'M' | 'F';
  motherName: string | null;
  /** Data do óbito (AAAA-MM-DD): a pessoa aparece marcada nas listas e não recebe agendamento. */
  deceasedAt?: string | null;
  /** Situação do cadastro. */
  status?: 'ATIVO' | 'INATIVO';
  /** Código no sistema anterior (vem na busca rápida). */
  legacyCode?: string | null;
}
