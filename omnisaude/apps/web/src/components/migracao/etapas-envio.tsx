'use client';

import {
  ENTIDADES_MIGRACAO,
  errosDoMapeamento,
  gruposDaEntidade,
  SISTEMA_LEGADO,
  type CodificacaoMigracao,
  type ColunaModelo,
  type DetalheMigracao,
  type EntidadeMigracao,
  type EntidadeMigracaoInfo,
  type MapeamentoColunas,
  type MigracaoEmAndamento,
} from '@omnisaude/shared';
import { ArrowLeft, ArrowRight, Download, FileUp, Lock } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, RequiredLegend, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { useDataHora } from '@/components/consolidacao/fuso';
import { api, ApiError, errorMessage, saveBlob } from '@/lib/api';
import { cn } from '@/lib/cn';
import { colunasNaoLidas, conferirArquivoMigracao, consultaDoEnvio, dependenciaPendente, descricaoDoArquivo, encerrada, errosDaApiNoMapeamento, fmtBytes, gravadoAteAgora, rotuloDaColuna } from './regras';

/** As colunas da entidade por grupo, na ordem do modelo (o modelo e o mapeamento mostram por grupo). */
function porGrupo(colunas: readonly ColunaModelo[]) {
  return gruposDaEntidade(colunas).map((g) => ({ grupo: g, colunas: colunas.filter((c) => c.grupo === g) }));
}

