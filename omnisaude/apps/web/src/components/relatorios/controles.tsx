'use client';

import { correspondeBusca, PERIODOS_RAPIDOS, type ListaOpcoes, type RespostaOpcoes } from '@omnisaude/shared/relatorios';
import { X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { useApi } from '@/lib/hooks';
import { ATALHOS_EM_DESTAQUE, atalhoDoPeriodo, hojeDaInstituicao, hojeDaTela } from './relatorios-regras';

/** Intervalo da conferência do relógio do aparelho (a virada do dia aparece em até um minuto). */
const CONFERIR_O_DIA_MS = 60_000;

/**
 * O hoje da tela (`hojeDaTela`): o do catálogo e, depois da meia-noite, o dia novo, sem recarregar a página. Confere o
 * relógio a cada minuto e quando a aba volta a aparecer (o navegador segura o intervalo da aba escondida).
 */
export function useHojeDaTela(hojeDoCatalogo: string | null | undefined, fuso: string | null | undefined): string {
  const [aparelho, setAparelho] = useState(() => hojeDaInstituicao(fuso));
  const [leitura, setLeitura] = useState<{ hoje: string; aparelho: string } | null>(null);
  // O par (o hoje da API e o do aparelho) é guardado quando o catálogo chega ou muda.
  if (hojeDoCatalogo && leitura?.hoje !== hojeDoCatalogo) setLeitura({ hoje: hojeDoCatalogo, aparelho: hojeDaInstituicao(fuso) });
  useEffect(() => {
    const conferir = () => setAparelho(hojeDaInstituicao(fuso));
    conferir();
    const intervalo = window.setInterval(conferir, CONFERIR_O_DIA_MS);
    document.addEventListener('visibilitychange', conferir);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', conferir);
    };
  }, [fuso]);
  return hojeDaTela(leitura, aparelho);
}

