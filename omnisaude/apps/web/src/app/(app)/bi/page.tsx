'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ENDERECO_IA_RELATORIOS } from '@/components/relatorios/ia-regras';
import { Spinner } from '@/components/ui/misc';

/**
 * O BI conversacional saiu (entrega 6): a IA agora monta o relatório no construtor, com a mesma validação, as permissões
 * e o escopo dos relatórios. O endereço antigo (atalhos salvos) abre os Relatórios Personalizados com o painel "Montar
 * com a IA"; sem a IA disponível, só a aba.
 */
export default function BiPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace(ENDERECO_IA_RELATORIOS);
  }, [router]);
  return <Spinner label="Abrindo Relatórios Personalizados…" />;
}