/** Botões do rodapé de cada etapa: empilhados no celular, em linha a partir do tablet. */
export function Acoes({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:justify-end">{children}</div>;
}

// ─── 1. Entidade ──────────────────────────────────────────────────────────────

export function EtapaEntidade({ entidades, valor, onEscolher, onContinuar }: { entidades: EntidadeMigracaoInfo[] | null; valor: EntidadeMigracao; onEscolher: (e: EntidadeMigracao) => void; onContinuar: () => void }) {
  if (!entidades) return <Spinner />;
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onContinuar();
      }}
    >
      <fieldset>
        <legend className="mb-3 text-sm text-slate-700">
          Cada arquivo traz uma parte do sistema anterior. A ordem é pessoas, agendas (e as cotas do dia, se houver) e agendamentos: cada parte acha os códigos do sistema anterior nas importadas antes.
        </legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {entidades.map((e) => (
            <label
              key={e.entidade}
              className={cn(
                'flex min-h-11 cursor-pointer gap-3 rounded-xl border p-4 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600',
                valor === e.entidade ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white hover:bg-slate-50',
                !e.disponivel && 'cursor-not-allowed bg-slate-50 text-slate-600 hover:bg-slate-50',
              )}
            >
              <input type="radio" name="entidade" value={e.entidade} className="mt-1 h-4 w-4 accent-brand-700" checked={valor === e.entidade} disabled={!e.disponivel} onChange={() => onEscolher(e.entidade)} />
              <span className="space-y-1">
                <span className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                  {e.rotulo}
                  {!e.disponivel && (
                    <Badge tone="slate">
                      <Lock className="h-3 w-3" aria-hidden /> Entrega {e.entrega}
                    </Badge>
                  )}
                </span>
                <span className="block text-sm text-slate-600">{e.descricao}</span>
                {e.disponivel && e.depende && <span className="block text-xs text-slate-600">Depois de: {ENTIDADES_MIGRACAO[e.depende].rotulo}</span>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Acoes>
        <Button type="submit">
          Continuar <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </Acoes>
    </form>
  );
}

// ─── 2. Modelo ────────────────────────────────────────────────────────────────

async function baixar(caminho: string, nomePadrao: string) {
  const { blob, fileName } = await api.download(caminho);
  saveBlob(blob, fileName ?? nomePadrao);
}

export function EtapaModelo({ info, onVoltar, onContinuar }: { info: EntidadeMigracaoInfo | null; onVoltar: () => void; onContinuar: () => void }) {
  const toast = useToast();
  const [baixando, setBaixando] = useState<'csv' | 'xlsx' | null>(null);
  if (!info) return <Spinner />;
  const grupos = porGrupo(info.colunas);
  const download = async (formato: 'csv' | 'xlsx') => {
    setBaixando(formato);
    try {
      await baixar(`/migracao/entidades/${info.entidade}/modelo?formato=${formato}`, `modelo-migracao-${info.entidade.toLowerCase()}.${formato}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBaixando(null);
    }
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-700">
        Exporte os dados do sistema anterior neste modelo (uma linha por registro) ou envie o arquivo que o sistema gerar: na próxima etapa, cada coluna do arquivo é ligada a um campo, e os nomes de coluna mais comuns
        são reconhecidos sozinhos. O modelo traz a explicação de cada coluna e uma linha de exemplo, que deve ser apagada antes do envio.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="secondary" onClick={() => void download('xlsx')} loading={baixando === 'xlsx'}>
          <Download className="h-4 w-4" aria-hidden /> Baixar modelo XLSX
        </Button>
        <Button variant="secondary" onClick={() => void download('csv')} loading={baixando === 'csv'}>
          <Download className="h-4 w-4" aria-hidden /> Baixar modelo CSV
        </Button>
      </div>
      <div className="space-y-4">
        {grupos.map((g, i) => (
          <section key={g.grupo} aria-labelledby={`mig-grupo-${i}`}>
            <h3 id={`mig-grupo-${i}`} className="mb-2 text-sm font-semibold text-slate-900">
              {g.grupo}
            </h3>
            <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {g.colunas.map((c) => (
                <div key={c.campo} className="grid gap-1 px-3 py-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:gap-4">
                  <dt className="text-sm">
                    <code className="rounded bg-slate-100 px-1 py-0.5 text-xs text-slate-800">{c.campo}</code>
                    <span className="mt-0.5 block font-medium text-slate-900">
                      {c.rotulo}
                      {c.obrigatoria && (
                        <Badge tone="amber" className="ml-2">
                          Obrigatória
                        </Badge>
                      )}
                    </span>
                  </dt>
                  <dd className="text-sm text-slate-700">
                    {c.descricao}
                    <span className="block text-xs text-slate-600">
                      Formato: {c.formato}
                      {c.exemplo ? ` · Exemplo: ${c.exemplo}` : ''}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      {info.entidade === 'PESSOAS' ? (
        <Alert tone="info" title="Campos do Assessor Público">
          Este é o modelo genérico. Os campos exatos do sistema anterior serão conferidos com os prints da tela Pessoa: um campo que faltar entra no modelo, sem mudar o que já foi importado.
        </Alert>
      ) : (
        <Alert tone="info" title="Campos do Assessor Público">
          Este é o modelo genérico, montado com os relatórios da agenda do sistema anterior. Os valores das tabelas de lá (o tipo de vaga, a situação, o dia da semana) são ligados aos do OmniSaúde no de-para da prévia, e o
          de-para fica guardado para os próximos arquivos. Um campo que faltar entra no modelo, sem mudar o que já foi importado.
        </Alert>
      )}
      <Acoes>
        <Button variant="ghost" onClick={onVoltar}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar
        </Button>
        <Button onClick={onContinuar}>
          Continuar para o envio <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </Acoes>
    </div>
  );
}

// ─── 3. Arquivo ───────────────────────────────────────────────────────────────

export function EtapaArquivo({
  entidade,
  info,
  descartada,
  onVoltar,
  onRecebido,
}: {
  entidade: EntidadeMigracao;
  /** A entidade como a API lista (para avisar antes do envio que a importação de que ela depende falta). */
  info?: EntidadeMigracaoInfo | null;
  descartada: DetalheMigracao | null;
  onVoltar: () => void;
  onRecebido: (d: DetalheMigracao) => void;
}) {
  const entrada = useRef<HTMLInputElement>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [sistema, setSistema] = useState<string>(descartada?.sistema ?? 'ASSESSOR_PUBLICO');
  const [codificacao, setCodificacao] = useState<CodificacaoMigracao | ''>('');
  const [tentou, setTentou] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const problema = conferirArquivoMigracao(arquivo);
  const falta = dependenciaPendente(info ?? null, sistema);
  const { dataHora } = useDataHora();

  async function enviar() {
    setTentou(true);
    if (problema) {
      entrada.current?.focus();
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const d = await api.post<DetalheMigracao>(`/migracao/importacoes${consultaDoEnvio({ entidade, nome: arquivo!.name, sistema, codificacao })}`, arquivo!, {
        raw: true,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
      onRecebido(d);
    } catch (err) {
      setErro(errorMessage(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <form
      className="space-y-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void enviar();
      }}
    >
      {descartada &&
        (encerrada(descartada) ? (
          <Alert tone="warn" title="A aplicação desta importação foi encerrada no meio">
            {descartada.arquivo}, enviada em {dataHora(descartada.criadoEm)}: o que já tinha sido gravado ficou ({gravadoAteAgora(descartada.resultado, descartada.entidade)}). O resto do arquivo não entrou: corrija e envie de novo para
            terminar (o que já entrou aparece como igual, sem duplicar).
          </Alert>
        ) : (
          <Alert tone="warn" title={descartada.expirada ? 'Esta importação expirou' : 'Esta importação foi descartada'}>
            {descartada.arquivo}, enviada em {dataHora(descartada.criadoEm)}. O arquivo não fica guardado: envie de novo para continuar.
          </Alert>
        ))}
      {falta && (
        <Alert tone="warn" title="Falta uma importação antes desta">
          {falta}
        </Alert>
      )}
      <RequiredLegend />
      <div className="grid gap-4 md:grid-cols-2">
        <Field
          label="Arquivo do sistema anterior (CSV ou XLSX)"
          htmlFor="mig-arquivo"
          required
          error={tentou || arquivo ? problema : null}
          hint="Até 60 MB e 400 mil linhas. Nada vai para o cadastro antes da prévia."
          className="md:col-span-2"
        >
          <Input
            id="mig-arquivo"
            ref={entrada}
            type="file"
            accept=".csv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              setArquivo(e.target.files?.[0] ?? null);
              setErro(null);
            }}
            className="py-1.5"
          />
        </Field>
        <Field label="Sistema de origem" htmlFor="mig-sistema" hint="O código de cada registro fica guardado com o sistema de onde veio.">
          <Select id="mig-sistema" value={sistema} onChange={(e) => setSistema(e.target.value)}>
            {Object.entries(SISTEMA_LEGADO).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Codificação do CSV" htmlFor="mig-codificacao" hint="Automática na maioria dos casos. A planilha XLSX não precisa.">
          <Select id="mig-codificacao" value={codificacao} onChange={(e) => setCodificacao(e.target.value as CodificacaoMigracao | '')}>
            <option value="">Automática (recomendada)</option>
            <option value="UTF8">UTF-8</option>
            <option value="LATIN1">Latin-1 (Windows-1252)</option>
            <option value="UTF16">UTF-16</option>
          </Select>
        </Field>
      </div>
      {arquivo && !problema && (
        <p className="text-sm text-slate-700">
          {arquivo.name} · {fmtBytes(arquivo.size)}
        </p>
      )}
      {erro && (
        <Alert tone="error" title="O arquivo não foi recebido">
          {erro}
        </Alert>
      )}
      <Acoes>
        <Button variant="ghost" onClick={onVoltar}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Ver o modelo
        </Button>
        <Button type="submit" loading={enviando}>
          <FileUp className="h-4 w-4" aria-hidden /> Enviar e ler o arquivo
        </Button>
      </Acoes>
    </form>
  );
}

// ─── 4. Mapeamento ────────────────────────────────────────────────────────────

const ORIGEM_DO_MAPEAMENTO: Record<string, string> = {
  SALVO: 'Mapeamento guardado da instituição',
  AUTOMATICO: 'Reconhecido pelos nomes das colunas',
  MISTO: 'Guardado da instituição e reconhecido pelos nomes',
  INFORMADO: 'Escolhido na prévia anterior',
};

export function EtapaMapeamento({
  imp,
  colunas,
  onResposta,
  onCancelarRemapear,
  onRecomecar,
}: {
  imp: DetalheMigracao;
  colunas: ColunaModelo[];
  onResposta: (d: DetalheMigracao | MigracaoEmAndamento) => void;
  onCancelarRemapear?: () => void;
  onRecomecar: () => void;
}) {
  const toast = useToast();
  const estrutura = imp.estrutura!;
  const [mapeamento, setMapeamento] = useState<MapeamentoColunas>(() => Object.fromEntries(colunas.map((c) => [c.campo, imp.mapeamento?.[c.campo] ?? null])));
  const [tocados, setTocados] = useState<Set<string>>(new Set());
  const [tentou, setTentou] = useState(false);
  const [salvar, setSalvar] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [descartando, setDescartando] = useState(false);
  const [errosApi, setErrosApi] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const erros = useMemo(() => ({ ...errosDoMapeamento(colunas, mapeamento, estrutura.colunas.length), ...errosApi }), [colunas, mapeamento, estrutura.colunas.length, errosApi]);
  // O obrigatório sem coluna aparece no campo depois de mexer nele ou de tentar gerar a prévia; a coluna repetida, na hora.
  const visivel = (campo: string) => (tentou || tocados.has(campo) || !!errosApi[campo] || /mesma coluna/.test(erros[campo] ?? '') ? (erros[campo] ?? null) : null);
  const naoLidas = colunasNaoLidas(estrutura, mapeamento);
  const id = (campo: string) => `mig-map-${campo}`;
  const grupos = porGrupo(colunas);
  const comErro = colunas.filter((c) => erros[c.campo]);

  async function gerar() {
    setTentou(true);
    if (comErro.length) {
      document.getElementById(id(comErro[0]!.campo))?.focus();
      return;
    }
    setEnviando(true);
    setErro(null);
    try {
      const r = await api.post<DetalheMigracao | MigracaoEmAndamento>(`/migracao/importacoes/${imp.id}/previa`, { mapeamento, salvarMapeamento: salvar });
      onResposta(r);
    } catch (err) {
      const porCampo = err instanceof ApiError ? errosDaApiNoMapeamento(err.details) : {};
      if (Object.keys(porCampo).length) setErrosApi(porCampo);
      else setErro(errorMessage(err));
    } finally {
      setEnviando(false);
    }
  }

  async function descartar() {
    setDescartando(true);
    try {
      onResposta(await api.post<DetalheMigracao>(`/migracao/importacoes/${imp.id}/descartar`));
      toast.info('Importação descartada: o arquivo foi apagado.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDescartando(false);
    }
  }

  return (
    <form
      className="space-y-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void gerar();
      }}
    >
      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
        <p>
          <span className="font-medium text-slate-900">{imp.arquivo}</span> · {fmtBytes(imp.tamanhoBytes)}
        </p>
        <p>{descricaoDoArquivo(estrutura)}</p>
        {imp.origemMapeamento && <Badge tone="blue">{ORIGEM_DO_MAPEAMENTO[imp.origemMapeamento] ?? imp.origemMapeamento}</Badge>}
      </div>
      {[...estrutura.avisos, ...imp.avisos].length > 0 && (
        <Alert tone="warn" title="Atenção">
          <ul className="list-inside list-disc space-y-0.5">
            {[...estrutura.avisos, ...imp.avisos].map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </Alert>
      )}
      {imp.erro && (
        <Alert tone="error" title="A última prévia não terminou">
          {imp.erro.mensagem}
        </Alert>
      )}
      <p className="text-sm text-slate-700">
        {imp.entidade === 'PESSOAS'
          ? 'Escolha a coluna do arquivo de cada campo. O campo sem coluna fica como está no cadastro (ou vazio, no cadastro novo).'
          : 'Escolha a coluna do arquivo de cada campo. O campo sem coluna fica vazio, ou com o padrão explicado no modelo.'}
      </p>
      <RequiredLegend />
      {tentou && comErro.length > 0 && (
        <Alert tone="error" title={`Corrija ${comErro.length} campo(s) antes de gerar a prévia`}>
          <ul className="list-inside list-disc">
            {comErro.map((c) => (
              <li key={c.campo}>
                <button type="button" className="underline underline-offset-2" onClick={() => document.getElementById(id(c.campo))?.focus()}>
                  {c.rotulo}
                </button>
                : {erros[c.campo]}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {grupos.map((g) => (
        <fieldset key={g.grupo} className="space-y-3">
          <legend className="text-sm font-semibold text-slate-900">{g.grupo}</legend>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {g.colunas.map((c) => (
              <Field key={c.campo} label={c.rotulo} htmlFor={id(c.campo)} required={c.obrigatoria} hint={c.formato} error={visivel(c.campo)}>
                <Select
                  id={id(c.campo)}
                  value={mapeamento[c.campo] === null || mapeamento[c.campo] === undefined ? '' : String(mapeamento[c.campo])}
                  onChange={(e) => {
                    setMapeamento({ ...mapeamento, [c.campo]: e.target.value === '' ? null : Number(e.target.value) });
                    setTocados(new Set(tocados).add(c.campo));
                    setErrosApi({});
                  }}
                >
                  <option value="">— Nenhuma coluna —</option>
                  {estrutura.colunas.map((col) => (
                    <option key={col.indice} value={col.indice}>
                      {rotuloDaColuna(col)}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
          </div>
        </fieldset>
      ))}
      {naoLidas.length > 0 && (
        <p className="text-sm text-slate-700">
          <span className="font-medium">Colunas do arquivo que não serão lidas:</span> {naoLidas.join(', ')}.
        </p>
      )}
      <label className="flex min-h-11 items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={salvar} onChange={(e) => setSalvar(e.target.checked)} />
        Guardar este mapeamento para os próximos arquivos da instituição (o arquivo com os mesmos nomes de coluna já chega mapeado)
      </label>
      {erro && <Alert tone="error">{erro}</Alert>}
      <Acoes>
        {onCancelarRemapear ? (
          <Button variant="ghost" onClick={onCancelarRemapear}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar à prévia
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onRecomecar}>
              Enviar outro arquivo
            </Button>
            <Button variant="ghost" className="text-red-700 hover:bg-red-50" onClick={() => void descartar()} loading={descartando}>
              Descartar
            </Button>
          </>
        )}
        <Button type="submit" loading={enviando}>
          Gerar a prévia <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </Acoes>
    </form>
  );
}
