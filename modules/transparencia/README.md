# Módulo Transparência (PNTP/Atricon): panorama e plano de ação por prefeitura

Para **uma prefeitura do Tocantins de cada vez**: a situação no Programa Nacional de Transparência Pública, explicada para o prefeito, e o **plano de ação** para chegar aos critérios do selo (Prata, Ouro ou Diamante). Feito para entrar no `mm.api.br` com o mesmo visual do site.

Pesquisa, regras do programa e fases: [`docs/TRANSPARENCIA-MODULO-PLANO.md`](../../docs/TRANSPARENCIA-MODULO-PLANO.md).

## Telas

| Rota | O que mostra |
|---|---|
| `#/` | Escolha do município (busca; lembra o último) |
| `#/m/<ibge>` **Panorama** | Resultado oficial, diagnóstico em uma frase, estimativa nas regras do novo ciclo, alerta dos essenciais, o que muda para essa prefeitura, **verificações recentes** (portal e Siconfi), onde ela perde pontos, histórico, próximos passos, câmara |
| `#/m/<ibge>/plano` **Plano de ação** | Meta (Diamante, Ouro, Prata) e etapas; cada ação com o que falta, dicas das verificações, links (página avaliada, Cartilha; até a base de 2025, também a observação do tribunal e o print), o que a Cartilha exige, ganho e setor sugerido; **acompanhamento** (situação, responsável, prazo, evidência); agrupar por setor; CSV; exportar e importar o acompanhamento |
| `#/m/<ibge>/checklist` **Checklist** | Os critérios da matriz com a situação de cada um: atende, pendente, a conferir |
| `#/m/<ibge>/relatorio` **Relatório** | Versão para imprimir ou salvar em PDF |
| `#/metodologia` | Regras, essenciais, cálculo, como o plano é montado, limites |

## Rodar

Sem dependências (HTML, CSS e JS puros). Sirva a pasta por HTTP, porque a página busca os arquivos de `dados/`:

```bash
cd modules/transparencia
python3 -m http.server 8080      # abra http://localhost:8080/
```

## Dados

| Arquivo | Conteúdo |
|---|---|
| `dados/municipios.json` | As 139 prefeituras (para a escolha) e metadados dos ciclos |
| `dados/criterios.json` | Os 96 critérios da matriz 2026 que valem para a prefeitura: classe, itens, pontos no índice, critério correspondente nas respostas, fundamentação, orientação e página da Cartilha |
| `dados/m/<ibge>.json` | Por prefeitura: resultados oficiais 2023–2026 (prefeitura e câmara), índice recalculado pelas respostas de 2026, pontos por dimensão e cada pendência (itens que falham, ganho, link da página avaliada) |
| `dados/siconfi.json` | Entregas de RREO e RGF de cada prefeitura ao Tesouro (Siconfi), inclusive as versões simplificadas. Opcional |
| `dados/sonda.json` | Última verificação automática da capa de cada portal. Opcional |

### Atualizar

Tudo vem de arquivos públicos. Para um novo ciclo, baixe os pacotes e gere de novo:

```bash
# base de cada ciclo e respostas por UF:  https://pntp.atricon.org.br/dados-abertos/
# matriz e Cartilha do ciclo-alvo:        mesma página ("Metodologia")
# entes (população, CNPJ):                https://apidatalake.tesouro.gov.br/ords/siconfi/tt/entes
pip install pandas openpyxl
pdftotext -layout Cartilha-PNTP-2026.pdf cartilha.txt          # poppler-utils
# cada zip traz dados_AAAA/avaliacoes_pntp_AAAA.xlsx e dados_AAAA/respostas/respostas_TO_AAAA.xlsx
python3 build_dados.py \
  --ciclo 2023=avaliacoes_pntp_2023.xlsx --ciclo 2024=avaliacoes_pntp_2024.xlsx \
  --ciclo 2025=avaliacoes_pntp_2025.xlsx --ciclo 2026=avaliacoes_pntp_2026.xlsx \
  --respostas 2026=respostas_TO_2026.xlsx \
  --matriz 2026="Matriz de Critérios 2026 (Final).xlsx" \
  --cartilha cartilha.txt --cartilha-url https://cdn.atricon.org.br/2026/08/Cartilha-PNTP-2026.pdf \
  --entes entes.json --saida dados
```

Em novembro de 2026 a Atricon republicou as bases de todos os ciclos num formato novo, e o gerador lê os dois. As mudanças do formato novo:
- não traz o código IBGE: o gerador liga cada entidade pelo nome ao cadastro do Siconfi e para se algum nome não casar;
- a UF vem em sigla;
- nomes e níveis vêm com acentos corrompidos ("Cuit√©"), que o gerador corrige;
- as respostas não trazem a classe do critério, que vem da matriz, por isso a matriz tem de ser do mesmo ciclo das respostas;
- as respostas não trazem a observação do avaliador nem o print;
- a planilha de 2026 não traz o percentual final de essenciais. Ele é tirado da última etapa feita (revisão, validação ou autoavaliação), a mesma regra que reproduz 100% dos valores finais de 2023 a 2025.

