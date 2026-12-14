'use client';

import { campoDaFonte, fonteDoCatalogo, rotuloDoCampo, rotuloOperador, type CampoCatalogo, type FonteRelatorio, type RespostaOpcoes } from '@omnisaude/shared/relatorios';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { cn } from '@/lib/cn';
import { useApi } from '@/lib/hooks';
import { editorDoFiltro, filtroComCampo, filtroComOperador, opcoesDaEnumeracao, opcoesDeCampos, type FiltroTela, type OpcaoDoSeletor } from './construtor-estado';
import { SeletorOpcoes, useOpcoesDaLista } from './controles';
import { ATALHOS_EM_DESTAQUE, atalhoDoPeriodo, intervaloDoAtalho } from './relatorios-regras';

/** Erro de um caminho (já filtrado pelo "já mexeu" e sem o rótulo do campo na frente). */
export type ErroNoCampo = (caminho: string, exato?: boolean, rotulo?: string) => string | undefined;

const tipoDoInput = (c: CampoCatalogo) => (c.tipo === 'data' || c.tipo === 'data_hora' ? 'date' : c.tipo === 'hora' ? 'time' : 'text');

/**
 * As opções de um seletor; com mais de um grupo (os grupos de campos: o registro, datas, unidades, paciente...), em
 * `optgroup`, que o leitor de tela anuncia e o celular mostra com o título do grupo.
 */
export function OpcoesEmGrupos({ opcoes }: { opcoes: readonly OpcaoDoSeletor[] }) {
  const grupos: { rotulo: string; opcoes: OpcaoDoSeletor[] }[] = [];
  for (const o of opcoes) {
    const g = grupos.find((x) => x.rotulo === (o.grupo ?? ''));
    if (g) g.opcoes.push(o);
    else grupos.push({ rotulo: o.grupo ?? '', opcoes: [o] });
  }
  const opcao = (o: OpcaoDoSeletor) => (
    <option key={o.valor} value={o.valor}>
      {o.rotulo}
    </option>
  );
  if (grupos.length <= 1) return <>{opcoes.map(opcao)}</>;
  return (
    <>
      {grupos.map((g) =>
        g.rotulo ? (
          <optgroup key={g.rotulo} label={g.rotulo}>
            {g.opcoes.map(opcao)}
          </optgroup>
        ) : (
          g.opcoes.map(opcao)
        ),
      )}
    </>
  );
}

/** Nomes das referências escolhidas (id → nome), para os chips e a descrição dos filtros. */
export interface NomesDasOpcoes {
  nomes: Readonly<Record<string, string>>;
  onNome: (id: string, nome: string) => void;
}

