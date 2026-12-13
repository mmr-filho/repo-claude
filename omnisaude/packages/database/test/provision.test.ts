import { describe, expect, it } from 'vitest';
import { MODULOS_FASE_1 } from '@omnisaude/shared';
import { generateProvisionalPassword, passwordProblems } from '../src/passwords';
import { lerModulos, preferenciasDaInstituicaoNova, problemasDoAcessoInicial, ProvisionamentoRecusado, type AcessoInicial } from '../src/provision';
import { DEFAULT_TENANT_SETTINGS, tenantSettings } from '../src/settings';

const valido: AcessoInicial = {
  unidade: { nome: 'Ambulatório de Teste', tipo: 'POLICLINICA', cnes: '2337983' },
  gestor: { nome: 'Gestora de Teste', cpf: '529.982.247-25', email: 'gestora@exemplo.org' },
};

describe('criação da instituição: unidade inicial e primeiro gestor', () => {
  it('aceita os dados completos e os opcionais em branco (CNES, e-mail)', () => {
    expect(problemasDoAcessoInicial(valido)).toEqual([]);
    expect(problemasDoAcessoInicial({ unidade: { ...valido.unidade, cnes: null }, gestor: { ...valido.gestor, email: '' } })).toEqual([]);
    expect(problemasDoAcessoInicial({ unidade: { ...valido.unidade, cnes: '  ' }, gestor: { ...valido.gestor, email: null } })).toEqual([]);
  });

  it('aponta cada campo errado', () => {
    const p = problemasDoAcessoInicial({
      unidade: { nome: 'Am', tipo: 'CLINICA' as 'UBS', cnes: '123' },
      gestor: { nome: 'Ana', cpf: '111.111.111-11', email: 'sem-arroba', cbo: '12' },
    });
    expect(p).toEqual([
      'Nome da unidade: de 3 a 120 caracteres',
      expect.stringContaining('Tipo da unidade'),
      'CNES: 7 dígitos (ou deixe em branco)',
      'Nome do gestor: de 5 a 120 caracteres',
      'CPF do gestor inválido',
      'E-mail do gestor inválido',
      'CBO do gestor: 6 dígitos',
    ]);
  });

  it('a instituição nova nasce com o simulador, a IA, a IA de relatórios e o ditado desligados e, se pedidos, só os módulos escolhidos', () => {
    expect(preferenciasDaInstituicaoNova()).toEqual({ aiEnabled: false, assistantEnabled: false, simulador: false, ditadoEnabled: false, iaRelatoriosEnabled: false });
    expect(preferenciasDaInstituicaoNova(['bi', 'agenda', 'outro'])).toEqual({
      aiEnabled: false,
      assistantEnabled: false,
      simulador: false,
      ditadoEnabled: false,
      iaRelatoriosEnabled: false,
      modulos: ['agenda', 'bi'],
    });
    const s = tenantSettings(preferenciasDaInstituicaoNova(MODULOS_FASE_1));
    expect(s).toMatchObject({ aiEnabled: false, assistantEnabled: false, whatsappEnabled: false, rndsEnabled: false, simulador: false, ditadoEnabled: false, iaRelatoriosEnabled: false, modulos: [...MODULOS_FASE_1] });
  });

  it('lê a lista de módulos do tenant:create, com o atalho da Fase 1', () => {
    expect(lerModulos('fase1')).toEqual([...MODULOS_FASE_1]);
    expect(lerModulos('Fase-1')).toEqual([...MODULOS_FASE_1]);
    expect(lerModulos('bi, agenda,,pessoas')).toEqual(['pessoas', 'agenda', 'bi']);
    expect(() => lerModulos('agenda,relatorio')).toThrow(ProvisionamentoRecusado);
    expect(() => lerModulos('agenda,relatorio')).toThrow(/relatorio/);
  });
});

describe('preferências: módulos e simulador', () => {
  it('sem as chaves (demonstração e instituições antigas): todos os módulos e o simulador desligado', () => {
    const s = tenantSettings({ aiEnabled: true });
    expect(s.modulos).toBeNull();
    expect(s.simulador).toBe(false);
    expect(DEFAULT_TENANT_SETTINGS.modulos).toBeNull();
    expect(DEFAULT_TENANT_SETTINGS.simulador).toBe(false);
  });

  it('lista gravada: só as chaves conhecidas, sem repetição; o simulador só com true', () => {
    expect(tenantSettings({ modulos: ['agenda', 'agenda', 'xyz', 'pessoas'] }).modulos).toEqual(['pessoas', 'agenda']);
    expect(tenantSettings({ modulos: 'agenda' }).modulos).toBeNull();
    expect(tenantSettings({ simulador: true }).simulador).toBe(true);
    expect(tenantSettings({ simulador: 'true' }).simulador).toBe(false);
  });

  it('o ditado clínico tem chave própria: desligado sem ela, só com true, e não segue a IA', () => {
    expect(DEFAULT_TENANT_SETTINGS.ditadoEnabled).toBe(false);
    expect(tenantSettings({ aiEnabled: true }).ditadoEnabled).toBe(false);
    expect(tenantSettings({ ditadoEnabled: true }).ditadoEnabled).toBe(true);
    expect(tenantSettings({ ditadoEnabled: 'true' }).ditadoEnabled).toBe(false);
    expect(tenantSettings(null).ditadoEnabled).toBe(false);
  });
});

describe('senha provisória', () => {
  it('xxxx-xxxx-xxxx, sem caracteres ambíguos, dentro da regra mínima e diferente a cada vez', () => {
    const vistas = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const s = generateProvisionalPassword();
      expect(s).toMatch(/^[A-HJKMNP-Za-hjkmnp-z2-9]{4}-[A-HJKMNP-Za-hjkmnp-z2-9]{4}-[A-HJKMNP-Za-hjkmnp-z2-9]{4}$/);
      expect(passwordProblems(s)).toEqual([]);
      vistas.add(s);
    }
    expect(vistas.size).toBe(200);
  });
});
