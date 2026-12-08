'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Spinner } from '@/components/ui/misc';

/** A busca e as duplicidades passaram para o módulo Pessoas: o endereço antigo (atalhos salvos) leva para lá. */
export default function PatientsPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/pessoas');
  }, [router]);
  return <Spinner label="Abrindo Pessoas…" />;
}