/** Valores da referência pela lista da API (com busca), lembrando o nome de cada escolhido. */
function ValoresDaReferencia({ id, campo, valores, onChange, erro, nomes, onNome }: { id: string; campo: CampoCatalogo; valores: string[]; onChange: (v: string[]) => void; erro?: string } & NomesDasOpcoes) {
  const [busca, setBusca] = useState('');
  const opcoes = useOpcoesDaLista(campo.lista, busca);
  // Escolhidos sem nome conhecido (modelo aberto, histórico): a lista completa dá o nome.
  const semNome = valores.filter((v) => !nomes[v]);
  const todas = useApi<RespostaOpcoes>(semNome.length && campo.lista ? `/relatorios/opcoes/${campo.lista}?limite=200` : null);
  useEffect(() => {
    for (const o of todas.data?.itens ?? []) if (semNome.includes(o.valor)) onNome(o.valor, o.rotulo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todas.data]);
  return (
    <SeletorOpcoes
      id={id}
      rotulo="Valores"
      opcoes={(opcoes.data?.itens ?? []).map((o) => ({ valor: o.valor, rotulo: o.rotulo, detalhe: o.detalhe }))}
      selecionados={valores}
      onChange={(v, escolhida) => {
        if (escolhida) onNome(escolhida.valor, escolhida.rotulo);
        onChange(v);
      }}
      nomeDe={(v) => nomes[v] ?? (todas.loading ? 'Carregando…' : 'Item fora da sua lista')}
      busca={busca}
      onBusca={setBusca}
      remota
      carregando={opcoes.loading}
      erro={erro}
    />
  );
}

/**
 * Valores da enumeração: os do catálogo e, com lista na API (o tipo de vaga), os do cadastro da instituição, lembrando
 * o nome de cada escolhido do cadastro (para os chips e a descrição dos filtros).
 */
function ValoresDaEnumeracao({ id, campo, valores, onChange, erro, onNome }: { id: string; campo: CampoCatalogo; valores: string[]; onChange: (v: string[]) => void; erro?: string } & Pick<NomesDasOpcoes, 'onNome'>) {
  const cadastro = useApi<RespostaOpcoes>(campo.lista ? `/relatorios/opcoes/${campo.lista}?limite=200` : null);
  useEffect(() => {
    for (const o of cadastro.data?.itens ?? []) if (valores.includes(o.valor) && !campo.valores?.some((v) => v.valor === o.valor)) onNome(o.valor, o.rotulo);
  }, [cadastro.data, valores, campo.valores, onNome]);
  return <SeletorOpcoes id={id} rotulo="Valores" opcoes={opcoesDaEnumeracao(campo, cadastro.data?.itens)} selecionados={valores} onChange={onChange} outro={campo.valoresAbertos} erro={erro} />;
}

/**
 * Uma linha de filtro (também a condição do totalizador): o campo, a condição com o rótulo do contrato e o valor pelo
 * tipo: data com atalhos de período, lista para a enumeração e a referência, sim ou não, texto e número. `pendencia`: o
 * que a IA deixou para a pessoa decidir neste filtro (a linha fica em destaque, com a mensagem, até ter valor).
 */
export function LinhaFiltro({
  filtro,
  fonte,
  campos,
  prefixo,
  erro,
  hoje,
  legenda,
  rotuloRemover,
  onChange,
  onRemover,
  nomes,
  onNome,
  pendencia,
}: {
  filtro: FiltroTela;
  fonte: FonteRelatorio;
  /** Campos que o papel vê e que filtram. */
  campos: readonly CampoCatalogo[];
  /** Caminho na especificação ("filtros.2", "totalizadores.0.condicoes.1"). */
  prefixo: string;
  erro: ErroNoCampo;
  hoje: string;
  legenda: string;
  rotuloRemover: string;
  onChange: (f: FiltroTela) => void;
  onRemover: () => void;
  pendencia?: string;
} & NomesDasOpcoes) {
  // O campo fora do catálogo do papel (modelo de outra pessoa) aparece com o rótulo do catálogo completo, para o erro explicar.
  const campo = campos.find((c) => c.chave === filtro.campo) ?? campoDaFonte(fonteDoCatalogo(fonte), filtro.campo);
  const ids = { campo: `filtro-${filtro.uid}-campo`, operador: `filtro-${filtro.uid}-operador`, valor0: `filtro-${filtro.uid}-valor-0`, valor1: `filtro-${filtro.uid}-valor-1` };
  const rotulo = campo?.rotulo;
  const editor = campo ? editorDoFiltro(campo, filtro.operador) : 'texto_lista';
  const erroValores = erro(`${prefixo}.valores`, true, rotulo);
  const erroUnico = erroValores ?? erro(`${prefixo}.valores`, false, rotulo);
  const mudarValores = (valores: string[]) => onChange({ ...filtro, valores });

  let valor: React.ReactNode = null;
  if (!campo) valor = null;
  else if (editor === 'nenhum') valor = <p className="text-sm text-slate-600 md:pt-8">Esta condição não leva valor.</p>;
  else if (editor === 'dois') {
    const temporal = campo.tipo === 'data' || campo.tipo === 'data_hora';
    valor = (
      <div className="flex min-w-0 flex-col gap-2">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={temporal ? 'De' : 'Valor inicial'} htmlFor={ids.valor0} error={erro(`${prefixo}.valores.0`, true, rotulo)}>
            <Input
              id={ids.valor0}
              type={tipoDoInput(campo)}
              inputMode={campo.tipo === 'numero' ? 'decimal' : undefined}
              value={filtro.valores[0] ?? ''}
              onChange={(e) => mudarValores([e.target.value, filtro.valores[1] ?? ''])}
            />
          </Field>
          <Field label={temporal ? 'Até' : 'Valor final'} htmlFor={ids.valor1} error={erro(`${prefixo}.valores.1`, true, rotulo) ?? erroValores}>
            <Input
              id={ids.valor1}
              type={tipoDoInput(campo)}
              inputMode={campo.tipo === 'numero' ? 'decimal' : undefined}
              value={filtro.valores[1] ?? ''}
              onChange={(e) => mudarValores([filtro.valores[0] ?? '', e.target.value])}
            />
          </Field>
        </div>
        {temporal && (
          <div role="group" aria-label={`Atalhos de data para ${campo.rotulo}`} className="flex flex-wrap gap-1">
            {ATALHOS_EM_DESTAQUE.map((chave) => {
              const intervalo = intervaloDoAtalho(chave, hoje);
              const ativo = !!intervalo && intervalo.de === filtro.valores[0] && intervalo.ate === filtro.valores[1];
              return (
                <button
                  key={chave}
                  type="button"
                  aria-pressed={ativo}
                  onClick={() => intervalo && mudarValores([intervalo.de, intervalo.ate])}
                  className={ativo ? 'min-h-8 rounded-full bg-brand-700 px-3 text-xs font-medium text-white' : 'min-h-8 rounded-full bg-slate-100 px-3 text-xs font-medium text-slate-700 hover:bg-slate-200'}
                >
                  {atalhoDoPeriodo(chave)?.rotulo}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  } else if (editor === 'um')
    valor = (
      <Field label={campo.tipo === 'data' || campo.tipo === 'data_hora' ? 'Data' : campo.tipo === 'hora' ? 'Hora' : 'Valor'} htmlFor={ids.valor0} error={erroUnico}>
        <Input id={ids.valor0} type={tipoDoInput(campo)} inputMode={campo.tipo === 'numero' ? 'decimal' : undefined} value={filtro.valores[0] ?? ''} onChange={(e) => mudarValores([e.target.value])} />
      </Field>
    );
  else if (editor === 'sim_nao')
    valor = (
      <Field label="Valor" htmlFor={ids.valor0} error={erroUnico}>
        <Select id={ids.valor0} value={filtro.valores[0] ?? ''} onChange={(e) => mudarValores(e.target.value ? [e.target.value] : [])}>
          <option value="">Escolha…</option>
          <option value="true">Sim</option>
          <option value="false">Não</option>
        </Select>
      </Field>
    );
  else if (editor === 'opcoes')
    valor =
      campo.tipo === 'referencia' ? (
        <ValoresDaReferencia id={ids.valor0} campo={campo} valores={filtro.valores} onChange={mudarValores} erro={erroUnico} nomes={nomes} onNome={onNome} />
      ) : (
        <ValoresDaEnumeracao id={ids.valor0} campo={campo} valores={filtro.valores} onChange={mudarValores} erro={erroUnico} onNome={onNome} />
      );
  else
    valor = (
      <Field label="Valor" htmlFor={ids.valor0} error={erroUnico} hint={campo.mascara ? 'Só os números; para mais de um, separe com ;' : 'Para mais de um valor, separe com ;'}>
        <Input
          id={ids.valor0}
          inputMode={campo.tipo === 'numero' || campo.mascara ? 'decimal' : undefined}
          value={filtro.valores[0] ?? ''}
          maxLength={2000}
          onChange={(e) => mudarValores([e.target.value])}
          autoComplete="off"
        />
      </Field>
    );

  return (
    <fieldset className={cn('min-w-0 rounded-lg border p-3', pendencia ? 'border-amber-400 bg-amber-50' : 'border-slate-200')}>
      <legend className="sr-only">{legenda}</legend>
      {pendencia && (
        <p className="mb-3 flex items-start gap-2 text-sm text-amber-900">
          <AlertTriangle className="mt-px h-4 w-4 shrink-0 text-amber-700" aria-hidden />
          <span>
            <span className="font-semibold">Pendência da IA:</span> {pendencia}
          </span>
        </p>
      )}
      <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,13rem)_minmax(0,11rem)_minmax(0,1fr)_auto] md:items-start">
        <Field label="Campo" htmlFor={ids.campo} error={erro(`${prefixo}.campo`, true)}>
          <Select
            id={ids.campo}
            value={filtro.campo}
            onChange={(e) => {
              const novo = campos.find((c) => c.chave === e.target.value);
              if (novo) onChange(filtroComCampo(filtro, novo));
            }}
          >
            {!campos.some((c) => c.chave === filtro.campo) && <option value={filtro.campo}>{campo?.rotulo ?? rotuloDoCampo(fonteDoCatalogo(fonte), filtro.campo)} (indisponível)</option>}
            <OpcoesEmGrupos opcoes={opcoesDeCampos(campos, fonte)} />
          </Select>
        </Field>
        <Field label="Condição" htmlFor={ids.operador} error={erro(`${prefixo}.operador`, true, rotulo)}>
          <Select id={ids.operador} value={filtro.operador} onChange={(e) => campo && onChange(filtroComOperador(filtro, campo, e.target.value as FiltroTela['operador']))}>
            {(campo?.operadores ?? [filtro.operador]).map((op) => (
              <option key={op} value={op}>
                {rotuloOperador(op, campo?.tipo ?? 'texto')}
              </option>
            ))}
          </Select>
        </Field>
        <div className="min-w-0">{valor}</div>
        <Button variant="ghost" size="icon" className="md:mt-6" aria-label={rotuloRemover} onClick={onRemover}>
          <Trash2 className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </fieldset>
  );
}
