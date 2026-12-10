'use client';

import type { AcaoFechamento, ItemAtendimento, ListaAtendimentos, PreviaFechamento, ResultadoFechamento, Role, Permission } from '@omnisaude/shared';
import { CalendarCheck, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useDepoisDe } from '@/components/agenda/hooks';
import { fmtDiaLongo } from '@/components/agenda/agenda-regras';
import { SeloDoAtendimento } from '@/components/atendimento/cabecalho';
import { useDataHora } from '@/components/consolidacao/fuso';
import { desfechosDoEncerramento, horaNoFuso, linhaDoResponsavel, marcasDaLinha, rotuloDoAgendamento, totalDePaginas } from '@/components/atendimento/regras';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, Stat } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Alert, Spinner } from '@/components/ui/misc';
import { useToast } from '@/components/ui/toast';
import { useApi } from '@/lib/hooks';
import { CancelarAbertoDialog, EncerrarAbertoDialog, EvasaoAbertoDialog, FecharDiaDialog } from './dialogos';
import { acoesDoAberto, consultaDaPrevia, consultaDosAbertos, linhasDoResumo, mensagemDoFechamento, numerosDaPrevia, rotuloDoFechamento, textoDoFechado, type AcaoDoAberto } from './regras';

type Dialogo = { acao: Exclude<AcaoFechamento, 'MANTER'>; item: ItemAtendimento } | { acao: 'FECHAR' } | null;

/**
 * Fechar o dia (docs/ATENDIMENTO.md, 8.3): a prévia (faltas a lançar, ainda no horário, abertos do dia e pendentes de
 * antes), a lista dos atendimentos abertos com as ações de acoesDoFechamento feitas ali mesmo (encerrar, cancelar,
 * evasão; "Deixar aberto" só marca a decisão na tela) e "Lançar as faltas e fechar o dia", com o resumo. O dia fechado
 * mostra quando e por quem; fechar de novo só lança o que faltar.
 */