### Resultado oficial antes da base aberta

O resultado de um ciclo sai no Radar da Transparência antes da base aberta com as respostas critério a critério. Em 2026, o resultado saiu em 10/11 e a base aberta em 30/11. Nesse intervalo, o resultado entra pela lista do Radar.

1. No navegador, abra o Radar, Painel 6 "Avaliações das entidades", com filtro UF = TO, e clique em "Baixar CSV".
2. Rode:

   ```bash
   python3 tools/radar_ciclo.py --ano 2026 --csv lista-2026.csv
   ```

A ferramenta:
- grava o índice, o nível e o percentual de essenciais do ciclo (prefeitura e câmara) e passa esse ciclo a ser o atual;
- antes de gravar, confere os ciclos anteriores da lista com a base aberta e para se houver divergência;
- só preenche o endereço do portal quando ele estiver faltando, porque a coluna "site" do Radar às vezes aponta uma página interna.

O plano continua nas respostas do ciclo anterior. A tela avisa e conta como pendente o essencial reprovado no novo ciclo, que só o Radar detalha. Depois de cada `build_dados.py`, rode `radar_ciclo.py` de novo, até a base aberta do ciclo sair.

Verificações (só biblioteca padrão do Python; rodar do servidor do site):

```bash
python3 tools/coleta_siconfi.py --anos 2025 2026   # entregas de RREO e RGF (≈ 4 min; uma consulta por prefeitura e ano)
python3 tools/sonda.py                              # capa de cada portal (≈ 1 min; uma visita por portal, respeitando o robots.txt)
```

Sugestão de agenda (cron do servidor): sonda toda segunda-feira, Siconfi no dia 5 de cada mês (depois dos prazos de RREO e RGF), `build_dados.py` quando a Atricon publicar uma base nova.

```
0 6 * * 1  cd /caminho/modules/transparencia && python3 tools/sonda.py
0 6 5 * *  cd /caminho/modules/transparencia && python3 tools/coleta_siconfi.py --anos $(date -d '1 year ago' +\%Y) $(date +\%Y)
```

O gerador:

- **confere a fórmula**: aplica a fórmula da Cartilha às respostas e compara com o índice oficial. Com as respostas de 2026, o erro médio é de 0,01 ponto e 137 de 139 prefeituras ficam a até 0,05 ponto; as exceções são São Valério (0,35 ponto) e São Salvador do Tocantins (0,15). Com as de 2025, a exceção era Jaú do Tocantins (0,54 ponto);
- **liga os critérios entre ciclos pelo texto**, porque a numeração muda, e imprime a tabela de ligações para revisão. Com respostas e matriz do mesmo ciclo (2026), a ligação é direta. Para 2025 → 2026 ela foi conferida à mão: desdobramentos (6.2 → 6.2 e 6.3; 17.1 → 17.1 e 17.2), deslocamentos (6.3–6.6 → 6.4–6.7; 17.2 → 17.3) e 3 critérios novos (18.6, 19.3, 19.4);
- falha com mensagem clara se o formato da base mudar (a Atricon avisa que o esquema muda entre ciclos).

## Como o plano é montado

1. A situação de cada critério vem das respostas **validadas** do ciclo mais recente, hoje 2026 (revisão da Atricon > validação do TCE-TO > autoavaliação).
2. O índice é recalculado com os **pesos da matriz mais recente** (2026); quando a matriz é mais nova que as respostas, o que não foi avaliado conta como pendente, e a estimativa fica conservadora.
3. Etapas: **essenciais** (sem eles não há selo); o **menor caminho até a meta** (critérios de maior ganho); **critérios novos a conferir**; **demais pendências** (margem de segurança).
4. O setor responsável é uma sugestão por dimensão (`SETOR` em `transparencia.js`).

## Verificações automáticas

- **Siconfi**: último RREO e RGF entregues ao Tesouro, ligados aos essenciais 11.5 e 11.6. Mostra fatos (período e data do registro); não afirma atraso, porque os prazos variam com o porte e com a opção pelo relatório simplificado.
- **Sonda**: visita a capa de cada portal (User-Agent identificado, `robots.txt` respeitado, poucas conexões) e procura links para transparência, Radar, SIC, ouvidoria, LGPD e acessibilidade. Comparada com a avaliação validada de 2025: quando encontra o link da transparência (1.3) ou o botão do Radar (2.9), o tribunal também tinha aceitado o critério em **98%** e **97%** dos casos; quando **não** encontra, o tribunal aceitou mesmo assim em 100% e 92%. Por isso só o que é encontrado vira dica; "não encontrado" não é tratado como falha. Uma falha de conexão também não é tratada como site fora do ar: pode ser a rede de quem verifica.

