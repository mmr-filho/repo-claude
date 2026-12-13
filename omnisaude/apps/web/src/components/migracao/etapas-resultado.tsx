'use client';

import {
  ENTIDADES_MIGRACAO,
  MOTIVOS_AVISO,
  type AvisoMigracao,
  type CampoDePara,
  type ConferenciaMigracao,
  type DeParaValores,
  type DetalheMigracao,
  type EntidadeMigracao,
  type ListaDaPrevia,
  type MigracaoEmAndamento,
  type PreviaMigracao,
  type TabelaConferencia,
} from '@omnisaude/shared';
import { ArrowLeft, CheckCircle2, Download, Play, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader, Stat } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useDataHora } from '@/components/consolidacao/fuso';
import { api, errorMessage, saveBlob } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { Acoes } from './etapas-envio';
import {
  avisoDaAplicacao,
  codigoDoDePara,
  comparacaoComLegado,
  explicacaoDaLinha,
  gravadoAteAgora,
  interrompida,
  motivosContados,
  numerosDaPrevia,
  percentual,
  textoDaDiferenca,
  textoDoCriterio,
  valoresSemCorrespondencia,
} from './regras';

const POR_PAGINA = 100;

const fmt = (v: number) => v.toLocaleString('pt-BR');

async function baixar(caminho: string, nomePadrao: string) {
  const { blob, fileName } = await api.download(caminho);
  saveBlob(blob, fileName ?? nomePadrao);
}

/** O detalhe de agora (depois de um erro, a importação pode ter mudado de situação); null sem conexão. */
async function recarregar(id: string): Promise<DetalheMigracao | null> {
  try {
    return await api.get<DetalheMigracao>(`/migracao/importacoes/${id}`);
  } catch {
    return null;
  }
}

