'use client';

import { relatorioFixo, type ExecucaoRelatorio, type ModeloRelatorio, type RespostaCatalogo } from '@omnisaude/shared/relatorios';
import { History } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useConsulta } from '@/components/consolidacao/consulta';
import { estadoDaEspecificacao } from '@/components/relatorios/construtor-estado';
import { Construtor, type AberturaConstrutor } from '@/components/relatorios/construtor';
import { FormularioFixo, ListaDeFixos } from '@/components/relatorios/fixos';
import { PainelHistorico } from '@/components/relatorios/historico';
import { ExecucaoDeModelo, ListaDeModelos } from '@/components/relatorios/modelos';
import { useHojeDaTela } from '@/components/relatorios/controles';
import { aberturaDoEndereco, iaAtivaNoCatalogo } from '@/components/relatorios/ia-regras';
import { mensagemDaLeitura, podeNosRelatorios, type Repeticao } from '@/components/relatorios/relatorios-regras';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/card';
import { Alert, Spinner } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/toast';
import { moduloLigado } from '@/lib/nav';
import { useSession } from '@/lib/session';

type Aba = 'relatorios' | 'personalizados';

/** O que a aba "Relatórios Personalizados" mostra: a lista, um modelo aberto para rodar ou o construtor. */
type VistaModelos = { tipo: 'lista' } | { tipo: 'modelo'; id: string; chave: number; doHistorico?: ExecucaoRelatorio } | { tipo: 'construtor'; abertura: AberturaConstrutor; chave: number };
type VistaFixos = { id: string; periodo: { de: string; ate: string } | null; chave: number } | null;

let aberturas = 0;
const proxima = () => ++aberturas;

/**
 * Relatórios (Fase 1, entrega 3 do motor): os relatórios prontos e os modelos, cada aba com a busca, o construtor na
 * aba dos personalizados e o histórico num painel. O que cada papel vê e faz vem do catálogo (GET /relatorios/catalogo).
 */
