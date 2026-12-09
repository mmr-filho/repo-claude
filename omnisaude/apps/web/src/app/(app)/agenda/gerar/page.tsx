'use client';

import { CalendarX } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AgendasLista } from '@/components/agenda/agendas-lista';
import { GradeEditor, type ModoEditor } from '@/components/agenda/grade-editor';
import { useAtalhos } from '@/components/agenda/hooks';
import { TiposVaga } from '@/components/agenda/tipos-vaga';
import { UnidadesSolicitantes } from '@/components/agenda/unidades-solicitantes';
import { buttonClass } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useSession } from '@/lib/session';

const ABAS = ['agendas', 'tipos', 'unidades'] as const;
type Aba = (typeof ABAS)[number];

/**
 * Gerar agenda (agenda.gerir): a lista das agendas da unidade com as ações, o editor da grade (agenda nova, versão nova
 * e cópia ajustada, no endereço ?editor=nova|versao&agenda=&copia=, para o voltar do navegador fechar o editor) e as
 * abas do catálogo de tipos de vaga e das unidades solicitantes. Desenho em docs/AGENDA.md, seção 10.1.
 */
function GerarAgenda() {
  const session = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const editor = params.get('editor');
  const agenda = params.get('agenda');
  const copia = params.get('copia');
  const abaInicial = params.get('aba');
  const [aba, setAba] = useState<Aba>(ABAS.includes(abaInicial as Aba) ? (abaInicial as Aba) : 'agendas');
  const gerir = session.can('agenda.gerir');
  const modo: ModoEditor | null = editor === 'nova' ? { tipo: 'nova', copiaDe: copia } : editor === 'versao' && agenda ? { tipo: 'versao', agendaId: agenda } : null;
  const abrir = (q: string) => router.push(`/agenda/gerar?${q}`);
  useAtalhos(modo || !gerir ? {} : { NOVO: () => abrir('editor=nova') });

  if (!gerir)
    return (
      <>
        <PageHeader title="Gerar agenda" />
        <Alert tone="warn" title="Só a gestão da agenda gera e altera as agendas">
          Os bloqueios, as ausências, os feriados e os agendados afetados ficam na{' '}
          <Link href="/agenda/manutencao" className="font-medium underline underline-offset-2">
            Manutenção da agenda
          </Link>
          .
        </Alert>
      </>
    );

  if (modo) return <GradeEditor key={`${editor}-${agenda ?? ''}-${copia ?? ''}`} modo={modo} onSair={() => router.push('/agenda/gerar')} />;

  return (
    <>
      <PageHeader
        title="Gerar agenda"
        description={`${session.me?.context.unitName ?? ''} · a grade de cada dia da semana, as versões, os tipos de vaga e as unidades solicitantes.`}
        actions={
          <Link href="/agenda/manutencao" className={buttonClass({ variant: 'secondary' })}>
            <CalendarX className="h-4 w-4" aria-hidden /> Manutenção da agenda
          </Link>
        }
      />
      <Tabs
        value={aba}
        onValueChange={(v) => setAba(v as Aba)}
        aria-label="Seções de Gerar agenda"
        tabs={[
          { value: 'agendas', label: 'Agendas' },
          { value: 'tipos', label: 'Tipos de vaga' },
          { value: 'unidades', label: 'Unidades solicitantes' },
        ]}
      >
        <TabPanel value="agendas">
          <AgendasLista
            onNova={() => abrir('editor=nova')}
            onNovaVersao={(id) => abrir(`editor=versao&agenda=${encodeURIComponent(id)}`)}
            onCopiarNoEditor={(id) => abrir(`editor=nova&copia=${encodeURIComponent(id)}`)}
          />
        </TabPanel>
        <TabPanel value="tipos">
          <TiposVaga />
        </TabPanel>
        <TabPanel value="unidades">
          <UnidadesSolicitantes />
        </TabPanel>
      </Tabs>
    </>
  );
}

export default function GerarAgendaPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <GerarAgenda />
    </Suspense>
  );
}
