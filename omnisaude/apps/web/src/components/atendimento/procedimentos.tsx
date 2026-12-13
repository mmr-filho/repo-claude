'use client';

import { LIMITES_PROCEDIMENTOS, type CriticaDoProcedimento, type ItemSigtap, type RespostaCritica, type RespostaSigtap, type TipoAtendimento } from '@omnisaude/shared';
import { AlertTriangle, Ban, Info, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/misc';
import { api, errorMessage } from '@/lib/api';
import { ComboBusca, useBuscaDaApi } from './busca';
import { CidBusca } from './cid-busca';
import {
  anuncioDaBuscaDeCodigo,
  caminhoDaBuscaSigtap,
  criticaPorCodigo,
  errosDosProcedimentos,
  formatarSigtap,
  itemDaSigtap,
  linhaDaConsultaAutomatica,
  paraCritica,
  resumoDaCritica,
  rotuloDoInstrumento,
  separarCritica,
  textoDaCritica,
  type ItemProcedimento,
} from './regras';

/** A crítica pré-glosa enquanto digita: pedida 400 ms depois da última mudança, só com os itens que a API aceita. */
export function useCritica(atendimentoId: string, itens: readonly ItemProcedimento[], cid: string | null, ligada = true) {
  const pedido = paraCritica(itens);
  const chave = JSON.stringify([pedido, cid]);
  const [estado, setEstado] = useState<{ chave: string; mapa: Map<string, CriticaDoProcedimento[]>; bloqueado: boolean; erro: string | null }>({ chave: '', mapa: new Map(), bloqueado: false, erro: null });
  useEffect(() => {
    if (!ligada || pedido.length === 0) {
      setEstado({ chave, mapa: new Map(), bloqueado: false, erro: null });
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await api.post<RespostaCritica>('/atendimento/procedimentos/critica', { atendimentoId, procedimentos: pedido, ...(cid ? { cid } : {}) }, { signal: ctrl.signal });
        setEstado({ chave, mapa: criticaPorCodigo(r.itens), bloqueado: r.bloqueado, erro: null });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') setEstado((s) => ({ ...s, chave, erro: errorMessage(err) }));
      }
    }, 400);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, atendimentoId, ligada]);
  return { ...estado, atual: estado.chave === chave };
}

function LinhaDaCritica({ c }: { c: CriticaDoProcedimento }) {
  return (
    <li className={c.bloqueia ? 'flex items-start gap-1.5 text-red-800' : 'flex items-start gap-1.5 text-amber-900'}>
      {c.bloqueia ? <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />}
      <span>
        <span className="sr-only">{c.bloqueia ? 'Bloqueio: ' : 'Aviso: '}</span>
        {textoDaCritica(c)}
      </span>
    </li>
  );
}

function OpcaoDaSigtap({ item }: { item: ItemSigtap }) {
  return (
    <span className="flex flex-col">
      <span>
        <span className="font-mono font-semibold text-slate-900">{formatarSigtap(item.codigo)}</span> <span className="text-slate-800">{item.nome}</span>
      </span>
      <span className="flex flex-wrap gap-1 text-xs text-slate-700">
        <span>{rotuloDoInstrumento(item.instrumento)}</span>
        {item.compativelComCbo === false && <span className="font-medium text-amber-900">· CBO incompatível</span>}
        {item.exigeCid && <span>· exige CID</span>}
      </span>
    </span>
  );
}

/**
 * Os procedimentos realizados no registro (fora da UBS): a busca da SIGTAP por nome ou código (o resultado mostra o
 * código, o nome, BPA-I ou BPA-C e "CBO incompatível"), a quantidade e o CID do item, e a crítica pré-glosa abaixo de
 * cada um (o aviso em âmbar; o bloqueio em vermelho, que impede assinar). Quem grava é o registro (o rascunho, a
 * validação): aqui só o formulário e a crítica, que sobe em `onCritica`.
 */