/** Espera a pessoa parar de digitar (a lista não busca a cada tecla). */
export function useAtrasado<T>(valor: T, ms = 350): T {
  const [atrasado, setAtrasado] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setAtrasado(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return atrasado;
}

const botaoAtalho = (ativo: boolean) => cn('min-h-9 rounded-md px-3 text-sm font-medium', ativo ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-700 hover:bg-white/60');

/**
 * Atalhos de período (hoje, esta semana, este mês, mês passado), "Intervalo" e os outros períodos rápidos numa lista,
 * sem arrastar nem digitar data. `ativo`: a chave do atalho, "intervalo" ou a chave do `extra` ("Sem período").
 */
export function AtalhosDePeriodo({
  id,
  rotulo,
  ativo,
  onAtalho,
  onIntervalo,
  extra,
}: {
  id: string;
  rotulo: string;
  ativo: string | null;
  onAtalho: (chave: string) => void;
  onIntervalo: () => void;
  extra?: { chave: string; rotulo: string; onEscolher: () => void };
}) {
  const outros = PERIODOS_RAPIDOS.filter((p) => !(ATALHOS_EM_DESTAQUE as readonly string[]).includes(p.chave));
  const outro = outros.find((p) => p.chave === ativo);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label={rotulo} id={id} tabIndex={-1} className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
        {extra && (
          <button type="button" aria-pressed={ativo === extra.chave} onClick={extra.onEscolher} className={botaoAtalho(ativo === extra.chave)}>
            {extra.rotulo}
          </button>
        )}
        {ATALHOS_EM_DESTAQUE.map((chave) => (
          <button key={chave} type="button" aria-pressed={ativo === chave} onClick={() => onAtalho(chave)} className={botaoAtalho(ativo === chave)}>
            {atalhoDoPeriodo(chave)?.rotulo ?? chave}
          </button>
        ))}
        <button type="button" aria-pressed={ativo === 'intervalo'} onClick={onIntervalo} className={botaoAtalho(ativo === 'intervalo')}>
          Intervalo
        </button>
      </div>
      <label className="sr-only" htmlFor={`${id}-outros`}>
        Outros períodos ({rotulo.toLowerCase()})
      </label>
      <Select id={`${id}-outros`} className="h-9 w-auto min-w-44" value={outro ? outro.chave : ''} onChange={(e) => e.target.value && onAtalho(e.target.value)}>
        <option value="">Outros períodos…</option>
        {outros.map((p) => (
          <option key={p.chave} value={p.chave}>
            {p.rotulo}
          </option>
        ))}
      </Select>
    </div>
  );
}

/**
 * Atalhos de valores de um campo (botões de alternar, como os do período): na lista que abre com um padrão, voltar a
 * ele ou aceitar qualquer valor, sem desmarcar um por um.
 */
export function AtalhosDeValores({ rotulo, itens }: { rotulo: string; itens: readonly { chave: string; rotulo: string; ativo: boolean; onEscolher: () => void }[] }) {
  return (
    <div role="group" aria-label={rotulo} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
      {itens.map((i) => (
        <button key={i.chave} type="button" aria-pressed={i.ativo} onClick={i.onEscolher} className={botaoAtalho(i.ativo)}>
          {i.rotulo}
        </button>
      ))}
    </div>
  );
}

/** Data inicial e final (seletor de data do navegador), com o erro de cada uma. */
export function IntervaloDeDatas({
  id,
  de,
  ate,
  onChange,
  erroDe,
  erroAte,
  obrigatorio,
  rotulos = ['Data inicial', 'Data final'],
}: {
  id: string;
  de: string;
  ate: string;
  onChange: (v: { de: string; ate: string }) => void;
  erroDe?: string;
  erroAte?: string;
  obrigatorio?: boolean;
  rotulos?: [string, string];
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={rotulos[0]} htmlFor={`${id}-de`} error={erroDe} required={obrigatorio}>
        <Input id={`${id}-de`} type="date" value={de} min="1900-01-01" max="2199-12-31" onChange={(e) => onChange({ de: e.target.value, ate })} />
      </Field>
      <Field label={rotulos[1]} htmlFor={`${id}-ate`} error={erroAte} required={obrigatorio}>
        <Input id={`${id}-ate`} type="date" value={ate} min={de || '1900-01-01'} max="2199-12-31" onChange={(e) => onChange({ de, ate: e.target.value })} />
      </Field>
    </div>
  );
}

export interface OpcaoValor {
  valor: string;
  rotulo: string;
  detalhe?: string | null;
}

/** Opções de uma lista da API (unidades, profissionais, agendas, usuários), já no escopo do usuário. */
export function useOpcoesDaLista(lista: ListaOpcoes | undefined, busca: string, limite = 50) {
  const atrasada = useAtrasado(busca.trim().slice(0, 100), 300);
  const consulta = new URLSearchParams({ ...(atrasada ? { busca: atrasada } : {}), limite: String(limite) });
  return useApi<RespostaOpcoes>(lista ? `/relatorios/opcoes/${lista}?${consulta}` : null);
}

/**
 * Os escolhidos sem nome que a lista do usuário não tem (fora do escopo dele: de outra unidade, por exemplo). Só se
 * sabe quando a lista chega: carregando, ou sem a lista (a leitura falhou), nenhum.
 */
export function escolhidosForaDaLista(semNome: readonly string[], itens: readonly { valor: string }[] | null | undefined, carregando: boolean): string[] {
  if (carregando || !itens) return [];
  return semNome.filter((v) => !itens.some((o) => o.valor === v));
}

/**
 * Os nomes dos escolhidos de uma lista da API que chegaram sem nome (o modelo aberto, a execução repetida do histórico):
 * a lista do usuário (até 200) dá o nome (`onNome`); o escolhido que não vem nela está fora da lista dele (de outra
 * unidade, por exemplo). `nomeDe`: o nome (já na passada em que a lista chega), "Carregando…" ou "Item fora da sua
 * lista"; `fora`: os escolhidos fora dela (`escolhidosForaDaLista`), calculados na própria passada, sem efeito.
 */
export function useNomesDosEscolhidos(lista: ListaOpcoes | undefined, valores: readonly string[], nomes: Readonly<Record<string, string>>, onNome: (id: string, nome: string) => void) {
  const semNome = valores.filter((v) => !nomes[v]);
  const todas = useApi<RespostaOpcoes>(semNome.length && lista ? `/relatorios/opcoes/${lista}?limite=200` : null);
  useEffect(() => {
    for (const o of todas.data?.itens ?? []) if (semNome.includes(o.valor)) onNome(o.valor, o.rotulo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todas.data]);
  const itens = todas.data?.itens;
  const fora = escolhidosForaDaLista(semNome, itens, todas.loading);
  const nomeDe = (v: string) => nomes[v] ?? itens?.find((o) => o.valor === v)?.rotulo ?? (todas.loading ? 'Carregando…' : 'Item fora da sua lista');
  return { nomeDe, fora };
}

/**
 * Escolha de valores numa lista, por caixas de marcar (teclado e toque, sem arrastar), com busca quando a lista é
 * grande e os escolhidos em destaque, cada um com o botão de tirar. `maximo` 1: escolher outro troca o escolhido.
 * `outro`: aceita valor fora da lista (enumeração aberta, como o CBO).
 */
export function SeletorOpcoes({
  id,
  rotulo,
  opcoes,
  selecionados,
  onChange,
  nomeDe,
  busca,
  onBusca,
  remota,
  carregando,
  outro,
  maximo = 50,
  erro,
  obrigatorio,
  ocultarRotulo,
}: {
  id: string;
  rotulo: string;
  opcoes: readonly OpcaoValor[];
  selecionados: readonly string[];
  onChange: (valores: string[], escolhida?: OpcaoValor) => void;
  nomeDe?: (valor: string) => string;
  /** Busca controlada de fora (lista da API); sem ela, a busca filtra as opções aqui. */
  busca?: string;
  onBusca?: (texto: string) => void;
  remota?: boolean;
  carregando?: boolean;
  outro?: boolean;
  maximo?: number;
  erro?: string;
  obrigatorio?: boolean;
  ocultarRotulo?: boolean;
}) {
  const [buscaLocal, setBuscaLocal] = useState('');
  const [textoOutro, setTextoOutro] = useState('');
  const base = useId();
  const termo = busca ?? buscaLocal;
  const comBusca = remota || opcoes.length > 8;
  const visiveis = remota ? opcoes : opcoes.filter((o) => correspondeBusca([o.rotulo, o.valor, o.detalhe], termo));
  const nome = (v: string) => nomeDe?.(v) ?? opcoes.find((o) => o.valor === v)?.rotulo ?? v;
  const marcar = (o: OpcaoValor, marcado: boolean) => {
    if (!marcado) onChange(selecionados.filter((v) => v !== o.valor));
    else if (maximo === 1) onChange([o.valor], o);
    else if (selecionados.length < maximo) onChange([...selecionados, o.valor], o);
  };
  const incluirOutro = () => {
    const t = textoOutro.trim();
    if (!t || selecionados.includes(t) || selecionados.length >= maximo) return;
    onChange(maximo === 1 ? [t] : [...selecionados, t], { valor: t, rotulo: t });
    setTextoOutro('');
  };
  const idRotulo = `${base}-rotulo`;
  const idErro = `${id}-erro`;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p id={idRotulo} className={cn('text-sm font-medium text-slate-700', ocultarRotulo && 'sr-only')}>
        {rotulo}
        {obrigatorio && (
          <span className="text-red-700" aria-hidden>
            {' '}
            *
          </span>
        )}
      </p>
      <div
        id={id}
        role="group"
        tabIndex={-1}
        aria-labelledby={idRotulo}
        aria-describedby={erro ? idErro : undefined}
        aria-invalid={erro ? true : undefined}
        className={cn('flex min-w-0 flex-col gap-2 rounded-lg border bg-white p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600', erro ? 'border-red-600' : 'border-slate-300')}
      >
        {selecionados.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label={`${rotulo}: escolhidos`}>
            {selecionados.map((v) => (
              <li key={v} className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-0.5 pl-2.5 pr-1 text-xs font-medium text-brand-800 ring-1 ring-inset ring-brand-200">
                {nome(v)}
                <button
                  type="button"
                  className="rounded-full p-1.5 hover:bg-brand-100"
                  aria-label={`Tirar ${nome(v)}`}
                  onClick={() => {
                    onChange(selecionados.filter((x) => x !== v));
                    // O botão some com o valor: o foco fica no grupo (e não volta ao começo da página).
                    document.getElementById(id)?.focus();
                  }}
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {comBusca && (
          <Input
            type="search"
            className="h-9"
            aria-label={`Buscar em ${rotulo}`}
            placeholder="Buscar…"
            value={termo}
            onChange={(e) => (onBusca ? onBusca(e.target.value) : setBuscaLocal(e.target.value))}
            autoComplete="off"
          />
        )}
        <ul className="flex max-h-48 flex-col overflow-y-auto" aria-label={`Opções de ${rotulo}`} aria-busy={carregando || undefined}>
          {visiveis.map((o) => {
            const marcado = selecionados.includes(o.valor);
            return (
              <li key={o.valor}>
                <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-slate-50">
                  <input
                    type={maximo === 1 ? 'radio' : 'checkbox'}
                    name={maximo === 1 ? `${base}-opcao` : undefined}
                    className="h-4 w-4 shrink-0 accent-brand-700"
                    checked={marcado}
                    disabled={!marcado && maximo > 1 && selecionados.length >= maximo}
                    onChange={(e) => marcar(o, e.target.checked)}
                  />
                  <span className="min-w-0">
                    {o.rotulo}
                    {o.detalhe && <span className="block text-xs text-slate-600">{o.detalhe}</span>}
                  </span>
                </label>
              </li>
            );
          })}
          {visiveis.length === 0 && <li className="px-2 py-2 text-sm text-slate-600">{carregando ? 'Buscando…' : 'Nenhuma opção encontrada.'}</li>}
        </ul>
        {outro && (
          <div className="flex gap-2">
            <Input
              className="h-9"
              aria-label={`Outro valor de ${rotulo}`}
              placeholder="Outro valor (código)"
              value={textoOutro}
              maxLength={200}
              onChange={(e) => setTextoOutro(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  incluirOutro();
                }
              }}
            />
            <Button variant="secondary" size="sm" className="h-9" onClick={incluirOutro} disabled={!textoOutro.trim()}>
              Incluir
            </Button>
          </div>
        )}
      </div>
      {erro && (
        <p id={idErro} className="text-xs font-medium text-red-700">
          {erro}
        </p>
      )}
    </div>
  );
}
