/**
 * Módulos que a instituição tem ligados (tenants.settings.modulos, definido pela plataforma). As chaves são estáveis:
 * ficam gravadas nas preferências de cada instituição, então não se renomeiam nem se reaproveitam. Sem a lista
 * (ausente ou nula), a instituição tem todos os módulos, como a demonstração e as instituições anteriores à Fase 1.
 *
 * O módulo desligado sai do menu da web (além da permissão do papel). Na API, só os relatórios recusam as rotas
 * (/api/relatorios/*, 403 MODULO_DESLIGADO); os demais módulos continuam respondendo a quem tem a permissão. A chave
 * "bi" fica sem efeito na API: o BI conversacional, que aceitava SQL, saiu na entrega 6.
 */
export const MODULOS = [
  'pessoas',
  'recepcao',
  'agenda',
  'atendimento',
  'regulacao',
  'relatorios',
  'administracao',
  'triagem',
  'farmacia',
  'beira_leito',
  'leitos',
  'central_leitos',
  'tfd',
  'transporte',
  'assistente',
  'ouvidoria',
  'faturamento',
  'esus',
  'aps',
  'vacinas',
  'vigilancia',
  'acs',
  'territorio',
  'endemias',
  'gestao',
  'bi',
  'servico_social',
  'pops',
] as const;
export type Modulo = (typeof MODULOS)[number];

/**
 * Rótulo de cada módulo e os itens do menu da web que ele cobre (caminho da tela). Itens fora de qualquer módulo ficam
 * sempre no menu (MENU_SEMPRE_VISIVEL); um teste da web confere que todo item do menu está num dos dois grupos.
 */
export const MODULO_INFO: Record<Modulo, { rotulo: string; menu: readonly string[] }> = {
  pessoas: { rotulo: 'Pessoas (cadastro e busca de pacientes)', menu: ['/pessoas', '/pacientes'] },
  recepcao: { rotulo: 'Recepção', menu: ['/recepcao'] },
  agenda: { rotulo: 'Agenda', menu: ['/agenda'] },
  atendimento: { rotulo: 'Atendimento', menu: ['/atendimentos'] },
  regulacao: { rotulo: 'Encaminhamentos e regulação', menu: ['/encaminhamentos', '/regulacao'] },
  relatorios: { rotulo: 'Relatórios', menu: ['/relatorios'] },
  administracao: { rotulo: 'Administração e auditoria', menu: ['/administracao', '/auditoria'] },
  triagem: { rotulo: 'Classificação de risco', menu: ['/triagem'] },
  farmacia: { rotulo: 'Farmácia e estoque', menu: ['/farmacia'] },
  beira_leito: { rotulo: 'Beira-leito', menu: ['/beira-leito'] },
  leitos: { rotulo: 'Leitos (NIR)', menu: ['/leitos'] },
  central_leitos: { rotulo: 'Central de leitos', menu: ['/central-leitos'] },
  tfd: { rotulo: 'TFD', menu: ['/tfd'] },
  transporte: { rotulo: 'Transporte sanitário', menu: ['/transporte'] },
  assistente: { rotulo: 'Assistente WhatsApp', menu: ['/assistente'] },
  ouvidoria: { rotulo: 'Ouvidoria', menu: ['/ouvidoria'] },
  faturamento: { rotulo: 'Faturamento SUS', menu: ['/faturamento'] },
  esus: { rotulo: 'e-SUS APS', menu: ['/esus'] },
  aps: { rotulo: 'Indicadores e programas da APS', menu: ['/indicadores', '/programas'] },
  vacinas: { rotulo: 'Vacinas', menu: ['/vacinas'] },
  vigilancia: { rotulo: 'Vigilância epidemiológica', menu: ['/vigilancia', '/vigilancia/consolidacao', '/notificacao-negativa'] },
  acs: { rotulo: 'Agente comunitário de saúde', menu: ['/acs'] },
  territorio: { rotulo: 'Território', menu: ['/territorio'] },
  endemias: { rotulo: 'Endemias', menu: ['/campo-ace', '/endemias'] },
  gestao: { rotulo: 'Gestão (produtividade e pautas)', menu: ['/gestao'] },
  bi: { rotulo: 'BI conversacional', menu: ['/bi'] },
  servico_social: { rotulo: 'Busca ativa (serviço social)', menu: ['/servico-social'] },
  pops: { rotulo: 'POPs', menu: ['/pops'] },
};

/** Itens do menu que não pertencem a nenhum módulo: aparecem para todos (conforme a permissão do papel). */
export const MENU_SEMPRE_VISIVEL: readonly string[] = ['/inicio', '/validar', '/configuracoes'];

/**
 * Conjunto da Fase 1 (Fundação UNIRG, no lugar do módulo "Gestão da Saúde" do Assessor Público): pessoas, recepção,
 * agenda, atendimento, encaminhamentos, relatórios (que ainda virão) e a administração.
 */
export const MODULOS_FASE_1: readonly Modulo[] = ['pessoas', 'recepcao', 'agenda', 'atendimento', 'regulacao', 'relatorios', 'administracao'];

export function isModulo(value: unknown): value is Modulo {
  return typeof value === 'string' && (MODULOS as readonly string[]).includes(value);
}

/**
 * Os módulos ligados a partir do valor gravado: sem lista (ausente, nula ou que não é lista), todos; com lista, os
 * dela, na ordem de MODULOS, sem repetição e sem chave desconhecida.
 */
export function modulosAtivos(gravado: readonly unknown[] | null | undefined): Modulo[] {
  if (!Array.isArray(gravado)) return [...MODULOS];
  const lista = new Set(gravado);
  return MODULOS.filter((m) => lista.has(m));
}

/**
 * O módulo de um item do menu pelo caminho da tela (o prefixo mais longo vence: /vigilancia/consolidacao é da
 * vigilância pelo próprio caminho); null quando o item não pertence a nenhum módulo.
 */
export function moduloDoMenu(href: string): Modulo | null {
  let achado: { modulo: Modulo; tamanho: number } | null = null;
  for (const modulo of MODULOS) {
    for (const caminho of MODULO_INFO[modulo].menu) {
      if ((href === caminho || href.startsWith(`${caminho}/`)) && (!achado || caminho.length > achado.tamanho)) achado = { modulo, tamanho: caminho.length };
    }
  }
  return achado?.modulo ?? null;
}
