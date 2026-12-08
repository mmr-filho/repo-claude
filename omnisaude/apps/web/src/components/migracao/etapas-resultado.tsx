'use client';

import { MOTIVOS_AVISO, type ConferenciaMigracao, type DetalheMigracao, type MigracaoEmAndamento, type PreviaMigracao } from '@omnisaude/shared';
import { ArrowLeft, CheckCircle2, Download, Play, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, Stat } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Alert, Spinner } from '@/components/ui/misc';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { useDataHora } from '@/components/consolidacao/fuso';
import { api, errorMessage, saveBlob } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { Acoes } from './etapas-envio';
import { explicacaoDaLinha, gravadoAteAgora, interrompida, motivosContados, numerosDaPrevia, percentual, textoDoCriterio } from './regras';

const POR_PAGINA = 100;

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

function ListasDaPrevia({ previa, comLinksDeFicha }: { previa: PreviaMigracao; comLinksDeFicha: boolean }) {
  const [aba, setAba] = useState('recusados');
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
  const abas = [
    { value: 'recusados', label: `Recusados (${previa.recusados.length.toLocaleString('pt-BR')})` },
    { value: 'duplicados', label: `Duplicados (${previa.duplicados.length.toLocaleString('pt-BR')})` },
    { value: 'vinculados', label: `Já cadastrados (${previa.vinculados.length.toLocaleString('pt-BR')})` },
    { value: 'alterados', label: `Alterados (${previa.alterados.length.toLocaleString('pt-BR')})` },
    { value: 'novos', label: `Novos (${previa.novos.length.toLocaleString('pt-BR')})` },
    { value: 'possiveis', label: `Possíveis duplicidades (${previa.possiveisDuplicidades.length.toLocaleString('pt-BR')})` },
    { value: 'avisos', label: `Avisos (${previa.avisos.length.toLocaleString('pt-BR')})` },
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
                <caption className="sr-only">Linhas duplicadas: não viram cadastro; o código fica no vínculo da primeira</caption>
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
                        {d.onde === 'ARQUIVO' ? `Linha ${d.linhaOriginal} (código ${d.codigoOriginal})` : `Cadastro já ligado ao código ${d.codigoOriginal}`}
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
        <TabPanel value="avisos">
          {!previa.avisos.length ? (
            vazio('Nenhum aviso.')
          ) : (
            <>
              <Table>
                <caption className="sr-only">Linhas que entram com aviso: o campo ficou vazio ou cortado</caption>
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

function Numeros({ contagens }: { contagens: NonNullable<DetalheMigracao['contagens']> }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {numerosDaPrevia(contagens).map((x) => (
        <Stat key={x.chave} label={x.rotulo} value={x.valor.toLocaleString('pt-BR')} hint={x.dica} tone={x.tom} />
      ))}
    </div>
  );
}

function Motivos({ contagens }: { contagens: NonNullable<DetalheMigracao['contagens']> }) {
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
          <p className="text-xs">A linha entra; o campo fica vazio ou cortado.</p>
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
        <p className="text-center text-sm text-slate-600">O arquivo inteiro é lido e comparado com o cadastro, sem gravar nada. Pode sair desta tela: a prévia continua no servidor e aparece no histórico.</p>
      </div>
    );
  const c = imp.contagens!;
  const entram = c.novos + c.alterados + c.vinculados;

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
      <Numeros contagens={c} />
      <Motivos contagens={c} />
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
      {imp.previa && <ListasDaPrevia previa={imp.previa} comLinksDeFicha />}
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
        description="Grava no cadastro em lotes; se parar no meio, é retomada de onde parou, sem repetir nada."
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
        <ul className="list-inside list-disc space-y-1 text-sm text-slate-700">
          <li>{c.novos.toLocaleString('pt-BR')} cadastro(s) novo(s)</li>
          <li>{c.alterados.toLocaleString('pt-BR')} cadastro(s) atualizado(s) (só os campos que mudaram no sistema anterior)</li>
          <li>{c.vinculados.toLocaleString('pt-BR')} cadastro(s) que já existiam, vinculados (só os campos vazios são completados)</li>
          <li>{(c.recusados + c.duplicadosNoArquivo + c.duplicadosNaBase).toLocaleString('pt-BR')} linha(s) recusada(s) ou duplicada(s) ficam de fora</li>
        </ul>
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
          <li>O que já foi gravado fica: {gravadoAteAgora(imp.resultado)}.</li>
          <li>O resto do arquivo não entra, e o arquivo guardado é apagado.</li>
          <li>As outras importações de {imp.entidade === 'PESSOAS' ? 'pessoas' : 'registros'} deste sistema ficam liberadas.</li>
          <li>Para terminar a carga, corrija o arquivo e envie de novo: o que já entrou aparece como igual, sem duplicar.</li>
        </ul>
      </Dialog>
    </div>
  );
}

// ─── 7. Conferência ───────────────────────────────────────────────────────────

export function EtapaConferencia({ imp, onAtualizada, onRecomecar }: { imp: DetalheMigracao; onAtualizada: (c: ConferenciaMigracao) => void; onRecomecar: () => void }) {
  const toast = useToast();
  const { dataHora } = useDataHora();
  const [aba, setAba] = useState('SEXO');
  const [refazendo, setRefazendo] = useState(false);
  const [baixando, setBaixando] = useState<'conferencia' | 'pendencias' | null>(null);
  const c = imp.conferencia;
  if (!c) return <Alert tone="warn">A conferência ainda não foi gerada.</Alert>;
  const t = c.totais;
  const r = imp.resultado;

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
          <p>
            {t.origem.toLocaleString('pt-BR')} linha(s) no arquivo e {t.destino.toLocaleString('pt-BR')} pessoa(s) no OmniSaúde ligadas a elas (sem os cadastros unificados). A diferença de{' '}
            {t.diferenca.toLocaleString('pt-BR')} vem de {t.recusados.toLocaleString('pt-BR')} recusada(s), {t.duplicados.toLocaleString('pt-BR')} duplicada(s) e {t.unificados.toLocaleString('pt-BR')} unificada(s)
            depois.
          </p>
          <p className="mt-1 text-xs">
            Gerada em {dataHora(c.geradaEm)}; idade calculada em {fmtDate(c.referencia)}. Todas as pessoas no OmniSaúde: {t.pessoasNaBase.toLocaleString('pt-BR')}.
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Linhas no arquivo" value={t.origem.toLocaleString('pt-BR')} />
        <Stat label="Recusadas" value={t.recusados.toLocaleString('pt-BR')} tone={t.recusados ? 'bad' : 'default'} />
        <Stat label="Duplicadas" value={t.duplicados.toLocaleString('pt-BR')} tone={t.duplicados ? 'warn' : 'default'} />
        <Stat label="Pessoas no OmniSaúde" value={t.destino.toLocaleString('pt-BR')} hint={t.unificados ? `${t.unificados.toLocaleString('pt-BR')} unificada(s) depois` : undefined} tone="good" />
      </div>
      {r && (
        <p className="text-sm text-slate-700">
          Resultado da aplicação: {r.novos.toLocaleString('pt-BR')} novos, {r.alterados.toLocaleString('pt-BR')} alterados, {r.iguais.toLocaleString('pt-BR')} iguais, {r.vinculados.toLocaleString('pt-BR')} já cadastrados
          (vinculados), em {r.lotes.toLocaleString('pt-BR')} lote(s){imp.aplicadoPor ? `, por ${imp.aplicadoPor}` : ''}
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