export function Procedimentos({
  idBase,
  atendimentoId,
  itens,
  onItens,
  cidPrincipal,
  sexo,
  cbo,
  tipo,
  unidadeTipo,
  academico,
  desabilitado,
  mostrarErros,
  errosDoServidor,
  onCritica,
}: {
  idBase: string;
  atendimentoId: string;
  itens: ItemProcedimento[];
  onItens: (itens: ItemProcedimento[]) => void;
  /** O CID principal do registro (vale para o item sem CID). */
  cidPrincipal: string | null;
  sexo?: 'M' | 'F';
  /** O CBO de quem assina (a consulta que entra sozinha). */
  cbo: string;
  tipo: TipoAtendimento;
  unidadeTipo: string;
  /** Quem registra é o acadêmico: a consulta entra na validação do preceptor, não na assinatura. */
  academico?: boolean;
  desabilitado?: boolean;
  /** Os erros de todos os campos (depois de tentar salvar), não só dos tocados. */
  mostrarErros?: boolean;
  errosDoServidor?: Record<string, string>;
  /** A crítica de agora: há bloqueio? */
  onCritica?: (c: { bloqueado: boolean; atual: boolean }) => void;
}) {
  const [texto, setTexto] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const caminho = caminhoDaBuscaSigtap(texto);
  const busca = useBuscaDaApi<RespostaSigtap>(caminho);
  const valida = !!caminho && busca.de === caminho && !busca.carregando;
  const opcoes = valida ? (busca.resposta?.itens ?? []) : [];
  const tabela = valida && busca.resposta ? busca.resposta.tabelaCarregada : null;
  const critica = useCritica(atendimentoId, itens, cidPrincipal, !desabilitado);
  const locais = errosDosProcedimentos(itens);
  const erroDe = (campo: string) => errosDoServidor?.[campo] ?? (mostrarErros || tocados.has(campo) ? locais[campo] : undefined);
  const cheio = itens.length >= LIMITES_PROCEDIMENTOS.itensMax;
  const consulta = linhaDaConsultaAutomatica(cbo, tipo, unidadeTipo, academico);

  useEffect(() => {
    onCritica?.({ bloqueado: critica.bloqueado, atual: critica.atual });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [critica.bloqueado, critica.atual]);

  const mudar = (chave: string, patch: Partial<ItemProcedimento>) => onItens(itens.map((i) => (i.chave === chave ? { ...i, ...patch } : i)));

  function escolher(s: ItemSigtap) {
    setTexto('');
    const existente = itens.find((i) => i.codigo === s.codigo);
    if (existente) {
      setAviso(`${formatarSigtap(s.codigo)} já está na lista: some a quantidade nele.`);
      setTimeout(() => document.getElementById(`${idBase}-qtd-${existente.chave}`)?.focus(), 0);
      return;
    }
    setAviso(null);
    const novo = itemDaSigtap(s);
    onItens([...itens, novo]);
    setTimeout(() => document.getElementById(`${idBase}-qtd-${novo.chave}`)?.focus(), 0);
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${idBase}-titulo`}>
      <h3 id={`${idBase}-titulo`} className="text-sm font-semibold text-slate-800">
        Procedimentos realizados
      </h3>
      {consulta && (
        <p className="flex items-start gap-1.5 text-sm text-slate-700">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" aria-hidden /> {consulta}.
        </p>
      )}
      {tabela === false && <Alert tone="warn">A tabela SIGTAP não foi carregada nesta instituição: os procedimentos não podem ser escolhidos agora. Peça ao faturamento a carga da competência.</Alert>}
      {itens.length > 0 && (
        <ul className="flex flex-col gap-3">
          {itens.map((i, n) => {
            const c = critica.mapa.get(i.codigo) ?? [];
            const { bloqueios, avisos } = separarCritica(c);
            return (
              <li key={i.chave} className={bloqueios.length ? 'rounded-lg border border-red-300 bg-red-50/40 p-3' : 'rounded-lg border border-slate-200 p-3'}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 text-sm">
                    <span className="font-mono font-semibold text-slate-900">{formatarSigtap(i.codigo)}</span> <span className="text-slate-900">{i.nome ?? 'Procedimento'}</span>
                    <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
                      <Badge tone="slate">{rotuloDoInstrumento(i.instrumento)}</Badge>
                      {i.compativelComCbo === false && <Badge tone="amber">CBO incompatível</Badge>}
                      {i.exigeCid && <Badge tone="slate">Exige CID</Badge>}
                    </span>
                  </p>
                  {!desabilitado && (
                    <Button variant="ghost" size="sm" onClick={() => onItens(itens.filter((x) => x.chave !== i.chave))} aria-label={`Remover ${formatarSigtap(i.codigo)} ${i.nome ?? ''}`.trim()}>
                      <Trash2 className="h-4 w-4" aria-hidden /> Remover
                    </Button>
                  )}
                </div>
                <div className="mt-2 grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <Field label="Quantidade" htmlFor={`${idBase}-qtd-${i.chave}`} required error={erroDe(`procedimentos.${n}.quantidade`) ?? erroDe(`procedimentos.${n}.codigo`)}>
                    <Input
                      id={`${idBase}-qtd-${i.chave}`}
                      inputMode="numeric"
                      maxLength={3}
                      value={i.quantidade}
                      disabled={desabilitado}
                      onChange={(e) => mudar(i.chave, { quantidade: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                      onBlur={() => setTocados((s) => new Set(s).add(`procedimentos.${n}.quantidade`))}
                    />
                  </Field>
                  <CidBusca
                    id={`${idBase}-cid-${i.chave}`}
                    rotulo={i.exigeCid ? 'CID do procedimento' : 'CID do procedimento (opcional)'}
                    value={i.cid}
                    onChange={(cid) => mudar(i.chave, { cid })}
                    sexo={sexo}
                    disabled={desabilitado}
                    erro={erroDe(`procedimentos.${n}.cid`) ?? null}
                  />
                </div>
                {(bloqueios.length > 0 || avisos.length > 0) && (
                  <ul className="mt-2 flex flex-col gap-1 text-xs font-medium" aria-label={`Crítica de ${formatarSigtap(i.codigo)}`}>
                    {[...bloqueios, ...avisos].map((x, k) => (
                      <LinhaDaCritica key={`${x.regra}-${k}`} c={x} />
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {erroDe('procedimentos') && <p className="text-xs font-medium text-red-700">{erroDe('procedimentos')}</p>}
      {critica.erro && <p className="text-xs text-slate-700">Não foi possível conferir a crítica agora: {critica.erro}</p>}
      <p className="sr-only" aria-live="polite">
        {itens.length && critica.atual && !critica.erro ? resumoDaCritica(critica.mapa) : ''}
      </p>
      {!desabilitado && (
        <Field
          label="Adicionar procedimento (SIGTAP)"
          htmlFor={`${idBase}-sigtap`}
          hint={cheio ? `Até ${LIMITES_PROCEDIMENTOS.itensMax} procedimentos por registro` : (aviso ?? 'O nome (sem acento) ou o código do procedimento')}
        >
          <ComboBusca
            id={`${idBase}-sigtap`}
            texto={texto}
            onTexto={(t) => {
              setTexto(t);
              setAviso(null);
            }}
            disabled={cheio}
            opcoes={opcoes.map((s) => ({ chave: s.codigo, conteudo: <OpcaoDaSigtap item={s} /> }))}
            valida={valida}
            carregando={busca.carregando}
            anuncio={anuncioDaBuscaDeCodigo({ qual: 'SIGTAP', texto, pode: !!caminho, carregando: busca.carregando, erro: busca.erro, total: opcoes.length, tabelaCarregada: tabela })}
            instrucoes="Digite o nome do procedimento, sem acento, ou o código. Use as setas para escolher e Enter para adicionar."
            vazio={tabela === false ? null : 'Nenhum procedimento encontrado.'}
            rotuloDaLista="Procedimentos da SIGTAP"
            onEscolher={(k) => {
              const s = opcoes[k];
              if (s) escolher(s);
            }}
          />
        </Field>
      )}
    </section>
  );
}
