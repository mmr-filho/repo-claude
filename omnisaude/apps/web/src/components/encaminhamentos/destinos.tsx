'use client';

import { CBO_SUGESTOES, ESPECIALIDADES, TIPOS_DESTINO, type DestinoDto, type TipoDestino, type TipoVagaDto, type ViaEncaminhamento } from '@omnisaude/shared';
import { MapPinned, Pencil, Plus, Power, RotateCcw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido, primeiroCampoComErro } from '@/components/agenda/agenda-regras';
import { useTelaLarga } from '@/components/agenda/hooks';
import { focar, useFormulario } from '@/components/atendimento/dialogos';
import type { AdminUnit } from '@/components/admin/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { DesativarDestinoDialog } from './dialogos';
import {
  agendasAtivasDoDestino,
  alteracaoDoDestino,
  contagemDoCatalogo,
  destinoVazio,
  entradaDoDestino,
  errosDoDestino,
  escolherProtocolo,
  filtrarDestinos,
  filtroInicialDoCatalogo,
  formularioDoDestino,
  juntarDestinos,
  MAX_ORIENTACOES,
  mudarNomeDoDestino,
  ocupacaoDoCbo,
  ORDEM_DO_DESTINO,
  ROTULO_DO_MOSTRAR,
  rotuloCurtoDaVia,
  rotuloDoTipo,
  trocarVia,
  type DestinoForm,
  type FiltroDoCatalogo,
  type MostrarDestinos,
} from './regras';

/*
 * O catálogo de destinos dos encaminhamentos (encaminhamento.destinos; docs/ATENDIMENTO.md, 8.4): a busca, a via e os
 * ativos ou desativados, com a contagem; o código, o nome, o tipo, a via, o CBO, a unidade, o tipo de vaga, o protocolo e
 * as agendas ativas do interno (zero em âmbar: o encaminhamento fica aguardando vaga). Novo e Editar validam enquanto
 * digita (validarDestino, a mesma conta da API), com o código sugerido pelo nome; Desativar confirma; Reativar, não.
 */

const ID_DO_CAMPO: Record<string, string> = {
  nome: 'destino-nome',
  codigo: 'destino-codigo',
  tipo: 'destino-tipo',
  via: 'destino-via',
  cbo: 'destino-cbo',
  unidadeId: 'destino-unidade',
  tipoVaga: 'destino-tipo-vaga',
  protocolo: 'destino-protocolo',
  orientacoes: 'destino-orientacoes',
  ordem: 'destino-ordem',
};

/** O código repetido vai para o campo do código. */
const ERROS_DO_DESTINO: Readonly<Record<string, string>> = { DESTINO_DUPLICADO: 'codigo' };

const PROTOCOLOS = [...ESPECIALIDADES].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

type Unidades = { id: string; nome: string }[];

/** As agendas ativas do interno: "3 agendas ativas" ou, em âmbar, nenhuma (fica aguardando vaga). */
export function AgendasAtivas({ d }: { d: Pick<DestinoDto, 'via' | 'agendasAtivas'> }) {
  const a = agendasAtivasDoDestino(d);
  if (!a) return <span className="text-slate-700">—</span>;
  return a.alerta ? <Badge tone="amber">{a.texto}</Badge> : <span className="text-slate-800">{a.texto}</span>;
}

/** O que o destino interno marca: a unidade (ou a de quem encaminha) e o tipo de vaga. */
function OndeMarca({ d }: { d: DestinoDto }) {
  if (d.via !== 'INTERNO') return <span className="text-slate-700">Guia de referência</span>;
  return (
    <>
      <span className="block text-slate-800">{d.unidade?.nome ?? 'A unidade de quem encaminha'}</span>
      {d.tipoVaga && <span className="block text-xs text-slate-700">Vaga: {d.tipoVaga.rotulo}</span>}
    </>
  );
}

