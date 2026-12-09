'use client';

import { CalendarCog, CalendarPlus } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState } from 'react';
import { Afetados } from '@/components/agenda/afetados';
import { ATALHOS } from '@/components/agenda/agenda-regras';
import { Bloqueios, type FiltroDosAfetados } from '@/components/agenda/bloqueios';
import { EncaixeDialog } from '@/components/agenda/encaixe-dialog';
import { Feriados } from '@/components/agenda/feriados';
import { useAtalhos } from '@/components/agenda/hooks';
import { Button, buttonClass } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useSession } from '@/lib/session';

const ABAS = ['bloqueios', 'feriados', 'afetados'] as const;
type Aba = (typeof ABAS)[number];

/**
 * Manutenção da agenda (agenda.ler; mudanças com agenda.gerir): bloqueios e ausências, feriados e os agendados afetados
 * com as ações do lote; o encaixe (agenda.encaixar, Alt+Shift+E). O endereço abre a aba e o filtro (?aba=, ?agenda=,
 * ?ano=, ?sugestao=, vindos da Gerar agenda). Desenho em docs/AGENDA.md, seção 10.2.
 */
function Manutencao() {
  const session = useSession();
  const params = useSearchParams();
  const abaInicial = params.get('aba');
  const agendaDoEndereco = params.get('agenda');
  const ano = Number(params.get('ano')) || null;
  const [aba, setAba] = useState<Aba>(ABAS.includes(abaInicial as Aba) ? (abaInicial as Aba) : 'bloqueios');
  const [filtroDosAfetados, setFiltroDosAfetados] = useState<{ chave: number; filtro: FiltroDosAfetados }>({ chave: 0, filtro: { agendaId: agendaDoEndereco ?? undefined } });
  const [encaixe, setEncaixe] = useState(0);
  const encaixar = session.can('agenda.encaixar');
  const abrirEncaixe = () => setEncaixe((n) => n + 1);
  useAtalhos(encaixar ? { ENCAIXE: abrirEncaixe } : {});
  // Vindo do resultado de um diálogo (o botão sai da tela com a aba), o foco vai para o título dos afetados, uma vez: a
  // volta à aba pelo teclado não o tira das abas.
  const focarNosAfetados = useRef(false);
  const verAfetados = (filtro: FiltroDosAfetados) => {
    focarNosAfetados.current = true;
    setFiltroDosAfetados((s) => ({ chave: s.chave + 1, filtro }));
    setAba('afetados');
  };
  const focarAoAbrir = () => {
    const sim = focarNosAfetados.current;
    focarNosAfetados.current = false;
    return sim;
  };

  if (!session.can('agenda.ler'))
    return (
      <>
        <PageHeader title="Manutenção da agenda" />
        <Alert tone="warn">Seu papel nesta unidade não acessa a agenda.</Alert>
      </>
    );

  return (
    <>
      <PageHeader
        title="Manutenção da agenda"
        description={`${session.me?.context.unitName ?? ''} · bloqueios, ausências, feriados e os agendados que ficaram fora.`}
        actions={
          <>
            {encaixar && (
              <Button variant="secondary" onClick={abrirEncaixe} title={`Encaixe (${ATALHOS.ENCAIXE.texto})`} aria-keyshortcuts={ATALHOS.ENCAIXE.aria}>
                <CalendarPlus className="h-4 w-4" aria-hidden /> Encaixe
              </Button>
            )}
            {session.can('agenda.gerir') && (
              <Link href="/agenda/gerar" className={buttonClass({ variant: 'secondary' })}>
                <CalendarCog className="h-4 w-4" aria-hidden /> Gerar agenda
              </Link>
            )}
          </>
        }
      />
      <Tabs
        value={aba}
        onValueChange={(v) => setAba(v as Aba)}
        aria-label="Seções da Manutenção da agenda"
        tabs={[
          { value: 'bloqueios', label: 'Bloqueios e ausências' },
          { value: 'feriados', label: 'Feriados' },
          { value: 'afetados', label: 'Agendados afetados' },
        ]}
      >
        <TabPanel value="bloqueios">
          <Bloqueios agendaInicial={agendaDoEndereco} onVerAfetados={verAfetados} />
        </TabPanel>
        <TabPanel value="feriados">
          <Feriados anoInicial={ano} sugestaoInicial={params.get('sugestao')} onVerAfetados={verAfetados} />
        </TabPanel>
        <TabPanel value="afetados">
          <Afetados key={filtroDosAfetados.chave} filtroInicial={filtroDosAfetados.filtro} focarAoAbrir={focarAoAbrir} />
        </TabPanel>
      </Tabs>
      {encaixe > 0 && <EncaixeDialog key={encaixe} open onOpenChange={(o) => !o && setEncaixe(0)} agendaInicial={filtroDosAfetados.filtro.agendaId ?? agendaDoEndereco} />}
    </>
  );
}

export default function ManutencaoPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Manutencao />
    </Suspense>
  );
}
