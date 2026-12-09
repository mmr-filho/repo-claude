'use client';

import { TIPOS_FERIADO, localDateString, type FeriadoDto, type FeriadosDoAno, type ResultadoFeriado, type TipoFeriado } from '@omnisaude/shared';
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { useSession } from '@/lib/session';
import {
  ATALHO_SALVAR,
  ATALHOS,
  OPCOES_ABRANGENCIA,
  abrangenciaDoFeriado,
  alteracaoDoFeriado,
  corpoDoFeriado,
  errosDoPedido,
  feriadoDaSugestao,
  feriadoFecha,
  feriadoVazio,
  fmtDiaLongo,
  formularioDoFeriado,
  validarFeriado,
  validarMotivo,
  type FeriadoForm,
} from './agenda-regras';
import { ResultadoDaMudanca, type FiltroDosAfetados } from './bloqueios';
import { useAtalhos } from './hooks';

type Editando = { tipo: 'novo'; form: FeriadoForm } | { tipo: 'alterar'; feriado: FeriadoDto };

function FeriadoDialog({
  editando,
  open,
  onOpenChange,
  onFeito,
  onVerAfetados,
  focoDeVolta,
}: {
  editando: Editando | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onFeito: () => void;
  onVerAfetados: (f: FiltroDosAfetados) => void;
  /** O título dos cadastrados: o foco vai para ele ao fechar quando o botão que abriu saiu da tela ("Cadastrar"). */
  focoDeVolta?: () => HTMLElement | null;
}) {
  const session = useSession();
  const toast = useToast();
  const original = editando?.tipo === 'alterar' ? editando.feriado : null;
  const [f, setF] = useState<FeriadoForm>(() => (editando?.tipo === 'alterar' ? formularioDoFeriado(editando.feriado) : (editando?.form ?? feriadoVazio(''))));
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoFeriado | null>(null);
  const local = validarFeriado(f);
  const erros = { ...Object.fromEntries(Object.entries(local).filter(([c]) => enviado || tocados.has(c))), ...servidor.campos };
  const mudar = (patch: Partial<FeriadoForm>, ...campos: string[]) => {
    setF((s) => ({ ...s, ...patch }));
    setTocados((s) => new Set([...s, ...campos]));
    setServidor({ campos: {}, geral: null });
  };
  const unidade = session.me?.context.unitName ?? 'esta unidade';

  async function salvar() {
    setEnviado(true);
    if (Object.keys(local).length) {
      const id = local.data ? 'fe-data' : 'fe-nome';
      return setTimeout(() => document.getElementById(id)?.focus(), 0);
    }
    const mudancas = original ? alteracaoDoFeriado(f, original) : null;
    if (mudancas && !Object.keys(mudancas).length) {
      toast.info('Nada mudou.');
      return onOpenChange(false);
    }
    setSalvando(true);
    setServidor({ campos: {}, geral: null });
    try {
      const r = original
        ? await api.patch<ResultadoFeriado>(`/agenda/feriados/${encodeURIComponent(original.id!)}`, mudancas as Record<string, unknown>)
        : await api.post<ResultadoFeriado>('/agenda/feriados', corpoDoFeriado(f, session.me?.context.unitId ?? '') as unknown as Record<string, unknown>);
      toast.success(original ? 'Feriado alterado.' : `${TIPOS_FERIADO[f.tipo]} cadastrado.`);
      setResultado(r);
      onFeito();
    } catch (err) {
      const e = errosDoPedido(err, { FERIADO_DUPLICADO: 'data', DIA_PASSADO: 'data' });
      setServidor(e);
      if (e.campos.data) setTimeout(() => document.getElementById('fe-data')?.focus(), 0);
      else if (e.campos.nome) setTimeout(() => document.getElementById('fe-nome')?.focus(), 0);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={original ? 'Alterar feriado' : 'Novo feriado ou ponto facultativo'}
      description={original ? `${fmtDiaLongo(original.data)} · ${abrangenciaDoFeriado(original)}` : 'O feriado fecha a agenda no dia; o ponto facultativo fecha se você escolher.'}
      fullScreenOnMobile
      onSubmitShortcut={resultado ? undefined : salvar}
      returnFocusFallback={focoDeVolta}
      footer={
        resultado ? (
          <Button onClick={() => onOpenChange(false)}>Fechar</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button onClick={salvar} loading={salvando} title={`Salvar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Salvar
            </Button>
          </>
        )
      }
    >
      {resultado ? (
        <ResultadoDaMudanca
          titulo={`${resultado.feriado.nome}, ${fmtDiaLongo(resultado.feriado.data)}: ${resultado.feriado.fecha ? 'a agenda fica fechada no dia' : 'a agenda continua aberta no dia'}.`}
          afetados={resultado.afetados}
          diasRecalculados={resultado.diasRecalculados}
          onVerAfetados={() => {
            onOpenChange(false);
            onVerAfetados({ de: resultado.feriado.data, ate: resultado.feriado.data });
          }}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <RequiredLegend />
          {servidor.geral && <Alert tone="error">{servidor.geral}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Data" htmlFor="fe-data" required error={erros.data} hint={original ? 'A data não muda: remova e cadastre outro.' : undefined}>
              <Input id="fe-data" type="date" disabled={!!original} value={f.data} onChange={(e) => mudar({ data: e.target.value }, 'data')} />
            </Field>
            <Field label="Abrangência" htmlFor="fe-abrangencia" required>
              <Select id="fe-abrangencia" disabled={!!original} value={f.abrangencia} onChange={(e) => mudar({ abrangencia: e.target.value as FeriadoForm['abrangencia'] })}>
                {OPCOES_ABRANGENCIA.map(([a, r]) => (
                  <option key={a} value={a}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Nome" htmlFor="fe-nome" required error={erros.nome}>
            <Input id="fe-nome" value={f.nome} maxLength={120} autoComplete="off" onChange={(e) => mudar({ nome: e.target.value })} onBlur={() => setTocados((s) => new Set(s).add('nome'))} />
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-slate-700">Tipo</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {(Object.entries(TIPOS_FERIADO) as [TipoFeriado, string][]).map(([t, r]) => (
                <label key={t} className="flex items-center gap-2 text-sm text-slate-800">
                  <input type="radio" name="fe-tipo" className="h-4 w-4" checked={f.tipo === t} onChange={() => mudar({ tipo: t, fecha: t === 'FERIADO' ? true : f.fecha })} />
                  {r}
                </label>
              ))}
            </div>
          </fieldset>
          {f.tipo === 'PONTO_FACULTATIVO' && (
            <label className="flex items-start gap-2 text-sm text-slate-800">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={f.fecha} onChange={(e) => mudar({ fecha: e.target.checked })} />
              <span>
                Fecha a agenda neste dia
                <span className="block text-xs text-slate-600">Sem marcar, o ponto facultativo fica só como lembrete e as vagas continuam.</span>
              </span>
            </label>
          )}
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input type="checkbox" className="mt-0.5 h-4 w-4" disabled={!!original} checked={f.soEstaUnidade} onChange={(e) => mudar({ soEstaUnidade: e.target.checked })} />
            <span>
              Só em {unidade}
              <span className="block text-xs text-slate-600">Sem marcar, vale para todas as unidades.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={f.recorrente} onChange={(e) => mudar({ recorrente: e.target.checked })} />
            <span>
              Repete todo ano na mesma data
              <span className="block text-xs text-slate-600">Para o feriado de data fixa (o aniversário da cidade, o padroeiro).</span>
            </span>
          </label>
          <p className="text-sm text-slate-700" aria-live="polite">
            {feriadoFecha(f) ? 'A agenda fica fechada no dia: os agendados nele aparecem nos afetados.' : 'A agenda continua aberta no dia.'}
          </p>
        </div>
      )}
    </Dialog>
  );
}

function RemoverDialog({
  feriado,
  open,
  onOpenChange,
  onFeito,
  onVerAfetados,
  focoDeVolta,
}: {
  feriado: FeriadoDto | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onFeito: () => void;
  onVerAfetados: (f: FiltroDosAfetados) => void;
  focoDeVolta?: () => HTMLElement | null;
}) {
  const toast = useToast();
  const [motivo, setMotivo] = useState('');
  const [enviado, setEnviado] = useState(false);
  const [geral, setGeral] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  // O resultado fica no diálogo (como no desfazer do bloqueio): a lista recarrega por trás, sem a linha removida, e o
  // foco volta ao título dos cadastrados ao fechar.
  const [resultado, setResultado] = useState<ResultadoFeriado | null>(null);
  const erro = enviado ? validarMotivo(motivo) : null;

  async function remover() {
    if (!feriado?.id) return;
    setEnviado(true);
    if (validarMotivo(motivo)) return document.getElementById('fr-motivo')?.focus();
    setSalvando(true);
    try {
      const r = await api.post<ResultadoFeriado>(`/agenda/feriados/${encodeURIComponent(feriado.id)}/remover`, { motivo: motivo.trim() });
      toast.success(`${feriado.nome} removido.`);
      setResultado(r);
      onFeito();
    } catch (err) {
      setGeral(errosDoPedido(err).geral);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={resultado ? 'Feriado removido' : 'Remover feriado'}
      description={feriado ? `${feriado.nome} · ${fmtDiaLongo(feriado.data)}` : undefined}
      onSubmitShortcut={resultado ? undefined : remover}
      returnFocusFallback={focoDeVolta}
      footer={
        resultado ? (
          <Button onClick={() => onOpenChange(false)}>Fechar</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={remover} loading={salvando} title={`Remover (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              Remover
            </Button>
          </>
        )
      }
    >
      {resultado ? (
        <ResultadoDaMudanca
          titulo={feriado?.fecha ? 'As vagas do dia voltaram (de hoje em diante).' : 'A agenda do dia continua como estava: o dia não fechava.'}
          afetados={resultado.afetados}
          diasRecalculados={resultado.diasRecalculados}
          onVerAfetados={() => {
            onOpenChange(false);
            onVerAfetados({ de: resultado.feriado.data, ate: resultado.feriado.data });
          }}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {geral && <Alert tone="error">{geral}</Alert>}
          <p className="text-sm text-slate-700">
            {feriado?.recorrente ? 'O feriado se repete todo ano: removido, deixa de valer em todos os anos. ' : ''}
            {feriado?.fecha ? 'As vagas do dia voltam a ser oferecidas (de hoje em diante). ' : ''}Fica no histórico.
          </p>
          <Field label="Motivo" htmlFor="fr-motivo" required error={erro}>
            <Textarea id="fr-motivo" value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}

function LinhaFeriado({ f, children }: { f: FeriadoDto; children?: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      <div className="min-w-0">
        <p className="font-medium text-slate-900">{f.nome}</p>
        <p className="text-sm text-slate-700">{fmtDiaLongo(f.data)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </li>
  );
}

/**
 * Feriados (Manutenção da agenda): o ano (Alt+Shift+← e → e Alt+Shift+H), os nacionais calculados (sempre fecham, só
 * leitura), as sugestões (os pontos facultativos nacionais, com "Cadastrar" e a escolha de fechar) e os cadastrados
 * (novo, alterar, remover com motivo). Cada mudança mostra os agendados afetados.
 */
export function Feriados({ anoInicial, sugestaoInicial, onVerAfetados }: { anoInicial?: number | null; sugestaoInicial?: string | null; onVerAfetados: (f: FiltroDosAfetados) => void }) {
  const session = useSession();
  const fuso = useFuso();
  const gerir = session.can('agenda.gerir');
  const anoAtual = Number(localDateString(new Date(), fuso).slice(0, 4));
  const [ano, setAno] = useState(anoInicial && anoInicial > 1900 && anoInicial < 2200 ? anoInicial : anoAtual);
  const [versao, setVersao] = useState(0);
  const dados = useApi<FeriadosDoAno>(`/agenda/feriados?ano=${ano}`, [versao]);
  const [editando, setEditando] = useState<Editando | null>(null);
  const [removendo, setRemovendo] = useState<FeriadoDto | null>(null);
  const [chave, setChave] = useState(0);
  // O título dos cadastrados recebe o foco quando o diálogo fecha e o botão que o abriu saiu da tela (o feriado
  // removido, a sugestão cadastrada).
  const titulo = useRef<HTMLSpanElement>(null);
  const focoDeVolta = () => titulo.current;
  const abrir = (e: Editando) => {
    setChave((c) => c + 1);
    setEditando(e);
  };
  useRealtime('agenda.alterada', () => setVersao((v) => v + 1));
  useAtalhos({
    ANTERIOR: () => setAno((a) => a - 1),
    SEGUINTE: () => setAno((a) => a + 1),
    HOJE: () => setAno(anoAtual),
    ...(gerir ? { NOVO: () => abrir({ tipo: 'novo', form: feriadoVazio('') }) } : {}),
  });
  // A sugestão do endereço (?sugestao=AAAA-MM-DD, vinda da prévia da grade) abre o cadastro uma vez.
  const sugestaoAberta = useRef(false);
  useEffect(() => {
    if (sugestaoAberta.current || !gerir || !sugestaoInicial || !dados.data) return;
    sugestaoAberta.current = true;
    const s = dados.data.sugestoes.find((x) => x.data === sugestaoInicial && !x.cadastrado);
    if (s) abrir({ tipo: 'novo', form: feriadoDaSugestao(s) });
  }, [dados.data, gerir, sugestaoInicial]);
  const cadastrados = useMemo(() => [...(dados.data?.cadastrados ?? [])].sort((a, b) => a.data.localeCompare(b.data)), [dados.data]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2" role="group" aria-label="Ano">
          <Button
            variant="secondary"
            size="icon"
            onClick={() => setAno((a) => a - 1)}
            aria-label={`Ano anterior (${ano - 1})`}
            title={`Ano anterior (${ATALHOS.ANTERIOR.texto})`}
            aria-keyshortcuts={ATALHOS.ANTERIOR.aria}
          >
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </Button>
          <h2 className="min-w-16 text-center text-lg font-semibold text-slate-900" aria-live="polite">
            {ano}
          </h2>
          <Button
            variant="secondary"
            size="icon"
            onClick={() => setAno((a) => a + 1)}
            aria-label={`Ano seguinte (${ano + 1})`}
            title={`Ano seguinte (${ATALHOS.SEGUINTE.texto})`}
            aria-keyshortcuts={ATALHOS.SEGUINTE.aria}
          >
            <ChevronRight className="h-5 w-5" aria-hidden />
          </Button>
          {ano !== anoAtual && (
            <Button variant="ghost" size="sm" onClick={() => setAno(anoAtual)} title={`Ano atual (${ATALHOS.HOJE.texto})`} aria-keyshortcuts={ATALHOS.HOJE.aria}>
              Ano atual
            </Button>
          )}
        </div>
        {gerir && (
          <Button onClick={() => abrir({ tipo: 'novo', form: feriadoVazio('') })} title={`Novo feriado (${ATALHOS.NOVO.texto})`} aria-keyshortcuts={ATALHOS.NOVO.aria}>
            <Plus className="h-4 w-4" aria-hidden /> Novo feriado
          </Button>
        )}
      </div>
      {dados.error && (
        <Alert tone="error">
          {dados.error}{' '}
          <Button variant="link" size="sm" onClick={() => void dados.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      )}
      {dados.loading && !dados.data ? (
        <Spinner />
      ) : dados.data ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card className="xl:col-span-2">
            <CardHeader
              title={
                <span ref={titulo} tabIndex={-1} className="rounded-sm">
                  Cadastrados
                </span>
              }
              description="Os feriados estaduais, municipais e da instituição e os pontos facultativos que a gestão cadastrou."
            />
            <CardBody>
              {!cadastrados.length ? (
                <EmptyState title={`Nenhum feriado cadastrado em ${ano}`} description={gerir ? 'Cadastre os feriados do estado e do município e os da instituição.' : undefined} />
              ) : (
                <ul className="divide-y divide-slate-100">
                  {cadastrados.map((f) => (
                    <LinhaFeriado key={`${f.id}-${f.data}`} f={f}>
                      <Badge tone="slate">{TIPOS_FERIADO[f.tipo]}</Badge>
                      <Badge tone="blue">{abrangenciaDoFeriado(f)}</Badge>
                      <Badge tone={f.fecha ? 'red' : 'green'}>{f.fecha ? 'Fecha a agenda' : 'Não fecha'}</Badge>
                      {f.recorrente && <Badge tone="violet">Todo ano</Badge>}
                      {gerir && f.id && (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => abrir({ tipo: 'alterar', feriado: f })}>
                            <Pencil className="h-4 w-4" aria-hidden /> Alterar<span className="sr-only"> {f.nome}</span>
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setRemovendo(f)}>
                            <Trash2 className="h-4 w-4" aria-hidden /> Remover<span className="sr-only"> {f.nome}</span>
                          </Button>
                        </>
                      )}
                    </LinhaFeriado>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Nacionais" description="Calculados pelo sistema (fixos e móveis): sempre fecham a agenda." />
            <CardBody>
              <ul className="divide-y divide-slate-100">
                {dados.data.nacionais.map((f) => (
                  <LinhaFeriado key={`${f.data}-${f.nome}`} f={f}>
                    <Badge tone="red">Fecha a agenda</Badge>
                  </LinhaFeriado>
                ))}
              </ul>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Pontos facultativos nacionais" description="Só sugestão: a agenda continua aberta, a não ser que a gestão cadastre o dia com “fecha”." />
            <CardBody>
              <ul className="divide-y divide-slate-100">
                {dados.data.sugestoes.map((s) => (
                  <LinhaFeriado key={`${s.data}-${s.nome}`} f={s}>
                    {s.cadastrado ? (
                      <Badge tone="blue">Cadastrado</Badge>
                    ) : (
                      <>
                        <Badge tone="green">Não fecha</Badge>
                        {gerir && (
                          <Button variant="secondary" size="sm" onClick={() => abrir({ tipo: 'novo', form: feriadoDaSugestao(s) })}>
                            Cadastrar<span className="sr-only"> {s.nome}</span>
                          </Button>
                        )}
                      </>
                    )}
                  </LinhaFeriado>
                ))}
              </ul>
            </CardBody>
          </Card>
        </div>
      ) : null}
      <FeriadoDialog key={chave} editando={editando} open={!!editando} onOpenChange={(o) => !o && setEditando(null)} onFeito={() => setVersao((v) => v + 1)} onVerAfetados={onVerAfetados} focoDeVolta={focoDeVolta} />
      <RemoverDialog
        key={removendo ? `${removendo.id}-${removendo.data}` : 'nenhum'}
        feriado={removendo}
        open={!!removendo}
        onOpenChange={(o) => !o && setRemovendo(null)}
        onFeito={() => setVersao((v) => v + 1)}
        onVerAfetados={onVerAfetados}
        focoDeVolta={focoDeVolta}
      />
    </div>
  );
}
