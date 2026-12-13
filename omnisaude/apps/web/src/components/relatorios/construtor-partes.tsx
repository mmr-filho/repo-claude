'use client';

import {
  campoDaFonte,
  correspondeBusca,
  GRANULARIDADES,
  LIMITES_RELATORIO,
  OPERACOES_DERIVADAS,
  ROTULOS_FUNCAO_TOTALIZADOR,
  ROTULOS_GRANULARIDADE,
  ROTULOS_OPERACAO_DERIVADA,
  rotuloDoCampo,
  type CampoCatalogo,
  type FontePermitida,
  type FuncaoTotalizador,
  type Granularidade,
} from '@omnisaude/shared/relatorios';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import {
  camposDeFiltro,
  camposDeGrupo,
  camposDoTotal,
  funcoesDisponiveis,
  gruposDeCampos,
  novoFiltro,
  opcoesDeCampos,
  podeIncluirVazios,
  rotuloPadraoDoTotal,
  totaisDoCalculo,
  totalComFuncao,
  type ColunaTela,
  type GrupoTela,
  type OpcaoDoSeletor,
  type OrdemTela,
  type PeriodoTela,
  type TotalizadorTela,
} from './construtor-estado';
import { SeletorOpcoes } from './controles';
import { LinhaFiltro, OpcoesEmGrupos, type ErroNoCampo, type NomesDasOpcoes } from './filtro';

const SENSIBILIDADE: Record<CampoCatalogo['sensibilidade'], { rotulo: string; tom: 'amber' | 'red' } | null> = {
  administrativo: null,
  pessoal: { rotulo: 'Dado pessoal', tom: 'amber' },
  clinico: { rotulo: 'Dado clínico', tom: 'red' },
};

export function SeloSensibilidade({ campo }: { campo: Pick<CampoCatalogo, 'sensibilidade'> | undefined }) {
  const s = campo ? SENSIBILIDADE[campo.sensibilidade] : null;
  return s ? <Badge tone={s.tom}>{s.rotulo}</Badge> : null;
}

