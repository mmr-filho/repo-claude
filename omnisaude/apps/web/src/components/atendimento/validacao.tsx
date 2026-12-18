'use client';

import { SOAP_LABELS, validarComentarioDevolucao, type ItemFilaPreceptoria, type RegistroResumo, type SoapNote } from '@omnisaude/shared';
import { FileSignature, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ATALHO_SALVAR, errosDoPedido } from '@/components/agenda/agenda-regras';
import { useFolgaDoRodape } from '@/components/agenda/hooks';
import { CodesInput } from '@/components/clinical/codes-input';
import { parseStoredCode, type ClinicalNote, type CodeRef, type EncounterDetail } from '@/components/clinical/types';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, RequiredLegend, Textarea } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { api, ApiError } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { focar, useFormulario } from './dialogos';
import { Procedimentos } from './procedimentos';
import { corpoDaValidacao, errosDosProcedimentos, faltaParaAssinar, informados, itensDoRegistro, mostrarProcedimentos, rotuloDoAgendamento, type ItemProcedimento, type TextoDoRegistro } from './regras';

const CAMPOS: (keyof SoapNote)[] = ['subjective', 'objective', 'assessment', 'plan'];

/** O texto do registro como o acadêmico enviou (o ponto de partida da conferência e do que mudou). */
const textoDaNota = (n: ClinicalNote): TextoDoRegistro => ({ subjective: n.subjective ?? '', objective: n.objective ?? '', assessment: n.assessment ?? '', plan: n.plan ?? '', codes: n.codes.map(parseStoredCode) });

/** O registro saiu da fila: validado, devolvido ou conferido por outro no meio (409 REGISTRO_NAO_ENVIADO). */
export type SaidaDaFila = { registroId: string; como: 'VALIDADO' | 'DEVOLVIDO' | 'JA_CONFERIDO'; mensagem: string };

/** O registro já conferido por outro preceptor (ou devolvido) no meio da conferência. */
export const jaConferido = (err: unknown) => err instanceof ApiError && err.code === 'REGISTRO_NAO_ENVIADO';

