import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODULOS, ROLE_PERMISSIONS, type Permission } from '@omnisaude/shared';
import { catalogoPermitido, type CampoCatalogo } from '@omnisaude/shared/relatorios';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PendenciaNaTela } from '../src/components/relatorios/ia-regras';
import { podeNosRelatorios } from '../src/components/relatorios/relatorios-regras';
import { itensDoMenu } from '../src/lib/nav';

// A lista dos modelos lê a API pelo useConsulta e o fuso pela sessão: aqui, sem dados.
vi.mock('@/components/consolidacao/consulta', () => ({ useConsulta: () => ({ data: null, erro: null, loading: false, reload: async () => undefined }) }));
vi.mock('@/lib/session', () => ({ useSession: () => ({ me: { tenant: { timeZone: 'America/Araguaina' } }, can: () => true }) }));
const { PainelIa, ID_DO_PEDIDO_IA } = await import('../src/components/relatorios/painel-ia');
const { ListaDeModelos } = await import('../src/components/relatorios/modelos');
const { LinhaFiltro } = await import('../src/components/relatorios/filtro');
const { telasDaBusca } = await import('../src/components/shell/busca-global');

/*
 * A tela da IA de relatórios (entrega 6): o painel "Montar com a IA" (rótulo, aviso, contador, exemplos, região viva,
 * desativado sem provedor), o atalho da lista, a linha de filtro com a pendência, a origem IA/AVULSO no construtor, o
 * cancelamento, e o fim do BI conversacional (o /bi leva aos Relatórios Personalizados; nada na web chama /bi/*).
 */

const fonte = (caminho: string) => readFileSync(fileURLToPath(new URL(`../src/${caminho}`, import.meta.url)), 'utf8');
const fontesGestor = catalogoPermitido([...ROLE_PERMISSIONS.GESTOR]);
const nada = () => undefined;
const props = (parcial: Record<string, unknown> = {}) => ({
  painel: { visivel: true as const, ativo: true, mensagem: null },
  fontes: fontesGestor,
  aberto: true,
  onAlternar: nada,
  sujo: false,
  onMontado: nada,
  pendencias: [] as PendenciaNaTela[],
  onIrPara: nada,
  onManual: nada,
  ...parcial,
});
const PODE_GESTOR = podeNosRelatorios([...ROLE_PERMISSIONS.GESTOR]);
const PODE_RECEPCAO = podeNosRelatorios([...ROLE_PERMISSIONS.RECEPCAO]);