export function FecharODia({
  data,
  fuso,
  sessao,
  busca,
  onBusca,
  onMudou,
}: {
  data: string;
  fuso: string;
  sessao: { papel: Role; permissoes: readonly Permission[] };
  /** A busca nos abertos (nome ou número do atendimento): "Resolver", no resultado da chegada, chega com o número. */
  busca: string;
  onBusca: (texto: string) => void;
  /** Uma ação mudou o dia (a lista das chegadas recarrega). */
  onMudou: () => void;
}) {
  const toast = useToast();
  const [versao, setVersao] = useState(0);
  const [pagina, setPagina] = useState(1);
  const [dialogo, setDialogo] = useState<Dialogo>(null);
  const [mantidos, setMantidos] = useState<ReadonlySet<string>>(new Set());
  const [ultimo, setUltimo] = useState<ResultadoFechamento | null>(null);
  const texto = useDepoisDe(busca, 400);
  const previa = useApi<PreviaFechamento>(consultaDaPrevia(data), [versao]);
  const abertos = useApi<ListaAtendimentos>(consultaDosAbertos(data, texto, pagina), [versao]);
  const p = previa.data && previa.data.data === data ? previa.data : null;
  const lista = abertos.data;
  const paginas = lista ? totalDePaginas(lista.total, lista.porPagina) : 1;
  const desfechos = desfechosDoEncerramento(sessao, false);
  const { data: formatarData } = useDataHora();

  const voltarAosAbertos = () => document.getElementById('fechar-abertos');
  // Depois de uma ação, o atendimento sai da lista com os botões dele: o foco perdido vai ao título dos abertos.
  const focarDepois = useRef(false);
  const mudou = () => {
    focarDepois.current = true;
    setVersao((v) => v + 1);
    onMudou();
  };
  useEffect(() => {
    if (!focarDepois.current || abertos.loading) return;
    focarDepois.current = false;
    if (!document.activeElement || document.activeElement === document.body) voltarAosAbertos()?.focus();
  }, [abertos.data, abertos.loading]);
  const alternarMantido = (id: string) =>
    setMantidos((s) => {
      const novo = new Set(s);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  const abrir = (item: ItemAtendimento, a: AcaoDoAberto) => {
    if (a.acao === 'MANTER') return alternarMantido(item.id);
    setDialogo({ acao: a.acao, item });
  };

  return (
    <div className="flex flex-col gap-4">
      {previa.error && !p ? (
        <Alert tone="error">
          {previa.error}{' '}
          <Button variant="link" size="sm" onClick={() => void previa.reload()}>
            Tentar de novo
          </Button>
        </Alert>
      ) : !p ? (
        <Spinner label="Carregando a prévia do fechamento…" />
      ) : (
        <>
          {p.fechamento && (
            <Alert tone="success" title={textoDoFechado(p.fechamento, fuso)}>
              Fechar de novo só lança as faltas que faltarem (de quem ainda estava no horário).
            </Alert>
          )}
          <section aria-labelledby="fechar-previa" className="flex flex-col gap-2">
            <h2 id="fechar-previa" className="text-sm font-semibold text-slate-700">
              Prévia de {fmtDiaLongo(data)}
            </h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {numerosDaPrevia(p).map((n) => (
                <Stat key={n.chave} label={n.rotulo} value={n.valor} hint={n.dica} tone={n.tom} />
              ))}
            </div>
          </section>
        </>
      )}

      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 id="fechar-abertos" tabIndex={-1} className="text-base font-semibold text-slate-900">
              Atendimentos abertos
            </h2>
            <label className="relative w-full sm:w-72">
              <span className="sr-only">Buscar nos abertos pelo nome ou pelo número do atendimento</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden />
              <Input
                id="fechar-busca"
                type="search"
                className="pl-9"
                placeholder="Nome ou número do atendimento"
                value={busca}
                maxLength={100}
                onChange={(e) => {
                  onBusca(e.target.value);
                  setPagina(1);
                }}
              />
            </label>
          </div>
          <p className="text-sm text-slate-700">
            Para cada um: encerre (com o desfecho), cancele (aberto por engano, com o motivo), marque a evasão (saiu sem terminar) ou deixe aberto. O fechamento não muda
            os abertos: eles entram no resumo.
          </p>
          {abertos.error && !lista ? (
            <Alert tone="error">
              {abertos.error}{' '}
              <Button variant="link" size="sm" onClick={() => void abertos.reload()}>
                Tentar de novo
              </Button>
            </Alert>
          ) : !lista ? (
            <Spinner label="Carregando os abertos…" />
          ) : lista.itens.length === 0 ? (
            <p className="rounded-lg bg-slate-50 px-3 py-4 text-center text-sm text-slate-700">{texto.trim() ? 'Nenhum atendimento aberto com essa busca.' : 'Nenhum atendimento aberto: o dia está pronto para fechar.'}</p>
          ) : (
            <ul className="flex flex-col gap-2" aria-label="Atendimentos abertos">
              {lista.itens.map((i) => (
                <li key={i.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words">
                        <span className="font-medium text-slate-900">{i.paciente.nome}</span>
                        <span className="text-slate-700"> · atendimento nº {i.codigo}</span>
                      </p>
                      <p className="break-words text-xs text-slate-700">
                        {[horaNoFuso(i.inicio, fuso), rotuloDoAgendamento(i.agendamento) ?? 'Sem agendamento', linhaDoResponsavel(i)].join(' · ')}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <SeloDoAtendimento exibida={i.exibida} />
                        {marcasDaLinha(i, formatarData).map((m) => (
                          <Badge key={m.rotulo} tone={m.tom} title={m.dica ?? undefined}>
                            {m.rotulo}
                            {m.dica && <span className="sr-only">: {m.dica}</span>}
                          </Badge>
                        ))}
                        {mantidos.has(i.id) && <Badge tone="blue">Fica aberto</Badge>}
                      </div>
                    </div>
                  </div>
                  <AcoesDoAberto item={i} mantido={mantidos.has(i.id)} onAcao={(a) => abrir(i, a)} />
                </li>
              ))}
            </ul>
          )}
          {lista && paginas > 1 && (
            <nav aria-label="Páginas dos abertos" className="flex items-center justify-between gap-2 text-sm">
              <Button variant="secondary" size="sm" disabled={pagina <= 1} onClick={() => setPagina((n) => n - 1)}>
                Anterior
              </Button>
              <span className="text-slate-700">
                Página {pagina} de {paginas}
              </span>
              <Button variant="secondary" size="sm" disabled={pagina >= paginas} onClick={() => setPagina((n) => n + 1)}>
                Seguinte
              </Button>
            </nav>
          )}
        </CardBody>
      </Card>

      {p && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p className="text-sm text-slate-700">Quem chegar depois do fechamento, no mesmo dia, entra pela chegada tardia (na lista das chegadas).</p>
          <Button onClick={() => setDialogo({ acao: 'FECHAR' })}>
            <CalendarCheck className="h-4 w-4" aria-hidden /> {rotuloDoFechamento(p.faltasALancar)}
          </Button>
        </div>
      )}

      {ultimo && (
        <section aria-labelledby="fechar-resumo" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <h2 id="fechar-resumo" tabIndex={-1} className="text-sm font-semibold text-slate-900">
            Resumo do fechamento
          </h2>
          <p className="text-sm text-slate-800">{mensagemDoFechamento(ultimo)}</p>
          <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {linhasDoResumo(ultimo.fechamento.resumo).map((l) => (
              <div key={l.rotulo} className="flex justify-between gap-3 border-b border-emerald-100 py-1">
                <dt className="text-slate-700">{l.rotulo}</dt>
                <dd className="font-medium tabular-nums text-slate-900">{l.valor}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {dialogo?.acao === 'ENCERRAR' && <EncerrarAbertoDialog item={dialogo.item} desfechos={desfechos} voltarFoco={voltarAosAbertos} onFechar={() => setDialogo(null)} onFeito={mudou} />}
      {dialogo?.acao === 'CANCELAR' && <CancelarAbertoDialog item={dialogo.item} voltarFoco={voltarAosAbertos} onFechar={() => setDialogo(null)} onFeito={mudou} />}
      {dialogo?.acao === 'EVASAO' && <EvasaoAbertoDialog item={dialogo.item} voltarFoco={voltarAosAbertos} onFechar={() => setDialogo(null)} onFeito={mudou} />}
      {dialogo?.acao === 'FECHAR' && p && (
        <FecharDiaDialog
          previa={p}
          dia={fmtDiaLongo(data)}
          voltarFoco={voltarAosAbertos}
          onFechar={() => setDialogo(null)}
          onFeito={(r) => {
            setUltimo(r);
            toast.success(mensagemDoFechamento(r));
            mudou();
            setTimeout(() => document.getElementById('fechar-resumo')?.focus(), 0);
          }}
        />
      )}
    </div>
  );
}

/** Os botões das ações do aberto: as que valem, a sugerida em destaque, e as que não valem desabilitadas com o motivo. */
function AcoesDoAberto({ item, mantido, onAcao }: { item: ItemAtendimento; mantido: boolean; onAcao: (a: AcaoDoAberto) => void }) {
  const acoes = acoesDoAberto(item.acoes);
  const motivos = acoes.filter((a) => !a.permitida && a.motivo);
  const idMotivos = `aberto-${item.id}-motivos`;
  return (
    <div className="mt-2 flex flex-col gap-1">
      <div className="flex flex-wrap gap-2" role="group" aria-label={`Ações do atendimento nº ${item.codigo}`}>
        {acoes.map((a) =>
          a.acao === 'MANTER' ? (
            <Button key={a.acao} size="sm" variant="ghost" aria-pressed={mantido} onClick={() => onAcao(a)}>
              {a.rotulo}
            </Button>
          ) : (
            <Button
              key={a.acao}
              size="sm"
              variant={a.sugerida ? 'primary' : 'secondary'}
              disabled={!a.permitida}
              aria-describedby={!a.permitida && a.motivo ? idMotivos : undefined}
              onClick={() => onAcao(a)}
            >
              {a.rotulo}
            </Button>
          ),
        )}
      </div>
      {motivos.length > 0 && (
        <ul id={idMotivos} className="text-xs text-slate-700">
          {motivos.map((a) => (
            <li key={a.acao}>
              {a.rotulo.split(' (')[0]}: {a.motivo}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