function DevolverDialog({ registroId, academico, onFechar, onFeito, onJaConferido }: { registroId: string; academico: string; onFechar: () => void; onFeito: (r: RegistroResumo) => void; onJaConferido: () => void }) {
  const form = useFormulario<{ comentario: string }>({ comentario: '' });
  const local = Object.fromEntries(validarComentarioDevolucao(form.f.comentario).map((e) => [e.campo, e.mensagem])) as Record<string, string>;
  const erros = form.visiveis(local);
  async function salvar() {
    form.setEnviado(true);
    if (local.comentario) return focar('dev-comentario');
    form.setSalvando(true);
    try {
      onFeito(await api.post<RegistroResumo>(`/atendimento/notes/${encodeURIComponent(registroId)}/devolver`, { comentario: form.f.comentario.trim() }));
    } catch (err) {
      if (jaConferido(err)) return onJaConferido();
      form.setServidor(errosDoPedido(err));
    } finally {
      form.setSalvando(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onFechar()}
      title="Devolver ao acadêmico"
      description={`${academico} recebe o registro de volta com o seu comentário, corrige e envia de novo.`}
      onSubmitShortcut={salvar}
      fullScreenOnMobile
      footer={
        <>
          <Button variant="ghost" onClick={onFechar}>
            Voltar
          </Button>
          <Button onClick={salvar} loading={form.salvando} title={`Devolver (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
            <Undo2 className="h-4 w-4" aria-hidden /> Devolver
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <RequiredLegend />
        {form.servidor.geral && <Alert tone="error">{form.servidor.geral}</Alert>}
        <Field label="O que corrigir" htmlFor="dev-comentario" required error={erros.comentario}>
          <Textarea id="dev-comentario" rows={5} maxLength={2000} value={form.f.comentario} onChange={(e) => form.mudar({ comentario: e.target.value })} onBlur={() => form.tocar('comentario')} autoFocus />
        </Field>
      </div>
    </Dialog>
  );
}

/**
 * A conferência de um registro do acadêmico: o texto do SOAP, os códigos e os procedimentos (com a crítica) editáveis;
 * Devolver (com o comentário) e Validar e assinar (só o que mudou vai no corpo). O que outro preceptor conferiu no meio
 * sai da fila com o aviso. `acoes` recebe as ações para os atalhos da fila (D e Ctrl+Enter).
 */
export function ConferenciaDoRegistro({ item, onSaiu, acoes }: { item: ItemFilaPreceptoria; onSaiu: (s: SaidaDaFila) => void; acoes: { current: { validar: () => void; devolver: () => void } | null } }) {
  const session = useSession();
  const me = session.me;
  const enc = useApi<EncounterDetail>(`/clinical/encounters/${encodeURIComponent(item.atendimento.id)}`);
  const nota = enc.data?.notes.find((n) => n.id === item.registro.id) ?? null;
  const original = useRef<TextoDoRegistro | null>(nota ? textoDaNota(nota) : null);
  const [itens, setItens] = useState<ItemProcedimento[]>(() => itensDoRegistro(item.registro.procedimentos));
  // Os procedimentos como o acadêmico enviou: a validação manda só o que o preceptor mudou.
  const [procOriginais] = useState(() => informados(itens));
  const [texto, setTexto] = useState<TextoDoRegistro | null>(() => original.current);
  const [critica, setCritica] = useState({ bloqueado: false, atual: true });
  const [tentou, setTentou] = useState(false);
  const [devolvendo, setDevolvendo] = useState(false);
  const [validando, setValidando] = useState(false);
  const [erros, setErros] = useState<{ campos: Record<string, string>; geral: string | null }>({ campos: {}, geral: null });
  const [anuncio, setAnuncio] = useState('');
  // Os avisos sobem acima da barra do Devolver e do Validar e assinar (não cobrem o botão que deu o erro).
  const rodape = useFolgaDoRodape();
  const unidadeTipo = me?.context.unitType ?? '';
  const comProcedimentos = mostrarProcedimentos(unidadeTipo);
  const sexo = item.paciente.sexo === 'F' || item.paciente.sexo === 'M' ? item.paciente.sexo : undefined;

  // O texto chega com o conteúdo clínico do atendimento (se ainda não tinha vindo).
  useEffect(() => {
    if (!nota || original.current) return;
    const t = textoDaNota(nota);
    original.current = t;
    setTexto(t);
  }, [nota]);

  const erroAvaliacao = tentou && texto && !texto.assessment.trim() ? 'Preencha a avaliação' : undefined;
  const erroCodigos = tentou && texto && texto.codes.length === 0 ? 'Informe ao menos um código (CID-10 ou CIAP-2)' : undefined;

  function saiuPorOutro() {
    setDevolvendo(false);
    onSaiu({ registroId: item.registro.id, como: 'JA_CONFERIDO', mensagem: 'Este registro já foi conferido' });
  }

  async function validar() {
    if (!texto || !original.current || validando) return;
    setTentou(true);
    const falta = faltaParaAssinar(texto);
    if (falta) {
      setAnuncio(falta);
      return focar(!texto.assessment.trim() ? 'val-assessment' : 'val-codigos-codigo');
    }
    if (comProcedimentos) {
      const e = errosDosProcedimentos(itens);
      const primeiro = Object.keys(e)[0];
      if (primeiro) {
        const m = /^procedimentos\.(\d+)\./.exec(primeiro);
        const alvo = m ? itens[Number(m[1])] : null;
        setAnuncio('Corrija os procedimentos marcados.');
        return focar(alvo ? `val-proc-qtd-${alvo.chave}` : 'val-proc-sigtap');
      }
      if (critica.bloqueado) {
        setAnuncio('Há procedimento com bloqueio na crítica: corrija antes de validar.');
        return;
      }
    }
    setValidando(true);
    setErros({ campos: {}, geral: null });
    try {
      const corpo = corpoDaValidacao(original.current, texto, { original: procOriginais, editado: comProcedimentos ? informados(itens) : procOriginais });
      await api.post<RegistroResumo>(`/atendimento/notes/${encodeURIComponent(item.registro.id)}/validar`, corpo as unknown as Record<string, unknown>);
      onSaiu({ registroId: item.registro.id, como: 'VALIDADO', mensagem: `Registro de ${item.academico.nome} validado e assinado.` });
    } catch (err) {
      if (jaConferido(err)) return saiuPorOutro();
      setErros(errosDoPedido(err, { PROCEDIMENTO_BLOQUEADO: 'procedimentos' }));
    } finally {
      setValidando(false);
    }
  }

  // Os atalhos da fila (D e Ctrl+Enter) chamam as ações deste registro.
  useEffect(() => {
    acoes.current = texto ? { validar: () => void validar(), devolver: () => setDevolvendo(true) } : null;
    return () => {
      acoes.current = null;
    };
  });

  const agendamento = rotuloDoAgendamento(item.agendamento);
  return (
    <section className="flex flex-col gap-4" aria-labelledby="val-titulo">
      <header>
        <h2 id="val-titulo" className="text-lg font-semibold text-slate-900">
          {item.paciente.nome}
        </h2>
        <p className="text-sm text-slate-700">
          Atendimento nº {item.atendimento.codigo} · acadêmico {item.academico.nome}
          {agendamento ? ` · ${agendamento}` : ''}
        </p>
      </header>
      <p className="sr-only" aria-live="polite">
        {anuncio}
      </p>
      {enc.error && !enc.data ? (
        <Alert tone="error">
          {enc.error}{' '}
          <Button variant="link" size="sm" onClick={() => void enc.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !texto ? (
        enc.data && !nota ? (
          <Alert tone="warn">O registro não está mais neste atendimento. Atualize a fila.</Alert>
        ) : (
          <Spinner label="Carregando o registro…" />
        )
      ) : (
        <>
          {erros.geral && <Alert tone="error">{erros.geral}</Alert>}
          <div className="grid gap-4 lg:grid-cols-2">
            {CAMPOS.map((c) => (
              <Field key={c} label={`${c[0]!.toUpperCase()} · ${SOAP_LABELS[c]}`} htmlFor={`val-${c}`} error={c === 'assessment' ? (erroAvaliacao ?? erros.campos.assessment) : erros.campos[c]}>
                <Textarea id={`val-${c}`} rows={5} value={texto[c]} onChange={(e) => setTexto((t) => (t ? { ...t, [c]: e.target.value } : t))} />
              </Field>
            ))}
          </div>
          <section aria-labelledby="val-codigos-titulo">
            <h3 id="val-codigos-titulo" className="text-sm font-medium text-slate-700">
              Problemas / diagnósticos (CID-10 ou CIAP-2)
            </h3>
            <div className="mt-1.5">
              <CodesInput id="val-codigos" value={texto.codes as CodeRef[]} onChange={(codes) => setTexto((t) => (t ? { ...t, codes } : t))} sexo={sexo} erro={erroCodigos ?? erros.campos.codes} />
            </div>
          </section>
          {comProcedimentos && (
            <Procedimentos
              idBase="val-proc"
              atendimentoId={item.atendimento.id}
              itens={itens}
              onItens={setItens}
              cidPrincipal={texto.codes.find((c) => c.system === 'CID10')?.code ?? null}
              sexo={sexo}
              cbo={me?.context.cbo ?? ''}
              tipo={item.atendimento.tipo}
              unidadeTipo={unidadeTipo}
              mostrarErros={tentou}
              errosDoServidor={erros.campos}
              onCritica={setCritica}
            />
          )}
          <div ref={rodape} className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-slate-200 bg-white/95 px-3 py-3 shadow-sm">
            <Button variant="secondary" onClick={() => setDevolvendo(true)} title="Devolver ao acadêmico (D)" aria-keyshortcuts="D">
              <Undo2 className="h-4 w-4" aria-hidden /> Devolver
            </Button>
            <Button onClick={() => void validar()} loading={validando} title={`Validar e assinar (${ATALHO_SALVAR.texto})`} aria-keyshortcuts={ATALHO_SALVAR.aria}>
              <FileSignature className="h-4 w-4" aria-hidden /> Validar e assinar
            </Button>
          </div>
        </>
      )}
      {devolvendo && (
        <DevolverDialog
          registroId={item.registro.id}
          academico={item.academico.nome}
          onFechar={() => setDevolvendo(false)}
          onFeito={() => {
            setDevolvendo(false);
            onSaiu({ registroId: item.registro.id, como: 'DEVOLVIDO', mensagem: `Registro devolvido a ${item.academico.nome}.` });
          }}
          onJaConferido={saiuPorOutro}
        />
      )}
    </section>
  );
}