describe('o painel "Montar com a IA"', () => {
  it('o campo com o rótulo visível, o aviso fixo, o contador, os exemplos e o botão; a região viva anuncia', () => {
    const html = renderToStaticMarkup(createElement(PainelIa, props()));
    expect(html).toContain(`<label for="${ID_DO_PEDIDO_IA}"`);
    expect(html).toContain('>Descreva o relatório</label>');
    expect(html).toMatch(new RegExp(`<textarea[^>]*id="${ID_DO_PEDIDO_IA}"`));
    expect(html).toContain('Não escreva nomes de pacientes. CPF, CNS, telefone e e-mail são trocados por marcadores antes de ir para a IA.');
    expect(html).toContain('0 de 1.000 caracteres');
    // O campo lê o aviso e o contador (aria-describedby aponta os dois).
    const descrito = /<textarea[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1]?.split(' ') ?? [];
    expect(descrito).toHaveLength(2);
    for (const id of descrito) expect(html).toContain(`id="${id}"`);
    expect(html).toContain('Exemplos (escolha um para preencher o campo):');
    expect(html.match(/<li class="min-w-0"><button type="button"/g)).toHaveLength(4);
    expect(html).toContain('Agendamentos do mês passado por profissional, com as faltas');
    expect(html).toMatch(/<button type="submit"[^>]*>.*Montar com a IA<\/button>/);
    expect(html).toContain('role="status" aria-live="polite"');
    // Sem pedido em andamento, nada de "Cancelar".
    expect(html).not.toContain('Cancelar');
    // O botão de esconder diz o que faz e controla o corpo do painel.
    const alternar = /<button[^>]*aria-expanded="true"[^>]*>/.exec(html)?.[0] ?? '';
    expect(alternar).toContain('aria-label="Esconder o painel da IA"');
    const corpo = /aria-controls="([^"]+)"/.exec(alternar)?.[1];
    expect(corpo && html.includes(`id="${corpo}"`)).toBe(true);
  });

  it('fechado, o corpo fica escondido (o estado do pedido continua) e o botão diz "Mostrar"', () => {
    const html = renderToStaticMarkup(createElement(PainelIa, props({ aberto: false })));
    const alternar = /<button[^>]*aria-expanded="false"[^>]*>/.exec(html)?.[0] ?? '';
    expect(alternar).toContain('aria-label="Mostrar o painel da IA"');
    const corpo = /aria-controls="([^"]+)"/.exec(alternar)?.[1];
    expect(html).toContain(`<div id="${corpo}" hidden="">`);
  });

  it('sem provedor: aparece desativado, com a mensagem, sem exemplos e sem fechar', () => {
    const mensagem = 'A IA de relatórios não está configurada neste servidor. Monte o relatório pelos campos.';
    const html = renderToStaticMarkup(createElement(PainelIa, props({ painel: { visivel: true, ativo: false, mensagem } })));
    expect(html).toContain(mensagem);
    expect(html).toMatch(/<textarea[^>]*disabled=""/);
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""/);
    expect(html).not.toContain('Exemplos');
    expect(html).not.toContain('aria-expanded');
  });

  it('o pedido vai com o sinal de cancelar; "Cancelar" para de esperar e devolve o foco ao pedido; Esc também cancela', () => {
    const painel = fonte('components/relatorios/painel-ia.tsx');
    expect(painel).toContain("api.post<RespostaMontarIa>('/relatorios/ia/montar', { pedido: pedidoParaEnviar(texto) }, { signal: c.signal })");
    expect(painel).toMatch(/const cancelar = \(\) => \{\s+seq\.current\+\+;\s+controle\.current\?\.abort\(\);[\s\S]*?campo\.current\?\.focus\(\);/);
    // O Esc vale no painel inteiro (o cartão), não só no formulário: o foco pode estar no cabeçalho ou numa caixa.
    expect(painel).toMatch(/<Card\s+className="min-w-0 border-violet-200"\s+onKeyDown=\{\(e\) => \{[\s\S]*?if \(e\.key === 'Escape' && enviando\)/);
    expect(painel.match(/e\.key === 'Escape'/g)).toHaveLength(1);
    // "Tentar de novo" some com o erro: o foco vai antes ao pedido.
    expect(painel).toMatch(/campo\.current\?\.focus\(\);\s+void montar\(\);\s+\}\}\s+>\s+Tentar de novo/);
    // Os textos do modelo (título, explicação, pendências, motivo) quebram a palavra longa.
    expect(painel).toContain('{r.explicacao && <p className="mt-1 break-words">{r.explicacao}</p>}');
    expect(painel).toContain('{r.motivo && <p className="mt-1 break-words">{r.motivo}</p>}');
    expect(painel).toContain('<p className="min-w-0 break-words">');
    // A resposta que chega depois do cancelamento é ignorada; sair do construtor também para de esperar.
    expect(painel).toContain("if (minha !== seq.current || (err instanceof Error && err.name === 'AbortError')) return;");
    expect(painel).toContain('useEffect(() => () => controle.current?.abort(), []);');
    // O progresso: o botão ocupado guarda o foco, e a região viva anuncia o começo e a espera longa.
    expect(painel).toContain('<BotaoOcupavel type="submit" ocupado={enviando} disabled={!ativo}>');
    expect(painel).toContain("setAnuncio('Montando o relatório com a IA. Pode levar até um minuto e meio.');");
    expect(painel).toContain("setAnuncio('Ainda montando o relatório com a IA.')");
    // A resposta decide com as props de agora (a pessoa pode ter mexido no construtor durante a espera).
    expect(painel).toContain('const trocar = !atual.current.sujo;');
  });
});

