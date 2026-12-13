import { MENU_SEMPRE_VISIVEL, moduloDoMenu, MODULOS, MODULOS_FASE_1, ROLE_PERMISSIONS, type Modulo, type Permission } from '@omnisaude/shared';
import { describe, expect, it } from 'vitest';
import { itensDoMenu, moduloLigado, NAV, regulacaoLigada } from '../src/lib/nav';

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

  it('a agenda tem três itens no módulo agenda, cada um pela permissão (entrega 2)', () => {
    const daAgenda = NAV.filter((n) => moduloDoMenu(n.href) === 'agenda');
    expect(caminhos(daAgenda)).toEqual(['/agenda', '/agenda/gerar', '/agenda/manutencao']);
    expect(daAgenda.map((n) => n.label)).toEqual(['Agendamentos', 'Gerar agenda', 'Manutenção da agenda']);
    expect(NAV.find((n) => n.href === '/agenda/gerar')?.any).toEqual(['agenda.gerir']);
    // A gestão vê os três; a recepção marca e lê a manutenção, mas não gera agenda; quem não lê a agenda não vê nenhum.
    const gestor = caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.GESTOR, MODULOS_FASE_1)));
    expect(gestor).toEqual(expect.arrayContaining(['/agenda', '/agenda/gerar', '/agenda/manutencao']));
    const recepcao = caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.RECEPCAO, MODULOS_FASE_1)));
    expect(recepcao).toEqual(expect.arrayContaining(['/agenda', '/agenda/manutencao']));
    expect(recepcao).not.toContain('/agenda/gerar');
    for (const papel of ['MEDICO', 'NIR', 'SERVICO_SOCIAL'] as const) {
      const itens = caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS[papel], MODULOS_FASE_1)));
      expect(itens, papel).toContain('/agenda/manutencao');
      expect(itens, papel).not.toContain('/agenda/gerar');
    }
    expect(caminhos(itensDoMenu(sessao(['paciente.cadastrar'], MODULOS_FASE_1))).filter((h) => h.startsWith('/agenda'))).toEqual([]);
    // Com o módulo agenda desligado, nenhum dos três aparece, nem para a gestão.
    const semAgenda = MODULOS_FASE_1.filter((m) => m !== 'agenda');
    expect(caminhos(itensDoMenu(sessao(ROLE_PERMISSIONS.GESTOR, semAgenda))).filter((h) => h.startsWith('/agenda'))).toEqual([]);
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

/*
 * Entrega 3 da Fase 1 (docs/ATENDIMENTO.md, 7): Gerar atendimentos no módulo atendimento (atendimento.gerar) e
 * Encaminhamentos no módulo regulacao ("Encaminhamentos e regulação"), com encaminhamento.ler ou .registrar. A Regulação
 * própria some com a chave regulacaoEnabled desligada (a UNIRG); sem a chave (a demonstração), continua.
 */
describe('menu da entrega 3: Gerar atendimentos, Encaminhamentos e a chave da regulação', () => {
  const comChave = (permissions: readonly Permission[], regulacaoEnabled?: boolean, modulos: readonly Modulo[] = MODULOS_FASE_1) => ({
    ...sessao(permissions, modulos),
    features: regulacaoEnabled === undefined ? {} : { regulacaoEnabled },
  });

  it('os dois itens novos, cada um no módulo e com a permissão do contrato', () => {
    const gerar = NAV.find((n) => n.href === '/atendimentos/gerar');
    const encaminhamentos = NAV.find((n) => n.href === '/encaminhamentos');
    expect(gerar?.label).toBe('Gerar atendimentos');
    expect(gerar?.any).toEqual(['atendimento.gerar']);
    expect(encaminhamentos?.label).toBe('Encaminhamentos');
    expect(encaminhamentos?.any).toEqual(['encaminhamento.ler', 'encaminhamento.registrar']);
    expect(moduloDoMenu('/atendimentos/gerar')).toBe('atendimento');
    expect(moduloDoMenu('/encaminhamentos')).toBe('regulacao');
    // Os encaminhamentos vêm logo antes da Regulação, e Gerar atendimentos logo depois de Atendimentos.
    const ordem = caminhos(NAV);
    expect(ordem.indexOf('/encaminhamentos') + 1).toBe(ordem.indexOf('/regulacao'));
    expect(ordem.indexOf('/atendimentos') + 1).toBe(ordem.indexOf('/atendimentos/gerar'));
  });

  it('na UNIRG (Fase 1, chave desligada): a recepção e a gestão veem Gerar atendimentos e Encaminhamentos, sem a Regulação', () => {
    for (const papel of ['RECEPCAO', 'GESTOR'] as const) {
      const itens = caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS[papel], false)));
      expect(itens, papel).toEqual(expect.arrayContaining(['/atendimentos/gerar', '/encaminhamentos']));
      expect(itens, papel).not.toContain('/regulacao');
    }
    // Quem atende encaminha (encaminhamento.registrar) e não gera atendimentos.
    for (const papel of ['MEDICO', 'ENFERMAGEM', 'MULTIPROFISSIONAL'] as const) {
      const itens = caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS[papel], false)));
      expect(itens, papel).toContain('/encaminhamentos');
      expect(itens, papel).toContain('/atendimentos');
      expect(itens, papel).not.toContain('/atendimentos/gerar');
      expect(itens, papel).not.toContain('/regulacao');
    }
    // O acadêmico não vê nenhum dos dois.
    const academico = caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS.ACADEMICO, false)));
    expect(academico).not.toContain('/encaminhamentos');
    expect(academico).not.toContain('/atendimentos/gerar');
  });

  it('a demonstração (sem a chave e sem a lista de módulos) continua com a Regulação e ganha os itens novos', () => {
    const gestor = caminhos(itensDoMenu({ permissions: [...ROLE_PERMISSIONS.GESTOR] }));
    expect(gestor).toEqual(expect.arrayContaining(['/regulacao', '/encaminhamentos', '/atendimentos/gerar']));
    const medico = caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS.MEDICO, undefined, MODULOS)));
    expect(medico).toEqual(expect.arrayContaining(['/regulacao', '/encaminhamentos']));
    // A chave ligada, explícita, é o mesmo que sem ela.
    expect(caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS.MEDICO, true, MODULOS)))).toEqual(medico);
    expect(regulacaoLigada({})).toBe(true);
    expect(regulacaoLigada({ features: { regulacaoEnabled: true } })).toBe(true);
    expect(regulacaoLigada({ features: { regulacaoEnabled: false } })).toBe(false);
  });

  it('a chave só tira a Regulação: os encaminhamentos ficam; o módulo desligado tira os dois', () => {
    const ligada = caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS.MEDICO, true)));
    const desligada = caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS.MEDICO, false)));
    expect(ligada.filter((h) => !desligada.includes(h))).toEqual(['/regulacao']);
    const semRegulacao = MODULOS_FASE_1.filter((m) => m !== 'regulacao');
    const fora = caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS.GESTOR, true, semRegulacao)));
    expect(fora).not.toContain('/encaminhamentos');
    expect(fora).not.toContain('/regulacao');
    const semAtendimento = MODULOS_FASE_1.filter((m) => m !== 'atendimento');
    expect(caminhos(itensDoMenu(comChave(ROLE_PERMISSIONS.RECEPCAO, false, semAtendimento)))).not.toContain('/atendimentos/gerar');
  });
});