export default function RelatoriosPage() {
  const session = useSession();
  const me = session.me;
  const toast = useToast();
  const entra = session.can('relatorios.ler', 'relatorios.personalizar');
  const ligado = !me || moduloLigado(me, 'relatorios');
  const catalogo = useConsulta<RespostaCatalogo>(entra && ligado ? '/relatorios/catalogo' : null);
  const pode = podeNosRelatorios(me?.permissions ?? [], catalogo.data);
  // O hoje da instituição vem do catálogo (o da API, que resolve os períodos); o relógio do aparelho, até ele chegar e,
  // com a página aberta, na virada do dia (os atalhos "Hoje" e "Este mês" passam ao dia novo sem recarregar).
  const hoje = useHojeDaTela(catalogo.data?.hoje, catalogo.data?.fusoHorario || me?.tenant.timeZone);
  const [aba, setAba] = useState<Aba>(pode.ler ? 'relatorios' : 'personalizados');
  const [fixo, setFixo] = useState<VistaFixos>(null);
  const [modelos, setModelos] = useState<VistaModelos>({ tipo: 'lista' });
  const [historico, setHistorico] = useState(false);
  // A lista dos modelos ganha o foco quando a pessoa volta a ela (não na abertura da página); na dos prontos, o "Abrir"
  // do relatório de onde ela voltou.
  const [voltouALista, setVoltouALista] = useState(false);
  const [voltouDoFixo, setVoltouDoFixo] = useState<string | null>(null);
  // O endereço pede a aba dos personalizados (?aba=personalizados) e o construtor com o painel da IA (&ia=1; o antigo /bi
  // leva para cá): lido uma vez, ao abrir, e o endereço volta ao limpo. O construtor espera o catálogo dizer se a IA está
  // disponível; sem ela, fica a lista.
  const [pediuIa, setPediuIa] = useState(false);
  useEffect(() => {
    const pedido = aberturaDoEndereco(window.location.search);
    if (!pedido) return;
    setAba(pedido.aba);
    setPediuIa(pedido.ia);
    window.history.replaceState(null, '', window.location.pathname);
  }, []);
  const cat = catalogo.data;
  const iaAtiva = !!cat && pode.personalizar && iaAtivaNoCatalogo(cat.ia);
  useEffect(() => {
    if (!pediuIa || !cat) return;
    setPediuIa(false);
    if (iaAtiva) setModelos((v) => (v.tipo === 'lista' ? { tipo: 'construtor', abertura: { ia: true }, chave: proxima() } : v));
  }, [pediuIa, cat, iaAtiva]);

  if (!entra) return <Alert tone="warn">Seu papel não tem acesso aos relatórios.</Alert>;
  if (!ligado) return <Alert tone="warn">O módulo Relatórios está desligado nesta instituição. Fale com a administração do sistema.</Alert>;

  /** Com o construtor aberto, trocar de vista pergunta antes (o que não foi salvo nele se perde). */
  const podeSairDoConstrutor = (pergunta: string) => modelos.tipo !== 'construtor' || window.confirm(pergunta);
  const voltarALista = () => {
    setVoltouALista(true);
    setModelos({ tipo: 'lista' });
  };
  const abrirNoConstrutor = (abertura: AberturaConstrutor) => {
    if (!podeSairDoConstrutor('Abrir outro relatório no construtor? O que não foi salvo no atual se perde.')) return;
    setAba('personalizados');
    setModelos({ tipo: 'construtor', abertura, chave: proxima() });
  };
  const doModelo = (m: ModeloRelatorio, editar: boolean): AberturaConstrutor => {
    const fonte = cat?.fontes.find((f) => f.chave === m.especificacao.fonte);
    const titulo = editar ? m.nome : `${m.nome} (cópia)`;
    return { estado: estadoDaEspecificacao(m.especificacao, fonte, titulo), modelo: editar ? m : undefined };
  };
  /** A especificação usada numa execução do histórico, no construtor (como relatório novo). */
  const doHistorico = (e: ExecucaoRelatorio) => {
    const fonte = cat?.fontes.find((f) => f.chave === e.especificacao.fonte);
    abrirNoConstrutor({ estado: estadoDaEspecificacao(e.especificacao, fonte, e.titulo) });
    toast.info('O relatório abriu no construtor com o que foi usado. Gere a prévia para ver os dados de agora.');
  };
  const repetir = (e: ExecucaoRelatorio, r: Repeticao) => {
    if (r.tipo === 'modelo' && !podeSairDoConstrutor('Abrir o modelo? O que não foi salvo no construtor se perde.')) return;
    setHistorico(false);
    if (r.tipo === 'fixo') {
      setAba('relatorios');
      setFixo({ id: r.id, periodo: r.periodo, chave: proxima() });
      // Só o período volta da execução (o histórico guarda a especificação, não o formulário): os outros filtros abrem no
      // padrão, e a pessoa confere antes de gerar.
      if (relatorioFixo(r.id)?.formulario.some((f) => f.tipo !== 'periodo')) toast.info('O relatório abriu com o período da execução; os outros filtros estão no padrão: confira antes de gerar.');
    } else if (r.tipo === 'modelo') {
      setAba('personalizados');
      setModelos({ tipo: 'modelo', id: r.id, chave: proxima(), doHistorico: e });
    } else if (r.tipo === 'construtor') doHistorico(e);
  };

  return (
    <>
      <PageHeader
        title="Relatórios"
        description="Os relatórios prontos e os seus modelos: escolha o período e os filtros, veja na tela e baixe em PDF, Excel ou CSV. Cada um mostra só o que o seu papel pode ver."
        actions={
          <Button variant="secondary" onClick={() => setHistorico(true)}>
            <History className="h-4 w-4" aria-hidden /> Histórico
          </Button>
        }
      />
      {catalogo.erro && (
        <div className="mb-4 flex flex-col gap-2">
          <Alert tone="error" title="Não foi possível carregar o catálogo dos relatórios">
            {mensagemDaLeitura(catalogo.erro)}
          </Alert>
          <div>
            <Button variant="secondary" onClick={() => void catalogo.reload()}>
              Tentar de novo
            </Button>
          </div>
        </div>
      )}
      <Tabs
        value={aba}
        onValueChange={(v) => setAba(v as Aba)}
        aria-label="Seções de Relatórios"
        tabs={[...(pode.ler ? [{ value: 'relatorios', label: 'Relatórios' }] : []), { value: 'personalizados', label: 'Relatórios Personalizados' }]}
      >
        {pode.ler && (
          <TabPanel value="relatorios" forceMount hidden={aba !== 'relatorios'} className="min-w-0">
            {fixo ? (
              <FormularioFixo
                key={fixo.chave}
                id={fixo.id}
                formatos={cat?.formatos ?? []}
                podeExportar={pode.exportar}
                hoje={hoje}
                periodoInicial={fixo.periodo}
                onVoltar={() => {
                  setVoltouDoFixo(fixo.id);
                  setFixo(null);
                }}
              />
            ) : (
              <ListaDeFixos podePersonalizar={pode.personalizar} focar={voltouDoFixo} onAbrir={(id) => setFixo({ id, periodo: null, chave: proxima() })} />
            )}
          </TabPanel>
        )}
        <TabPanel value="personalizados" forceMount hidden={aba !== 'personalizados'} className="min-w-0">
          {!cat ? (
            catalogo.loading ? (
              <Spinner label="Carregando o catálogo…" />
            ) : null
          ) : modelos.tipo === 'construtor' ? (
            <Construtor key={modelos.chave} catalogo={cat} hoje={hoje} abertura={modelos.abertura} onFechar={voltarALista} onModeloSalvo={() => undefined} />
          ) : modelos.tipo === 'modelo' ? (
            <ExecucaoDeModelo
              key={modelos.chave}
              id={modelos.id}
              catalogo={cat}
              pode={pode}
              hoje={hoje}
              onVoltar={voltarALista}
              onEditar={(m) => abrirNoConstrutor(doModelo(m, true))}
              onCopiar={(m) => abrirNoConstrutor(doModelo(m, false))}
              alternativa={modelos.doHistorico && pode.personalizar ? { rotulo: 'Abrir o que foi usado no construtor', acao: () => doHistorico(modelos.doHistorico!) } : undefined}
            />
          ) : (
            <ListaDeModelos
              catalogo={cat}
              pode={pode}
              focar={voltouALista}
              onNovo={() => abrirNoConstrutor({})}
              onNovoComIa={iaAtiva ? () => abrirNoConstrutor({ ia: true }) : undefined}
              onAbrir={(m) => setModelos({ tipo: 'modelo', id: m.id, chave: proxima() })}
              onEditar={(m) => abrirNoConstrutor(doModelo(m, true))}
            />
          )}
        </TabPanel>
      </Tabs>
      <PainelHistorico aberto={historico} onFechar={() => setHistorico(false)} pode={pode} desligadas={cat?.fontesDesligadas} onRepetir={repetir} />
    </>
  );
}
