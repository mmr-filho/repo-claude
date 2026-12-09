'use client';

import { CANAIS_AGENDAMENTO, localDateString, mascaraTelefone, type AgendamentoAfetado, type Aviso, type CanalDaEquipe, type ResultadoLote, type ResumoAgenda } from '@omnisaude/shared';
import { Copy, MessageCircle, Phone, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useFuso } from '@/components/consolidacao/fuso';
import { PrintPortal, printSoon } from '@/components/patients/print-portal';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, RequiredLegend, Select, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { fmtDateTimeTz } from '@/lib/format';
import { useSession } from '@/lib/session';
import {
  ATALHO_SALVAR,
  ERROS_DO_LOTE,
  LIMITE_DO_LOTE,
  OPCOES_CANAL,
  avisosSemTelefone,
  corpoDoLote,
  destinoSugerido,
  errosDoPedido,
  fmtData,
  linkDoTelefone,
  linkWhatsApp,
  resumoDoLote,
  textoDosAvisos,
  validarLote,
} from './agenda-regras';

export type AcaoDoLote = 'REMANEJAR' | 'CANCELAR';

async function copiar(texto: string, toast: ReturnType<typeof useToast>, ok: string) {
  try {
    await navigator.clipboard.writeText(texto);
    toast.success(ok);
  } catch {
    toast.error('Não foi possível copiar: selecione o texto e copie');
  }
}

/** Um aviso: a pessoa, os telefones (ligar), o WhatsApp com o texto pronto (celular) e o texto para copiar. */
function CartaoDoAviso({ aviso }: { aviso: Aviso }) {
  const toast = useToast();
  const whatsapp = aviso.telefones.map((t) => linkWhatsApp(t, aviso.mensagem)).find(Boolean) ?? null;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 text-sm">
      <p className="font-medium text-slate-900">{aviso.paciente.nome}</p>
      {aviso.telefones.length ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label={`Telefones de ${aviso.paciente.nome}`}>
          {aviso.telefones.map((t) => (
            <li key={t}>
              <a href={linkDoTelefone(t)} className="inline-flex items-center gap-1 font-medium text-brand-700 underline underline-offset-2">
                <Phone className="h-4 w-4" aria-hidden />
                <span className="sr-only">Ligar para </span>
                {mascaraTelefone(t)}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <Badge tone="amber" className="self-start">
          Sem telefone: avise na recepção ou pelo agente comunitário
        </Badge>
      )}
      <p className="whitespace-pre-wrap break-words rounded-md bg-slate-50 px-3 py-2 text-slate-800">{aviso.mensagem}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => void copiar(aviso.mensagem, toast, 'Mensagem copiada.')}>
          <Copy className="h-4 w-4" aria-hidden /> Copiar a mensagem<span className="sr-only"> para {aviso.paciente.nome}</span>
        </Button>
        {whatsapp && (
          <a href={whatsapp} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'secondary', size: 'sm' })}>
            <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp<span className="sr-only"> de {aviso.paciente.nome} (abre em nova aba)</span>
          </a>
        )}
      </div>
    </li>
  );
}

