'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { CnesAdmin } from '@/components/admin/cnes-admin';
import { IntegrationsAdmin } from '@/components/admin/integrations-admin';
import { PreceptoriaAdmin } from '@/components/admin/preceptoria';
import { SecurityAdmin } from '@/components/admin/security-admin';
import { TabelaCidAdmin } from '@/components/admin/tabela-cid';
import { UnitsAdmin } from '@/components/admin/units-admin';
import { UsersAdmin } from '@/components/admin/users-admin';
import { MigracaoLegado } from '@/components/migracao/assistente';
import { PageHeader } from '@/components/ui/card';
import { Spinner } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useSession } from '@/lib/session';

// A aba Instituição usa as regras do logotipo de @omnisaude/shared/relatorios, que traz o zod: o pedaço dela só carrega
// quando a aba abre, e o resto da Administração não paga por ele (docs/RELATORIOS.md, decisão 104).
const LogotipoAdmin = dynamic(() => import('@/components/admin/logotipo-admin').then((m) => m.LogotipoAdmin), { ssr: false, loading: () => <Spinner className="py-6" /> });

export default function AdminPage() {
  const session = useSession();
  const tabs = [
    ...(session.can('cadastros.profissionais') ? [{ value: 'profissionais', label: 'Profissionais' }] : []),
    ...(session.can('cadastros.unidades') ? [{ value: 'unidades', label: 'Unidades' }] : []),
    ...(session.can('cadastros.profissionais') ? [{ value: 'preceptoria', label: 'Preceptoria' }] : []),
    ...(session.can('cadastros.unidades', 'cadastros.profissionais') ? [{ value: 'cnes', label: 'Importar do CNES' }] : []),
    ...(session.can('seguranca.gerir') ? [{ value: 'seguranca', label: 'Segurança' }] : []),
    ...(session.can('parametros.gerir') ? [{ value: 'instituicao', label: 'Instituição' }] : []),
    ...(session.can('parametros.gerir') ? [{ value: 'integracoes', label: 'Integrações' }] : []),
    ...(session.can('parametros.gerir') ? [{ value: 'cid10', label: 'CID-10' }] : []),
    ...(session.can('migracao.importar') ? [{ value: 'migracao', label: 'Migração do legado' }] : []),
  ];
  const [tab, setTab] = useState(tabs[0]?.value ?? 'profissionais');
  return (
    <>
      <PageHeader
        title="Administração"
        description="Unidades da rede, profissionais com suas lotações, a preceptoria dos acadêmicos, regras de segurança, o logotipo dos relatórios, integrações, a tabela CID-10 e a migração do sistema anterior. Toda alteração fica na trilha de auditoria."
      />
      <Tabs value={tab} onValueChange={setTab} tabs={tabs}>
        <TabPanel value="profissionais">
          <UsersAdmin />
        </TabPanel>
        <TabPanel value="unidades">
          <UnitsAdmin />
        </TabPanel>
        <TabPanel value="preceptoria">
          <PreceptoriaAdmin />
        </TabPanel>
        <TabPanel value="cnes">
          <CnesAdmin />
        </TabPanel>
        <TabPanel value="seguranca">
          <SecurityAdmin />
        </TabPanel>
        <TabPanel value="instituicao">
          <LogotipoAdmin />
        </TabPanel>
        <TabPanel value="integracoes">
          <IntegrationsAdmin />
        </TabPanel>
        <TabPanel value="cid10">
          <TabelaCidAdmin />
        </TabPanel>
        <TabPanel value="migracao">
          <MigracaoLegado />
        </TabPanel>
      </Tabs>
    </>
  );
}
