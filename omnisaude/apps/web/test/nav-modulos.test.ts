import { MENU_SEMPRE_VISIVEL, moduloDoMenu, MODULOS, MODULOS_FASE_1, ROLE_PERMISSIONS, type Modulo, type Permission } from '@omnisaude/shared';
import { describe, expect, it } from 'vitest';
import { itensDoMenu, moduloLigado, NAV } from '../src/lib/nav';

/*
 * Entrega 0 da Fase 1: o menu esconde os módulos desligados na instituição (tenants.settings.modulos, que a API devolve
 * em /auth/me), além da permissão do papel. A UNIRG nasce com o conjunto da Fase 1; a demonstração, sem a lista (todos).
 */

const sessao = (permissions: readonly Permission[], modulos?: readonly Modulo[]) => ({ permissions: [...permissions], ...(modulos ? { modulos: [...modulos] } : {}) });
const caminhos = (itens: { href: string }[]) => itens.map((i) => i.href);

describe('menu por módulos da instituição', () => {
  it('todo item do menu pertence a um módulo (MODULO_INFO) ou aos sempre visíveis', () => {
    const soltos = NAV.filter((n) => !moduloDoMenu(n.href) && !MENU_SEMPRE_VISIVEL.includes(n.href)).map((n) => n.href);
    expect(soltos).toEqual([]);
  });

  it('sem a lista de módulos (demonstração, ou cópia guardada de uma versão anterior): só a permissão decide', () => {
    const gestor = ROLE_PERMISSIONS.GESTOR;
    const pelaPermissao = NAV.filter((n) => n.any.length === 0 || n.any.some((p) => gestor.includes(p))).map((n) => n.href);
    expect(caminhos(itensDoMenu(sessao(gestor)))).toEqual(pelaPermissao);
    expect(caminhos(itensDoMenu(sessao(gestor, MODULOS)))).toEqual(pelaPermissao);
    expect(moduloLigado({}, 'bi')).toBe(true);
  });

  it('com o conjunto da Fase 1, o gestor não vê BI, gestão, vigilância, farmácia nem os outros módulos desligados', () => {
    const itens = caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.GESTOR, MODULOS_FASE_1)));
    expect(itens).toEqual(expect.arrayContaining(['/inicio', '/agenda', '/regulacao', '/relatorios', '/administracao', '/auditoria', '/configuracoes', '/validar']));
    for (const fora of ['/bi', '/gestao', '/vigilancia', '/farmacia', '/faturamento', '/esus', '/tfd', '/pops', '/territorio', '/endemias']) expect(itens).not.toContain(fora);
    // Cada item que sobrou é de um módulo da fase ou sempre visível.
    for (const href of itens) {
      const modulo = moduloDoMenu(href);
      expect(modulo === null || MODULOS_FASE_1.includes(modulo), href).toBe(true);
    }
    expect(moduloLigado({ modulos: [...MODULOS_FASE_1] }, 'pops')).toBe(false);
  });

  it('a recepção da Fase 1 vê a recepção, a agenda e os relatórios; o módulo ligado não passa por cima da permissão', () => {
    const itens = caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.RECEPCAO, MODULOS_FASE_1)));
    expect(itens).toEqual(expect.arrayContaining(['/recepcao', '/agenda', '/relatorios']));
    expect(itens).not.toContain('/administracao');
    expect(itens).not.toContain('/assistente');
    expect(itens).not.toContain('/ouvidoria');
  });

  it('Relatórios: com relatorios.ler ou relatorios.personalizar e o módulo ligado (o médico da Fase 1 não vê)', () => {
    const semRelatorios = MODULOS_FASE_1.filter((m) => m !== 'relatorios');
    expect(MODULOS_FASE_1).toContain('relatorios');
    expect(moduloDoMenu('/relatorios')).toBe('relatorios');
    expect(caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.MEDICO, MODULOS_FASE_1)))).not.toContain('/relatorios');
    expect(caminhos(itensDoMenu(sessao(['relatorios.personalizar'], MODULOS_FASE_1)))).toContain('/relatorios');
    expect(caminhos(itensDoMenu(sessao(['relatorios.exportar'], MODULOS_FASE_1)))).not.toContain('/relatorios');
    expect(caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.GESTOR, semRelatorios)))).not.toContain('/relatorios');
    expect(caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.RECEPCAO, semRelatorios)))).not.toContain('/relatorios');
  });

  it('sem nenhum módulo, ficam só os itens sempre visíveis', () => {
    expect(caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.GESTOR, [])))).toEqual(NAV.filter((n) => MENU_SEMPRE_VISIVEL.includes(n.href)).map((n) => n.href));
  });

  it('com a senha provisória, só "Minha conta", com qualquer conjunto de módulos', () => {
    expect(caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.GESTOR, MODULOS_FASE_1), { provisoria: true }))).toEqual(['/configuracoes']);
    expect(caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.GESTOR, []), { provisoria: true }))).toEqual(['/configuracoes']);
  });
});