/** A lista de quem avisar para imprimir (a pessoa, os telefones e a mensagem de cada um). */
function ListaParaImprimir({ titulo, avisos, unidade, emitidaEm }: { titulo: string; avisos: readonly Aviso[]; unidade: string; emitidaEm: string }) {
  return (
    <article className="font-sans text-black">
      <p className="text-sm">{unidade}</p>
      <h1 className="mb-1 mt-2 text-xl font-bold">{titulo}</h1>
      <p className="mb-4 text-sm">Emitida em {emitidaEm}</p>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            <th className="border border-black px-2 py-1 text-left">Pessoa</th>
            <th className="border border-black px-2 py-1 text-left">Telefones</th>
            <th className="border border-black px-2 py-1 text-left">Mensagem</th>
            <th className="w-20 border border-black px-2 py-1 text-left">Avisado</th>
          </tr>
        </thead>
        <tbody>
          {avisos.map((a) => (
            <tr key={a.agendamentoId} className="break-inside-avoid align-top">
              <td className="border border-black px-2 py-1">{a.paciente.nome}</td>
              <td className="border border-black px-2 py-1">{a.telefones.length ? a.telefones.map(mascaraTelefone).join(', ') : 'Sem telefone'}</td>
              <td className="whitespace-pre-wrap border border-black px-2 py-1">{a.mensagem}</td>
              <td className="border border-black px-2 py-1" />
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}

/** O resultado do lote: o que foi feito, o recusado (com o motivo) e quem avisar, com os telefones, o texto e a impressão. */
export function ResultadoDoLote({ acao, resultado, selecionados }: { acao: AcaoDoLote; resultado: ResultadoLote; selecionados: readonly AgendamentoAfetado[] }) {
  const toast = useToast();
  const fuso = useFuso();
  const session = useSession();
  const porId = useMemo(() => new Map(selecionados.map((a) => [a.agendamento.id, a.agendamento])), [selecionados]);
  const semTelefone = avisosSemTelefone(resultado.avisos);
  const titulo = acao === 'REMANEJAR' ? 'Quem avisar do remanejamento' : 'Quem avisar do cancelamento';
  const emitidaEm = useMemo(() => fmtDateTimeTz(new Date(), fuso), [fuso]);
  return (
    <div className="flex flex-col gap-4 text-sm">
      <Alert tone={resultado.recusados.length ? 'warn' : 'success'} title={resumoDoLote(resultado, acao)}>
        {resultado.feitos.length > 0 && (
          <ul className="list-disc pl-5">
            {resultado.feitos.map((f) => {
              const a = porId.get(f.id);
              return (
                <li key={f.id}>
                  {a ? `${a.paciente.nome} (${fmtData(a.data)}, ${a.rotulo})` : f.id}
                  {acao === 'REMANEJAR' && f.inicio ? ` → ${fmtDateTimeTz(f.inicio, fuso)}` : ''}
                </li>
              );
            })}
          </ul>
        )}
      </Alert>
      {resultado.recusados.length > 0 && (
        <section aria-labelledby="lote-recusados">
          <h3 id="lote-recusados" className="mb-2 font-semibold text-slate-900">
            Não {acao === 'REMANEJAR' ? 'remanejados' : 'cancelados'}
          </h3>
          <ul className="list-disc pl-5 text-slate-800">
            {resultado.recusados.map((r) => {
              const a = porId.get(r.id);
              return (
                <li key={r.id}>
                  {a ? `${a.paciente.nome} (${fmtData(a.data)}, ${a.rotulo})` : r.id}: {r.mensagem}
                </li>
              );
            })}
          </ul>
          {acao === 'REMANEJAR' && <p className="mt-2 text-slate-700">Continuam na lista dos afetados: tente outra agenda ou data, ou cancele e avise.</p>}
        </section>
      )}
      {resultado.avisos.length > 0 && (
        <section aria-labelledby="lote-avisos" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="lote-avisos" className="font-semibold text-slate-900">
              {titulo} ({resultado.avisos.length})
            </h3>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => void copiar(textoDosAvisos(resultado.avisos, mascaraTelefone), toast, 'Lista copiada.')}>
                <Copy className="h-4 w-4" aria-hidden /> Copiar todos
              </Button>
              <Button variant="secondary" size="sm" onClick={() => printSoon()}>
                <Printer className="h-4 w-4" aria-hidden /> Imprimir a lista
              </Button>
            </div>
          </div>
          {semTelefone.length > 0 && (
            <Alert tone="warn">
              {semTelefone.length} {semTelefone.length === 1 ? 'pessoa sem telefone' : 'pessoas sem telefone'}: avise na recepção ou pelo agente comunitário de saúde.
            </Alert>
          )}
          <ul className="flex flex-col gap-3">
            {resultado.avisos.map((a) => (
              <CartaoDoAviso key={a.agendamentoId} aviso={a} />
            ))}
          </ul>
          <PrintPortal>
            <ListaParaImprimir titulo={titulo} avisos={resultado.avisos} unidade={session.me?.context.unitName ?? ''} emitidaEm={emitidaEm} />
          </PrintPortal>
        </section>
      )}
    </div>
  );
}

/**
 * O lote dos afetados (POST /agenda/lotes/remanejar ou /cancelar; agenda.gerir ou agenda.marcar): remanejar para as
 * primeiras vagas livres de uma agenda a partir de uma data, ou cancelar, com o motivo e o canal; depois, o resultado
 * com os avisos.
 */
export function LoteDialog({
  acao,
  selecionados,
  agendas,
  open,
  onOpenChange,
  onFeito,
  focoDeVolta,
}: {
  acao: AcaoDoLote;
  selecionados: readonly AgendamentoAfetado[];
  /** As agendas que podem receber (ativas e oferecendo vagas). */
  agendas: readonly ResumoAgenda[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onFeito: () => void;
  /** O título da lista: o foco vai para ele ao fechar, quando o botão do lote ficou desabilitado (a escolha esvaziou). */
  focoDeVolta?: () => HTMLElement | null;
}) {
  const toast = useToast();
  const fuso = useFuso();
  const hoje = useMemo(() => localDateString(new Date(), fuso), [fuso]);
  const [agendaId, setAgendaId] = useState(() => destinoSugerido(selecionados, agendas));
  const [aPartirDe, setAPartirDe] = useState('');
  const [motivo, setMotivo] = useState('');
  const [canal, setCanal] = useState<CanalDaEquipe>('RECEPCAO');
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [enviado, setEnviado] = useState(false);
  const [servidor, setServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [salvando, setSalvando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoLote | null>(null);
  const local = validarLote({ selecionados: selecionados.length, acao, agendaId, aPartirDe, motivo, canal }, hoje);
  const erros = { ...Object.fromEntries(Object.entries(local).filter(([c]) => enviado || tocados.has(c) || c === 'selecao')), ...servidor.campos };
  const tocar = (c: string) => {
    setTocados((s) => new Set(s).add(c));
    setServidor({ campos: {}, geral: null });
  };
  const ids: Record<string, string> = { agendaId: 'lote-agenda', aPartirDe: 'lote-data', motivo: 'lote-motivo', canal: 'lote-canal' };

  async function enviar() {
    setEnviado(true);
    const primeiro = ['agendaId', 'aPartirDe', 'motivo', 'canal'].find((c) => local[c]);
    if (Object.keys(local).length) return primeiro ? document.getElementById(ids[primeiro]!)?.focus() : undefined;
    setSalvando(true);
    setServidor({ campos: {}, geral: null });
    try {
      const corpo = corpoDoLote({ acao, agendamentos: selecionados.map((a) => a.agendamento.id), agendaId, aPartirDe, motivo, canal });
      const r = await api.post<ResultadoLote>(acao === 'REMANEJAR' ? '/agenda/lotes/remanejar' : '/agenda/lotes/cancelar', corpo as unknown as Record<string, unknown>);
      setResultado(r);
      toast[r.recusados.length ? 'info' : 'success'](resumoDoLote(r, acao));
      onFeito();
    } catch (err) {
      const e = errosDoPedido(err, ERROS_DO_LOTE);
      setServidor(e);
      const campo = Object.keys(e.campos).find((c) => ids[c]);
      if (campo) setTimeout(() => document.getElementById(ids[campo]!)?.focus(), 0);
    } finally {
      setSalvando(false);
    }
  }

  const verbo = acao === 'REMANEJAR' ? 'Remanejar' : 'Cancelar';
  const destino = agendas.find((a) => a.id === agendaId);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={resultado ? (acao === 'REMANEJAR' ? 'Remanejamento feito' : 'Cancelamento feito') : `${verbo} ${selecionados.length} ${selecionados.length === 1 ? 'agendamento' : 'agendamentos'}`}
      description={resultado ? undefined : acao === 'REMANEJAR' ? 'Na ordem dos horários, para as primeiras vagas livres da agenda destino.' : 'Os horários ficam livres; as pessoas precisam ser avisadas.'}
      size="lg"
      fullScreenOnMobile
      onSubmitShortcut={resultado ? undefined : enviar}
      returnFocusFallback={focoDeVolta}
      footer={
        resultado ? (
          <Button onClick={() => onOpenChange(false)}>Fechar</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Voltar
            </Button>
            <Button variant={acao === 'CANCELAR' ? 'danger' : 'primary'} onClick={enviar} loading={salvando} title={`${verbo} (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              {verbo} {selecionados.length}
            </Button>
          </>
        )
      }
    >
      {resultado ? (
        <ResultadoDoLote acao={acao} resultado={resultado} selecionados={selecionados} />
      ) : (
        <div className="flex flex-col gap-4">
          <RequiredLegend />
          {servidor.geral && <Alert tone="error">{servidor.geral}</Alert>}
          {erros.selecao && <Alert tone="error">{erros.selecao}</Alert>}
          <details className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <summary className="cursor-pointer font-medium text-slate-800">
              {selecionados.length} {selecionados.length === 1 ? 'agendamento escolhido' : 'agendamentos escolhidos'} (até {LIMITE_DO_LOTE} por vez)
            </summary>
            <ul className="mt-2 list-disc pl-5 text-slate-700">
              {selecionados.map((a) => (
                <li key={a.agendamento.id}>
                  {fmtData(a.agendamento.data)}, {a.agendamento.rotulo} · {a.agendamento.paciente.nome} ({a.agendamento.agenda.codigo} · {a.agendamento.agenda.nome})
                </li>
              ))}
            </ul>
          </details>
          {acao === 'REMANEJAR' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Agenda destino"
                htmlFor="lote-agenda"
                required
                error={erros.agendaId}
                hint={destino && !destino.profissional.ativo ? 'O profissional desta agenda está inativo.' : 'A mesma agenda, em outra data, ou outra agenda.'}
              >
                <Select
                  id="lote-agenda"
                  value={agendaId}
                  onChange={(e) => {
                    setAgendaId(e.target.value);
                    tocar('agendaId');
                  }}
                >
                  <option value="">Escolha a agenda</option>
                  {agendas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.codigo} · {a.nome}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="A partir de" htmlFor="lote-data" error={erros.aPartirDe} hint={destino ? `Em branco: de agora em diante. Marcação até ${destino.horizonteDias} dias.` : 'Em branco: de agora em diante.'}>
                <Input
                  id="lote-data"
                  type="date"
                  min={hoje}
                  value={aPartirDe}
                  onChange={(e) => {
                    setAPartirDe(e.target.value);
                    tocar('aPartirDe');
                  }}
                />
              </Field>
            </div>
          )}
          <Field label="Canal" htmlFor="lote-canal" required error={erros.canal} hint="Por onde a equipe registra (o aviso às pessoas vem depois, com o texto pronto).">
            <Select
              id="lote-canal"
              value={canal}
              onChange={(e) => {
                setCanal(e.target.value as CanalDaEquipe);
                tocar('canal');
              }}
            >
              {OPCOES_CANAL.map((c) => (
                <option key={c} value={c}>
                  {CANAIS_AGENDAMENTO[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Motivo" htmlFor="lote-motivo" required error={erros.motivo} hint="Vai no histórico de cada agendamento e na mensagem às pessoas.">
            <Textarea id="lote-motivo" value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} onBlur={() => tocar('motivo')} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}
