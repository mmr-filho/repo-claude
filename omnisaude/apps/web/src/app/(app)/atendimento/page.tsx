'use client';

import { podeInformarCidPrincipal, type PainelAtendimento } from '@omnisaude/shared';
import { ArrowLeft, DoorClosed, FileText, GraduationCap, History, LogOut, PlayCircle, Printer } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useTelaLarga } from '@/components/agenda/hooks';
import { CabecalhoDoAtendimento, MenuMais, type ItemDoMenuMais } from '@/components/atendimento/cabecalho';
import { AssumirComoAcademicoDialog, CancelarAtendimentoDialog, EvasaoDialog, TrocarPreceptorDialog } from '@/components/atendimento/dialogos';
import { DocumentosDialog } from '@/components/atendimento/documentos';
import { ABAS_DO_ATENDIMENTO, abasDoAtendimento, atalhoDoAtendimento, desfechosDoEncerramento, motivoDoCancelamento, type AbaDoAtendimento, type SessaoDoAtendimento } from '@/components/atendimento/regras';
import { CertificateDialog } from '@/components/clinical/certificate-dialog';
import { CloseEncounterDialog } from '@/components/clinical/close-dialog';
import { ExamsPanel } from '@/components/clinical/exams-panel';
import { emptyItem, PrescriptionEditor } from '@/components/clinical/prescription-editor';
import { SoapEditor } from '@/components/clinical/soap-editor';
import type { EncounterDetail, ItemDraft, Triage, VoiceCommand } from '@/components/clinical/types';
import { VoiceCommandButton } from '@/components/clinical/voice-command';
import { useDataHora } from '@/components/consolidacao/fuso';
import { EncaminhamentosDoAtendimento } from '@/components/encaminhamentos/do-atendimento';
import { cidParaEncaminhar, resumoParaEncaminhar } from '@/components/encaminhamentos/regras';
import { Timeline } from '@/components/patients/timeline';
import type { TimelineEvent } from '@/components/patients/types';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';

