'use client';

import { UNIT_TYPE_LABELS, UNIT_TYPES, type AlterarUnidadeSolicitante, type NovaUnidadeSolicitante, type UnidadeSolicitanteDto, type UnitType } from '@omnisaude/shared';
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { ATALHO_SALVAR, errosDoPedido, validarUnidadeExterna } from './agenda-regras';
import { useUnidadesSolicitantes } from './dados';

function UnidadeDialog({ unidade, open, onOpenChange, onFeito }: { unidade: UnidadeSolicitanteDto | null; open: boolean; onOpenChange: (o: boolean) => void; onFeito: () => void }) {
  const toast = useToast();
  const [nome, setNome] = useState(unidade?.nome ?? '');
  const [cnes, setCnes] = useState(unidade && !unidade.cnesProvisorio ? unidade.cnes : '');
  const [tipo, setTipo] = useState<UnitType>(unidade?.tipo ?? 'UBS');
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const local = validarUnidadeExterna({ nome, cnes });
  const erros = { ...(enviado ? local : Object.fromEntries(Object.entries(local).filter(([c]) => (c === 'cnes' ? cnes.length >= 7 : nome.length > 0)))), ...servidor.campos };

  async function salvar() {
    setEnviado(true);
    if (Object.keys(local).length) {
      document.getElementById(local.nome ? 'us-nome' : 'us-cnes')?.focus();
      return;
    }
    setSalvando(true);
    setServidor({ campos: {}, geral: null });
    const digitos = cnes.replace(/\D/g, '');
    try {
      if (!unidade) {
        const corpo: NovaUnidadeSolicitante = { nome: nome.trim(), cnes: digitos || null, tipo };
        const r = await api.post<UnidadeSolicitanteDto>('/agenda/unidades-solicitantes', corpo as unknown as Record<string, unknown>);
        toast.success(r.cnesProvisorio ? `${r.nome} cadastrada com o CNES provisório ${r.cnes}.` : `${r.nome} cadastrada.`);
      } else {
        const corpo: AlterarUnidadeSolicitante = {};
        if (nome.trim() !== unidade.nome) corpo.nome = nome.trim();
        if (digitos && digitos !== unidade.cnes) corpo.cnes = digitos;
        if (tipo !== unidade.tipo) corpo.tipo = tipo;
        if (Object.keys(corpo).length) await api.patch(`/agenda/unidades-solicitantes/${encodeURIComponent(unidade.id)}`, corpo as Record<string, unknown>);
        toast.success('Unidade solicitante salva.');
      }
      onOpenChange(false);
      onFeito();
    } catch (err) {
      setServidor(errosDoPedido(err, { CNES_EM_USO: 'cnes' }));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={unidade ? `Alterar ${unidade.nome}` : 'Nova unidade solicitante externa'}
      description="Unidade de fora da rede que encaminha pessoas para as agendas desta unidade (só solicitante: sem agenda nem lotação)."
      fullScreenOnMobile
      onSubmitShortcut={salvar}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={salvar} loading={salvando} title={`Salvar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        {servidor.geral && <Alert tone="error">{servidor.geral}</Alert>}
        <Field label="Nome" htmlFor="us-nome" required error={erros.nome}>
          <Input id="us-nome" value={nome} maxLength={120} onChange={(e) => setNome(e.target.value)} />
        </Field>
        <Field
          label="CNES"
          htmlFor="us-cnes"
          error={erros.cnes}
          hint={unidade?.cnesProvisorio ? `Hoje com o provisório ${unidade.cnes}: informe o CNES de verdade quando souber.` : 'Em branco: a unidade fica com um CNES provisório (X e 6 dígitos).'}
        >
          <Input id="us-cnes" inputMode="numeric" autoComplete="off" maxLength={7} value={cnes} onChange={(e) => setCnes(e.target.value.replace(/\D/g, '').slice(0, 7))} />
        </Field>
        <Field label="Tipo" htmlFor="us-tipo">
          <Select id="us-tipo" value={tipo} onChange={(e) => setTipo(e.target.value as UnitType)}>
            {UNIT_TYPES.map((t) => (
              <option key={t} value={t}>
                {UNIT_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}

/** As unidades solicitantes: as da rede (só leitura; mudam na Administração) e as externas, com o selo do CNES provisório. */
export function UnidadesSolicitantes() {
  const session = useSession();
  const toast = useToast();
  const gerir = session.can('agenda.gerir');
  const unidades = useUnidadesSolicitantes();
  const [editando, setEditando] = useState<UnidadeSolicitanteDto | 'nova' | null>(null);
  const [desativando, setDesativando] = useState<UnidadeSolicitanteDto | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [reativando, setReativando] = useState<string | null>(null);
  const daRede = unidades.lista.filter((u) => !u.externa);
  // As externas ativas primeiro; as desativadas ficam no fim, com "Reativar".
  const externas = unidades.lista.filter((u) => u.externa).sort((a, b) => Number(b.ativa) - Number(a.ativa));

  async function desativar() {
    if (!desativando) return;
    setSalvando(true);
    try {
      await api.patch(`/agenda/unidades-solicitantes/${encodeURIComponent(desativando.id)}`, { ativa: false });
      toast.success(`${desativando.nome} desativada: não aparece mais como solicitante.`);
      setDesativando(null);
      void unidades.recarregar();
    } catch (err) {
      toast.error(errosDoPedido(err).geral ?? 'Não foi possível desativar a unidade.');
    } finally {
      setSalvando(false);
    }
  }

  async function reativar(u: UnidadeSolicitanteDto) {
    setReativando(u.id);
    try {
      await api.patch(`/agenda/unidades-solicitantes/${encodeURIComponent(u.id)}`, { ativa: true });
      toast.success(`${u.nome} reativada: volta a aparecer como solicitante.`);
      void unidades.recarregar();
    } catch (err) {
      toast.error(errosDoPedido(err).geral ?? 'Não foi possível reativar a unidade.');
    } finally {
      setReativando(null);
    }
  }

  const linha = (u: UnidadeSolicitanteDto, externa: boolean) => (
    <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <div className="min-w-0">
        <p className="font-medium text-slate-900">
          {u.nome} {u.cnesProvisorio && <Badge tone="amber">CNES provisório</Badge>} {!u.ativa && <Badge tone="slate">desativada</Badge>}
        </p>
        <p className="text-xs text-slate-600">
          CNES <span className="font-mono">{u.cnes}</span> · {UNIT_TYPE_LABELS[u.tipo] ?? u.tipo}
          {u.codigoLegado ? ` · código antigo ${u.codigoLegado}` : ''}
        </p>
      </div>
      {externa && gerir && (
        <div className="flex gap-1">
          <Button variant="ghost" size="sm" onClick={() => setEditando(u)}>
            <Pencil className="h-4 w-4" aria-hidden /> Alterar<span className="sr-only"> {u.nome}</span>
          </Button>
          {u.ativa ? (
            <Button variant="ghost" size="sm" onClick={() => setDesativando(u)}>
              Desativar<span className="sr-only"> {u.nome}</span>
            </Button>
          ) : (
            <Button variant="ghost" size="sm" loading={reativando === u.id} onClick={() => void reativar(u)}>
              Reativar<span className="sr-only"> {u.nome}</span>
            </Button>
          )}
        </div>
      )}
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      {unidades.erro && (
        <Alert tone="error">
          {unidades.erro}{' '}
          <Button variant="link" size="sm" onClick={() => void unidades.recarregar()}>
            Tentar de novo
          </Button>
        </Alert>
      )}
      <Card>
        <CardHeader
          title="Unidades externas"
          description="De fora da rede: só encaminham (sem agenda, lotação nem produção). As reservas de vagas da grade podem ser para elas."
          actions={
            gerir && (
              <Button onClick={() => setEditando('nova')}>
                <Plus className="h-4 w-4" aria-hidden /> Nova unidade externa
              </Button>
            )
          }
        />
        <CardBody>
          {unidades.carregando && !unidades.carregado ? (
            <Spinner />
          ) : !externas.length ? (
            <EmptyState title="Nenhuma unidade externa" description="Cadastre a unidade de fora da rede que encaminha pessoas para cá." />
          ) : (
            <ul className="flex flex-col divide-y divide-slate-100">{externas.map((u) => linha(u, true))}</ul>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Unidades da rede" description="As unidades em operação da instituição: mudam na Administração." />
        <CardBody>
          {unidades.carregando && !unidades.carregado ? (
            <Spinner />
          ) : !daRede.length ? (
            <EmptyState title="Nenhuma unidade" />
          ) : (
            <ul className="flex flex-col divide-y divide-slate-100">{daRede.map((u) => linha(u, false))}</ul>
          )}
        </CardBody>
      </Card>
      <UnidadeDialog
        key={editando === 'nova' ? 'nova' : (editando?.id ?? 'nenhuma')}
        unidade={editando && editando !== 'nova' ? editando : null}
        open={!!editando}
        onOpenChange={(o) => !o && setEditando(null)}
        onFeito={() => void unidades.recarregar()}
      />
      <Dialog
        open={!!desativando}
        onOpenChange={(o) => !o && setDesativando(null)}
        title={desativando ? `Desativar ${desativando.nome}?` : 'Desativar'}
        description="A unidade sai da lista de solicitantes. Os agendamentos que ela já pediu continuam."
        size="sm"
        onSubmitShortcut={desativar}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDesativando(null)}>
              Cancelar
            </Button>
            <Button variant="danger" loading={salvando} onClick={desativar} title={`Desativar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Desativar
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">Uma versão nova da grade não mantém reserva de vagas para unidade desativada.</p>
      </Dialog>
    </div>
  );
}
