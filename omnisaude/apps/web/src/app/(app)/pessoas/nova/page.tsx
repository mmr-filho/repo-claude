'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { NewPatientForm } from '@/components/reception/patient-form';
import { PageHeader } from '@/components/ui/card';
import { Alert } from '@/components/ui/misc';
import { useSession } from '@/lib/session';

/** Nova pessoa, no módulo Pessoas: o mesmo cadastro da recepção; ao salvar (ou ao escolher um cadastro que já existe), abre a ficha. */
export default function NovaPessoaPage() {
  const session = useSession();
  const router = useRouter();
  return (
    <>
      <Link href="/pessoas" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 underline-offset-2 hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Pessoas
      </Link>
      <PageHeader title="Nova pessoa" description="Leia o documento ou consulte o CADSUS para preencher; a duplicidade é conferida enquanto você digita." />
      {session.can('paciente.cadastrar') ? <NewPatientForm onCreated={(p) => router.push(`/paciente?id=${p.id}`)} /> : <Alert tone="info">Seu papel não cadastra pessoas.</Alert>}
    </>
  );
}