/** A linha da triagem: a queixa e os sinais vitais que vieram. */
function linhaDaTriagem(t: Triage): string {
  return [
    t.complaint,
    t.systolic ? `PA ${t.systolic}x${t.diastolic ?? '?'}` : null,
    t.heartRate ? `FC ${t.heartRate}` : null,
    t.spo2 ? `SpO₂ ${t.spo2}%` : null,
    t.temperature ? `T ${String(t.temperature)}°C` : null,
    t.glucose ? `glicemia ${t.glucose}` : null,
    t.painScore !== null ? `dor ${t.painScore}/10` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

type Dialogo = null | 'cancelar' | 'desfazer' | 'preceptor' | 'academico' | 'evasao' | 'encerrar' | 'documentos' | 'atestado';

function Workspace({ id }: { id: string }) {
  const session = useSession();
  const router = useRouter();
  const toast = useToast();
  const { dataHora } = useDataHora();
  const me = session.me;
  const usuarioId = me?.user.id ?? '';
  const academico = me?.context.role === 'ACADEMICO';
  const sessao: SessaoDoAtendimento | null = me ? { usuarioId, papel: me.context.role, permissoes: me.permissions, cbo: me.context.cbo ?? '', unidadeTipo: me.context.unitType ?? '' } : null;

  const painel = useApi<PainelAtendimento>(`/atendimento/encounters/${encodeURIComponent(id)}`);
  const p = painel.data;
  // O conteúdo clínico: o profissional, já; o acadêmico, só no atendimento que conduz (o aguardando ele vê só o cabeçalho).
  const conduz = !academico || (!!p && p.academico?.id === usuarioId);
  const enc = useApi<EncounterDetail>(me && conduz ? `/clinical/encounters/${encodeURIComponent(id)}` : null);
  const e = enc.data;
  const podeHistorico = !academico && session.can('prontuario.ler');
  const timeline = useApi<{ events: TimelineEvent[] }>(p && podeHistorico ? `/patients/${p.paciente.id}/timeline` : null);

  const abas = sessao ? abasDoAtendimento(sessao) : (['evolucao'] as AbaDoAtendimento[]);
  const [tab, setTab] = useState<AbaDoAtendimento>('evolucao');
  const larga = useTelaLarga(1280);
  const [historico, setHistorico] = useState<boolean | null>(null);
  const mostrarHistorico = podeHistorico && (historico ?? larga);
  const [items, setItems] = useState<ItemDraft[]>(() => [emptyItem()]);
  const [dialogo, setDialogo] = useState<Dialogo>(null);
  const [atestadoMontado, setAtestadoMontado] = useState(false);
  const [diasDoAtestado, setDiasDoAtestado] = useState<number | undefined>();
  const [examPrefill, setExamPrefill] = useState<string[] | undefined>();
  const [assumindo, setAssumindo] = useState(false);
  const acaoPrincipal = useRef<(() => void) | null>(null);
  const botaoMais = useRef<HTMLButtonElement>(null);
  const areaDasAbas = useRef<HTMLDivElement>(null);
  const estado = useRef({ abas, tab });
  estado.current = { abas, tab };

  const recarregar = () => {
    void painel.reload();
    void enc.reload();
    void timeline.reload();
  };

  // Ao voltar à aba do navegador, a situação pode ter mudado (o preceptor devolveu, outro encerrou).
  const recarregarRef = useRef(recarregar);
  recarregarRef.current = recarregar;
  useEffect(() => {
    const onVisivel = () => document.visibilityState === 'visible' && void recarregarRef.current();
    document.addEventListener('visibilitychange', onVisivel);
    return () => document.removeEventListener('visibilitychange', onVisivel);
  }, []);

  // Atalhos: Ctrl+Enter assina (o acadêmico envia ao preceptor) na Evolução; Alt+1 a Alt+4 trocam de aba.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented) return;
      const a = atalhoDoAtendimento(ev, { dialogoAberto: !!document.querySelector('[role="dialog"], [role="alertdialog"]') });
      if (!a) return;
      if (a.tipo === 'ABA') {
        const alvo = estado.current.abas[a.indice];
        if (!alvo) return;
        ev.preventDefault();
        setTab(alvo);
        setTimeout(() => areaDasAbas.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus(), 0);
        return;
      }
      if (estado.current.tab === 'evolucao' && acaoPrincipal.current) {
        ev.preventDefault();
        acaoPrincipal.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (painel.error && !p)
    return (
      <Alert tone="error">
        {painel.error}{' '}
        <Button variant="link" size="sm" onClick={() => void painel.reload()}>
          Tentar de novo
        </Button>
      </Alert>
    );
  if (!p || !sessao) return <Spinner label="Carregando o atendimento…" />;

  const acoes = p.acoes;
  const fechado = p.situacao === 'ENCERRADO' || p.situacao === 'CANCELADO' || p.situacao === 'EVADIU';
  const triage = e?.triages[0];
  const sexo = p.paciente.sexo === 'F' || p.paciente.sexo === 'M' ? p.paciente.sexo : undefined;
  // O CID sugerido é o do registro que dá o motivo (cidParaEncaminhar: o último SOAP ou evolução assinado, ou o rascunho
  // de quem está na tela), nunca o de um SOAP substituído, de outro autor em rascunho ou do acadêmico não validado; ao
  // encerrar e no atestado, o CID principal já gravado (o da internação) vem antes.
  const cidDoRegistro = cidParaEncaminhar(e?.notes, usuarioId);
  const cidDoEncerramento = e?.mainCid ?? cidDoRegistro;
  const voltar = session.can('prontuario.evoluir', 'prontuario.ler', 'prontuario.validar') ? '/atendimentos' : '/inicio';
  const podeImprimir = !academico && session.can('prontuario.ler', 'prontuario.evoluir', 'fila.emitir');
  const motivoCancelar = motivoDoCancelamento(p, usuarioId);
  const itensMais: ItemDoMenuMais[] = [];
  if (acoes.cancelar || acoes.motivos.cancelar) itensMais.push({ chave: 'cancelar', rotulo: 'Cancelar atendimento', motivo: acoes.cancelar ? null : motivoCancelar, onSelect: () => setDialogo('cancelar') });
  if (p.agendamento && (acoes.desfazerChegada || acoes.motivos.cancelar))
    itensMais.push({ chave: 'desfazer', rotulo: 'Desfazer chegada', motivo: acoes.desfazerChegada ? null : motivoCancelar, onSelect: () => setDialogo('desfazer') });
  if (acoes.trocarPreceptor) itensMais.push({ chave: 'preceptor', rotulo: 'Trocar preceptor', onSelect: () => setDialogo('preceptor') });
  const motivoEncerrar = !acoes.encerrar ? (acoes.motivos.encerrar ?? null) : null;
  const voltarAoMais = () => botaoMais.current;

  async function assumir() {
    setAssumindo(true);
    try {
      await api.post(`/clinical/encounters/${encodeURIComponent(id)}/start`);
      toast.success('Atendimento assumido');
      setTab('evolucao');
      recarregar();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAssumindo(false);
    }
  }

  function onCommand(c: VoiceCommand) {
    switch (c.intent) {
      case 'PRESCREVER': {
        if (!acoes.prescrever) return void toast.info('A prescrição não está disponível neste atendimento.');
        const a = c.args;
        const freq = a.intervalHours ?? (a.timesPerDay ? Math.round(24 / a.timesPerDay) : undefined);
        const draft = emptyItem({
          description: `${a.drug}${a.dose ? ` ${a.dose} ${a.unit ?? ''}` : ''}`.trim(),
          activeIngredient: a.drug,
          dose: a.dose ? String(a.dose) : '',
          doseUnit: a.unit ?? 'mg',
          route: a.route ?? 'ORAL',
          frequencyHours: freq ? String(freq) : '',
          durationDays: a.durationDays ? String(a.durationDays) : '',
        });
        setItems((s) => [...s.filter((i) => i.description.trim()), draft]);
        setTab('prescricao');
        toast.info(`Item adicionado à prescrição: ${draft.description}`);
        break;
      }
      case 'EMITIR_ATESTADO':
        if (!acoes.atestado) return void toast.info('O atestado não está disponível para você neste atendimento.');
        setDiasDoAtestado(c.args.days);
        setAtestadoMontado(true);
        setDialogo('atestado');
        break;
      case 'SOLICITAR_EXAME':
        if (!acoes.solicitarExame) return void toast.info('O pedido de exames não está disponível neste atendimento.');
        setExamPrefill(c.args.exams);
        setTab('exames');
        break;
      case 'CHAMAR_PROXIMO':
        router.push('/atendimentos');
        break;
      case 'ENCERRAR_ATENDIMENTO':
        if (!acoes.encerrar) return void toast.info(acoes.motivos.encerrar ?? 'O encerramento não está disponível.');
        setDialogo('encerrar');
        break;
      case 'ABRIR_PRONTUARIO':
        router.push(`/paciente?id=${p!.paciente.id}`);
        break;
      default:
        toast.info(`Comando “${c.raw}” não se aplica a esta tela.`);
    }
  }

  const rotuloDaAba = (a: AbaDoAtendimento) => {
    const base = ABAS_DO_ATENDIMENTO.find((x) => x.valor === a)!.rotulo;
    if (a === 'prescricao' && e?.prescriptions.length) return `${base} (${e.prescriptions.length})`;
    if (a === 'exames' && e?.examRequests.length) return `${base} (${e.examRequests.length})`;
    if (a === 'encaminhamentos' && p.encaminhamentosAtivos) return `${base} (${p.encaminhamentosAtivos})`;
    return base;
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-start gap-4">
          <Link href={voltar} aria-label="Voltar para Atendimentos" className="rounded-lg focus-visible:outline-2 focus-visible:outline-brand-600">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100">
              <ArrowLeft className="h-5 w-5" aria-hidden />
            </span>
          </Link>
          <CabecalhoDoAtendimento
            painel={p}
            dataHora={dataHora}
            classificacao={triage?.riskColor ?? null}
            alergias={e?.patient.allergies}
            condicoes={e?.patient.conditions}
            triagem={triage ? linhaDaTriagem(triage) : null}
            semDocumentos={academico}
          />
          <div className="flex w-full flex-col gap-2 md:w-auto md:items-end">
            <div className="flex flex-wrap gap-2 md:justify-end">
              {acoes.assumir && (
                <Button onClick={assumir} loading={assumindo}>
                  <PlayCircle className="h-4 w-4" aria-hidden /> Assumir
                </Button>
              )}
              {acoes.assumirComoAcademico && !conduz && (
                <Button onClick={() => setDialogo('academico')}>
                  <GraduationCap className="h-4 w-4" aria-hidden /> Assumir como acadêmico
                </Button>
              )}
              {acoes.atestado && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setDiasDoAtestado(undefined);
                    setAtestadoMontado(true);
                    setDialogo('atestado');
                  }}
                >
                  <FileText className="h-4 w-4" aria-hidden /> Atestado
                </Button>
              )}
              {podeImprimir && (
                <Button variant="secondary" onClick={() => setDialogo('documentos')}>
                  <Printer className="h-4 w-4" aria-hidden /> Imprimir
                </Button>
              )}
              {(acoes.encerrar || motivoEncerrar) && (
                <Button variant="secondary" onClick={() => setDialogo('encerrar')} disabled={!acoes.encerrar} aria-describedby={motivoEncerrar ? 'at-motivo-encerrar' : undefined}>
                  <DoorClosed className="h-4 w-4" aria-hidden /> Encerrar
                </Button>
              )}
              {acoes.evasao && (
                <Button variant="secondary" onClick={() => setDialogo('evasao')}>
                  <LogOut className="h-4 w-4" aria-hidden /> Evasão
                </Button>
              )}
              <MenuMais ref={botaoMais} itens={itensMais} />
              {podeHistorico && (
                <Button variant="ghost" onClick={() => setHistorico(!mostrarHistorico)} aria-pressed={mostrarHistorico}>
                  <History className="h-4 w-4" aria-hidden /> Histórico
                </Button>
              )}
            </div>
            {motivoEncerrar && (
              <p id="at-motivo-encerrar" className="max-w-md text-xs text-slate-700 md:text-right">
                Para encerrar: {motivoEncerrar}
              </p>
            )}
          </div>
        </div>
        {!academico && !fechado && conduz && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            <VoiceCommandButton onCommand={onCommand} />
          </div>
        )}
      </Card>

      {!conduz ? (
        <Card>
          <CardBody>
            {acoes.assumirComoAcademico ? (
              <p className="text-sm text-slate-800">Este atendimento aguarda. Assuma como acadêmico, escolhendo o preceptor, para ver o conteúdo clínico e registrar.</p>
            ) : (
              <p className="text-sm text-slate-800">{p.academico ? `${p.academico.nome} conduz este atendimento.` : 'Este atendimento não está disponível para você.'}</p>
            )}
          </CardBody>
        </Card>
      ) : enc.error && !e ? (
        <Alert tone="error">
          {enc.error}{' '}
          <Button variant="link" size="sm" onClick={() => void enc.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !e ? (
        <Spinner label="Carregando o prontuário…" />
      ) : (
        <div className={cn('grid grid-cols-1 gap-4', mostrarHistorico && 'xl:grid-cols-[22rem_minmax(0,1fr)]')}>
          {mostrarHistorico && (
            <Card className="max-h-[75vh] overflow-y-auto">
              <CardBody>
                <h2 className="mb-3 text-sm font-semibold text-slate-700">Linha do tempo da rede</h2>
                {timeline.loading && !timeline.data ? <Spinner /> : <Timeline events={timeline.data?.events ?? []} compact />}
              </CardBody>
            </Card>
          )}
          <Card>
            <CardBody>
              <div ref={areaDasAbas}>
                <Tabs value={tab} onValueChange={(v) => setTab(v as AbaDoAtendimento)} aria-label="Seções do atendimento (Alt+1 a Alt+4)" tabs={abas.map((a) => ({ value: a, label: rotuloDaAba(a) }))}>
                  {/* A Evolução fica montada ao trocar de aba: o texto que se escreve não se perde. */}
                  <TabPanel value="evolucao" forceMount className="data-[state=inactive]:hidden">
                    <SoapEditor encounter={e} painel={p} onChanged={recarregar} acaoPrincipal={acaoPrincipal} />
                  </TabPanel>
                  {abas.includes('prescricao') && (
                    <TabPanel value="prescricao">
                      <PrescriptionEditor encounter={e} items={items} setItems={setItems} onChanged={recarregar} podePrescrever={acoes.prescrever} podeImprimir={podeImprimir} />
                    </TabPanel>
                  )}
                  {abas.includes('exames') && (
                    <TabPanel value="exames">
                      <ExamsPanel encounter={e} onChanged={recarregar} prefill={examPrefill} podeSolicitar={acoes.solicitarExame} podeImprimir={podeImprimir} />
                    </TabPanel>
                  )}
                  {abas.includes('encaminhamentos') && (
                    <TabPanel value="encaminhamentos">
                      <EncaminhamentosDoAtendimento encounter={e} cid={cidDoRegistro ?? e.mainCid ?? null} resumo={resumoParaEncaminhar(e.notes, usuarioId)} podeEncaminhar={acoes.encaminhar} onChanged={recarregar} />
                    </TabPanel>
                  )}
                </Tabs>
              </div>
            </CardBody>
          </Card>
        </div>
      )}

      <CloseEncounterDialog
        encounterId={p.id}
        open={dialogo === 'encerrar'}
        onOpenChange={(o) => setDialogo(o ? 'encerrar' : null)}
        defaultCid={cidDoEncerramento ?? undefined}
        desfechos={desfechosDoEncerramento(sessao, acoes.evasao)}
        sexo={sexo}
        academico={academico}
        cidPrincipal={podeInformarCidPrincipal(sessao)}
        onClosed={(notificacoes) => {
          recarregar();
          // Óbito ou CID principal notificável: leva à ficha para completar a notificação compulsória.
          if (notificacoes.length) {
            toast.info(`Notificação compulsória aberta: ${notificacoes.map((n) => n.agravo).join(', ')}.`);
            router.push(`/vigilancia/notificacao?id=${notificacoes[0]!.id}`);
          } else router.push('/atendimentos');
        }}
      />
      {atestadoMontado && (
        <CertificateDialog
          encounterId={p.id}
          encounterCode={p.codigo}
          open={dialogo === 'atestado'}
          onOpenChange={(o) => setDialogo(o ? 'atestado' : null)}
          defaultDays={diasDoAtestado}
          defaultCid={cidDoEncerramento ?? undefined}
          sexo={sexo}
          onIssued={recarregar}
        />
      )}
      {dialogo === 'documentos' && <DocumentosDialog atendimentoId={p.id} codigo={p.codigo} onFechar={() => setDialogo(null)} />}
      {(dialogo === 'cancelar' || dialogo === 'desfazer') && (
        <CancelarAtendimentoDialog
          painel={p}
          modo={dialogo === 'desfazer' ? 'desfazer' : 'cancelar'}
          usuarioId={usuarioId}
          examesPendentes={e?.examRequests.filter((x) => x.status === 'SOLICITADO').length ?? 0}
          temClassificacao={(e?.triages.length ?? 0) > 0 || p.situacao === 'TRIADO'}
          onFechar={() => setDialogo(null)}
          onFeito={() => recarregar()}
          voltarFoco={voltarAoMais}
        />
      )}
      {dialogo === 'preceptor' && (
        <TrocarPreceptorDialog
          painel={p}
          onFechar={() => setDialogo(null)}
          onFeito={(novo) => {
            painel.setData(novo);
            recarregar();
          }}
          voltarFoco={voltarAoMais}
        />
      )}
      {dialogo === 'academico' && (
        <AssumirComoAcademicoDialog
          painel={p}
          onFechar={() => setDialogo(null)}
          onFeito={(novo) => {
            painel.setData(novo);
            setTab('evolucao');
            recarregar();
          }}
        />
      )}
      {dialogo === 'evasao' && (
        <EvasaoDialog
          painel={p}
          onFechar={() => setDialogo(null)}
          onFeito={() => {
            recarregar();
            router.push('/atendimentos');
          }}
        />
      )}
    </div>
  );
}

function Atendimento() {
  const id = useSearchParams().get('id');
  if (!id) return <Alert tone="error">Atendimento não informado.</Alert>;
  // Um atendimento por vez: ao ir para outro, a tela começa do zero (sem o rascunho nem os dados do anterior).
  return <Workspace key={id} id={id} />;
}

export default function EncounterPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Atendimento />
    </Suspense>
  );
}
