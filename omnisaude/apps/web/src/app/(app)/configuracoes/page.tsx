'use client';

import { MfaSetup, PasswordForm } from '@/components/account/account-forms';
import { CertificateCard } from '@/components/account/certificate-card';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui/card';
import { Alert } from '@/components/ui/misc';
import { formatCpf } from '@/lib/format';
import { useSession } from '@/lib/session';

export default function SettingsPage() {
  const { me } = useSession();
  if (!me) return null;
  return (
    <>
      <PageHeader title="Minha conta" description={`${me.user.name} · CPF ${formatCpf(me.user.cpf)}`} />
      {me.user.mustChangePassword && (
        <Alert tone="warn" title="Senha provisória" className="mb-4">
          Você entrou com uma senha provisória. Defina a sua senha abaixo para liberar o sistema.
        </Alert>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <MfaSetup />
        <PasswordForm />
        {/* O acadêmico não assina (o preceptor confere e assina): sem certificado digital, que a API recusa a ele. */}
        {me.context.role !== 'ACADEMICO' && <CertificateCard />}
        <Card>
          <CardHeader title="Lotações" description="Unidades e papéis em que você atua." />
          <CardBody>
            <ul className="flex flex-col gap-1 text-sm">
              {me.assignments.map((a) => (
                <li key={`${a.unitId}-${a.role}`}>
                  <b>{a.unitName}</b> · {a.roleLabel} · CBO {a.cbo}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
