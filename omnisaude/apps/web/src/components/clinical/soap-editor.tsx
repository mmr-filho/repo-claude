'use client';

import { SITUACOES_REGISTRO, SOAP_LABELS, type PainelAtendimento, type ProcedimentosDoRegistro, type RegistroResumo, type SoapNote } from '@omnisaude/shared';
import { FileSignature, Mic, MicOff, Save, Send, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { errosDoPedido } from '@/components/agenda/agenda-regras';
import { Procedimentos } from '@/components/atendimento/procedimentos';
import {
  autoriaDoRegistro,
  errosDosProcedimentos,
  faltaParaAssinar,
  formatarSigtap,
  informados,
  itensDoRegistro,
  mostrarProcedimentos,
  registroDoPainel,
  registrosComPreceptor,
  type ItemProcedimento,
} from '@/components/atendimento/regras';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { fmtDateTimeTz } from '@/lib/format';
import { useSession } from '@/lib/session';
import { SignWithCertificate } from '@/components/signatures/sign-button';
import { useMyCertificate, useSignedDocuments } from '@/components/signatures/use-signatures';
import { CodesInput, rotuloDoCodigo } from './codes-input';
import { parseStoredCode, type ClinicalNote, type CodeRef, type EncounterDetail } from './types';
import { useDictation } from './use-dictation';
import { AvisoNotificacoes } from '@/components/vigilancia/aviso';
import type { NotificacaoCriada } from '@/components/vigilancia/types';

interface SoapResult {
  soap: SoapNote;
  vitals: Record<string, number>;
  medications: string[];
  cidSuggestions: { code: string; description: string }[];
  source: 'llm' | 'heuristic';
}

const FIELDS: (keyof SoapNote)[] = ['subjective', 'objective', 'assessment', 'plan'];
const VITAL_LABEL: Record<string, string> = { systolic: 'PAS', diastolic: 'PAD', heartRate: 'FC', respiratoryRate: 'FR', temperature: 'Temp.', spo2: 'SpO₂', glucose: 'Glicemia', painScore: 'Dor' };
const TOM_DO_REGISTRO = { RASCUNHO: 'amber', AGUARDANDO_PRECEPTOR: 'violet', DEVOLVIDO: 'red', ASSINADO: 'green', VALIDADO: 'green' } as const;
const EVOLUCAO = (n: ClinicalNote) => n.kind === 'SOAP' || n.kind === 'EVOLUCAO';

/**
 * O aviso da falha ao salvar, enviar ou assinar: o erro geral, o do primeiro campo ou a mensagem do pedido. O erro geral
 * também vai para o Alert do editor (role="alert"), que já o anuncia: o aviso aparece, mas o leitor de tela não fala de
 * novo. O erro de campo continua falado (o campo não anuncia sozinho).
 */
export function avisoDaFalha(e: { campos: Record<string, string>; geral: string | null }, reserva: string): { texto: string; anunciar: boolean } {
  return { texto: e.geral ?? Object.values(e.campos)[0] ?? reserva, anunciar: !e.geral };
}

/** O texto do registro (S, O, A e P) para ler. */
function TextoDoRegistro({ n }: { n: Pick<ClinicalNote, 'subjective' | 'objective' | 'assessment' | 'plan'> }) {
  return (
    <>
      {n.subjective && (
        <p>
          <b>S:</b> {n.subjective}
        </p>
      )}
      {n.objective && (
        <p>
          <b>O:</b> {n.objective}
        </p>
      )}
      {n.assessment && (
        <p>
          <b>A:</b> {n.assessment}
        </p>
      )}
      {n.plan && (
        <p>
          <b>P:</b> {n.plan}
        </p>
      )}
    </>
  );
}

/** Os procedimentos gravados no registro (o código e o nome), para ler. */
function ProcedimentosLidos({ r }: { r: Pick<RegistroResumo, 'procedimentos'> | null }) {
  if (!r?.procedimentos.length) return null;
  return (
    <p className="mt-1 text-xs text-slate-700">
      <b>Procedimentos:</b> {r.procedimentos.map((p) => `${formatarSigtap(p.codigo)} ${p.nome}${p.quantidade > 1 ? ` (${p.quantidade})` : ''}`).join('; ')}
    </p>
  );
}

function CabecalhoDoAssinado({ n, r, fuso }: { n: ClinicalNote; r: RegistroResumo | null; fuso: string }) {
  const autoria = autoriaDoRegistro(r);
  return (
    <>
      <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden /> {n.authorName ?? n.role} · {fmtDateTimeTz(n.signedAt, fuso)} · {n.codes.map((c) => rotuloDoCodigo(parseStoredCode(c))).join(', ')}
        <span className="font-mono" title={n.auditHash ?? ''}>
          hash {n.auditHash?.slice(0, 16)}…
        </span>
      </p>
      {autoria && <p className="mb-1 text-xs font-medium text-slate-700">{autoria}</p>}
    </>
  );
}

/** Os registros assinados, com a assinatura digital (ICP-Brasil) de quem tem certificado. */
function AssinadosComCertificado({ notas, painel, fuso, usuarioId }: { notas: ClinicalNote[]; painel?: PainelAtendimento | null; fuso: string; usuarioId: string | undefined }) {
  const signedDocs = useSignedDocuments(
    'ClinicalNote',
    notas.map((n) => n.id),
  );
  const myCertificate = useMyCertificate();
  return (
    <>
      {notas.map((n) => (
        <article key={n.id} className="rounded-lg border border-slate-200 p-3 text-sm">
          <CabecalhoDoAssinado n={n} r={registroDoPainel(painel, n.id)} fuso={fuso} />
          <TextoDoRegistro n={n} />
          <ProcedimentosLidos r={registroDoPainel(painel, n.id)} />
          <div className="mt-2">
            <SignWithCertificate
              entityType="ClinicalNote"
              entityId={n.id}
              doc={signedDocs.byEntity.get(n.id)}
              canSign={!!myCertificate.certificate && n.authorId === usuarioId}
              onSigned={() => void signedDocs.reload()}
            />
          </div>
        </article>
      ))}
    </>
  );
}

/** Os registros assinados para o acadêmico: só a leitura (o certificado digital não é dele). */
function AssinadosSemCertificado({ notas, painel, fuso }: { notas: ClinicalNote[]; painel?: PainelAtendimento | null; fuso: string }) {
  return (
    <>
      {notas.map((n) => (
        <article key={n.id} className="rounded-lg border border-slate-200 p-3 text-sm">
          <CabecalhoDoAssinado n={n} r={registroDoPainel(painel, n.id)} fuso={fuso} />
          <TextoDoRegistro n={n} />
          <ProcedimentosLidos r={registroDoPainel(painel, n.id)} />
        </article>
      ))}
    </>
  );
}

/**
 * Evolução SOAP com ditado estruturado (fala → S/O/A/P, com o ditado ligado na instituição), códigos (CID-10 pela busca
 * da tabela), procedimentos realizados (fora da UBS, com a crítica pré-glosa) e assinatura. O acadêmico registra e envia
 * ao preceptor (não assina): o registro enviado fica só para leitura até a devolução, que volta com o comentário.
 */
export function SoapEditor({
  encounter,
  painel,
  onChanged,
  acaoPrincipal,
}: {
  encounter: EncounterDetail;
  /** O painel da entrega 3: a situação de cada registro (enviado, devolvido), as ações e o tipo do atendimento. */
  painel?: PainelAtendimento | null;
  onChanged: () => void;
  /** Ctrl+Enter na tela: assina (o acadêmico envia ao preceptor). O editor põe aqui a ação que vale agora. */
  acaoPrincipal?: { current: (() => void) | null };
}) {
  const session = useSession();
  const toast = useToast();
  const me = session.me;
  const usuarioId = me?.user.id;
  const academico = me?.context.role === 'ACADEMICO';
  const fuso = me?.tenant?.timeZone ?? 'America/Sao_Paulo';
  const unidadeTipo = me?.context.unitType ?? encounter.unit?.type ?? '';
  const sexo = encounter.patient?.sex;

  // O registro em que se trabalha: o rascunho de quem escreve (o do acadêmico, também o enviado ou devolvido). O que
  // acabou de ser assinado (ou descartado) ainda vem como rascunho até o conteúdo recarregar: não volta para a tela.
  const [fora, setFora] = useState<string[]>([]);
  const proprios = encounter.notes.filter(
    (n) => n.status === 'RASCUNHO' && EVOLUCAO(n) && !fora.includes(n.id) && (academico ? n.academicId === usuarioId || n.authorId === usuarioId : n.authorId === usuarioId && !n.academicId),
  );
  const situacaoDe = (n: ClinicalNote) => registroDoPainel(painel, n.id)?.situacao ?? 'RASCUNHO';
  const myDraft = proprios.find((n) => situacaoDe(n) !== 'AGUARDANDO_PRECEPTOR') ?? proprios.find((n) => situacaoDe(n) === 'AGUARDANDO_PRECEPTOR');
  const resumo = registroDoPainel(painel, myDraft?.id);
  const situacao = myDraft ? situacaoDe(myDraft) : null;
  const comPreceptor = situacao === 'AGUARDANDO_PRECEPTOR';
  const devolvido = situacao === 'DEVOLVIDO' ? resumo : null;

  const [noteId, setNoteId] = useState<string | null>(myDraft?.id ?? null);
  const [soap, setSoap] = useState<SoapNote>({
    subjective: myDraft?.subjective ?? '',
    objective: myDraft?.objective ?? '',
    assessment: myDraft?.assessment ?? '',
    plan: myDraft?.plan ?? '',
  });
  const [codes, setCodes] = useState<CodeRef[]>(myDraft ? myDraft.codes.map(parseStoredCode) : []);
  const [itens, setItens] = useState<ItemProcedimento[]>(() => itensDoRegistro(resumo?.procedimentos ?? []));
  const procSalvos = useRef<string>(JSON.stringify(informados(itens)));
  const procDoRegistro = useRef<string | null>(resumo ? myDraft!.id : null);
  const [critica, setCritica] = useState({ bloqueado: false, atual: true });
  const [tentou, setTentou] = useState(false);
  const [errosServidor, setErrosServidor] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [anuncio, setAnuncio] = useState('');
  const [structured, setStructured] = useState<SoapResult | null>(null);
  const [busy, setBusy] = useState<'save' | 'sign' | 'ai' | 'discard' | null>(null);
  const [descartar, setDescartar] = useState(false);
  const [notificacoes, setNotificacoes] = useState<NotificacaoCriada[]>([]);
  const dictation = useDictation((m) => toast.error(m));
  const ditado = !academico && dictation.ligado;
  const closed = encounter.status === 'ENCERRADO' || encounter.status === 'CANCELADO' || encounter.status === 'EVADIU';
  const signed = encounter.notes.filter((n) => n.status === 'ASSINADO' && n.kind !== 'ATESTADO');
  const comOPreceptor = painel && usuarioId && !academico ? registrosComPreceptor(painel, usuarioId) : [];
  const comProcedimentos = !!painel && mostrarProcedimentos(unidadeTipo);

  // Pode escrever: o painel diz (acoes.registrar); sem ele, a regra de antes. O registro novo só no atendimento aberto; o
  // devolvido, mesmo com o atendimento encerrado.
  const podeRegistrar = painel ? painel.acoes.registrar : !closed && session.can('prontuario.evoluir');
  const editavel = podeRegistrar && !comPreceptor && (!!myDraft || !closed);

  useEffect(() => {
    if (!noteId && myDraft) setNoteId(myDraft.id);
  }, [myDraft, noteId]);

  // Os procedimentos do registro chegam com o painel (que pode carregar depois do conteúdo clínico).
  useEffect(() => {
    if (!myDraft || !resumo || procDoRegistro.current === myDraft.id) return;
    procDoRegistro.current = myDraft.id;
    const lista = itensDoRegistro(resumo.procedimentos);
    setItens(lista);
    procSalvos.current = JSON.stringify(informados(lista));
  }, [myDraft, resumo]);

  const erroAvaliacao = tentou && !soap.assessment.trim() ? 'Preencha a avaliação' : undefined;
  const erroCodigos = tentou && codes.length === 0 ? 'Informe ao menos um código (CID-10 ou CIAP-2)' : undefined;
  const cidPrincipal = codes.find((c) => c.system === 'CID10')?.code ?? null;

  async function ensureStarted() {
    // O acadêmico já assumiu (POST /atendimento/encounters/:id/academico); o profissional começa aqui.
    if (!academico && (encounter.status === 'ABERTO' || encounter.status === 'TRIADO')) await api.post(`/clinical/encounters/${encounter.id}/start`);
  }

  /** Os procedimentos com erro no campo: o foco vai ao primeiro. */
  function procedimentosValidos(): boolean {
    if (!comProcedimentos) return true;
    const erros = errosDosProcedimentos(itens);
    const primeiro = Object.keys(erros)[0];
    if (!primeiro) return true;
    setTentou(true);
    const m = /^procedimentos\.(\d+)\./.exec(primeiro);
    const item = m ? itens[Number(m[1])] : null;
    setTimeout(() => document.getElementById(item ? `soap-proc-qtd-${item.chave}` : 'soap-proc-sigtap')?.focus(), 0);
    setAnuncio('Corrija os procedimentos marcados.');
    return false;
  }

  async function save(): Promise<string | null> {
    const body = {
      subjective: soap.subjective || undefined,
      objective: soap.objective || undefined,
      assessment: soap.assessment || undefined,
      plan: soap.plan || undefined,
      codes,
    };
    let id = noteId;
    if (id) await api.patch(`/clinical/notes/${id}`, body);
    else {
      await ensureStarted();
      const n = await api.post<ClinicalNote>(`/clinical/encounters/${encounter.id}/notes`, { kind: 'SOAP', ...body });
      id = n.id;
      setNoteId(n.id);
      procDoRegistro.current = n.id;
    }
    // Os procedimentos vão à parte (PATCH /atendimento/notes/:id/procedimentos), só quando mudaram.
    const lista = informados(itens);
    if (comProcedimentos && JSON.stringify(lista) !== procSalvos.current) {
      const r = await api.patch<ProcedimentosDoRegistro>(`/atendimento/notes/${id}/procedimentos`, { procedimentos: lista });
      procSalvos.current = JSON.stringify(lista);
      setCritica({ bloqueado: r.bloqueado, atual: true });
    }
    return id;
  }

  function falhou(err: unknown) {
    const e = errosDoPedido(err, { PROCEDIMENTO_BLOQUEADO: 'procedimentos' });
    setErrosServidor(e);
    const aviso = avisoDaFalha(e, errorMessage(err));
    toast.error(aviso.texto, { anunciar: aviso.anunciar });
  }

  async function onSave() {
    if (!procedimentosValidos()) return;
    setBusy('save');
    setErrosServidor({ campos: {}, geral: null });
    try {
      await save();
      toast.success('Rascunho salvo');
      onChanged();
    } catch (err) {
      falhou(err);
    } finally {
      setBusy(null);
    }
  }

  /** Confere o que a assinatura (e o envio ao preceptor) pede: a avaliação, um código e os procedimentos sem bloqueio. */
  function prontoParaAssinar(): boolean {
    setTentou(true);
    const falta = faltaParaAssinar({ assessment: soap.assessment, codes });
    if (falta) {
      setAnuncio(falta);
      setTimeout(() => document.getElementById(!soap.assessment.trim() ? 'soap-assessment' : 'soap-codigos-codigo')?.focus(), 0);
      return false;
    }
    if (!procedimentosValidos()) return false;
    if (comProcedimentos && critica.bloqueado) {
      setAnuncio('Há procedimento com bloqueio na crítica: corrija antes.');
      setTimeout(() => document.getElementById('soap-proc-titulo')?.scrollIntoView({ block: 'center' }), 0);
      return false;
    }
    return true;
  }

  async function onSign() {
    if (!prontoParaAssinar()) return;
    setBusy('sign');
    setErrosServidor({ campos: {}, geral: null });
    try {
      const id = await save();
      const n = await api.post<ClinicalNote & { notificacoes?: NotificacaoCriada[] }>(`/clinical/notes/${id}/sign`);
      toast.success(`Registro assinado · hash ${n.auditHash?.slice(0, 12)}…`);
      // Notificação compulsória: o rascunho foi aberto; o aviso fica até ser fechado.
      if (n.notificacoes?.length) setNotificacoes((atual) => [...atual, ...n.notificacoes!]);
      limpar(id);
      onChanged();
    } catch (err) {
      falhou(err);
    } finally {
      setBusy(null);
    }
  }

  /** Depois de assinar ou descartar: o formulário vazio para o próximo registro. */
  function limpar(saiu: string | null) {
    if (saiu) setFora((s) => [...s, saiu]);
    setNoteId(null);
    setSoap({ subjective: '', objective: '', assessment: '', plan: '' });
    setCodes([]);
    setItens([]);
    procSalvos.current = '[]';
    setTentou(false);
    setStructured(null);
    setErrosServidor({ campos: {}, geral: null });
  }

  /** Descarta o rascunho (o que não foi ao preceptor): quem escreveu assina ou descarta, ninguém mais. */
  async function onDescartar() {
    if (!noteId) return;
    setBusy('discard');
    try {
      await api.delete(`/clinical/notes/${encodeURIComponent(noteId)}`);
      limpar(noteId);
      setDescartar(false);
      toast.success('Rascunho descartado');
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  /** O acadêmico salva e envia ao preceptor (a mesma conferência da assinatura). */
  async function onEnviar() {
    if (!prontoParaAssinar()) return;
    setBusy('sign');
    setErrosServidor({ campos: {}, geral: null });
    try {
      const id = await save();
      await api.post<RegistroResumo>(`/atendimento/notes/${id}/enviar`);
      toast.success(`Registro enviado ao preceptor${painel?.responsavel ? ` ${painel.responsavel.nome}` : ''}. Ele confere e assina.`);
      setTentou(false);
      onChanged();
    } catch (err) {
      falhou(err);
    } finally {
      setBusy(null);
    }
  }

  // Ctrl+Enter da tela: a ação principal que vale agora.
  const principal = academico ? onEnviar : onSign;
  useEffect(() => {
    if (!acaoPrincipal) return;
    acaoPrincipal.current = editavel && !busy ? () => void principal() : null;
    return () => {
      acaoPrincipal.current = null;
    };
  });

  async function toggleDictation() {
    if (!dictation.active) {
      await dictation.start();
      return;
    }
    const transcript = await dictation.stop();
    if (transcript.trim().length < 3) return;
    setBusy('ai');
    try {
      const r = await api.post<SoapResult>('/clinical/soap-from-transcript', { transcript });
      setStructured(r);
      setSoap((s) => {
        const merged = { ...s };
        for (const f of FIELDS) {
          const add = r.soap[f]?.trim();
          if (add) merged[f] = s[f].trim() ? `${s[f].trim()}\n${add}` : add;
        }
        return merged;
      });
      toast.info(r.source === 'llm' ? 'Ditado estruturado pela IA: revise antes de assinar.' : 'Ditado distribuído nos blocos SOAP: revise antes de assinar.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const rotuloPrincipal = academico ? 'Enviar ao preceptor' : 'Assinar';
  return (
    <div className="flex flex-col gap-5">
      <AvisoNotificacoes itens={notificacoes} onDismiss={() => setNotificacoes([])} />
      <p className="sr-only" aria-live="polite">
        {anuncio}
      </p>
      {devolvido && (
        <Alert tone="warn" title={`Devolvido para correção${devolvido.devolvidoPor ? ` por ${devolvido.devolvidoPor.nome}` : ''}${devolvido.devolvidoEm ? ` em ${fmtDateTimeTz(devolvido.devolvidoEm, fuso)}` : ''}`}>
          <p className="whitespace-pre-line">{devolvido.comentarioDevolucao ?? 'Sem comentário.'}</p>
          <p className="mt-1">Corrija o registro e envie de novo ao preceptor.</p>
        </Alert>
      )}
      {comPreceptor && myDraft && (
        <section className="flex flex-col gap-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3 text-sm" aria-labelledby="soap-enviado">
          <h3 id="soap-enviado" className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
            <Send className="h-4 w-4 text-violet-700" aria-hidden /> Enviado ao preceptor
            <Badge tone="violet">{SITUACOES_REGISTRO.AGUARDANDO_PRECEPTOR}</Badge>
          </h3>
          <p className="text-slate-700">
            {resumo?.enviadoEm ? `Enviado em ${fmtDateTimeTz(resumo.enviadoEm, fuso)}` : 'Enviado'}
            {painel?.responsavel ? ` a ${painel.responsavel.nome}` : ''}. O preceptor confere e assina; se ele devolver, o registro volta para você corrigir.
          </p>
          <div className="rounded-md bg-white p-3">
            <TextoDoRegistro n={myDraft} />
            {myDraft.codes.length > 0 && <p className="mt-1 text-xs text-slate-700">{myDraft.codes.map((c) => rotuloDoCodigo(parseStoredCode(c))).join(', ')}</p>}
            <ProcedimentosLidos r={resumo} />
          </div>
        </section>
      )}
      {editavel && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {/* Voz só com o ditado ligado na instituição (o reconhecimento do navegador envia o áudio a terceiros). */}
            {ditado &&
              (dictation.available ? (
                <Button variant={dictation.active ? 'danger' : 'secondary'} onClick={toggleDictation} loading={busy === 'ai'} aria-pressed={dictation.active}>
                  {dictation.active ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  {dictation.active ? 'Parar ditado e estruturar' : 'Ditado clínico'}
                </Button>
              ) : (
                <Badge tone="slate">Ditado indisponível neste navegador</Badge>
              ))}
            {noteId && <Badge tone={TOM_DO_REGISTRO[situacao ?? 'RASCUNHO']}>{SITUACOES_REGISTRO[situacao ?? 'RASCUNHO']}</Badge>}
            {ditado && <span className="text-xs text-slate-500">Diga “subjetivo”, “objetivo”, “avaliação” ou “plano” para trocar de bloco.</span>}
          </div>
          {dictation.active && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm" aria-live="polite">
              <p className="flex items-center gap-2 font-medium text-red-800">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" /> Ouvindo…
              </p>
              <p className="mt-1 text-slate-700">
                {dictation.text} <span className="text-slate-500">{dictation.partial}</span>
              </p>
            </div>
          )}
          {structured && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-violet-50 p-3 text-sm">
              <Sparkles className="h-4 w-4 text-violet-700" />
              {Object.entries(structured.vitals).map(([k, v]) => (
                <Badge key={k} tone="violet">
                  {VITAL_LABEL[k] ?? k}: {v}
                </Badge>
              ))}
              {structured.medications.map((m) => (
                <Badge key={m} tone="blue">
                  {m}
                </Badge>
              ))}
              {structured.cidSuggestions.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => setCodes((s) => (s.some((x) => x.code === c.code.replace('.', '')) ? s : [...s, { system: 'CID10', code: c.code.replace('.', '') }]))}
                  className="rounded-full bg-white px-2 py-0.5 text-xs ring-1 ring-violet-300"
                >
                  + {c.code} {c.description}
                </button>
              ))}
            </div>
          )}
          {errosServidor.geral && <Alert tone="error">{errosServidor.geral}</Alert>}
          <div className="grid gap-4 lg:grid-cols-2">
            {FIELDS.map((f) => (
              <Field key={f} label={`${f[0]!.toUpperCase()} · ${SOAP_LABELS[f]}`} htmlFor={`soap-${f}`} error={f === 'assessment' ? (erroAvaliacao ?? errosServidor.campos.assessment) : errosServidor.campos[f]}>
                <Textarea id={`soap-${f}`} value={soap[f]} onChange={(e) => setSoap((s) => ({ ...s, [f]: e.target.value }))} rows={5} />
              </Field>
            ))}
          </div>
          <section aria-labelledby="soap-codigos-titulo">
            <h3 id="soap-codigos-titulo" className="text-sm font-medium text-slate-700">
              Problemas / diagnósticos (CID-10 ou CIAP-2)
            </h3>
            <div className="mt-1.5">
              <CodesInput id="soap-codigos" value={codes} onChange={setCodes} sexo={sexo} erro={erroCodigos ?? errosServidor.campos.codes} />
            </div>
          </section>
          {comProcedimentos && painel && (
            <Procedimentos
              idBase="soap-proc"
              atendimentoId={encounter.id}
              itens={itens}
              onItens={setItens}
              cidPrincipal={cidPrincipal}
              sexo={sexo}
              cbo={me?.context.cbo ?? ''}
              tipo={painel.tipo}
              unidadeTipo={unidadeTipo}
              academico={academico}
              mostrarErros={tentou}
              errosDoServidor={errosServidor.campos}
              onCritica={setCritica}
            />
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {noteId && (situacao ?? 'RASCUNHO') === 'RASCUNHO' && (
              <Button variant="ghost" onClick={() => setDescartar(true)} disabled={!!busy} className="sm:mr-auto">
                <Trash2 className="h-4 w-4" aria-hidden /> Descartar rascunho
              </Button>
            )}
            <Button variant="secondary" onClick={onSave} loading={busy === 'save'} disabled={busy === 'sign' || busy === 'discard'}>
              <Save className="h-4 w-4" /> Salvar rascunho
            </Button>
            <Button onClick={() => void principal()} loading={busy === 'sign'} disabled={busy === 'save' || busy === 'discard'} title={`${rotuloPrincipal} (Ctrl+Enter)`} aria-keyshortcuts="Control+Enter">
              {academico ? <Send className="h-4 w-4" /> : <FileSignature className="h-4 w-4" />} {rotuloPrincipal}
            </Button>
          </div>
          {academico ? (
            <p className="text-sm text-slate-700">
              O acadêmico não assina: o preceptor{painel?.responsavel ? ` (${painel.responsavel.nome})` : ''} confere, pode corrigir e assina. O atendimento só conta como realizado depois disso.
            </p>
          ) : (
            !me?.context.mfa && <Alert tone="info">A assinatura registra o hash SHA-256 do conteúdo, horário, IP e o status de 2FA da sessão (sem 2FA nesta sessão).</Alert>
          )}
        </div>
      )}
      <Dialog
        open={descartar}
        onOpenChange={(o) => busy !== 'discard' && setDescartar(o)}
        title="Descartar o rascunho?"
        description="O texto, os códigos e os procedimentos deste rascunho se perdem. Não dá para desfazer."
        size="sm"
        returnFocusFallback={() => document.getElementById('soap-subjective')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDescartar(false)} disabled={busy === 'discard'}>
              Voltar
            </Button>
            <Button variant="danger" onClick={() => void onDescartar()} loading={busy === 'discard'}>
              <Trash2 className="h-4 w-4" aria-hidden /> Descartar
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">Para guardar o que escreveu, volte e {academico ? 'envie ao preceptor' : 'assine'}.</p>
      </Dialog>
      {comOPreceptor.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="soap-com-preceptor">
          <h3 id="soap-com-preceptor" className="text-sm font-semibold text-slate-700">
            Registros do acadêmico com o preceptor
          </h3>
          {comOPreceptor.map((r) => {
            const n = encounter.notes.find((x) => x.id === r.id);
            const confere = session.can('prontuario.validar') && painel?.responsavel?.id === usuarioId;
            return (
              <article key={r.id} className="rounded-lg border border-violet-200 p-3 text-sm">
                <p className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-700">
                  <Badge tone={TOM_DO_REGISTRO[r.situacao]}>{SITUACOES_REGISTRO[r.situacao]}</Badge>
                  {r.academico?.nome ?? r.autor.nome}
                  {r.enviadoEm ? ` · enviado em ${fmtDateTimeTz(r.enviadoEm, fuso)}` : ''}
                </p>
                {n && <TextoDoRegistro n={n} />}
                <ProcedimentosLidos r={r} />
                {confere && r.situacao === 'AGUARDANDO_PRECEPTOR' && (
                  <Link href={`/atendimentos/validacao?registro=${encodeURIComponent(r.id)}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-brand-700 underline underline-offset-2">
                    Conferir e validar
                  </Link>
                )}
              </article>
            );
          })}
        </section>
      )}
      {signed.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="soap-assinados">
          <h3 id="soap-assinados" className="text-sm font-semibold text-slate-700">
            Registros assinados neste atendimento
          </h3>
          {academico ? <AssinadosSemCertificado notas={signed} painel={painel} fuso={fuso} /> : <AssinadosComCertificado notas={signed} painel={painel} fuso={fuso} usuarioId={usuarioId} />}
        </section>
      )}
    </div>
  );
}