function AcoesDaLinha({ d, onEditar, onDesativar, onReativar, reativando }: { d: DestinoDto; onEditar: () => void; onDesativar: () => void; onReativar: () => void; reativando: boolean }) {
  return (
    <div className="flex flex-wrap gap-1">
      <Button variant="ghost" size="sm" onClick={onEditar} aria-label={`Editar ${d.nome}`}>
        <Pencil className="h-4 w-4" aria-hidden /> Editar
      </Button>
      {d.ativo ? (
        <Button variant="ghost" size="sm" onClick={onDesativar} aria-label={`Desativar ${d.nome}`}>
          <Power className="h-4 w-4" aria-hidden /> Desativar
        </Button>
      ) : (
        <Button variant="ghost" size="sm" onClick={onReativar} loading={reativando} aria-label={`Reativar ${d.nome}`}>
          <RotateCcw className="h-4 w-4" aria-hidden /> Reativar
        </Button>
      )}
    </div>
  );
}

/** A tabela (a tela larga) ou os cartões (o celular e o tablet) do catálogo. */
export function ListaDeDestinos({
  destinos,
  larga,
  reativando,
  onEditar,
  onDesativar,
  onReativar,
}: {
  destinos: readonly DestinoDto[];
  larga: boolean;
  reativando: string | null;
  onEditar: (d: DestinoDto) => void;
  onDesativar: (d: DestinoDto) => void;
  onReativar: (d: DestinoDto) => void;
}) {
  const acoes = (d: DestinoDto) => <AcoesDaLinha d={d} reativando={reativando === d.id} onEditar={() => onEditar(d)} onDesativar={() => onDesativar(d)} onReativar={() => onReativar(d)} />;
  if (!larga)
    return (
      <ul className="flex flex-col gap-2" aria-label="Destinos">
        {destinos.map((d) => (
          <li key={d.id} className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">{d.nome}</p>
                <p className="font-mono text-xs text-slate-700">{d.codigo}</p>
              </div>
              <span className="flex flex-wrap gap-1">
                <Badge tone={d.via === 'INTERNO' ? 'blue' : 'violet'}>{rotuloCurtoDaVia(d.via)}</Badge>
                {!d.ativo && <Badge tone="slate">Desativado</Badge>}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-800">
              {rotuloDoTipo(d.tipo)}
              {d.cbo ? ` · CBO ${d.cbo}${d.cboRotulo ? ` (${d.cboRotulo})` : ''}` : ''}
              {d.protocolo ? ` · Protocolo: ${d.protocolo.nome}` : ''}
            </p>
            <div className="mt-1 text-sm">
              <OndeMarca d={d} />
            </div>
            {d.via === 'INTERNO' && (
              <p className="mt-1 text-sm">
                <AgendasAtivas d={d} />
              </p>
            )}
            <div className="mt-2">{acoes(d)}</div>
          </li>
        ))}
      </ul>
    );
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <caption className="sr-only">Destinos dos encaminhamentos</caption>
        <thead className="bg-slate-50 text-left text-xs text-slate-700">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Destino
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Via
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              CBO
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Onde marca
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Protocolo
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Agendas ativas
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {destinos.map((d) => (
            <tr key={d.id} className="align-top">
              <th scope="row" className="px-3 py-2 text-left font-normal">
                <span className="block font-medium text-slate-900">{d.nome}</span>
                <span className="block font-mono text-xs text-slate-700">
                  {d.codigo} · {rotuloDoTipo(d.tipo)}
                </span>
                {!d.ativo && (
                  <Badge tone="slate" className="mt-1">
                    Desativado
                  </Badge>
                )}
              </th>
              <td className="px-3 py-2">
                <Badge tone={d.via === 'INTERNO' ? 'blue' : 'violet'}>{rotuloCurtoDaVia(d.via)}</Badge>
              </td>
              <td className="px-3 py-2 text-slate-800">
                {d.cbo ? (
                  <>
                    <span className="block tabular-nums">{d.cbo}</span>
                    {d.cboRotulo && <span className="block text-xs text-slate-700">{d.cboRotulo}</span>}
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td className="px-3 py-2">
                <OndeMarca d={d} />
              </td>
              <td className="px-3 py-2 text-slate-800">{d.protocolo?.nome ?? '—'}</td>
              <td className="px-3 py-2">
                <AgendasAtivas d={d} />
              </td>
              <td className="px-3 py-2">{acoes(d)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Novo e Editar: o nome (o código sugerido segue o nome enquanto não for mexido; na edição, o código não muda), o tipo, a
 * via (o interno marca nas agendas com o CBO, na unidade e no tipo de vaga; o externo sai com a guia), o protocolo, as
 * orientações e a ordem na lista do Encaminhar.
 */
export function DestinoDialog({
  destino,
  unidades,
  tiposVaga,
  onFechar,
  onSalvo,
  voltarFoco,
}: {
  /** null: destino novo. */
  destino: DestinoDto | null;
  /** As unidades (cadastros.unidades); null: só "a de quem encaminha" e a que o destino já tem. */
  unidades: Unidades | null;
  /** Os tipos de vaga ativos da agenda; null enquanto carregam (ou sem acesso: o que o destino já tem). */
  tiposVaga: readonly Pick<TipoVagaDto, 'codigo' | 'rotulo'>[] | null;
  onFechar: () => void;
  onSalvo: (d: DestinoDto) => void;
  voltarFoco?: () => HTMLElement | null | undefined;
}) {
  const toast = useToast();
  const novo = !destino;
  const form = useFormulario<DestinoForm>(destino ? formularioDoDestino(destino) : destinoVazio());
  const f = form.f;
  const local = errosDoDestino(f);
  const erros: Record<string, string> = form.visiveis(local);
  const ocupacao = ocupacaoDoCbo(f.cbo);
  const interno = f.via === 'INTERNO';
  // A unidade e o tipo de vaga que o destino já tem continuam na lista, mesmo sem acesso ao cadastro ou desativados.
  const opcoesDeUnidade: Unidades = useMemo(() => {
    const lista = [...(unidades ?? [])];
    if (destino?.unidade && !lista.some((u) => u.id === destino.unidade!.id)) lista.push({ id: destino.unidade.id, nome: destino.unidade.nome });
    return lista;
  }, [unidades, destino]);
  const opcoesDeVaga = useMemo(() => {
    const lista = [...(tiposVaga ?? [])];
    if (destino?.tipoVaga && !lista.some((t) => t.codigo === destino.tipoVaga!.codigo)) lista.push(destino.tipoVaga);
    return lista;
  }, [tiposVaga, destino]);

  async function salvar() {
    form.setEnviado(true);
    const primeiro = primeiroCampoComErro(local, ORDEM_DO_DESTINO);
    if (primeiro) return focar(ID_DO_CAMPO[primeiro] ?? ID_DO_CAMPO.nome!);
    form.setSalvando(true);
    try {
      const salvo = destino
        ? await api.patch<DestinoDto>(`/encaminhamentos/destinos/${encodeURIComponent(destino.id)}`, { ...alteracaoDoDestino(f) })
        : await api.post<DestinoDto>('/encaminhamentos/destinos', { ...entradaDoDestino(f) });
      toast.success(destino ? `Destino ${salvo.nome} alterado.` : `Destino ${salvo.nome} cadastrado.`);
      onSalvo(salvo);
      onFechar();
    } catch (err) {
      const e = errosDoPedido(err, ERROS_DO_DESTINO);
      form.setServidor(e);
      const campo = primeiroCampoComErro(e.campos, ORDEM_DO_DESTINO);
      if (campo && ID_DO_CAMPO[campo]) focar(ID_DO_CAMPO[campo]!);
    } finally {
      form.setSalvando(false);
    }
  }

  const textoDoBotao = novo ? 'Cadastrar' : 'Salvar';
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      returnFocusFallback={voltarFoco}
      title={novo ? 'Novo destino' : `Editar ${destino.nome}`}
      description="O interno marca na agenda da instituição; o externo sai com a guia de referência para a regulação do município."
      size="lg"
      onSubmitShortcut={() => void salvar()}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={() => void salvar()} loading={form.salvando} title={`${textoDoBotao} (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            {textoDoBotao}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <RequiredLegend />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nome" htmlFor={ID_DO_CAMPO.nome} required error={erros.nome} hint="Como aparece no Encaminhar e na guia. Ex.: Cardiologia.">
            <Input
              id={ID_DO_CAMPO.nome}
              maxLength={80}
              value={f.nome}
              onChange={(e) => form.mudar(mudarNomeDoDestino(f, e.target.value, novo))}
              onBlur={() => {
                form.tocar('nome');
                if (novo && !f.codigoManual) form.tocar('codigo');
              }}
            />
          </Field>
          <Field
            label="Código"
            htmlFor={ID_DO_CAMPO.codigo}
            required
            error={erros.codigo}
            hint={novo ? 'Sugerido pelo nome: letras maiúsculas, números e _ (até 30).' : 'O código não muda (os encaminhamentos guardam o destino por ele).'}
          >
            <Input
              id={ID_DO_CAMPO.codigo}
              maxLength={30}
              className="font-mono uppercase"
              value={f.codigo}
              readOnly={!novo}
              aria-readonly={!novo || undefined}
              onChange={(e) => form.mudar({ codigo: e.target.value.toUpperCase().replace(/\s/g, '_'), codigoManual: true })}
              onBlur={() => form.tocar('codigo')}
            />
          </Field>
        </div>

        <fieldset id={ID_DO_CAMPO.via} className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-slate-700">
            Via
            <span className="text-red-700" aria-hidden>
              {' '}
              *
            </span>
          </legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(['INTERNO', 'EXTERNO'] as ViaEncaminhamento[]).map((v) => (
              <label key={v} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
                <input type="radio" className="mt-0.5 h-5 w-5" name="destino-via-opcao" checked={f.via === v} onChange={() => form.mudar(trocarVia(f, v), 'via')} />
                <span>
                  <span className="block font-medium text-slate-900">{v === 'INTERNO' ? 'Interno' : 'Externo'}</span>
                  <span className="block text-slate-700">{v === 'INTERNO' ? 'Marca direto nas agendas da instituição com o CBO do destino.' : 'Sai com a guia de referência para a regulação do município.'}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tipo" htmlFor={ID_DO_CAMPO.tipo} required error={erros.tipo}>
            <Select id={ID_DO_CAMPO.tipo} value={f.tipo} onChange={(e) => form.mudar({ tipo: e.target.value as TipoDestino }, 'tipo')}>
              {(Object.keys(TIPOS_DESTINO) as TipoDestino[]).map((t) => (
                <option key={t} value={t}>
                  {rotuloDoTipo(t)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Protocolo de encaminhamento" htmlFor={ID_DO_CAMPO.protocolo} error={erros.protocolo} hint="Opcional: os critérios e os exames que o Encaminhar mostra.">
            <Select id={ID_DO_CAMPO.protocolo} value={f.protocolo} onChange={(e) => form.mudar(escolherProtocolo(f, e.target.value, novo), 'protocolo')}>
              <option value="">Sem protocolo</option>
              {PROTOCOLOS.map((p) => (
                <option key={p.codigo} value={p.codigo}>
                  {p.nome}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="CBO"
            htmlFor={ID_DO_CAMPO.cbo}
            required={interno}
            error={erros.cbo}
            hint={ocupacao ?? (interno ? 'As agendas com este CBO recebem o encaminhamento (6 dígitos).' : 'Opcional no externo (6 dígitos).')}
          >
            <Input
              id={ID_DO_CAMPO.cbo}
              inputMode="numeric"
              maxLength={6}
              list="destino-cbo-sugestoes"
              value={f.cbo}
              onChange={(e) => form.mudar({ cbo: e.target.value.replace(/\D/g, '') })}
              onBlur={() => form.tocar('cbo')}
            />
          </Field>
          <datalist id="destino-cbo-sugestoes">
            {CBO_SUGESTOES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </datalist>
          {interno && (
            <>
              <Field label="Unidade das agendas" htmlFor={ID_DO_CAMPO.unidadeId} error={erros.unidadeId} hint="Sem unidade: as agendas da unidade de quem encaminha.">
                <Select id={ID_DO_CAMPO.unidadeId} value={f.unidadeId} onChange={(e) => form.mudar({ unidadeId: e.target.value }, 'unidadeId')}>
                  <option value="">A unidade de quem encaminha</option>
                  {opcoesDeUnidade.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nome}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Tipo de vaga" htmlFor={ID_DO_CAMPO.tipoVaga} required error={erros.tipoVaga} hint="O tipo de vaga da agenda em que o encaminhamento marca.">
                <Select id={ID_DO_CAMPO.tipoVaga} value={f.tipoVaga} onChange={(e) => form.mudar({ tipoVaga: e.target.value }, 'tipoVaga')} onBlur={() => form.tocar('tipoVaga')}>
                  <option value="">{tiposVaga === null && !destino?.tipoVaga ? 'Carregando os tipos de vaga…' : 'Escolha o tipo de vaga'}</option>
                  {opcoesDeVaga.map((t) => (
                    <option key={t.codigo} value={t.codigo}>
                      {t.rotulo}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Field label="Ordem na lista" htmlFor={ID_DO_CAMPO.ordem} error={erros.ordem} hint="Opcional: de 0 a 9999 (vazia, no fim).">
            <Input id={ID_DO_CAMPO.ordem} inputMode="numeric" maxLength={4} value={f.ordem} onChange={(e) => form.mudar({ ordem: e.target.value })} onBlur={() => form.tocar('ordem')} />
          </Field>
        </div>

        <Field label="Orientações" htmlFor={ID_DO_CAMPO.orientacoes} error={erros.orientacoes} hint="Opcional: aparecem no Encaminhar e na guia. Ex.: levar os exames dos últimos 6 meses.">
          <Textarea id={ID_DO_CAMPO.orientacoes} rows={3} maxLength={MAX_ORIENTACOES} value={f.orientacoes} onChange={(e) => form.mudar({ orientacoes: e.target.value })} onBlur={() => form.tocar('orientacoes')} />
        </Field>
      </div>
    </Dialog>
  );
}

const chip = (ativo: boolean) =>
  ativo
    ? 'min-h-9 rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-900 shadow-sm focus-visible:outline-2 focus-visible:outline-brand-600'
    : 'min-h-9 rounded-md px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-brand-600';

/** A aba Destinos de /encaminhamentos. */
export function CatalogoDeDestinos() {
  const session = useSession();
  const toast = useToast();
  const larga = useTelaLarga(1024);
  const [f, setF] = useState<FiltroDoCatalogo>(filtroInicialDoCatalogo);
  const [editando, setEditando] = useState<DestinoDto | 'novo' | null>(null);
  const [desativando, setDesativando] = useState<DestinoDto | null>(null);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [erroDoDesativar, setErroDoDesativar] = useState<string | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Sem filtro, a API devolve os ativos; os desativados vêm à parte, e a tela junta as duas listas.
  const ativos = useApi<DestinoDto[]>('/encaminhamentos/destinos');
  const desativados = useApi<DestinoDto[]>('/encaminhamentos/destinos?ativos=false');
  const unidades = useApi<AdminUnit[]>(session.can('cadastros.unidades') ? '/admin/units' : null);
  const tipos = useApi<TipoVagaDto[]>(session.can('agenda.ler', 'agenda.gerir') ? '/agenda/tipos-vaga' : null);
  const lista = useMemo(() => juntarDestinos(ativos.data, desativados.data), [ativos.data, desativados.data]);
  const visiveis = filtrarDestinos(lista, f);
  const contagem = contagemDoCatalogo(lista, f.via);
  const recarregar = () => {
    void ativos.reload();
    void desativados.reload();
  };
  const voltarParaALista = () => titulo.current;

  async function mudarAtivo(d: DestinoDto, ativo: boolean) {
    setSalvando(d.id);
    setErroDoDesativar(null);
    try {
      const salvo = await api.patch<DestinoDto>(`/encaminhamentos/destinos/${encodeURIComponent(d.id)}`, { ativo });
      toast.success(ativo ? `${salvo.nome} reativado: volta ao Encaminhar.` : `${salvo.nome} desativado: saiu do Encaminhar.`);
      setDesativando(null);
      recarregar();
    } catch (err) {
      if (ativo) toast.error(errorMessage(err));
      else setErroDoDesativar(errorMessage(err));
    } finally {
      setSalvando(null);
    }
  }

  const unidadesDoForm = unidades.data ? unidades.data.filter((u) => u.active).map((u) => ({ id: u.id, nome: u.name })) : null;
  const tiposDoForm = tipos.data ? tipos.data.filter((t) => t.ativo).sort((a, b) => a.ordem - b.ordem) : null;
  const carregando = !ativos.data && !ativos.error;
  const mudar = (patch: Partial<FiltroDoCatalogo>) => setF((x) => ({ ...x, ...patch }));

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardBody className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
          <Field label="Buscar destino" htmlFor="destinos-busca" hint="Nome, código, CBO ou ocupação">
            <Input id="destinos-busca" type="search" maxLength={100} value={f.texto} onChange={(e) => mudar({ texto: e.target.value })} />
          </Field>
          <Field label="Via" htmlFor="destinos-via">
            <Select id="destinos-via" value={f.via} onChange={(e) => mudar({ via: e.target.value as ViaEncaminhamento | '' })}>
              <option value="">Todas</option>
              <option value="INTERNO">Interno</option>
              <option value="EXTERNO">Externo</option>
            </Select>
          </Field>
          <Button onClick={() => setEditando('novo')} className="sm:mb-0.5">
            <Plus className="h-4 w-4" aria-hidden /> Novo destino
          </Button>
        </CardBody>
      </Card>

      <div role="group" aria-label="Mostrar" className="flex flex-wrap gap-1 self-start rounded-lg bg-slate-100 p-1">
        {(['ATIVOS', 'DESATIVADOS', 'TODOS'] as MostrarDestinos[]).map((m) => (
          <button key={m} type="button" aria-pressed={f.mostrar === m} onClick={() => mudar({ mostrar: m })} className={chip(f.mostrar === m)}>
            {ROTULO_DO_MOSTRAR[m]}
            {ativos.data && <span className="tabular-nums">{` (${contagem[m]})`}</span>}
          </button>
        ))}
      </div>

      <h2 ref={titulo} tabIndex={-1} className="sr-only">
        Destinos
      </h2>
      <p className="sr-only" aria-live="polite">
        {ativos.data ? (visiveis.length === 1 ? '1 destino.' : `${visiveis.length} destinos.`) : ''}
      </p>
      {desativados.error && f.mostrar !== 'ATIVOS' && <Alert tone="warn">Os desativados não vieram: {desativados.error}</Alert>}

      {ativos.error && !ativos.data ? (
        <Alert tone="error">
          {ativos.error}{' '}
          <Button variant="link" size="sm" onClick={recarregar}>
            Tentar de novo
          </Button>
        </Alert>
      ) : carregando ? (
        <Spinner label="Carregando os destinos…" />
      ) : lista.length === 0 ? (
        <EmptyState icon={<MapPinned className="h-8 w-8" aria-hidden />} title="Nenhum destino no catálogo" description="Cadastre as especialidades e os serviços para onde a equipe encaminha (Novo destino)." />
      ) : visiveis.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center">
          <p className="text-sm text-slate-800">Nenhum destino com este filtro.</p>
          <Button variant="secondary" size="sm" onClick={() => setF(filtroInicialDoCatalogo())}>
            Limpar o filtro
          </Button>
        </div>
      ) : (
        <ListaDeDestinos
          destinos={visiveis}
          larga={larga}
          reativando={salvando}
          onEditar={(d) => setEditando(d)}
          onDesativar={(d) => {
            setErroDoDesativar(null);
            setDesativando(d);
          }}
          onReativar={(d) => void mudarAtivo(d, true)}
        />
      )}

      {editando && (
        <DestinoDialog destino={editando === 'novo' ? null : editando} unidades={unidadesDoForm} tiposVaga={tiposDoForm} voltarFoco={voltarParaALista} onFechar={() => setEditando(null)} onSalvo={() => recarregar()} />
      )}
      {desativando && (
        <DesativarDestinoDialog
          destino={desativando}
          salvando={salvando === desativando.id}
          erro={erroDoDesativar}
          voltarFoco={voltarParaALista}
          onFechar={() => setDesativando(null)}
          onConfirmar={() => void mudarAtivo(desativando, false)}
        />
      )}
    </div>
  );
}