## Acompanhamento do plano

Cada ação tem **situação** (pendente, em andamento, concluída), **responsável**, **prazo** (vencido aparece como "Atrasada") e **evidência** (link). A projeção do índice conta só as ações concluídas.

- **Sem configuração**, fica no navegador (`localStorage`) e pode ser **exportado e importado** em arquivo JSON, para compartilhar com a equipe. Na importação vale a versão mais recente de cada ação, e arquivo de outro município é recusado.
- **No site**, basta indicar a API em `<main id="tr-app" data-api="/api/transparencia/acompanhamento">`. Contrato (mesma origem, com a sessão do site):

  | Método | Caminho | Corpo | Respostas |
  |---|---|---|---|
  | `GET` | `{api}/{ibge}` | | `200` com o estado; `404` se ainda não há |
  | `PUT` | `{api}/{ibge}` | o estado | `200` ou `204`; erro aparece para o usuário |

  Estado: `{"versao": 1, "acoes": {"11.5": {"s": "concluida", "resp": "Contabilidade", "prazo": "2026-12-15", "evid": "https://…", "em": "2026-10-24T08:00:00Z"}}}`, com `s` em `pendente`, `andamento` ou `concluida`. O servidor deve conferir se o usuário pode editar aquela prefeitura, validar os campos (o navegador já limita tamanhos e formatos) e, de preferência, guardar quem alterou.

## Testes

```bash
npm install                     # na raiz do repositório (playwright-core)
npm run test:transparencia      # abre o módulo no Chromium e usa a interface
```

O teste escolhe nos dados uma prefeitura com essencial pendente e simula o Siconfi, a sonda e a API, para não depender da rede. Cobre panorama, verificações, acompanhamento, persistência, exportação e importação, CSV, relatório, API (PUT e erro), celular e ausência de erros sob a política de segurança do site.

## Visual e integração com o mm.api.br

- O CSS do site é entregue inline na tela de login (a política só aceita `style-src 'unsafe-inline'`). `index.html` leva um **recorte** dele (as classes que o módulo usa, ~21 KB) entre `/* mm-base:início */` e `/* mm-base:fim */`, mais um bloco `tr-*` com o que o site ainda não tem, inclusive o estilo de impressão. Para atualizar o recorte quando o site mudar:

  ```bash
  curl -sL https://mm.api.br/login -o login.html
  python3 tools/extrai_css_base.py login.html
  ```

- Aparências: **Claro** e **Escuro** (`data-estilo="moderno"`) e **Terminal** (âmbar sobre preto), como no site. O seletor do topo é só da página de teste; no site vale a aparência da conta.
- O topo e o rodapé de `index.html` são substitutos: no site, o módulo é o conteúdo de `<main id="tr-app">` mais `transparencia.js` e a pasta `dados/`, dentro do layout dele.
- Testado no Chromium sob a **mesma política de segurança do site**: sem erros de console, nas três aparências, em tela de celular (sem rolagem horizontal) e em modo de impressão.
- Cartão sugerido para a home de módulos. Derivado das classes do CSS: **confira com a marcação real da home**, que exige login.

  ```html
  <a class="card" href="/transparencia/">
    <div class="card-top"><span class="card-sigla">TR</span><span class="card-tag">Módulo</span></div>
    <h3 class="card-nome">Transparência</h3>
    <p class="card-desc">Situação da prefeitura no PNTP (Atricon) e plano de ação até o selo.</p>
    <span class="card-foot">Atricon · Tocantins</span>
  </a>
  ```

## Limites

- A base republicada em novembro de 2026 não traz mais a observação do avaliador nem o print: a ação mostra o que falta e o link da página conferida.

- O resultado oficial é o do Radar da Transparência Pública. O módulo ajuda a preparar a autoavaliação; não a substitui.
- Mostra o que o tribunal validou em 2026. Não confere se o portal mudou depois disso.
- Sem a API do site, o acompanhamento fica no navegador de quem preenche; a equipe compartilha exportando e importando o arquivo.
- No tema Terminal, Diamante e Elevado têm a mesma cor (âmbar); o rótulo de texto distingue.
- Em 2024, 20 prefeituras aparecem como "Inexistente" (índice 0%). Pela Cartilha, é o resultado de quem não tem sítio oficial próprio ou o tem fora do ar (critério 1.1); o motivo não foi verificado caso a caso.