describe('a lista dos modelos e a linha de filtro', () => {
  it('"Montar com a IA" ao lado de "Novo relatório", só com a IA disponível e com a permissão de personalizar', () => {
    const base = { catalogo: { fontes: fontesGestor }, onNovo: nada, onAbrir: nada, onEditar: nada };
    const comIa = renderToStaticMarkup(createElement(ListaDeModelos, { ...base, pode: PODE_GESTOR, onNovoComIa: nada }));
    expect(comIa).toContain('Montar com a IA');
    expect(comIa).toContain('Novo relatório');
    expect(renderToStaticMarkup(createElement(ListaDeModelos, { ...base, pode: PODE_GESTOR }))).not.toContain('Montar com a IA');
    expect(renderToStaticMarkup(createElement(ListaDeModelos, { ...base, pode: PODE_RECEPCAO, onNovoComIa: nada }))).not.toContain('Montar com a IA');
  });

  it('a pendência da IA destaca a linha do filtro, com a mensagem', () => {
    const agendamentos = fontesGestor.find((f) => f.chave === 'agendamentos')!;
    const situacao = agendamentos.campos.find((c) => c.chave === 'situacao') as CampoCatalogo;
    const linha = (pendencia?: string) =>
      renderToStaticMarkup(
        createElement(LinhaFiltro, {
          filtro: { uid: 'f1', campo: situacao.chave, operador: 'igual', valores: [] },
          fonte: 'agendamentos',
          campos: agendamentos.campos.filter((c) => c.operadores.length > 0),
          prefixo: 'filtros.0',
          erro: () => undefined,
          hoje: '2026-12-13',
          legenda: 'Filtro 1',
          rotuloRemover: 'Tirar o filtro 1',
          onChange: nada,
          onRemover: nada,
          nomes: {},
          onNome: nada,
          pendencia,
        }),
      );
    const destacada = linha('Escolha a situação citada no pedido.');
    expect(destacada).toContain('Pendência da IA:');
    expect(destacada).toContain('Escolha a situação citada no pedido.');
    expect(destacada).toMatch(/<fieldset class="[^"]*border-amber-400/);
    const normal = linha();
    expect(normal).not.toContain('Pendência da IA');
    expect(normal).toMatch(/<fieldset class="[^"]*border-slate-200/);
  });
});

describe('o construtor com a IA', () => {
  const construtor = fonte('components/relatorios/construtor.tsx');

  it('a prévia, a paginação e o arquivo vão com a origem IA e o pedido enquanto nada muda; a recusa do pedido repete como AVULSO', () => {
    expect(construtor).toContain('const corpo = corpoDaExecucao(p.vinculo, p.especificacao);');
    expect(construtor).toContain("api.post<ResultadoRelatorio>('/relatorios/executar', { ...corpo, pagina, titulo: p.titulo })");
    expect(construtor).toContain("void exportacao.baixar(formato, p.titulo, '/relatorios/exportar', { ...corpo, titulo: p.titulo }, undefined, (err) => {");
    expect(construtor.match(/if \(corpo\.origem !== 'IA' \|\| !pedidoIaRecusado\(err\)\)/g)).toHaveLength(2);
    expect(construtor).toContain("return api.post<ResultadoRelatorio>('/relatorios/executar', { especificacao: p.especificacao, pagina, titulo: p.titulo, origem: 'AVULSO' });");
    expect(construtor).toContain("return { especificacao: p.especificacao, titulo: p.titulo, origem: 'AVULSO' };");
    // A página seguinte da prévia usa o vínculo da execução (guardado no "executado").
    expect(construtor).toContain('return { especificacao: conf.especificacao, titulo, vinculo };');
    expect(construtor).toContain('onPagina={(n) => executado && void executar(executado, n)}');
    // AVULSO escrito à mão só nas duas repetições; o resto vem do corpoDaExecucao.
    expect(construtor.match(/origem: 'AVULSO'/g)).toHaveLength(2);
    // A exportação aceita a segunda tentativa.
    expect(fonte('components/relatorios/resultado.tsx')).toContain('repetir?: (err: unknown) => Record<string, unknown> | null');
  });

  it('o painel só no relatório novo, pela disponibilidade do catálogo; a resposta pede confirmação com mudanças da pessoa', () => {
    // Pelo modelo de agora: o relatório novo salvo como modelo vira "Alterar modelo", e o painel sai.
    expect(construtor).toContain('const painel = modelo ? null : painelDaIa(catalogo.ia);');
    // O subtítulo só fala da IA com o painel ativo (desligada ou sem provedor, o painel aparece desativado).
    expect(construtor).toContain("{painel?.visivel && painel.ativo ? 'Descreva o relatório para a IA montar, ou escolha a fonte, o período, as colunas e os filtros.'");
    expect(construtor).toContain('<span className="min-w-0 break-words">{p.mensagem}</span>');
    expect(construtor).toContain('sujo={confirmarAntesDeTrocar(estado, tocados)}');
    expect(construtor).toContain('onMontado={aplicarIa}');
    // Aberto pelo "Montar com a IA", o foco vai ao pedido; senão, ao título (como antes).
    expect(construtor).toContain('tituloDaVista.current?.focus()');
    expect(construtor).toContain('const pedido = abertura.ia ? document.querySelector<HTMLTextAreaElement>(`#${ID_DO_PEDIDO_IA}:not(:disabled)`) : null;');
    // As pendências: a caixa no cartão Filtros (com o filtro a adicionar) e a linha do filtro destacada.
    expect(construtor).toContain('id="construtor-pendencias"');
    expect(construtor).toContain('Adicionar o filtro {p.rotulo}');
    expect(construtor).toContain('pendencia={pendenciaDoFiltro(f.uid)?.mensagem}');
    // Trocar a fonte tira as pendências; sair com o que a IA montou e não foi salvo pergunta.
    expect(construtor).toContain('setPendenciasIa([]);');
    expect(construtor).toContain('const pendente = modelo ? alterado : !!estado && (tocados.size > 0 || !!vinculo);');
  });

  it('a tela de relatórios abre o painel pelo endereço e pelo atalho da lista, só com a IA disponível', () => {
    const pagina = fonte('app/(app)/relatorios/page.tsx');
    expect(pagina).toContain('aberturaDoEndereco(window.location.search)');
    expect(pagina).toContain("window.history.replaceState(null, '', window.location.pathname);");
    expect(pagina).toContain('const iaAtiva = !!cat && pode.personalizar && iaAtivaNoCatalogo(cat.ia);');
    expect(pagina).toContain('onNovoComIa={iaAtiva ? () => abrirNoConstrutor({ ia: true }) : undefined}');
  });
});