/** Botões de subir, descer e tirar de um item da lista (no lugar de arrastar: teclado e toque). */
export function BotoesDaLista({ id, nome, indice, total, onMover, onRemover }: { id: string; nome: string; indice: number; total: number; onMover: (delta: -1 | 1) => void; onRemover: () => void }) {
  // O botão que fica desabilitado na ponta passa o foco ao outro, para o teclado não se perder.
  const mover = (delta: -1 | 1) => {
    onMover(delta);
    const destino = indice + delta;
    if (destino === 0 || destino === total - 1) setTimeout(() => document.getElementById(`${id}-${destino === 0 ? 'descer' : 'subir'}`)?.focus(), 0);
  };
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button id={`${id}-subir`} variant="ghost" size="icon" className="h-9 w-9" aria-label={`Subir ${nome}`} disabled={indice === 0} onClick={() => mover(-1)}>
        <ArrowUp className="h-4 w-4" aria-hidden />
      </Button>
      <Button id={`${id}-descer`} variant="ghost" size="icon" className="h-9 w-9" aria-label={`Descer ${nome}`} disabled={indice >= total - 1} onClick={() => mover(1)}>
        <ArrowDown className="h-4 w-4" aria-hidden />
      </Button>
      <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Tirar ${nome}`} onClick={onRemover}>
        <X className="h-4 w-4" aria-hidden />
      </Button>
    </div>
  );
}

/**
 * Diálogo de escolher colunas: busca e caixas de marcar; as escolhidas entram no fim da lista. `focoSemOBotao`: para onde
 * o foco vai ao fechar quando o "Adicionar colunas" ficou desabilitado (a lista chegou ao limite).
 */
export function EscolherColunas({
  aberto,
  onFechar,
  focoSemOBotao,
  fonte,
  usadas,
  onAdicionar,
}: {
  aberto: boolean;
  onFechar: () => void;
  focoSemOBotao?: () => HTMLElement | null;
  fonte: FontePermitida;
  usadas: readonly string[];
  onAdicionar: (campos: string[]) => void;
}) {
  const [busca, setBusca] = useState('');
  const [marcados, setMarcados] = useState<string[]>([]);
  const livres = fonte.campos.filter((c) => !usadas.includes(c.chave));
  const visiveis = livres.filter((c) => correspondeBusca([c.rotulo, c.descricao], busca));
  const grupos = gruposDeCampos(visiveis, fonte.chave);
  const sobra = LIMITES_RELATORIO.colunas - usadas.length;
  const fechar = () => {
    setBusca('');
    setMarcados([]);
    onFechar();
  };
  return (
    <Dialog
      open={aberto}
      onOpenChange={(v) => !v && fechar()}
      title="Adicionar colunas"
      description={`${fonte.rotulo}: as colunas escolhidas entram no fim da lista (até ${LIMITES_RELATORIO.colunas}).`}
      size="lg"
      returnFocusFallback={focoSemOBotao}
      footer={
        <>
          <Button variant="secondary" onClick={fechar}>
            Cancelar
          </Button>
          <Button
            disabled={!marcados.length}
            onClick={() => {
              onAdicionar(marcados);
              fechar();
            }}
          >
            Adicionar{marcados.length ? ` ${marcados.length}` : ''}
          </Button>
        </>
      }
    >
      <Field label="Buscar campo" htmlFor="colunas-busca">
        <Input id="colunas-busca" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} autoComplete="off" placeholder="Ex.: situação, unidade, idade" />
      </Field>
      <p className="mt-2 text-xs text-slate-600" role="status">
        {visiveis.length} {visiveis.length === 1 ? 'campo' : 'campos'}
        {marcados.length ? ` · ${marcados.length} ${marcados.length === 1 ? 'escolhido' : 'escolhidos'}` : ''}
        {/* As caixas que sobram ficam desabilitadas: o motivo aqui (e no leitor de tela, pelo status). */}
        {livres.length > 0 && marcados.length >= sobra ? ` · chegou ao limite de ${LIMITES_RELATORIO.colunas} colunas` : ''}
      </p>
      {/* Em grupos (o registro, datas, unidades, profissionais, paciente, dados clínicos), na ordem do catálogo dentro de cada um. */}
      <div className="mt-2 flex flex-col gap-3">
        {grupos.map((g) => (
          <div key={g.grupo} className="min-w-0">
            <h3 id={`colunas-grupo-${g.grupo}`} className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-600">
              {g.rotulo}
            </h3>
            <ul className="flex flex-col gap-0.5" aria-labelledby={`colunas-grupo-${g.grupo}`}>
              {g.campos.map((c) => {
                const marcado = marcados.includes(c.chave);
                return (
                  <li key={c.chave}>
                    <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-slate-50">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 shrink-0 accent-brand-700"
                        checked={marcado}
                        disabled={!marcado && marcados.length >= sobra}
                        onChange={(e) => setMarcados((m) => (e.target.checked ? [...m, c.chave] : m.filter((x) => x !== c.chave)))}
                      />
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                          {c.rotulo} <SeloSensibilidade campo={c} />
                        </span>
                        <span className="block text-xs text-slate-600">{c.descricao}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {visiveis.length === 0 && <p className="px-2 py-3 text-sm text-slate-600">{livres.length ? 'Nenhum campo com esse nome.' : 'Todas as colunas da fonte já estão no relatório.'}</p>}
      </div>
    </Dialog>
  );
}

/** Uma coluna da lista: o campo, o título opcional e os botões de ordem. */
export function LinhaColuna({
  coluna,
  fonte,
  indice,
  total,
  prefixo,
  erro,
  onChange,
  onMover,
  onRemover,
}: {
  coluna: ColunaTela;
  fonte: FontePermitida;
  indice: number;
  total: number;
  prefixo: string;
  erro: ErroNoCampo;
  onChange: (c: ColunaTela) => void;
  onMover: (d: -1 | 1) => void;
  onRemover: () => void;
}) {
  const campo = campoDaFonte(fonte, coluna.campo);
  const nome = rotuloDoCampo(fonte, coluna.campo);
  const id = `coluna-${coluna.uid}`;
  const erroCampo = erro(`${prefixo}.campo`, true);
  const erroRotulo = erro(`${prefixo}.rotulo`, true);
  return (
    <li className="rounded-lg border border-slate-200 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-6 text-sm tabular-nums text-slate-600" aria-hidden>
          {indice + 1}.
        </span>
        <span id={`${id}-campo`} tabIndex={-1} className="flex min-w-0 flex-1 flex-wrap items-center gap-2 font-medium text-slate-900 focus:outline-none">
          {nome}
          <span className="sr-only">
            , coluna {indice + 1} de {total}
          </span>
          <SeloSensibilidade campo={campo} />
        </span>
        <label className="sr-only" htmlFor={`${id}-rotulo`}>
          Título da coluna {nome} (opcional)
        </label>
        <Input
          id={`${id}-rotulo`}
          className="h-9 w-full sm:w-52"
          placeholder="Título (opcional)"
          value={coluna.rotulo}
          maxLength={LIMITES_RELATORIO.rotulo + 20}
          aria-invalid={erroRotulo ? true : undefined}
          aria-describedby={erroRotulo ? `${id}-erro-rotulo` : undefined}
          onChange={(e) => onChange({ ...coluna, rotulo: e.target.value })}
        />
        <BotoesDaLista id={id} nome={`a coluna ${nome}`} indice={indice} total={total} onMover={onMover} onRemover={onRemover} />
      </div>
      {erroCampo && <p className="mt-1 text-xs font-medium text-red-700">{erroCampo}</p>}
      {erroRotulo && (
        <p id={`${id}-erro-rotulo`} className="mt-1 text-xs font-medium text-red-700">
          {erroRotulo}
        </p>
      )}
    </li>
  );
}

const ROTULO_VAZIOS: Record<Granularidade, string> = { dia: 'Mostrar também os dias sem registro', mes: 'Mostrar também os meses sem registro', ano: 'Mostrar também os anos sem registro' };

/** Um nível de grupo: o campo, a granularidade da data, os campos do cabeçalho, o rótulo e os grupos vazios. */
export function LinhaGrupo({
  grupo,
  fonte,
  indice,
  total,
  usados,
  periodo,
  prefixo,
  erro,
  onChange,
  onMover,
  onRemover,
}: {
  grupo: GrupoTela;
  fonte: FontePermitida;
  indice: number;
  total: number;
  /** Campos que já agrupam em outro nível. */
  usados: readonly string[];
  periodo: PeriodoTela;
  prefixo: string;
  erro: ErroNoCampo;
  onChange: (g: GrupoTela) => void;
  onMover: (d: -1 | 1) => void;
  onRemover: () => void;
}) {
  const campo = campoDaFonte(fonte, grupo.campo);
  const temporal = campo?.tipo === 'data' || campo?.tipo === 'data_hora';
  const id = `grupo-${grupo.uid}`;
  const [detalhesAbertos, setDetalhesAbertos] = useState(grupo.exibir.length > 0);
  const opcoes = camposDeGrupo(fonte).filter((c) => c.chave === grupo.campo || !usados.includes(c.chave));
  const nome = rotuloDoCampo(fonte, grupo.campo);
  const erroExibir = erro(`${prefixo}.exibir`);
  return (
    <li>
      <fieldset className="min-w-0 rounded-lg border border-slate-200 p-3">
        <legend className="px-1 text-sm font-semibold text-slate-900">Nível {indice + 1}</legend>
        <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,9rem)_minmax(0,1fr)_auto] md:items-start">
          <Field label="Agrupar por" htmlFor={`${id}-campo`} error={erro(`${prefixo}.campo`, true)}>
            <Select id={`${id}-campo`} value={grupo.campo} onChange={(e) => onChange({ ...grupo, campo: e.target.value, granularidade: 'dia', exibir: [], incluirVazios: false })}>
              {!opcoes.some((c) => c.chave === grupo.campo) && <option value={grupo.campo}>{nome} (indisponível)</option>}
              <OpcoesEmGrupos opcoes={opcoesDeCampos(opcoes, fonte.chave)} />
            </Select>
          </Field>
          {temporal ? (
            <Field label="Por" htmlFor={`${id}-granularidade`} error={erro(`${prefixo}.granularidade`, true)}>
              <Select id={`${id}-granularidade`} value={grupo.granularidade} onChange={(e) => onChange({ ...grupo, granularidade: e.target.value as Granularidade })}>
                {GRANULARIDADES.map((g) => (
                  <option key={g} value={g}>
                    {ROTULOS_GRANULARIDADE[g]}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <div className="hidden md:block" />
          )}
          <Field label="Rótulo no cabeçalho" htmlFor={`${id}-rotulo`} error={erro(`${prefixo}.rotulo`, true)} hint="Opcional">
            <Input id={`${id}-rotulo`} value={grupo.rotulo} placeholder={nome} maxLength={LIMITES_RELATORIO.rotulo + 20} onChange={(e) => onChange({ ...grupo, rotulo: e.target.value })} />
          </Field>
          <div className="md:mt-6">
            <BotoesDaLista id={id} nome={`o nível ${indice + 1} (${nome})`} indice={indice} total={total} onMover={onMover} onRemover={onRemover} />
          </div>
        </div>
        <details className="mt-3 rounded-lg bg-slate-50 px-3 py-2" open={detalhesAbertos || !!erroExibir} onToggle={(e) => setDetalhesAbertos(e.currentTarget.open)}>
          <summary className="cursor-pointer text-sm font-medium text-slate-700">
            Mostrar junto no cabeçalho{grupo.exibir.length ? `: ${grupo.exibir.map((x) => rotuloDoCampo(fonte, x)).join(', ')}` : ' (opcional)'}
          </summary>
          <div className="mt-2">
            <SeletorOpcoes
              id={`${id}-exibir`}
              rotulo={`Campos mostrados com ${nome} (até ${LIMITES_RELATORIO.exibirPorGrupo})`}
              opcoes={fonte.campos.filter((c) => c.chave !== grupo.campo).map((c) => ({ valor: c.chave, rotulo: c.rotulo }))}
              selecionados={grupo.exibir}
              maximo={LIMITES_RELATORIO.exibirPorGrupo}
              onChange={(exibir) => onChange({ ...grupo, exibir })}
              erro={erroExibir}
            />
          </div>
        </details>
        {temporal && (podeIncluirVazios(grupo, periodo, fonte) || grupo.incluirVazios) && (
          <div className="mt-3">
            <label className="flex items-center gap-2 text-sm text-slate-800">
              <input id={`${id}-vazios`} type="checkbox" className="h-4 w-4 accent-brand-700" checked={grupo.incluirVazios} onChange={(e) => onChange({ ...grupo, incluirVazios: e.target.checked })} />
              {ROTULO_VAZIOS[grupo.granularidade]}
            </label>
            {erro(`${prefixo}.incluirVazios`, true) && <p className="mt-1 text-xs font-medium text-red-700">{erro(`${prefixo}.incluirVazios`, true)}</p>}
          </div>
        )}
      </fieldset>
    </li>
  );
}

/** Um totalizador: a função, o campo (ou os dois totais do cálculo), o rótulo, as casas e as condições. */
export function LinhaTotal({
  total,
  todos,
  fonte,
  indice,
  prefixo,
  erro,
  hoje,
  onChange,
  onRemover,
  nomes,
  onNome,
}: {
  total: TotalizadorTela;
  todos: readonly TotalizadorTela[];
  fonte: FontePermitida;
  indice: number;
  prefixo: string;
  erro: ErroNoCampo;
  hoje: string;
  onChange: (t: TotalizadorTela) => void;
  onRemover: () => void;
} & NomesDasOpcoes) {
  const id = `total-${total.uid}`;
  const padrao = rotuloPadraoDoTotal(total, todos, fonte);
  const nome = total.rotulo.trim() || padrao;
  const funcoes = funcoesDisponiveis(fonte);
  const doCalculo = totaisDoCalculo(todos, fonte, total.uid);
  const campos = total.funcao === 'contagem' || total.funcao === 'derivado' ? [] : camposDoTotal(fonte, total.funcao);
  const filtraveis = camposDeFiltro(fonte);
  const opcaoDoCalculo = (t: TotalizadorTela) => (
    <option key={t.uid} value={t.id}>
      {t.rotulo.trim() || rotuloPadraoDoTotal(t, todos, fonte)}
    </option>
  );
  return (
    <li>
      <fieldset className="min-w-0 rounded-lg border border-slate-200 p-3">
        <legend className="px-1 text-sm font-semibold text-slate-900">
          Total {indice + 1}: {nome}
        </legend>
        <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,7rem)_auto] md:items-start">
          <Field label="Cálculo" htmlFor={`${id}-funcao`} error={erro(`${prefixo}.funcao`, true) ?? erro(`${prefixo}.id`, true)}>
            <Select id={`${id}-funcao`} value={total.funcao} onChange={(e) => onChange(totalComFuncao(total, e.target.value as FuncaoTotalizador, todos, fonte))}>
              {funcoes.map((f) => (
                <option key={f} value={f} disabled={f === 'derivado' && doCalculo.length < 2 && total.funcao !== 'derivado'}>
                  {ROTULOS_FUNCAO_TOTALIZADOR[f]}
                  {f === 'derivado' && doCalculo.length < 2 ? ' (pede dois totais)' : ''}
                </option>
              ))}
            </Select>
          </Field>
          {total.funcao === 'derivado' ? (
            <p className="text-sm text-slate-600 md:pt-8">Calcula com dois totais (abaixo), em cada grupo e no total geral.</p>
          ) : total.funcao === 'contagem' ? (
            <p className="text-sm text-slate-600 md:pt-8">Conta as linhas (de cada grupo e do total).</p>
          ) : (
            <Field label="Campo" htmlFor={`${id}-campo`} error={erro(`${prefixo}.campo`, true)}>
              <Select id={`${id}-campo`} value={total.campo} onChange={(e) => onChange({ ...total, campo: e.target.value })}>
                {!campos.some((c) => c.chave === total.campo) && <option value={total.campo}>{total.campo ? `${rotuloDoCampo(fonte, total.campo)} (não serve)` : 'Escolha…'}</option>}
                <OpcoesEmGrupos opcoes={opcoesDeCampos(campos, fonte.chave)} />
              </Select>
            </Field>
          )}
          <Field label="Rótulo" htmlFor={`${id}-rotulo`} error={erro(`${prefixo}.rotulo`, true)} hint="Sai no subtotal e no total geral">
            <Input id={`${id}-rotulo`} value={total.rotulo} placeholder={padrao} maxLength={LIMITES_RELATORIO.rotulo + 20} onChange={(e) => onChange({ ...total, rotulo: e.target.value })} />
          </Field>
          <Field label="Casas decimais" htmlFor={`${id}-casas`} error={erro(`${prefixo}.casasDecimais`, true)}>
            <Select id={`${id}-casas`} value={total.casasDecimais} onChange={(e) => onChange({ ...total, casasDecimais: e.target.value })}>
              <option value="">Padrão</option>
              {Array.from({ length: LIMITES_RELATORIO.casasDecimais + 1 }, (_, n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="ghost" size="icon" className="md:mt-6" aria-label={`Tirar o total ${nome}`} onClick={onRemover}>
            <Trash2 className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        {total.funcao === 'derivado' && (
          <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,10rem)_minmax(0,1fr)]">
            <Field label="Primeiro total" htmlFor={`${id}-operando-0`} error={erro(`${prefixo}.operandos.0`, true) ?? erro(`${prefixo}.operandos`, true)}>
              <Select id={`${id}-operando-0`} value={total.operandos[0]} onChange={(e) => onChange({ ...total, operandos: [e.target.value, total.operandos[1]] })}>
                <option value="">Escolha…</option>
                {doCalculo.map(opcaoDoCalculo)}
              </Select>
            </Field>
            <Field label="Operação" htmlFor={`${id}-operacao`} error={erro(`${prefixo}.operacao`, true)}>
              <Select id={`${id}-operacao`} value={total.operacao} onChange={(e) => onChange({ ...total, operacao: e.target.value as TotalizadorTela['operacao'] })}>
                {OPERACOES_DERIVADAS.map((o) => (
                  <option key={o} value={o}>
                    {ROTULOS_OPERACAO_DERIVADA[o]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Segundo total" htmlFor={`${id}-operando-1`} error={erro(`${prefixo}.operandos.1`, true)}>
              <Select id={`${id}-operando-1`} value={total.operandos[1]} onChange={(e) => onChange({ ...total, operandos: [total.operandos[0], e.target.value] })}>
                <option value="">Escolha…</option>
                {doCalculo.map(opcaoDoCalculo)}
              </Select>
            </Field>
          </div>
        )}
        {total.funcao !== 'derivado' && (
          <div className="mt-3 flex flex-col gap-2">
            {total.condicoes.length > 0 && <p className="text-sm font-medium text-slate-700">Só quando (todas valem juntas):</p>}
            <ol className="flex flex-col gap-2">
              {total.condicoes.map((c, j) => (
                <li key={c.uid}>
                  <LinhaFiltro
                    filtro={c}
                    fonte={fonte.chave}
                    campos={filtraveis}
                    prefixo={`${prefixo}.condicoes.${j}`}
                    erro={erro}
                    hoje={hoje}
                    legenda={`Condição ${j + 1} do total ${nome}`}
                    rotuloRemover={`Tirar a condição ${j + 1} do total ${nome}`}
                    onChange={(f) => onChange({ ...total, condicoes: total.condicoes.map((x) => (x.uid === f.uid ? f : x)) })}
                    onRemover={() => onChange({ ...total, condicoes: total.condicoes.filter((x) => x.uid !== c.uid) })}
                    nomes={nomes}
                    onNome={onNome}
                  />
                </li>
              ))}
            </ol>
            <div>
              <Button
                id={`${id}-condicoes`}
                variant="ghost"
                size="sm"
                disabled={total.condicoes.length >= LIMITES_RELATORIO.condicoesPorTotalizador || !filtraveis[0]}
                onClick={() => filtraveis[0] && onChange({ ...total, condicoes: [...total.condicoes, novoFiltro(filtraveis[0])] })}
              >
                <Plus className="h-4 w-4" aria-hidden /> {total.funcao === 'contagem' ? 'Contar só quando…' : 'Calcular só quando…'}
              </Button>
              {erro(`${prefixo}.condicoes`, true) && <p className="mt-1 text-xs font-medium text-red-700">{erro(`${prefixo}.condicoes`, true)}</p>}
            </div>
          </div>
        )}
      </fieldset>
    </li>
  );
}

/** Um critério de ordenação: o campo (ou o total, no sintético) e a direção. */
export function LinhaOrdem({
  ordem,
  opcoes,
  fonte,
  indice,
  total,
  prefixo,
  erro,
  onChange,
  onMover,
  onRemover,
}: {
  ordem: OrdemTela;
  opcoes: readonly OpcaoDoSeletor[];
  /** Para o rótulo do campo que saiu do catálogo (o que ele tinha). */
  fonte: FontePermitida | undefined;
  indice: number;
  total: number;
  prefixo: string;
  erro: ErroNoCampo;
  onChange: (o: OrdemTela) => void;
  onMover: (d: -1 | 1) => void;
  onRemover: () => void;
}) {
  const id = `ordem-${ordem.uid}`;
  const nome = opcoes.find((o) => o.valor === ordem.campo)?.rotulo ?? rotuloDoCampo(fonte, ordem.campo);
  return (
    <li className="grid min-w-0 gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_auto] sm:items-start">
      <Field label={`${indice + 1}º critério`} htmlFor={`${id}-campo`} error={erro(`${prefixo}.campo`, true)}>
        <Select id={`${id}-campo`} value={ordem.campo} onChange={(e) => onChange({ ...ordem, campo: e.target.value })}>
          {!opcoes.some((o) => o.valor === ordem.campo) && <option value={ordem.campo}>{nome} (indisponível)</option>}
          <OpcoesEmGrupos opcoes={opcoes} />
        </Select>
      </Field>
      <Field label="Direção" htmlFor={`${id}-direcao`}>
        <Select id={`${id}-direcao`} value={ordem.direcao} onChange={(e) => onChange({ ...ordem, direcao: e.target.value as OrdemTela['direcao'] })}>
          <option value="asc">Crescente (A a Z, 0 a 9)</option>
          <option value="desc">Decrescente (Z a A, 9 a 0)</option>
        </Select>
      </Field>
      <div className="sm:mt-6">
        <BotoesDaLista id={id} nome={`o critério ${nome}`} indice={indice} total={total} onMover={onMover} onRemover={onRemover} />
      </div>
    </li>
  );
}