/** Tempo desde um instante, em minutos e segundos (para quem acompanha o trabalho no servidor). */
function useDecorrido(desde: string | null | undefined): string {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    if (!desde) return;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [desde]);
  if (!desde) return '';
  const s = Math.max(0, Math.round((agora - new Date(desde).getTime()) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

/** Lista longa mostrada aos poucos (100 por vez). */
function useMostrar(total: number) {
  const [n, setN] = useState(POR_PAGINA);
  return { visiveis: Math.min(n, total), mais: total > n ? () => setN(n + POR_PAGINA) : null };
}

function MaisLinhas({ visiveis, total, mais }: { visiveis: number; total: number; mais: (() => void) | null }) {
  if (!mais) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm text-slate-600">
      Mostrando {visiveis.toLocaleString('pt-BR')} de {total.toLocaleString('pt-BR')}.
      <Button size="sm" variant="secondary" onClick={mais}>
        Mostrar mais
      </Button>
    </div>
  );
}

/** Uma lista própria da entidade na prévia (as agendas novas, os agendamentos com conflito...): a amostra, com a linha do arquivo. */
function ListaPropria({ lista }: { lista: ListaDaPrevia }) {
  return (
    <div className="space-y-2">
      <p className="px-3 pt-1 text-sm text-slate-700">{lista.descricao}</p>
      {!lista.itens.length ? (
        <p className="px-3 py-6 text-center text-sm text-slate-600">Nada nesta lista.</p>
      ) : (
        <Table>
          <caption className="sr-only">{lista.rotulo}</caption>
          <THead>
            <tr>
              <TH className="text-right">Linha</TH>
              {lista.colunas.map((c) => (
                <TH key={c}>{c}</TH>
              ))}
            </tr>
          </THead>
          <TBody>
            {lista.itens.map((it, i) => (
              <TR key={`${it.linha}-${it.codigo ?? ''}-${i}`}>
                <TD className="text-right tabular-nums">{it.linha}</TD>
                {it.valores.map((v, k) => (
                  <TD key={k} className={typeof v === 'number' ? 'text-right tabular-nums' : 'text-sm'}>
                    {v === null || v === '' ? '—' : typeof v === 'number' ? fmt(v) : v}
                  </TD>
                ))}
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      {lista.total > lista.itens.length && (
        <p className="px-3 pb-2 text-xs text-slate-600">
          Mostrando {fmt(lista.itens.length)} de {fmt(lista.total)} (amostra).
        </p>
      )}
    </div>
  );
}

function ListasDaPrevia({ previa, entidade, comLinksDeFicha }: { previa: PreviaMigracao; entidade: EntidadeMigracao; comLinksDeFicha: boolean }) {
  const [aba, setAba] = useState('recusados');
  // As entidades da agenda trazem as listas delas no lugar das de pessoas (novos, vinculados, possíveis duplicidades).
  const daPessoa = entidade === 'PESSOAS';
  const proprias = previa.listas ?? [];
  const recusados = useMostrar(previa.recusados.length);
  const duplicados = useMostrar(previa.duplicados.length);
  const avisos = useMostrar(previa.avisos.length);
  const ficha = (p: { id: string; nome: string }) =>
    comLinksDeFicha ? (
      <Link className="font-medium text-brand-700 underline-offset-2 hover:underline" href={`/paciente?id=${p.id}`}>
        {p.nome}
      </Link>
    ) : (
      <span className="font-medium">{p.nome}</span>
    );
  const abas = daPessoa
    ? [
        { value: 'recusados', label: `Recusados (${previa.recusados.length.toLocaleString('pt-BR')})` },
        { value: 'duplicados', label: `Duplicados (${previa.duplicados.length.toLocaleString('pt-BR')})` },
        { value: 'vinculados', label: `Já cadastrados (${previa.vinculados.length.toLocaleString('pt-BR')})` },
        { value: 'alterados', label: `Alterados (${previa.alterados.length.toLocaleString('pt-BR')})` },
        { value: 'novos', label: `Novos (${previa.novos.length.toLocaleString('pt-BR')})` },
        { value: 'possiveis', label: `Possíveis duplicidades (${previa.possiveisDuplicidades.length.toLocaleString('pt-BR')})` },
        { value: 'avisos', label: `Avisos (${previa.avisos.length.toLocaleString('pt-BR')})` },
      ]
    : [
        { value: 'recusados', label: `Recusados (${fmt(previa.recusados.length)})` },
        { value: 'duplicados', label: `Duplicados (${fmt(previa.duplicados.length)})` },
        ...proprias.map((l) => ({ value: `lista-${l.chave}`, label: `${l.rotulo} (${fmt(l.total)})` })),
        { value: 'avisos', label: `Avisos (${fmt(previa.avisos.length)})` },
      ];
  const vazio = (texto: string) => <p className="px-3 py-6 text-center text-sm text-slate-600">{texto}</p>;
  return (
    <Card>
      <Tabs value={aba} onValueChange={setAba} tabs={abas} aria-label="Listas da prévia" className="p-2">
        <TabPanel value="recusados">
          {!previa.recusados.length ? (
            vazio('Nenhuma linha recusada.')
          ) : (
            <>
              <Table>
                <caption className="sr-only">Linhas recusadas, com o motivo</caption>
                <THead>
                  <tr>
                    <TH className="text-right">Linha</TH>
                    <TH>Código</TH>
                    <TH>Motivo</TH>
                    <TH>Valor no arquivo</TH>
                  </tr>
                </THead>
                <TBody>
                  {previa.recusados.slice(0, recusados.visiveis).map((r, i) => (
                    <TR key={`${r.linha}-${r.motivo}-${i}`}>
                      <TD className="text-right tabular-nums">{r.linha}</TD>
                      <TD className="text-sm">{r.codigo ?? '—'}</TD>
                      <TD className="text-sm">
                        {r.mensagem}
                        {r.pessoa && <span className="block text-xs text-slate-600">Cadastro: {ficha(r.pessoa)}</span>}
                      </TD>
                      <TD className="break-all text-sm">{r.valor ?? '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <MaisLinhas visiveis={recusados.visiveis} total={previa.recusados.length} mais={recusados.mais} />
            </>
          )}
        </TabPanel>
        <TabPanel value="duplicados">
          {!previa.duplicados.length ? (
            vazio('Nenhuma linha duplicada.')
          ) : (
            <>
              <Table>
                <caption className="sr-only">{daPessoa ? 'Linhas duplicadas: não viram cadastro; o código fica no vínculo da primeira' : 'Linhas com o código repetido no arquivo: não entram; vale a primeira'}</caption>
                <THead>
                  <tr>
                    <TH className="text-right">Linha</TH>
                    <TH>Código</TH>
                    <TH>Como foi reconhecida</TH>
                    <TH>Repete</TH>
                  </tr>
                </THead>
                <TBody>
                  {previa.duplicados.slice(0, duplicados.visiveis).map((d) => (
                    <TR key={`${d.linha}-${d.codigo}`}>
                      <TD className="text-right tabular-nums">{d.linha}</TD>
                      <TD className="text-sm">{d.codigo ?? '—'}</TD>
                      <TD className="text-sm">{textoDoCriterio(d.criterio)}</TD>
                      <TD className="text-sm">
                        {d.onde === 'ARQUIVO' ? `Linha ${d.linhaOriginal} (código ${d.codigoOriginal})` : `${daPessoa ? 'Cadastro' : 'Registro'} já ligado ao código ${d.codigoOriginal}`}
                        {d.dadosDiferentes && (
                          <Badge tone="amber" className="ml-2">
                            Dados diferentes
                          </Badge>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <MaisLinhas visiveis={duplicados.visiveis} total={previa.duplicados.length} mais={duplicados.mais} />
            </>
          )}
        </TabPanel>
        {daPessoa && (
          <>
            <TabPanel value="vinculados">
              {!previa.vinculados.length ? (
                vazio('Nenhuma pessoa do arquivo já estava no OmniSaúde.')
              ) : (
                <Table>
                  <caption className="sr-only">Pessoas que já estavam no OmniSaúde: vinculadas, sem criar outro cadastro (só os campos vazios são completados)</caption>
                  <THead>
                    <tr>
                      <TH className="text-right">Linha</TH>
                      <TH>Código</TH>
                      <TH>Cadastro no OmniSaúde</TH>
                      <TH>Reconhecida por</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {previa.vinculados.map((v) => (
                      <TR key={`${v.linha}-${v.codigo}`}>
                        <TD className="text-right tabular-nums">{v.linha}</TD>
                        <TD className="text-sm">{v.codigo}</TD>
                        <TD className="text-sm">
                          {ficha(v.pessoa)}
                          <span className="block text-xs text-slate-600">Nascimento {fmtDate(v.pessoa.nascimento)}</span>
                        </TD>
                        <TD className="text-sm">{textoDoCriterio(v.criterio)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </TabPanel>
            <TabPanel value="alterados">
              {!previa.alterados.length ? (
                vazio('Nenhum registro mudou no sistema anterior desde a última importação.')
              ) : (
                <Table>
                  <caption className="sr-only">Registros alterados no sistema anterior: só os campos que mudaram lá são atualizados</caption>
                  <THead>
                    <tr>
                      <TH className="text-right">Linha</TH>
                      <TH>Pessoa</TH>
                      <TH>O que muda</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {previa.alterados.map((a) => (
                      <TR key={`${a.linha}-${a.codigo}`}>
                        <TD className="text-right tabular-nums">{a.linha}</TD>
                        <TD className="text-sm">
                          {ficha(a.pessoa)}
                          <span className="block text-xs text-slate-600">Código {a.codigo}</span>
                        </TD>
                        <TD className="text-sm">
                          <ul className="space-y-0.5">
                            {a.campos.map((c) => (
                              <li key={c.campo}>
                                <span className="font-medium">{c.rotulo}:</span> {c.antes ?? 'vazio'} <span aria-label="passa a ser">→</span> {c.depois ?? 'vazio'}
                              </li>
                            ))}
                          </ul>
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </TabPanel>
            <TabPanel value="novos">
              {!previa.novos.length ? (
                vazio('Nenhum cadastro novo.')
              ) : (
                <Table>
                  <caption className="sr-only">Cadastros que serão criados (amostra)</caption>
                  <THead>
                    <tr>
                      <TH className="text-right">Linha</TH>
                      <TH>Código</TH>
                      <TH>Nome</TH>
                      <TH>Nascimento</TH>
                      <TH>Sexo</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {previa.novos.map((n) => (
                      <TR key={`${n.linha}-${n.codigo}`}>
                        <TD className="text-right tabular-nums">{n.linha}</TD>
                        <TD className="text-sm">{n.codigo}</TD>
                        <TD className="text-sm font-medium">{n.nome}</TD>
                        <TD className="text-sm">{fmtDate(n.nascimento)}</TD>
                        <TD className="text-sm">{n.sexo === 'F' ? 'Feminino' : 'Masculino'}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </TabPanel>
            <TabPanel value="possiveis">
              {!previa.possiveisDuplicidades.length ? (
                vazio('Nenhuma possível duplicidade.')
              ) : (
                <Table>
                  <caption className="sr-only">Possíveis duplicidades: mesmo nome e nascimento, sem a mãe para confirmar; entram e ficam para a unificação em Pessoas</caption>
                  <THead>
                    <tr>
                      <TH className="text-right">Linha</TH>
                      <TH>Pessoa do arquivo</TH>
                      <TH>Parecida com</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {previa.possiveisDuplicidades.map((p) => (
                      <TR key={`${p.linha}-${p.codigo}`}>
                        <TD className="text-right tabular-nums">{p.linha}</TD>
                        <TD className="text-sm">
                          <span className="font-medium">{p.nome}</span>
                          <span className="block text-xs text-slate-600">
                            Código {p.codigo} · nascimento {fmtDate(p.nascimento)}
                          </span>
                        </TD>
                        <TD className="text-sm">{p.pessoa ? <>Cadastro {ficha(p.pessoa)}</> : `Linha ${p.linhaOutra} do arquivo`}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </TabPanel>
          </>
        )}
        {proprias.map((l) => (
          <TabPanel key={l.chave} value={`lista-${l.chave}`}>
            <ListaPropria lista={l} />
          </TabPanel>
        ))}
        <TabPanel value="avisos">
          {!previa.avisos.length ? (
            vazio('Nenhum aviso.')
          ) : (
            <>
              <Table>
                <caption className="sr-only">{daPessoa ? 'Linhas que entram com aviso: o campo ficou vazio ou cortado' : 'Linhas que entram com aviso, com o motivo'}</caption>
                <THead>
                  <tr>
                    <TH className="text-right">Linha</TH>
                    <TH>Código</TH>
                    <TH>Aviso</TH>
                    <TH>Valor no arquivo</TH>
                  </tr>
                </THead>
                <TBody>
                  {previa.avisos.slice(0, avisos.visiveis).map((a, i) => (
                    <TR key={`${a.linha}-${a.motivo}-${i}`}>
                      <TD className="text-right tabular-nums">{a.linha}</TD>
                      <TD className="text-sm">{a.codigo ?? '—'}</TD>
                      <TD className="text-sm">{MOTIVOS_AVISO[a.motivo] ?? a.motivo}</TD>
                      <TD className="break-all text-sm">{a.valor ?? '—'}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <MaisLinhas visiveis={avisos.visiveis} total={previa.avisos.length} mais={avisos.mais} />
            </>
          )}
        </TabPanel>
      </Tabs>
      {previa.cortadas && <p className="px-4 pb-3 text-xs text-slate-600">As listas foram cortadas no teto da prévia. O CSV de pendências traz até 20 mil linhas de cada lista.</p>}
    </Card>
  );
}

function Numeros({ contagens, entidade }: { contagens: NonNullable<DetalheMigracao['contagens']>; entidade: EntidadeMigracao }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {numerosDaPrevia(contagens, entidade).map((x) => (
        <Stat key={x.chave} label={x.rotulo} value={x.valor.toLocaleString('pt-BR')} hint={x.dica} tone={x.tom} />
      ))}
    </div>
  );
}

function Motivos({ contagens, entidade }: { contagens: NonNullable<DetalheMigracao['contagens']>; entidade: EntidadeMigracao }) {
  const m = motivosContados(contagens);
  if (!m.recusa.length && !m.aviso.length) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {m.recusa.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p className="font-semibold">Recusas por motivo</p>
          <p className="text-xs">Uma linha pode ter mais de um motivo.</p>
          <ul className="mt-1 space-y-0.5">
            {m.recusa.map((r) => (
              <li key={r.motivo} className="flex justify-between gap-3">
                <span>{r.texto}</span>
                <span className="font-semibold tabular-nums">{r.quantidade.toLocaleString('pt-BR')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {m.aviso.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Avisos por motivo</p>
          <p className="text-xs">{entidade === 'PESSOAS' ? 'A linha entra; o campo fica vazio ou cortado.' : 'A linha entra, com a ressalva (fica nas pendências).'}</p>
          <ul className="mt-1 space-y-0.5">
            {m.aviso.map((r) => (
              <li key={r.motivo} className="flex justify-between gap-3">
                <span>{r.texto}</span>
                <span className="font-semibold tabular-nums">{r.quantidade.toLocaleString('pt-BR')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * O de-para dos valores das tabelas do legado (o tipo de vaga, a situação, o dia da semana): cada valor que o arquivo
 * trouxe, em quantas linhas, e o que ele é no OmniSaúde. O valor sem correspondência recusa as linhas com ele; mudar
 * gera a prévia de novo (o escolhido fica guardado na importação e, marcado, para os próximos arquivos da instituição).
 */
export function DeParaDaPrevia({ imp, campos, onResposta }: { imp: DetalheMigracao; campos: CampoDePara[]; onResposta: (d: DetalheMigracao | MigracaoEmAndamento) => void }) {
  const [escolha, setEscolha] = useState<DeParaValores>({});
  const [salvar, setSalvar] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const mudou = Object.values(escolha).some((m) => Object.keys(m).length > 0);
  const sem = valoresSemCorrespondencia(campos, escolha);

  async function gerar() {
    setEnviando(true);
    setErro(null);
    try {
      onResposta(await api.post<DetalheMigracao | MigracaoEmAndamento>(`/migracao/importacoes/${imp.id}/previa`, { mapeamento: imp.mapeamento ?? {}, dePara: escolha, salvarMapeamento: salvar }));
    } catch (err) {
      setErro(errorMessage(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="De-para dos valores"
        description="O que cada valor do sistema anterior é no OmniSaúde. Os nomes sem dúvida são reconhecidos sozinhos; o valor sem correspondência deixa de fora as linhas com ele."
      />
      <CardBody className="space-y-5">
        {campos.map((c) => (
          <fieldset key={c.campo} className="space-y-2">
            <legend className="text-sm font-semibold text-slate-900">{c.rotulo}</legend>
            <Table>
              <caption className="sr-only">De-para de {c.rotulo.toLowerCase()}: o valor do arquivo, em quantas linhas, e o que ele é no OmniSaúde</caption>
              <THead>
                <tr>
                  <TH>Valor no arquivo</TH>
                  <TH className="text-right">Linhas</TH>
                  <TH>No OmniSaúde</TH>
                </tr>
              </THead>
              <TBody>
                {c.valores.map((v) => {
                  const id = `mig-depara-${c.campo}-${v.chave}`.replace(/[^A-Za-z0-9_-]+/g, '_');
                  const atual = codigoDoDePara(escolha, c.campo, v);
                  return (
                    <TR key={v.chave} className={atual === null ? 'bg-amber-50' : undefined}>
                      <TD className="text-sm">
                        <label htmlFor={id} className="font-medium text-slate-900">
                          {v.exemplo}
                        </label>
                        {v.automatico && atual === v.codigo && (
                          <Badge tone="blue" className="ml-2">
                            Reconhecido
                          </Badge>
                        )}
                      </TD>
                      <TD className="text-right tabular-nums">{fmt(v.linhas)}</TD>
                      <TD className="min-w-56">
                        <Select id={id} value={atual ?? ''} onChange={(e) => setEscolha({ ...escolha, [c.campo]: { ...escolha[c.campo], [v.chave]: e.target.value === '' ? null : e.target.value } })}>
                          <option value="">— Sem correspondência: as linhas ficam de fora —</option>
                          {c.opcoes.map((o) => (
                            <option key={o.codigo} value={o.codigo}>
                              {o.rotulo}
                            </option>
                          ))}
                        </Select>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </fieldset>
        ))}
        {sem > 0 && <p className="text-sm text-amber-900">{fmt(sem)} valor(es) sem correspondência: as linhas com eles são recusadas (motivo &quot;sem de-para&quot;).</p>}
        <label className="flex min-h-11 items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={salvar} onChange={(e) => setSalvar(e.target.checked)} />
          Guardar este de-para (e o mapeamento) para os próximos arquivos da instituição
        </label>
        {erro && <Alert tone="error">{erro}</Alert>}
        <div className="flex justify-end">
          <Button variant="secondary" onClick={() => void gerar()} loading={enviando} disabled={!mudou}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Gerar a prévia com este de-para
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

// ─── 5. Prévia ────────────────────────────────────────────────────────────────

export function EtapaPrevia({ imp, onResposta, onRemapear, onRecomecar }: { imp: DetalheMigracao; onResposta: (d: DetalheMigracao | MigracaoEmAndamento) => void; onRemapear: () => void; onRecomecar: () => void }) {
  const toast = useToast();
  const { dataHora } = useDataHora();
  const decorrido = useDecorrido(imp.processamento?.desde);
  const [confirmar, setConfirmar] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [descartando, setDescartando] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  if (imp.status === 'PROCESSANDO')
    return (
      <div className="space-y-3">
        <Spinner label={`Gerando a prévia${decorrido ? ` (${decorrido})` : ''}…`} />
        <p className="text-center text-sm text-slate-600">
          O arquivo inteiro é lido e comparado com o que já está no OmniSaúde, sem gravar nada. Pode sair desta tela: a prévia continua no servidor e aparece no histórico.
        </p>
      </div>
    );
  const c = imp.contagens!;
  const entram = c.novos + c.alterados + c.vinculados;
  const daPessoa = imp.entidade === 'PESSOAS';
  const plural = ENTIDADES_MIGRACAO[imp.entidade]?.plural ?? 'registros';

  async function aplicar() {
    setAplicando(true);
    setErro(null);
    try {
      const r = await api.post<DetalheMigracao | MigracaoEmAndamento>(`/migracao/importacoes/${imp.id}/aplicar`);
      setConfirmar(false);
      onResposta(r);
    } catch (err) {
      setConfirmar(false);
      // A aplicação pode ter começado e parado no meio: com a situação nova, a tela vai para a etapa dela.
      const d = await recarregar(imp.id);
      if (d && d.status !== imp.status) onResposta(d);
      else setErro(errorMessage(err));
    } finally {
      setAplicando(false);
    }
  }
  async function descartar() {
    setDescartando(true);
    try {
      onResposta(await api.post<DetalheMigracao>(`/migracao/importacoes/${imp.id}/descartar`));
      toast.info('Prévia descartada: o arquivo foi apagado.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDescartando(false);
    }
  }
  async function pendencias() {
    setBaixando(true);
    try {
      await baixar(`/migracao/importacoes/${imp.id}/pendencias.csv`, 'pendencias.csv');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBaixando(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-700">Nada foi gravado ainda. Confira os números e as listas; recusados e duplicados não entram. {imp.expiraEm && <>A prévia vale até {dataHora(imp.expiraEm)}.</>}</p>
      <Numeros contagens={c} entidade={imp.entidade} />
      <Motivos contagens={c} entidade={imp.entidade} />
      {imp.avisos.length > 0 && (
        <Alert tone="warn">
          <ul className="list-inside list-disc space-y-0.5">
            {imp.avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </Alert>
      )}
      {imp.erro && (
        <Alert tone="error" title="A última tentativa não terminou">
          {imp.erro.mensagem}
        </Alert>
      )}
      {!!imp.previa?.dePara?.length && <DeParaDaPrevia key={imp.previaEm ?? ''} imp={imp} campos={imp.previa.dePara} onResposta={onResposta} />}
      {imp.previa && <ListasDaPrevia previa={imp.previa} entidade={imp.entidade} comLinksDeFicha />}
      {erro && <Alert tone="error">{erro}</Alert>}
      <Acoes>
        <Button variant="ghost" className="text-red-700 hover:bg-red-50" onClick={() => void descartar()} loading={descartando}>
          Descartar
        </Button>
        <Button variant="ghost" onClick={onRecomecar}>
          Enviar outro arquivo
        </Button>
        <Button variant="secondary" onClick={onRemapear}>
          <ArrowLeft className="h-4 w-4" aria-hidden /> Mudar o mapeamento
        </Button>
        <Button variant="secondary" onClick={() => void pendencias()} loading={baixando}>
          <Download className="h-4 w-4" aria-hidden /> Pendências (CSV)
        </Button>
        <Button onClick={() => setConfirmar(true)} disabled={!entram && !c.iguais}>
          <Play className="h-4 w-4" aria-hidden /> Aplicar
        </Button>
      </Acoes>
      <Dialog
        open={confirmar}
        onOpenChange={setConfirmar}
        title="Aplicar a importação?"
        description={daPessoa ? 'Grava no cadastro em lotes; se parar no meio, é retomada de onde parou, sem repetir nada.' : 'Grava em lotes; se parar no meio, é retomada de onde parou, sem repetir nada.'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmar(false)}>
              Cancelar
            </Button>
            <Button onClick={() => void aplicar()} loading={aplicando}>
              Aplicar agora
            </Button>
          </>
        }
      >
        {daPessoa ? (
          <ul className="list-inside list-disc space-y-1 text-sm text-slate-700">
            <li>{c.novos.toLocaleString('pt-BR')} cadastro(s) novo(s)</li>
            <li>{c.alterados.toLocaleString('pt-BR')} cadastro(s) atualizado(s) (só os campos que mudaram no sistema anterior)</li>
            <li>{c.vinculados.toLocaleString('pt-BR')} cadastro(s) que já existiam, vinculados (só os campos vazios são completados)</li>
            <li>{(c.recusados + c.duplicadosNoArquivo + c.duplicadosNaBase).toLocaleString('pt-BR')} linha(s) recusada(s) ou duplicada(s) ficam de fora</li>
          </ul>
        ) : (
          <ul className="list-inside list-disc space-y-1 text-sm text-slate-700">
            <li>
              Novos: {fmt(c.novos)} {plural}
            </li>
            <li>Alterados: {fmt(c.alterados)} (só o que mudou no sistema anterior)</li>
            {c.vinculados > 0 && <li>Já existiam no OmniSaúde, vinculados: {fmt(c.vinculados)}</li>}
            {(c.extras?.conflitos ?? 0) > 0 && <li>Com conflito de vaga: {fmt(c.extras!.conflitos!)} (entram e ficam nas pendências)</li>}
            <li>Ficam de fora (recusados ou duplicados): {fmt(c.recusados + c.duplicadosNoArquivo + c.duplicadosNaBase)}</li>
          </ul>
        )}
      </Dialog>
    </div>
  );
}

// ─── 6. Aplicação ─────────────────────────────────────────────────────────────

export function EtapaAplicacao({ imp, onResposta }: { imp: DetalheMigracao; onResposta: (d: DetalheMigracao | MigracaoEmAndamento) => void }) {
  const toast = useToast();
  const [retomando, setRetomando] = useState(false);
  const [encerrando, setEncerrando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const decorrido = useDecorrido(imp.processamento?.desde);
  const pct = percentual(imp.progresso);
  const parada = interrompida(imp);
  async function retomar() {
    setRetomando(true);
    setErro(null);
    try {
      onResposta(await api.post<DetalheMigracao | MigracaoEmAndamento>(`/migracao/importacoes/${imp.id}/aplicar`));
    } catch (err) {
      setErro(errorMessage(err));
      const d = await recarregar(imp.id);
      if (d) onResposta(d);
    } finally {
      setRetomando(false);
    }
  }
  /** A saída para o erro que volta a cada retomada: o que foi gravado fica, o resto do arquivo não entra. */
  async function encerrar() {
    setEncerrando(true);
    setErro(null);
    try {
      onResposta(await api.post<DetalheMigracao>(`/migracao/importacoes/${imp.id}/descartar`));
      toast.info('Aplicação encerrada: o que já foi gravado ficou.');
    } catch (err) {
      setConfirmar(false);
      setErro(errorMessage(err));
      const d = await recarregar(imp.id);
      if (d && d.status !== imp.status) onResposta(d);
    } finally {
      setEncerrando(false);
    }
  }
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-700">
          <span>
            {(imp.progresso?.processados ?? 0).toLocaleString('pt-BR')} de {(imp.progresso?.total ?? 0).toLocaleString('pt-BR')} linhas
          </span>
          <span className="font-semibold tabular-nums">{pct}%</span>
        </div>
        <div role="progressbar" aria-label="Progresso da aplicação" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-3 w-full overflow-hidden rounded-full bg-slate-200">
          <div className={parada ? 'h-full bg-amber-600' : 'h-full bg-brand-600 transition-[width]'} style={{ width: `${pct}%` }} />
        </div>
      </div>
      {parada ? (
        <Alert tone="warn" title="A aplicação parou no meio">
          <p>{imp.erro?.mensagem ?? 'A aplicação foi interrompida.'}</p>
          <p className="mt-1">O que já foi gravado fica; ao retomar, ela continua da linha em que parou. Se o erro voltar a cada retomada, encerre a aplicação: as outras importações ficam liberadas.</p>
        </Alert>
      ) : (
        <p className="text-sm text-slate-600">Gravando em lotes{decorrido ? ` há ${decorrido}` : ''}. Pode sair desta tela: a aplicação continua no servidor e aparece no histórico.</p>
      )}
      {imp.resultado && (
        <p className="text-sm text-slate-700">
          Até agora: {imp.resultado.novos.toLocaleString('pt-BR')} novos, {imp.resultado.alterados.toLocaleString('pt-BR')} alterados, {imp.resultado.vinculados.toLocaleString('pt-BR')} vinculados,{' '}
          {imp.resultado.recusados.toLocaleString('pt-BR')} recusados, em {imp.resultado.lotes.toLocaleString('pt-BR')} lote(s).
        </p>
      )}
      {erro && <Alert tone="error">{erro}</Alert>}
      {parada && (
        <Acoes>
          <Button variant="ghost" className="text-red-700 hover:bg-red-50" onClick={() => setConfirmar(true)} disabled={retomando}>
            Encerrar sem terminar
          </Button>
          <Button onClick={() => void retomar()} loading={retomando} disabled={encerrando}>
            <RotateCcw className="h-4 w-4" aria-hidden /> Retomar a aplicação
          </Button>
        </Acoes>
      )}
      <Dialog
        open={confirmar}
        onOpenChange={setConfirmar}
        title="Encerrar a aplicação sem terminar?"
        description="Use quando o erro voltar a cada retomada. Não dá para desfazer."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmar(false)}>
              Voltar
            </Button>
            <Button variant="danger" onClick={() => void encerrar()} loading={encerrando}>
              Encerrar a aplicação
            </Button>
          </>
        }
      >
        <ul className="list-inside list-disc space-y-1 text-sm text-slate-700">
          <li>O que já foi gravado fica: {gravadoAteAgora(imp.resultado, imp.entidade)}.</li>
          <li>O resto do arquivo não entra, e o arquivo guardado é apagado.</li>
          <li>As outras importações de {imp.entidade === 'PESSOAS' ? 'pessoas' : (ENTIDADES_MIGRACAO[imp.entidade]?.plural ?? 'registros')} deste sistema ficam liberadas.</li>
          <li>Para terminar a carga, corrija o arquivo e envie de novo: o que já entrou aparece como igual, sem duplicar.</li>
        </ul>
      </Dialog>
    </div>
  );
}

// ─── 7. Conferência ───────────────────────────────────────────────────────────

/**
 * Uma tabela de totais do OmniSaúde para comparar com um relatório do legado (os agendamentos por mês e situação; as
 * cotas e as utilizadas do AG04; os atendimentos por mês e profissional; os encaminhamentos por mês e destino): os
 * números de cada linha e, na coluna escolhida (de início, a do AG07, as cotas ou o total), o campo para o número do
 * relatório do legado, com a diferença na hora. O que se digita fica só nesta tela; o CSV da conferência leva os
 * números do OmniSaúde.
 */
export function TabelaDoLegado({ tabela }: { tabela: TabelaConferencia }) {
  const coluna0 = ['AG07', 'COTAS', 'TOTAL'].map((k) => tabela.colunas.find((c) => c.chave === k)).find((c) => c) ?? tabela.colunas[0];
  const padrao = coluna0?.chave ?? '';
  const [coluna, setColuna] = useState(padrao);
  const [digitados, setDigitados] = useState<Record<string, Record<string, string>>>({});
  const daColuna = digitados[coluna] ?? {};
  const cmp = comparacaoComLegado(tabela, coluna, daColuna);
  const rotuloColuna = tabela.colunas.find((c) => c.chave === coluna)?.rotulo ?? coluna;
  const comDica = tabela.colunas.filter((c) => c.dica);
  const id = `mig-legado-${tabela.chave}`;
  const numero = (v: number | null) => (v === null ? '—' : fmt(v));
  const tomDaDiferenca = (d: number | null) => (d === null ? 'text-sm text-slate-600' : d ? 'text-sm font-medium text-red-800' : 'text-sm font-medium text-emerald-800');
  return (
    <Card>
      <CardHeader title={tabela.titulo} description={tabela.descricao} />
      {!tabela.linhas.length ? (
        <p className="px-4 py-6 text-center text-sm text-slate-600">Nenhum registro desta importação no período.</p>
      ) : (
        <>
          <Table>
            <caption className="sr-only">{tabela.titulo}</caption>
            <THead>
              <tr>
                <TH>{tabela.rotuloLinha}</TH>
                {tabela.colunas.map((c) => (
                  <TH key={c.chave} className="text-right">
                    {c.rotulo}
                  </TH>
                ))}
              </tr>
            </THead>
            <TBody>
              {tabela.linhas.map((l) => (
                <TR key={l.chave}>
                  <TD className="whitespace-nowrap text-sm font-medium">{l.rotulo}</TD>
                  {l.valores.map((v, k) => (
                    <TD key={k} className="text-right tabular-nums">
                      {numero(v)}
                    </TD>
                  ))}
                </TR>
              ))}
              <TR className="bg-slate-50">
                <TD className="text-sm font-semibold">Total</TD>
                {tabela.total.map((v, k) => (
                  <TD key={k} className="text-right font-semibold tabular-nums">
                    {numero(v)}
                  </TD>
                ))}
              </TR>
            </TBody>
          </Table>
          {comDica.length > 0 && (
            <ul className="space-y-0.5 px-4 py-2 text-xs text-slate-600">
              {comDica.map((c) => (
                <li key={c.chave}>
                  <span className="font-medium">{c.rotulo}:</span> {c.dica}.
                </li>
              ))}
            </ul>
          )}
          <CardBody className="space-y-3 border-t border-slate-100">
            <Field label="Comparar com o relatório do legado" htmlFor={`${id}-coluna`} hint="Digite o número do relatório do sistema anterior em cada mês: a diferença aparece na hora." className="max-w-sm">
              <Select id={`${id}-coluna`} value={coluna} onChange={(e) => setColuna(e.target.value)}>
                {tabela.colunas.map((c) => (
                  <option key={c.chave} value={c.chave}>
                    {c.rotulo}
                  </option>
                ))}
              </Select>
            </Field>
            <Table>
              <caption className="sr-only">
                {rotuloColuna}: o OmniSaúde e o relatório do legado, por {tabela.rotuloLinha.toLowerCase()}
              </caption>
              <THead>
                <tr>
                  <TH>{tabela.rotuloLinha}</TH>
                  <TH className="text-right">OmniSaúde</TH>
                  <TH>No legado</TH>
                  <TH>Diferença</TH>
                </tr>
              </THead>
              <TBody>
                {cmp.linhas.map((l) => {
                  const texto = daColuna[l.chave] ?? '';
                  return (
                    <TR key={l.chave} className={l.diferenca ? 'bg-red-50' : undefined}>
                      <TD className="whitespace-nowrap text-sm font-medium">{l.rotulo}</TD>
                      <TD className="text-right tabular-nums">{numero(l.omni)}</TD>
                      <TD>
                        <Input
                          className="w-28 text-right"
                          inputMode="numeric"
                          aria-label={`${rotuloColuna} no legado, ${l.rotulo}`}
                          aria-invalid={texto.trim() !== '' && l.legado === null ? true : undefined}
                          value={texto}
                          onChange={(e) => setDigitados({ ...digitados, [coluna]: { ...daColuna, [l.chave]: e.target.value } })}
                        />
                      </TD>
                      <TD className={tomDaDiferenca(l.diferenca)}>{texto.trim() !== '' && l.legado === null ? 'Digite só o número' : textoDaDiferenca(l.diferenca)}</TD>
                    </TR>
                  );
                })}
                <TR className="bg-slate-50">
                  <TD className="text-sm font-semibold">Total</TD>
                  <TD className="text-right font-semibold tabular-nums">{numero(cmp.total.omni)}</TD>
                  <TD className="text-right font-semibold tabular-nums">{numero(cmp.total.legado)}</TD>
                  <TD className={tomDaDiferenca(cmp.total.diferenca)}>{textoDaDiferenca(cmp.total.diferenca)}</TD>
                </TR>
              </TBody>
            </Table>
          </CardBody>
        </>
      )}
    </Card>
  );
}

/**
 * Os avisos decididos na aplicação (os conflitos de vaga dos agendamentos de hoje em diante, as unidades externas
 * criadas, o atendimento sem a ligação com o agendamento, o que mudou no OmniSaúde...).
 */
function AvisosDaAplicacao({ avisos, entidade }: { avisos: AvisoMigracao[]; entidade: EntidadeMigracao }) {
  const lista = useMostrar(avisos.length);
  return (
    <Card>
      <CardHeader title={`Avisos da aplicação (${fmt(avisos.length)})`} description={avisoDaAplicacao(entidade)} />
      <Table>
        <caption className="sr-only">Avisos decididos na aplicação, por linha do arquivo</caption>
        <THead>
          <tr>
            <TH className="text-right">Linha</TH>
            <TH>Código</TH>
            <TH>Aviso</TH>
            <TH>Valor no arquivo</TH>
          </tr>
        </THead>
        <TBody>
          {avisos.slice(0, lista.visiveis).map((a, i) => (
            <TR key={`${a.linha}-${a.motivo}-${i}`}>
              <TD className="text-right tabular-nums">{a.linha}</TD>
              <TD className="text-sm">{a.codigo ?? '—'}</TD>
              <TD className="text-sm">{MOTIVOS_AVISO[a.motivo] ?? a.motivo}</TD>
              <TD className="break-all text-sm">{a.valor ?? '—'}</TD>
            </TR>
          ))}
        </TBody>
      </Table>
      <MaisLinhas visiveis={lista.visiveis} total={avisos.length} mais={lista.mais} />
    </Card>
  );
}

export function EtapaConferencia({ imp, onAtualizada, onRecomecar }: { imp: DetalheMigracao; onAtualizada: (c: ConferenciaMigracao) => void; onRecomecar: () => void }) {
  const toast = useToast();
  const { dataHora } = useDataHora();
  const [aba, setAba] = useState(() => imp.conferencia?.quebras[0]?.dimensao ?? 'SEXO');
  const [refazendo, setRefazendo] = useState(false);
  const [baixando, setBaixando] = useState<'conferencia' | 'pendencias' | null>(null);
  const c = imp.conferencia;
  if (!c) return <Alert tone="warn">A conferência ainda não foi gerada.</Alert>;
  const t = c.totais;
  const r = imp.resultado;
  // As entidades da agenda dizem o que a origem e o destino contam (os agendamentos no arquivo e no OmniSaúde...).
  const rot = c.rotulos;

  async function refazer() {
    setRefazendo(true);
    try {
      onAtualizada(await api.post<ConferenciaMigracao>(`/migracao/importacoes/${imp.id}/conferencia`));
      toast.success('Conferência refeita com o cadastro de agora.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRefazendo(false);
    }
  }
  async function download(qual: 'conferencia' | 'pendencias') {
    setBaixando(qual);
    try {
      await baixar(`/migracao/importacoes/${imp.id}/${qual}.csv`, `${qual}.csv`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBaixando(null);
    }
  }

  return (
    <div className="space-y-4">
      <div
        className={
          t.confere ? 'flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900' : 'flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-900'
        }
      >
        {t.confere ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />}
        <div className="text-sm">
          <p className="font-semibold">{t.confere ? 'Confere: a diferença está toda explicada' : `Não confere: ${t.naoExplicada.toLocaleString('pt-BR')} sem explicação`}</p>
          {rot ? (
            <p>
              {rot.origem}: {fmt(t.origem)}. {rot.destino}: {fmt(t.destino)}. A diferença de {fmt(t.diferenca)} vem de {fmt(t.recusados)} recusado(s) e {fmt(t.duplicados)} duplicado(s)
              {t.unificados ? `, e de ${fmt(t.unificados)} código(s) ligados ao mesmo registro de outro` : ''}.
            </p>
          ) : (
            <p>
              {t.origem.toLocaleString('pt-BR')} linha(s) no arquivo e {t.destino.toLocaleString('pt-BR')} pessoa(s) no OmniSaúde ligadas a elas (sem os cadastros unificados). A diferença de{' '}
              {t.diferenca.toLocaleString('pt-BR')} vem de {t.recusados.toLocaleString('pt-BR')} recusada(s), {t.duplicados.toLocaleString('pt-BR')} duplicada(s) e {t.unificados.toLocaleString('pt-BR')} unificada(s)
              depois.
            </p>
          )}
          <p className="mt-1 text-xs">
            {rot ? (
              <>Gerada em {dataHora(c.geradaEm)}.</>
            ) : (
              <>
                Gerada em {dataHora(c.geradaEm)}; idade calculada em {fmtDate(c.referencia)}. Todas as pessoas no OmniSaúde: {(t.pessoasNaBase ?? 0).toLocaleString('pt-BR')}.
              </>
            )}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={rot?.origem ?? 'Linhas no arquivo'} value={t.origem.toLocaleString('pt-BR')} />
        <Stat label={rot ? 'Recusados' : 'Recusadas'} value={t.recusados.toLocaleString('pt-BR')} tone={t.recusados ? 'bad' : 'default'} />
        <Stat label={rot ? 'Duplicados' : 'Duplicadas'} value={t.duplicados.toLocaleString('pt-BR')} tone={t.duplicados ? 'warn' : 'default'} />
        <Stat
          label={rot?.destino ?? 'Pessoas no OmniSaúde'}
          value={t.destino.toLocaleString('pt-BR')}
          hint={t.unificados ? `${t.unificados.toLocaleString('pt-BR')} ${rot ? 'no mesmo registro de outro código' : 'unificada(s) depois'}` : undefined}
          tone="good"
        />
      </div>
      {r && (
        <p className="text-sm text-slate-700">
          Resultado da aplicação: {r.novos.toLocaleString('pt-BR')} novos, {r.alterados.toLocaleString('pt-BR')} alterados, {r.iguais.toLocaleString('pt-BR')} iguais, {r.vinculados.toLocaleString('pt-BR')}{' '}
          {rot ? 'que já existiam' : 'já cadastrados'} (vinculados), em {r.lotes.toLocaleString('pt-BR')} lote(s){imp.aplicadoPor ? `, por ${imp.aplicadoPor}` : ''}
          {imp.concluidoEm ? ` em ${dataHora(imp.concluidoEm)}` : ''}.
        </p>
      )}
      <Card>
        <Tabs value={aba} onValueChange={setAba} tabs={c.quebras.map((q) => ({ value: q.dimensao, label: q.rotulo }))} aria-label="Quebras da conferência" className="p-2">
          {c.quebras.map((q) => (
            <TabPanel key={q.dimensao} value={q.dimensao}>
              <Table>
                <caption className="sr-only">Conferência por {q.rotulo.toLowerCase()}: origem, destino e o que explica a diferença</caption>
                <THead>
                  <tr>
                    <TH>{q.rotulo}</TH>
                    <TH className="text-right">Origem</TH>
                    <TH className="text-right">Destino</TH>
                    <TH className="text-right">Diferença</TH>
                    <TH>Explicação</TH>
                  </tr>
                </THead>
                <TBody>
                  {q.linhas.map((l) => (
                    <TR key={l.categoria} className={l.naoExplicada ? 'bg-red-50' : undefined}>
                      <TD className="text-sm font-medium">{l.rotulo}</TD>
                      <TD className="text-right tabular-nums">{l.origem.toLocaleString('pt-BR')}</TD>
                      <TD className="text-right tabular-nums">{l.destino.toLocaleString('pt-BR')}</TD>
                      <TD className="text-right tabular-nums">{l.diferenca.toLocaleString('pt-BR')}</TD>
                      <TD className={l.naoExplicada ? 'text-sm font-medium text-red-800' : 'text-sm text-slate-700'}>{explicacaoDaLinha(l)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </TabPanel>
          ))}
        </Tabs>
      </Card>
      {c.tabelas?.map((tab) => (
        <TabelaDoLegado key={tab.chave} tabela={tab} />
      ))}
      {!!r?.avisosNaAplicacao?.length && <AvisosDaAplicacao avisos={r.avisosNaAplicacao} entidade={imp.entidade} />}
      <p className="text-xs text-slate-600">PDF e Excel da conferência chegam com o motor de relatórios (entrega 4). Por enquanto, o CSV abre no Excel.</p>
      <Acoes>
        <Button variant="ghost" onClick={onRecomecar}>
          Nova importação
        </Button>
        <Button variant="secondary" onClick={() => void download('pendencias')} loading={baixando === 'pendencias'}>
          <Download className="h-4 w-4" aria-hidden /> Pendências (CSV)
        </Button>
        {imp.ultimaAplicada && (
          <Button variant="secondary" onClick={() => void refazer()} loading={refazendo}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Refazer a conferência
          </Button>
        )}
        <Button onClick={() => void download('conferencia')} loading={baixando === 'conferencia'}>
          <Download className="h-4 w-4" aria-hidden /> Conferência (CSV)
        </Button>
      </Acoes>
    </div>
  );
}
