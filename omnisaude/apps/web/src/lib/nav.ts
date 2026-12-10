import { MODULOS, moduloDoMenu, type Modulo, type Permission } from '@omnisaude/shared';
import {
  Activity,
  BarChart3,
  BedDouble,
  BookOpenCheck,
  Bot,
  Bug,
  Building2,
  Bus,
  CalendarCog,
  CalendarDays,
  CalendarX,
  ChartSpline,
  ClipboardCheck,
  ClipboardList,
  Droplet,
  FileSymlink,
  FileChartColumn,
  FileOutput,
  FileSearch,
  HeartPulse,
  Home,
  Hospital,
  ListChecks,
  Map as MapIcon,
  MapPinned,
  MessageSquareHeart,
  MessagesSquare,
  Pill,
  Plane,
  Receipt,
  Scale,
  ScanLine,
  ShieldAlert,
  Settings,
  Stethoscope,
  Syringe,
  Target,
  type LucideIcon,
  UserCheck,
  UserRoundSearch,
  Users,
} from 'lucide-react';
import type { Me } from './types';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Visível se o papel ativo tiver qualquer uma destas permissões (vazio = todos). */
  any: Permission[];
  /** false: o link não busca a tela antes do clique (no menu e no Início). */
  prefetch?: false;
}

export const NAV: NavItem[] = [
  { href: '/inicio', label: 'Início', icon: Home, any: [] },
  { href: '/recepcao', label: 'Recepção', icon: Users, any: ['paciente.cadastrar', 'fila.emitir'] },
  // Agenda (Fase 1, entrega 2): os agendamentos do dia; gerar a agenda (a grade, as versões, os tipos de vaga e as
  // unidades solicitantes), só a gestão; a manutenção (bloqueios, ausências, feriados e os agendados afetados), leitura
  // para quem lê a agenda e mudanças com agenda.gerir.
  { href: '/agenda', label: 'Agendamentos', icon: CalendarDays, any: ['agenda.ler'] },
  { href: '/agenda/gerar', label: 'Gerar agenda', icon: CalendarCog, any: ['agenda.gerir'] },
  { href: '/agenda/manutencao', label: 'Manutenção da agenda', icon: CalendarX, any: ['agenda.ler'] },
  { href: '/triagem', label: 'Classificação de risco', icon: HeartPulse, any: ['triagem.registrar'] },
  { href: '/atendimentos', label: 'Atendimentos', icon: Stethoscope, any: ['prontuario.evoluir'] },
  // Gerar atendimentos (Fase 1, entrega 3): a chegada em lote dos agendados do dia e o fechamento do dia (as faltas).
  { href: '/atendimentos/gerar', label: 'Gerar atendimentos', icon: UserCheck, any: ['atendimento.gerar'] },
  // Pessoas (Fase 1): lista, busca e cadastro para quem cadastra (recepção, ACS) ou lê o prontuário; a ficha só mostra
  // o prontuário a quem tem prontuario.ler. O endereço antigo /pacientes leva para cá.
  { href: '/pessoas', label: 'Pessoas', icon: UserRoundSearch, any: ['paciente.cadastrar', 'paciente.unificar', 'prontuario.ler'] },
  { href: '/farmacia', label: 'Farmácia', icon: Pill, any: ['estoque.ler', 'dispensacao.registrar'] },
  { href: '/beira-leito', label: 'Beira-leito', icon: ScanLine, any: ['administracao.registrar'] },
  { href: '/leitos', label: 'Leitos (NIR)', icon: BedDouble, any: ['leitos.ler'] },
  // Encaminhamentos (Fase 1, entrega 3): o interno marca na agenda da instituição; o externo sai com a guia de referência
  // e fica para acompanhar. A Regulação própria some com a chave regulacaoEnabled desligada (a UNIRG).
  { href: '/encaminhamentos', label: 'Encaminhamentos', icon: FileSymlink, any: ['encaminhamento.ler', 'encaminhamento.registrar'] },
  { href: '/regulacao', label: 'Regulação', icon: Scale, any: ['regulacao.ler'] },
  { href: '/central-leitos', label: 'Central de leitos', icon: Hospital, any: ['leitos_rede.ler', 'aih.ler'] },
  { href: '/tfd', label: 'TFD', icon: Plane, any: ['tfd.ler'] },
  { href: '/transporte', label: 'Transporte sanitário', icon: Bus, any: ['transporte.ler'] },
  { href: '/assistente', label: 'Assistente WhatsApp', icon: Bot, any: ['assistente.ler'] },
  { href: '/ouvidoria', label: 'Ouvidoria', icon: MessageSquareHeart, any: ['ouvidoria.ler'] },
  { href: '/faturamento', label: 'Faturamento SUS', icon: Receipt, any: ['faturamento.ler'] },
  { href: '/esus', label: 'e-SUS APS', icon: FileOutput, any: ['esus.ler'] },
  { href: '/indicadores', label: 'Indicadores APS', icon: Target, any: ['aps.indicadores'] },
  { href: '/programas', label: 'Programas APS', icon: ListChecks, any: ['aps.programas'] },
  { href: '/vacinas', label: 'Vacinas', icon: Syringe, any: ['vacinas.ler'] },
  { href: '/vigilancia', label: 'Vigilância', icon: ShieldAlert, any: ['vigilancia.painel', 'notificacao.registrar', 'vigilancia.resumo'] },
  { href: '/vigilancia/consolidacao', label: 'Consolidação e surtos', icon: ChartSpline, any: ['vigilancia.importar', 'vigilancia.resumo', 'vigilancia.painel', 'vigilancia.surto'] },
  { href: '/notificacao-negativa', label: 'Notificação negativa', icon: ClipboardCheck, any: ['notificacao.negativa'] },
  { href: '/acs', label: 'Agente de saúde', icon: MapPinned, any: ['acs.campo', 'acs.territorio'] },
  { href: '/territorio', label: 'Território', icon: MapIcon, any: ['territorio.ler'] },
  { href: '/campo-ace', label: 'Campo do ACE', icon: Droplet, any: ['endemias.campo'] },
  { href: '/endemias', label: 'Endemias', icon: Bug, any: ['endemias.ler', 'endemias.supervisionar'] },
  // Relatórios (Fase 1): os prontos, os modelos e o construtor; a recepção roda os prontos e os compartilhados. Sem a
  // busca antecipada do link: a tela traz o validador das especificações (zod, uns 670 KB), que só baixa para quem a abre.
  { href: '/relatorios', label: 'Relatórios', icon: FileChartColumn, any: ['relatorios.ler', 'relatorios.personalizar'], prefetch: false },
  { href: '/gestao', label: 'Gestão', icon: Activity, any: ['gestao.paineis'] },
  { href: '/bi', label: 'BI conversacional', icon: BarChart3, any: ['bi.consultar'] },
  { href: '/servico-social', label: 'Busca ativa', icon: MessagesSquare, any: ['busca_ativa.gerir'] },
  { href: '/pops', label: 'POPs', icon: BookOpenCheck, any: ['pop.consultar'] },
  { href: '/auditoria', label: 'Auditoria', icon: ClipboardList, any: ['auditoria.ler'] },
  // Administração, com a aba "Migração do legado" (migracao.importar, só a gestão).
  { href: '/administracao', label: 'Administração', icon: Building2, any: ['cadastros.unidades', 'cadastros.profissionais', 'seguranca.gerir', 'migracao.importar'] },
  { href: '/validar', label: 'Validar documento', icon: FileSearch, any: [] },
  { href: '/configuracoes', label: 'Minha conta', icon: Settings, any: [] },
];

