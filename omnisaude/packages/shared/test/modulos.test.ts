import { describe, expect, it } from 'vitest';
import { CNES_PENDENTE, isModulo, isValidCnes, MENU_SEMPRE_VISIVEL, MODULO_INFO, moduloDoMenu, MODULOS, MODULOS_FASE_1, modulosAtivos } from '../src';

describe('módulos por instituição', () => {
  it('sem lista gravada, todos os módulos; com lista, só os dela, na ordem de MODULOS, sem repetição nem chave desconhecida', () => {
    expect(modulosAtivos(undefined)).toEqual([...MODULOS]);
    expect(modulosAtivos(null)).toEqual([...MODULOS]);
    expect(modulosAtivos(['bi', 'agenda', 'agenda', 'inexistente', 7])).toEqual(['agenda', 'bi']);
    expect(modulosAtivos([])).toEqual([]);
    // O resultado é uma cópia: mexer nele não muda a lista padrão.
    modulosAtivos(null).pop();
    expect(MODULOS).toContain('pops');
  });

  it('o conjunto da Fase 1 (UNIRG) é pessoas, recepção, agenda, atendimento, regulação, relatórios e administração, sem o BI', () => {
    expect([...MODULOS_FASE_1]).toEqual(['pessoas', 'recepcao', 'agenda', 'atendimento', 'regulacao', 'relatorios', 'administracao']);
    expect(MODULOS_FASE_1.every(isModulo)).toBe(true);
    expect(MODULOS_FASE_1).not.toContain('bi');
  });

  it('cada módulo tem rótulo e itens do menu, e nenhum item está em dois módulos nem nos sempre visíveis', () => {
    const vistos = new Map<string, string>();
    for (const m of MODULOS) {
      expect(MODULO_INFO[m].rotulo.length).toBeGreaterThan(2);
      expect(MODULO_INFO[m].menu.length).toBeGreaterThan(0);
      for (const caminho of MODULO_INFO[m].menu) {
        expect(caminho.startsWith('/')).toBe(true);
        expect(vistos.get(caminho), `${caminho} em ${vistos.get(caminho)} e ${m}`).toBeUndefined();
        expect(MENU_SEMPRE_VISIVEL).not.toContain(caminho);
        vistos.set(caminho, m);
      }
    }
  });

  it('acha o módulo pelo caminho do item, o prefixo mais longo vencendo; fora dos módulos, null', () => {
    expect(moduloDoMenu('/pacientes')).toBe('pessoas');
    expect(moduloDoMenu('/pessoas')).toBe('pessoas');
    expect(moduloDoMenu('/pessoas/nova')).toBe('pessoas');
    expect(moduloDoMenu('/vigilancia/consolidacao')).toBe('vigilancia');
    expect(moduloDoMenu('/auditoria')).toBe('administracao');
    expect(moduloDoMenu('/bi')).toBe('bi');
    // Não confunde prefixo de texto com caminho: /bimestral não é do BI.
    expect(moduloDoMenu('/bimestral')).toBeNull();
    expect(moduloDoMenu('/inicio')).toBeNull();
    expect(moduloDoMenu('/configuracoes')).toBeNull();
  });

  it('reconhece só as chaves estáveis', () => {
    expect(isModulo('agenda')).toBe(true);
    expect(isModulo('Agenda')).toBe(false);
    expect(isModulo(undefined)).toBe(false);
  });
});

describe('CNES', () => {
  it('7 dígitos, sem todos iguais; a pendência (0000000) não passa', () => {
    expect(isValidCnes('2337983')).toBe(true);
    expect(isValidCnes('233.798-3')).toBe(true);
    expect(isValidCnes('233798')).toBe(false);
    expect(isValidCnes('23379830')).toBe(false);
    expect(isValidCnes('1111111')).toBe(false);
    expect(isValidCnes(CNES_PENDENTE)).toBe(false);
    expect(isValidCnes(null)).toBe(false);
  });
});