describe('o fim do BI conversacional', () => {
  it('o /bi leva aos Relatórios Personalizados com o painel da IA', () => {
    const bi = fonte('app/(app)/bi/page.tsx');
    expect(bi).toContain('router.replace(ENDERECO_IA_RELATORIOS);');
    expect(bi).not.toMatch(/api\.|useApi/);
  });

  it('nada na web chama /bi/*, e os componentes do BI saíram', () => {
    const raiz = fileURLToPath(new URL('../src/', import.meta.url));
    const arquivos: string[] = [];
    const andar = (pasta: string) => {
      for (const nome of readdirSync(pasta)) {
        const caminho = join(pasta, nome);
        if (statSync(caminho).isDirectory()) andar(caminho);
        else if (/\.(ts|tsx)$/.test(nome)) arquivos.push(caminho);
      }
    };
    andar(raiz);
    expect(arquivos.length).toBeGreaterThan(100);
    for (const a of arquivos) expect(readFileSync(a, 'utf8'), a).not.toMatch(/['"`]\/bi\/|components\/bi\//);
    expect(arquivos.some((a) => a.includes(join('components', 'bi') + sep))).toBe(false);
  });

  it('o item saiu do menu e do Início; a busca por "BI" ou "inteligência artificial" acha os Relatórios', () => {
    const todas = [...new Set(Object.values(ROLE_PERMISSIONS).flat())] as Permission[];
    const menu = itensDoMenu({ permissions: todas, modulos: [...MODULOS] });
    expect(menu.map((i) => i.href)).not.toContain('/bi');
    expect(menu.map((i) => i.href)).toContain('/relatorios');
    expect(fonte('lib/nav.ts')).not.toContain('BI conversacional');
    expect(fonte('app/(app)/inicio/page.tsx')).not.toContain("'/bi'");
    const achadas = (termo: string) => telasDaBusca(menu, termo).map((i) => i.href);
    for (const termo of ['bi', 'BI', 'inteligencia artificial', 'relatório ia']) expect(achadas(termo), termo).toContain('/relatorios');
  });
});