/** O módulo está ligado na instituição da sessão (sem a lista, na cópia guardada de uma versão anterior: todos estão). */
export function moduloLigado(me: Pick<Me, 'modulos'>, modulo: Modulo): boolean {
  return (me.modulos ?? MODULOS).includes(modulo);
}

/** A regulação própria está ligada na instituição (`features.regulacaoEnabled`; sem o campo: ligada, como na demonstração). */
export function regulacaoLigada(me: { features?: { regulacaoEnabled?: boolean } }): boolean {
  return me.features?.regulacaoEnabled !== false;
}

/**
 * Itens do menu da sessão: a permissão do papel e o módulo do item ligado na instituição (MODULO_INFO, em
 * @omnisaude/shared, diz que itens cada módulo cobre; o item fora de qualquer módulo, como Início e Minha conta,
 * depende só da permissão). Com a senha provisória, só "Minha conta", onde ela é trocada. A Regulação some com a chave
 * `regulacaoEnabled` desligada (docs/ATENDIMENTO.md, 7): os encaminhamentos continuam.
 */
export function itensDoMenu(me: Pick<Me, 'permissions' | 'modulos'> & { features?: { regulacaoEnabled?: boolean } }, opcoes: { provisoria?: boolean } = {}): NavItem[] {
  if (opcoes.provisoria) return NAV.filter((n) => n.href === '/configuracoes');
  return NAV.filter((n) => {
    if (n.any.length > 0 && !n.any.some((p) => me.permissions.includes(p))) return false;
    if (n.href === '/regulacao' && !regulacaoLigada(me)) return false;
    const modulo = moduloDoMenu(n.href);
    return !modulo || moduloLigado(me, modulo);
  });
}
