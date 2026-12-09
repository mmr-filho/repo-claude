'use client';

import { codigoTipoVaga, type AlterarTipoVaga, type NovoTipoVaga, type TipoVagaDto } from '@omnisaude/shared';
import { Lock, Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { ATALHO_SALVAR, errosDoPedido, inteiro, soDigitos, validarTipoVaga } from './agenda-regras';
import { useTiposVaga } from './dados';

function TipoDialog({ tipo, existentes, open, onOpenChange, onFeito }: { tipo: TipoVagaDto | null; existentes: TipoVagaDto[]; open: boolean; onOpenChange: (o: boolean) => void; onFeito: () => void }) {
  const toast = useToast();
  const [rotulo, setRotulo] = useState(tipo?.rotulo ?? '');
  const [codigo, setCodigo] = useState('');
  const [ordem, setOrdem] = useState(tipo ? String(tipo.ordem) : '');
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const novo = !tipo;
  const v = novo ? validarTipoVaga({ rotulo, codigo }, existentes) : { erros: rotulo.trim().length < 3 ? { rotulo: 'Nome com pelo menos 3 letras' } : ({} as Record<string, string>), codigo: tipo.codigo };
  const erros = { ...(enviado || rotulo ? v.erros : {}), ...servidor.campos };

  async function salvar() {
    setEnviado(true);
    if (Object.keys(v.erros).length) {
      document.getElementById(v.erros.rotulo ? 'tv-rotulo' : 'tv-codigo')?.focus();
      return;
    }
    setSalvando(true);
    setServidor({ campos: {}, geral: null });
    try {
      if (novo) {
        const corpo: NovoTipoVaga = { rotulo: rotulo.trim(), codigo: v.codigo, ...(ordem ? { ordem: inteiro(ordem)! } : {}) };
        await api.post('/agenda/tipos-vaga', corpo as unknown as Record<string, unknown>);
        toast.success(`Tipo de vaga “${rotulo.trim()}” cadastrado.`);
      } else {
        const corpo: AlterarTipoVaga = {};
        if (rotulo.trim() !== tipo.rotulo) corpo.rotulo = rotulo.trim();
        if (ordem && inteiro(ordem) !== tipo.ordem) corpo.ordem = inteiro(ordem)!;
        if (Object.keys(corpo).length) await api.patch(`/agenda/tipos-vaga/${encodeURIComponent(tipo.codigo)}`, corpo as Record<string, unknown>);
        toast.success('Tipo de vaga salvo.');
      }
      onOpenChange(false);
      onFeito();
    } catch (err) {
      setServidor(errosDoPedido(err, { TIPO_VAGA_DUPLICADO: 'codigo' }));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={novo ? 'Novo tipo de vaga' : `Alterar ${tipo.rotulo}`}
      description={novo ? 'O tipo entra nos turnos da grade, com a cota de cada um.' : `Código ${tipo.codigo} (não muda).`}
      size="sm"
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
        <Field label="Nome" htmlFor="tv-rotulo" required error={erros.rotulo}>
          <Input id="tv-rotulo" value={rotulo} maxLength={60} onChange={(e) => setRotulo(e.target.value)} />
        </Field>
        {novo && (
          <Field label="Código" htmlFor="tv-codigo" error={erros.codigo} hint={`Em branco: ${rotulo.trim() ? codigoTipoVaga(rotulo) : 'vem do nome'}.`}>
            <Input id="tv-codigo" value={codigo} maxLength={30} autoComplete="off" onChange={(e) => setCodigo(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))} />
          </Field>
        )}
        <Field label="Ordem na lista" htmlFor="tv-ordem" hint="Os tipos aparecem nos turnos nesta ordem (menor primeiro).">
          <Input id="tv-ordem" inputMode="numeric" value={ordem} onChange={(e) => setOrdem(soDigitos(e.target.value, 3))} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Catálogo dos tipos de vaga: os do sistema (primeira consulta e retorno) ficam travados; os outros se alteram e desativam. */
export function TiposVaga() {
  const session = useSession();
  const toast = useToast();
  const gerir = session.can('agenda.gerir');
  const tipos = useTiposVaga();
  const [editando, setEditando] = useState<TipoVagaDto | 'novo' | null>(null);
  const [mudando, setMudando] = useState<string | null>(null);

  async function ativar(t: TipoVagaDto, ativo: boolean) {
    setMudando(t.codigo);
    try {
      await api.patch(`/agenda/tipos-vaga/${encodeURIComponent(t.codigo)}`, { ativo });
      toast.success(`${t.rotulo} ${ativo ? 'reativado' : 'desativado'}.`);
      void tipos.recarregar();
    } catch (err) {
      toast.error(errosDoPedido(err).geral ?? 'Não foi possível mudar o tipo de vaga.');
    } finally {
      setMudando(null);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Tipos de vaga"
        description="Primeira consulta e retorno são do sistema. Desativar o tipo que uma grade em vigor ou futura usa não é possível: grave antes a versão nova sem ele."
        actions={
          gerir && (
            <Button onClick={() => setEditando('novo')}>
              <Plus className="h-4 w-4" aria-hidden /> Novo tipo
            </Button>
          )
        }
      />
      <CardBody>
        {tipos.erro && (
          <Alert tone="error">
            {tipos.erro}{' '}
            <Button variant="link" size="sm" onClick={() => void tipos.recarregar()}>
              Tentar de novo
            </Button>
          </Alert>
        )}
        {tipos.carregando && !tipos.lista.length ? (
          <Spinner />
        ) : !tipos.lista.length ? (
          <EmptyState title="Nenhum tipo de vaga" />
        ) : (
          <ul className="flex flex-col divide-y divide-slate-100">
            {tipos.lista.map((t) => (
              <li key={t.codigo} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">
                    {t.rotulo}{' '}
                    {t.sistema && (
                      <Badge tone="blue">
                        <Lock className="h-3 w-3" aria-hidden /> do sistema
                      </Badge>
                    )}{' '}
                    {!t.ativo && <Badge tone="slate">desativado</Badge>}
                  </p>
                  <p className="font-mono text-xs text-slate-600">
                    {t.codigo} · ordem {t.ordem}
                  </p>
                </div>
                {gerir && (
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setEditando(t)}>
                      <Pencil className="h-4 w-4" aria-hidden /> Alterar<span className="sr-only"> {t.rotulo}</span>
                    </Button>
                    {!t.sistema && (
                      <Button variant="ghost" size="sm" loading={mudando === t.codigo} onClick={() => void ativar(t, !t.ativo)}>
                        {t.ativo ? 'Desativar' : 'Reativar'}
                        <span className="sr-only"> {t.rotulo}</span>
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      <TipoDialog
        key={editando === 'novo' ? 'novo' : (editando?.codigo ?? 'nenhum')}
        tipo={editando && editando !== 'novo' ? editando : null}
        existentes={tipos.lista}
        open={!!editando}
        onOpenChange={(o) => !o && setEditando(null)}
        onFeito={() => void tipos.recarregar()}
      />
    </Card>
  );
}
