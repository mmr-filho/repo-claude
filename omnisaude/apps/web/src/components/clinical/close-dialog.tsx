'use client';

import { DESFECHOS_ATENDIMENTO, normalizarCid, type DesfechoAtendimento } from '@omnisaude/shared';
import { useEffect, useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido } from '@/components/agenda/agenda-regras';
import { CidBusca } from '@/components/atendimento/cid-busca';
import { rotuloDoDesfecho } from '@/components/atendimento/regras';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import type { NotificacaoCriada } from '@/components/vigilancia/types';

/** Os desfechos do diálogo quando a tela não diz quais valem: todos, menos a evasão (que tem a ação própria). */
const TODOS = (Object.keys(DESFECHOS_ATENDIMENTO) as DesfechoAtendimento[]).filter((d) => d !== 'EVASAO');

/**
 * Encerrar o atendimento: o desfecho (só os que valem para quem encerra: a enfermagem, o acadêmico e quem fecha o dia
 * dão alta, encaminhamento ou evasão) e o CID principal pela busca da tabela, só para quem o informa
 * (podeInformarCidPrincipal: o médico e a equipe multiprofissional). As recusas da API (rascunho pendente, sem registro)
 * aparecem no alto do diálogo.
 */
export function CloseEncounterDialog({
  encounterId,
  open,
  onOpenChange,
  defaultCid,
  onClosed,
  desfechos = TODOS,
  sexo,
  academico,
  cidPrincipal = true,
}: {
  encounterId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  defaultCid?: string;
  onClosed: (notificacoes: NotificacaoCriada[]) => void;
  /** desfechosDoEncerramento(...) de quem encerra. */
  desfechos?: readonly DesfechoAtendimento[];
  sexo?: 'M' | 'F';
  /** O acadêmico encerra com o registro enviado: o atendimento fica aguardando o preceptor. */
  academico?: boolean;
  /** podeInformarCidPrincipal(...) de quem encerra: sem ele, o diálogo não mostra nem envia o CID principal. */
  cidPrincipal?: boolean;
}) {
  const toast = useToast();
  const [outcome, setOutcome] = useState<DesfechoAtendimento>(desfechos[0] ?? 'ALTA');
  const [cid, setCid] = useState<string | null>(normalizarCid(defaultCid) ?? null);
  const [erroCid, setErroCid] = useState<string | null>(null);
  const [geral, setGeral] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Ao abrir de novo: o CID sugerido (o principal ou o do registro do motivo, cidParaEncaminhar) e o primeiro desfecho que vale.
  useEffect(() => {
    if (!open) return;
    setCid(normalizarCid(defaultCid) ?? null);
    setOutcome((o) => (desfechos.includes(o) ? o : (desfechos[0] ?? 'ALTA')));
    setGeral(null);
    setErroCid(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function encerrar() {
    // O texto digitado que não virou CID não some calado: escolha da lista ou apague.
    const digitado = cidPrincipal ? (document.getElementById('close-cid') as HTMLInputElement | null)?.value.trim() : '';
    if (digitado && !cid) {
      setErroCid('Escolha um CID da lista ou apague o campo');
      document.getElementById('close-cid')?.focus();
      return;
    }
    setBusy(true);
    setGeral(null);
    try {
      const r = await api.post<{ notificacoes?: NotificacaoCriada[] }>(`/clinical/encounters/${encounterId}/close`, { outcome, ...(cidPrincipal && cid ? { mainCid: cid } : {}) });
      toast.success(academico ? 'Atendimento encerrado: aguarda o preceptor validar o registro' : 'Atendimento encerrado');
      onOpenChange(false);
      onClosed(r.notificacoes ?? []);
    } catch (err) {
      const e = errosDoPedido(err);
      if (e.campos.mainCid) setErroCid(e.campos.mainCid);
      setGeral(e.geral ?? (e.campos.outcome || null));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Encerrar atendimento"
      description={academico ? 'O registro enviado ao preceptor não impede: o atendimento fica aguardando a validação.' : 'Registros em rascunho precisam ser assinados ou descartados antes.'}
      onSubmitShortcut={encerrar}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Voltar
          </Button>
          <Button loading={busy} onClick={encerrar} title={`Encerrar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Encerrar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {geral && <Alert tone="error">{geral}</Alert>}
        <div className={cidPrincipal ? 'grid gap-4 sm:grid-cols-2' : 'grid gap-4'}>
          <Field label="Desfecho" htmlFor="close-outcome" required hint={!desfechos.includes('INTERNACAO') ? 'Internação, transferência e óbito são do médico ou da equipe multiprofissional' : undefined}>
            <Select id="close-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as DesfechoAtendimento)}>
              {desfechos.map((d) => (
                <option key={d} value={d}>
                  {rotuloDoDesfecho(d)}
                </option>
              ))}
            </Select>
          </Field>
          {cidPrincipal && (
            <CidBusca
              id="close-cid"
              rotulo="CID principal (opcional)"
              value={cid}
              onChange={(c) => {
                setCid(c);
                setErroCid(null);
              }}
              sexo={sexo}
              erro={erroCid}
            />
          )}
        </div>
      </div>
    </Dialog>
  );
}
