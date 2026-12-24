# Território georreferenciado e mapa de casos (PLT-3)

Entrega da semana 25. Território único para o agente comunitário (ACS), o agente de combate às endemias (ACE, semana
26), a vigilância sanitária (semana 30) e a vigilância epidemiológica: **localidade → bairro → quarteirão → imóvel**.
A posição do imóvel liga-o ao quarteirão; o raio do bloqueio parte da residência do caso e devolve os quarteirões
atingidos.

## Base normativa e técnica (conferida em 02/11/2026)

| Tema | Regra adotada | Fonte |
|---|---|---|
| Localidade | Código numérico de até 8 dígitos, único no município; categorias (cidade, vila, povoado, fazenda, sítio...) e zona (urbana, rural, periurbana) | Programa Nacional de Controle da Dengue (PNCD), reconhecimento geográfico |
| Bairro | Sublocalidade dentro da localidade; o oficial vem da lei municipal; apelidos ligam o nome escrito no cadastro ao bairro oficial | PNCD |
| Quarteirão | Numerado a partir de 1 em cada localidade (padrão); há municípios que recomeçam em cada bairro: a regra é configurável. Numeração suplementar como 12-A | PNCD |
| Imóvel | Sequência dentro do quarteirão (ex.: 40-1 para o anexo do 40) | PNCD |
| Raio do bloqueio | 150 m a partir da residência do caso (padrão configurável de 50 a 1.000 m); 300 m é o raio de ação em torno de foco, não do caso | Diretrizes Nacionais para Prevenção e Controle das Arboviroses Urbanas (2025) |
| Base de endereços | CNEFE do Censo 2022 (IBGE): endereços com coordenada e nível de precisão (NV_GEO_COORD 1 a 6) | IBGE |
| Sigilo do mapa de casos | Notificação compulsória com identificação sigilosa | Lei 6.259/1975, art. 10 (redação da Lei 14.289/2022); art. 7º do Anexo V da PRC 4/2017 |
| Geocodificação | Só local, dentro do sistema: nenhum endereço de paciente sai para serviço externo. O Nominatim (OpenStreetMap) proíbe dados pessoais e os termos do Google exigem exibir no mapa deles | LGPD; políticas de uso dos serviços |

O e-SUS APS não tem quarteirão (só microárea e o tipo de imóvel); o IBGE não publica bairros do Tocantins nem
polígonos de quadra. Por isso a malha vem do município (planejamento urbano, endemias) ou é desenhada no editor.

## O que foi entregue

### Modelo de dados (migração `0025_territorio`)

- `localities` (código único entre as ativas), `neighborhoods` (nome único na localidade, apelidos; a migração
  `0026_bairro_com_localidade` marca os que saem com a extinção da localidade), `blocks`
  (quarteirão: contorno GeoJSON normalizado, caixa envolvente, centro e área), `address_points` (CNEFE) e
  `territory_imports` (prévia e aplicação de cada arquivo).
- O imóvel (`households`) ganha quarteirão, sequência do reconhecimento geográfico, zona, **precisão da posição**,
  fonte, acurácia em metros e data. As posições que já existiam são marcadas como GPS em campo (fonte `legado`).
- A notificação guarda a precisão da posição da residência no retrato da ficha.
- Geometria calculada no próprio código (`packages/shared/src/territorio/geo.ts`): o PostGIS exige superusuário no
  PlanetScale. Distâncias em metros pela latitude local, suficientes na escala de um município.

### Precisão da posição

| Precisão | De onde vem | Serve ao bloqueio |
|---|---|---|
| GPS em campo | aparelho do ACS/ACE (acurácia convertida para 95%: até 20 m aceita, até 50 m com alerta, acima pede nova leitura) | sim |
| Marcado no mapa | clique no mapa do território | sim |
| Endereço (base do IBGE) | CNEFE níveis 1 a 3 (rua e número, ou quadra e lote) | sim |
| Face de quadra | CNEFE nível 4 | com aviso |
| Logradouro, localidade/bairro, setor, CEP, município | rua sem o número, centro do bairro etc. | só depois de confirmar em campo |

Uma posição nova só substitui a atual se for de precisão igual ou melhor: a geocodificação nunca desfaz um GPS.
Só as quatro primeiras ligam o imóvel ao quarteirão (tolerância de 15 m da borda, para o ponto na calçada) e só
elas vão para os geo campos 1 e 2 da ficha de notificação.

- **Quarteirão do ponto** (`LocalizadorService`, em `apps/api/src/modules/territorio/localizador.service.ts`): o que
  contém o ponto (a borda conta como dentro, com distância zero) ou, fora de todos, o mais próximo até 15 m. Entre os
  que servem igualmente ao ponto (quarteirões sobrepostos, como a malha importada duas vezes com outra numeração; o
  ponto na divisa; dois à mesma distância), vence o de menor área (`area_m2`) e depois o de menor id: a escolha é o
  menor (distância, área, id), e não depende da ordem em que os candidatos chegam. A consulta de um ponto lê os
  quarteirões ativos cuja caixa encosta na caixa do ponto ampliada em 15 m, na ordem da área e do id, até 200. O lote
  (base consolidada, sugestões de surto e mapa de casos) usa os mesmos 200 candidatos de cada ponto, na mesma ordem,
  com duas consultas para todos os pontos, também na malha sobreposta, e nunca volta à consulta de um ponto: o
  quarteirão é o mesmo. A religação de todos os imóveis escolhe pela mesma regra, sem o limite de 200, e o raio do
  bloqueio ordena os quarteirões pela distância, com o mesmo desempate.
- Leitura do GPS com precisão pior que 50 m (rede, ambiente fechado) não vira a posição do imóvel, no cadastro do
  domicílio e na visita do ACS; o app só manda coordenada quando há leitura nova no aparelho.
- Endereço corrigido sem leitura nova apaga a posição que tinha vindo do endereço antigo (base do IBGE, centro de
  rua ou de bairro); GPS e marcação no mapa ficam.
- Tirar a posição pelo cadastro (só pela API) tira também o quarteirão, menos no imóvel criado pelo ACE ainda sem
  posição explícita: ele perde só a posição e fica no quarteirão escolhido em campo.
- A visita do ACS com GPS num imóvel sem posição, ou com posição aproximada (centro do quarteirão, rua ou bairro),
  grava a posição como GPS em campo. O imóvel sem quarteirão é ligado ao quarteirão do ponto; o que já tem quarteirão
  (o escolhido pelo ACE em campo) só recebe a posição quando a malha liga o ponto a esse mesmo quarteirão, e fora dele
  a posição fica só na visita, como no GPS da visita do ACE. O app avisa quando a posição é aproximada.
- A ficha de cadastro domiciliar do e-SUS leva latitude e longitude só com precisão do imóvel (as quatro primeiras);
  ligar ou desligar o quarteirão não altera o cadastro e não reenvia a ficha.
- No mapa de casos vale a residência registrada na ficha (a notificada), a não ser que o mesmo imóvel tenha sido
  confirmado depois em campo (posição melhor a até 100 m do retrato); sem retrato, vale o domicílio atual do paciente,
  seguindo a unificação de cadastros duplicados.

### Importação da malha

- **Formatos**: GeoJSON (com ou sem o `crs` antigo, com ou sem BOM) e shapefile compactado (.zip com .shp, .dbf,
  .prj e .cpg), até 10 MB enviados e 150 MB descompactados (zip acima disso é recusado sem abrir). Sistemas aceitos:
  WGS 84 e SIRGAS 2000 em graus e SIRGAS 2000 / UTM das zonas 17S a 25S (Gurupi está na 22S, EPSG:31982),
  reprojetados no servidor. SAD 69 e Córrego Alegre são recusados (exigem as grades de transformação do IBGE),
  venham na .prj ou no `crs` do GeoJSON (EPSG 4618, 29187 a 29195, 22521 a 22525...): o arquivo deve ser
  reprojetado para SIRGAS 2000 no QGIS antes. Coordenada fora do Brasil, arquivo em metros sem sistema e shapefile
  sem .prj (sem escolher o sistema na tela) são recusados.
- **Prévia sem efeito**: lê, valida cada feição (anel fechado, sem autointerseção, sem vértice repetido, com área,
  sentido corrigido, furos dentro do contorno; lascas de recorte e furos minúsculos, medidos pela espessura, saem com
  aviso; vértices a menos de 5 cm e nós de poucos centímetros são corrigidos com aviso; gravata e "oito" de verdade
  recusam a feição) e sugere qual coluna é o número, o nome, a localidade e o bairro. A lista das propriedades para
  o mapeamento vai até 300, só as de nome com até 80 caracteres (o limite do mapeamento), com exemplos de até 100
  caracteres; as que ficam de fora geram um aviso na prévia. Só "Aplicar" muda o território.
- **Aplicação**: localidades por código, bairros por nome ou apelido, quarteirões por localidade (+ bairro, na
  numeração por bairro) + número, este em forma única ("012" é o 12 e "12A" é o 12-A, como no editor); o código da
  localidade também ("0001" é o 1). O bairro do quarteirão vem da coluna, do bairro fixo ou do contorno do bairro;
  se o arquivo não diz, fica o que o quarteirão já tinha. Número repetido no arquivo, número inválido, bairro
  repetido e quarteirões sobrepostos são listados. Opção "malha completa" desativa os quarteirões que não vieram,
  mas só se nenhuma feição teve erro. Uma importação por vez (trava no banco; quem salva no editor durante uma
  importação espera até 3 s e, passando disso, recebe aviso para tentar de novo), e a aplicação interrompida pela queda do servidor pode ser refeita
  depois de 20 minutos. Ao fim, **todos os imóveis com posição são religados ao quarteirão**.
- **CNEFE**: o CSV do município (ou o .zip do IBGE) substitui a base de endereços daquele município. O CSV tem até
  40 MB (o de um município de uns 200 mil endereços), cada linha até 4.096 bytes e o arquivo até 250.000 linhas,
  conferidos antes de virar texto, e o cabeçalho até 100 colunas (o do IBGE tem 34): acima disso, 400
  `ARQUIVO_INVALIDO` (na linha longa, com o número dela). Também recusam o arquivo, com 400, um caractere de controle
  (o CSV do IBGE não tem; a tabulação e as quebras de linha passam) e o código do município fora dos 7 algarismos do
  IBGE, os dois com o número da linha, e endereços de mais de 100 municípios. A linha com o nível de precisão
  (NV_GEO_COORD) fora de 0 a 9 ou com o código do endereço de mais de 40 caracteres fica de fora e conta nos
  ignorados, como a linha sem código ou sem coordenada. O arquivo é lido linha a linha, direto dos bytes, sem montar
  a lista dos endereços: a prévia conta os endereços, os ignorados, os municípios e os níveis e guarda o arquivo
  enviado (`<id>.cnefe.zip` ou `<id>.cnefe.csv`, no armazenamento); a aplicação relê esse arquivo em duas passadas (a
  primeira acha os municípios, cuja base é apagada antes de gravar; a segunda grava) e grava um INSERT por lote, com
  um vetor por coluna, em lotes de até 250 endereços e uns 16 mil caracteres (o Prisma guarda os argumentos das 100
  últimas chamadas: com lotes pequenos, pouco fica preso). A prévia e a aplicação tomam a vez do processo, como as
  importações da vigilância e da migração ("Pontos de atenção", abaixo). No teto aceito (250 mil endereços curtos,
  com todos os campos, ou com códigos de 40 caracteres; 10.500 linhas perto de 4 KB; 100 municípios), a prévia usa
  até uns 50 MB de heap acima da base, e a aplicação, em uns 6 a 12 s, uns 90 a 100 MB na API compilada, com o heap
  de 512 MB da produção, e de uns 105 a 147 MB pela rota nos testes (com o heap maior, o lixo demora mais a ser
  recolhido); quase nada fica preso depois.

### Editor de quarteirões

Desenho e edição do contorno no mapa (Leaflet-Geoman com aderência aos vértices vizinhos), número conforme a regra
da instituição, recusa de sobreposição com quarteirão existente (com folga de 20 cm para o vértice encaixado no
lado do vizinho) e de contorno que se cruza, controle de versão (quem
salva por cima de uma edição mais nova recebe conflito) e desativação com motivo. Salvar religa os imóveis do
entorno.

### Geocodificação local

"Localizar pelo endereço" tenta, em ordem: rua e número no CNEFE → quadra e lote (endereço "S/N, QD 12 LT 7") →
centro do quarteirão do imóvel (o que já tem quarteirão, como o cadastrado pelo ACE em campo) → rua sem número
(mediana da rua, se os pontos estão concentrados) → centro do bairro ou da localidade (pelo nome ou apelido).
Candidatos são filtrados pelo município, CEP e bairro; imóvel de outro município não recebe posição daqui, e nome de
bairro que existe em duas localidades não posiciona ninguém. Nunca troca uma posição melhor por uma pior. O
quarteirão que veio da posição do próprio imóvel pelo endereço (endereço exato ou face de quadra) segue o endereço
melhor; o que veio de outra fonte fica, e o imóvel criado pelo ACE em campo (reconhecido pelo registro da
sincronização) fica sempre no quarteirão escolhido lá, qualquer que seja a precisão da posição. O ponto que cai em
outro quarteirão deixa esses imóveis como estão, e a tela diz quantos ficaram assim e por quê (endereço fora do
quarteirão escolhido em campo, ou quarteirão desativado na malha), para a supervisão marcar no mapa. A correção do
endereço tira só a posição que veio do endereço antigo; o quarteirão sai junto só quando foi essa posição que o
ligou, e nunca no imóvel do ACE. A religação da malha (religar todos, importar, editar o contorno) também não move o
imóvel do ACE, e "Religar todos" diz quantos ficaram no quarteirão escolhido com a posição noutro. Só uma ação
explícita muda o quarteirão dele: marcar no mapa, ler o GPS na tela do território ou cadastrar o domicílio com
posição; daí em diante, a posição explícita manda. Os pendentes são percorridos por ordem, em lotes de até
20 mil que a tela encadeia, sem repetir sempre os mesmos. Tudo roda no servidor do OmniSaúde; cada execução é
auditada.

### Telas

- **Território** (menu; gestão e vigilância epidemiológica editam; o ACS consulta e marca a posição do imóvel;
  enfermagem e núcleo de vigilância consultam): resumo (imóveis sem posição, fora de quarteirão e percentual que
  serve ao bloqueio), mapa com quarteirões, rótulos e imóveis coloridos pela precisão, ferramenta de raio, desenho
  e edição; localidades e bairros; importação; pendências (sem posição, fora de quarteirão, posição que não serve
  ao bloqueio, com "Marcar no mapa"); configuração (numeração e raio).
- **Vigilância > Mapa de casos** (só vigilância epidemiológica e núcleo de vigilância): casos do período sem nome,
  cor por agravo, contorno tracejado quando a posição pede confirmação em campo, quarteirões com mais casos; clicar
  num caso traça o raio e lista os quarteirões atingidos.
- **Ficha da notificação**: cartão "Quarteirões no raio do bloqueio" (base da ordem de bloqueio da semana 26).
- **Vigilância > Consolidação e surtos > Conciliação** (bairros sem correspondência, `docs/VIGILANCIA.md`): quem tem
  `vigilancia.importar` e `territorio.editar` liga o nome escrito nos registros oficiais a um bairro do território,
  como apelido (de 2 a 120 caracteres, sem os espaços das pontas). O nome com caractere de controle (o nulo, a
  tabulação, a quebra de linha no meio) é recusado com 400 VALIDACAO "Nome do bairro com caractere inválido (de
  controle)".

### Sigilo e acesso

- O ACS marca a posição só dos imóveis da sua equipe e microárea (e dos ainda sem equipe da sua unidade) e vê só
  esses na fila de pendências; a sequência do reconhecimento geográfico é de quem edita o território.
- O ACS também não muda a posição de imóvel fora da sua área pela edição do domicílio ou pela sincronização do app
  (o cadastro é atualizado; a posição, não).
- Localidade com quarteirões ativos não é extinta (sem eles, os bairros saem junto, com confirmação na tela, e voltam
  se a localidade for reativada); bairro com quarteirões ativos não é desativado; bairro novo só em localidade ativa e sem o nome (sem acento) ou apelido de outro bairro ativo.

- O mapa de casos não mostra nome nem endereço; agravo sigiloso só entra para quem pode abrir a ficha (os demais
  aparecem apenas como contagem), e cada consulta é auditada com as sigilosas exibidas.
- As camadas do território não trazem moradores: só o ponto do imóvel, o endereço e a precisão.
- O fundo do mapa vem do OpenStreetMap, que recebe só as coordenadas dos ladrilhos visíveis.

## Como foi verificado

- Testes da biblioteca (`packages/shared/test/territorio.test.ts`): ponto no polígono com buraco, distância à borda,
  área, sentido, autointerseção, sobreposição, normalização, regras de numeração e de GPS.
- Testes da API (`apps/api/test/territorio.test.ts`), contra PostgreSQL real: **importar a malha GeoJSON liga cada
  domicílio ao seu quarteirão**; **um raio de 150 m devolve os quarteirões atingidos** (e 50 m só o do ponto);
  shapefile em UTM 22S com .prj reprojetado; recusa sem .prj, SAD69 e metros sem sistema; editor (sobreposição,
  número repetido, contorno cruzado, versão); posição por mapa e GPS; geocodificação pelo CNEFE; mapa de casos
  recusado para médica e ACS; quarteirões do caso; configuração e resumo; aplicação do CNEFE (o que a leitura dá chega
  ao banco campo a campo, o código já gravado em outro município fica de fora, e, com 30 mil endereços e com 4 mil
  linhas perto de 4 KB, o heap vivo durante a aplicação fica abaixo de 20 MB e o preso depois, abaixo de 40 MB); a
  prévia do CNEFE guarda o arquivo enviado (o CSV ou o zip), com o mesmo resumo, e a aplicação relê esse arquivo; a
  prévia do CNEFE gravada antes da leitura linha a linha (os endereços em JSON) recebe 422 na aplicação e fica aberta; a
  prévia e a aplicação, do CNEFE e das malhas, tomam a vez do processo e a soltam no fim, com sucesso ou com erro; o
  histórico vem sem o resumo da prévia, também com linhas grandes já gravadas (menos de 50 KB de resposta e menos de 20
  MB de heap no pedido); o resumo da malha fica no teto de propriedades e de exemplos.
- Leitura do CNEFE (`apps/api/test/territorio-cnefe-leitura.test.ts`): o arquivo do IBGE lido como antes (aspas, aspas
  dobradas, CRLF, marca do UTF-8, linha repetida, zip), os tetos, as recusas novas (caractere de controle, código do
  município fora dos 7 algarismos, mais de 100 municípios) e as linhas de fora (nível fora de 0 a 9, código de mais de
  40 caracteres); a leitura linha a linha dá os mesmos valores que a leitura do texto inteiro, nos casos do teste.
  Num processo com o heap de 512 MB da produção, o zip de 98 KB com uma linha de 100 MB e o só de quebras de linha
  são recusados abaixo de 64 MB de heap e de 3 s de CPU, como as recusas novas; no teto aceito, a prévia e a
  aplicação do serviço da importação, com um banco falso que guarda os argumentos das últimas 100 chamadas como o
  Prisma, ficam abaixo de 64 MB e de 100 MB, com menos de 40 MB presos depois.
- Leitura do CNEFE contra a da entrega 7 (`apps/api/test/cnefe-leitor-equivalencia.test.ts`): 4 mil CSVs e zips
  pequenos gerados ao acaso, com semente fixa, dão o mesmo resultado, ou a mesma recusa, no leitor novo e numa cópia
  do leitor da entrega 7 com as quatro regras novas (`apps/api/test/helpers/cnefe-referencia.ts`); a medida da
  correção 7.1 comparou 90 mil arquivos assim.
- Prévias seguidas do CNEFE (`apps/api/test/cnefe-previas-seguidas.test.ts`): seis prévias, pela rota, de um CNEFE
  inventado no teto de linhas (250 mil endereços, uns 38 MB): cada uma fica abaixo de 100 MB de heap acima do de
  antes do pedido (uns 40 MB medidos), a vez fica livre, e a base, depois das seis, não sobe mais de 40 MB.
- Medido pela rota (a API dos testes, com uns 494 MB livres no heap) e na API compilada (com o heap de 512 MB da
  produção e três instituições conectadas): os números do CNEFE acima, em "Importação"; o histórico com 50 resumos de
  prévias grandes já gravados responde em menos de 10 KB e com menos de 3 MB de heap (o primeiro pedido depois de
  reiniciar a API, qualquer que seja, usa uns 20 MB); seis prévias do CNEFE seguidas não sobem a base do heap; e duas
  prévias ou aplicações do território ou das planilhas do CNES (as aplicações das planilhas, de prévias feitas depois
  da correção 7.1), de instituições diferentes, cabem junto com o orçamento do PDF, com o terceiro pedido em 409
  ([`RELATORIOS.md`](RELATORIOS.md), "A conta do teto").
- Localização em lote (`apps/api/test/territorio-quarteiroes-lote.test.ts`, `vigilancia-mapa-lote.test.ts` e
  `vigilancia-diagrama-quarteiroes.test.ts`): para cada ponto, o lote dá o mesmo quarteirão que a consulta de um ponto
  (dentro, na rua, na divisa, no empate, na malha importada duas vezes e com mais candidatos do que a consulta de um
  ponto lê), com um número fixo de consultas.
- No navegador (build de produção, mapa do OpenStreetMap): a gestora cadastra a localidade e dois bairros (um com
  apelido), importa 30 quarteirões e vê os 11 imóveis ligados, traça o raio de 150 m (8 quarteirões), desenha o
  quarteirão 31, importa uma amostra do CNEFE, localiza 2 imóveis pelo endereço (um por endereço, outro só pela rua,
  que vai para "posição que não serve ao bloqueio") e marca o segundo no mapa (100% servindo ao bloqueio). A
  vigilância abre o mapa de casos, clica num caso de dengue e vê os quarteirões a até 150 m; a ficha mostra o mesmo
  cartão. A médica não vê a aba nem o menu (API devolve 403).

## Pontos de atenção

- A malha real (bairros e quarteirões) é da instituição; sem ela, o território é desenhado no editor.
- Imóveis sem posição não entram no quarteirão nem no raio; a fila de pendências mostra quantos são.
- Distâncias com aproximação plana local (erro desprezível na escala de 150 m a 1 km).
- Com mais de 200 quarteirões cuja caixa encosta na do ponto, a consulta de um ponto e o lote ficam com os 200
  primeiros pela área e pelo id: um quarteirão grande que contém o ponto pode ficar de fora. A religação de todos os
  imóveis não tem esse limite e pode divergir só nesse caso.
- A base do CNEFE tem 2022 como referência: loteamentos novos não estão nela.
- O município com mais de uns 200 mil endereços passa do teto do CSV do CNEFE (40 MB) e é recusado.
- A prévia e a aplicação do território (CNEFE e malhas) tomam a vez do processo (`CargasDoProcesso`, a mesma das
  importações da vigilância e da migração e das planilhas do CNES: 2 cargas no processo e 1 por instituição). Com
  outra carga da mesma instituição no processo, ou com o processo no teto, a resposta é 409
  `IMPORTACAO_SERVIDOR_OCUPADO` ("Outro envio da sua instituição está sendo recebido agora. Tente de novo quando ele
  terminar." ou "O servidor está recebendo ou processando outros envios agora. Tente de novo em instantes."), e nada
  muda (na aplicação, a prévia continua aberta para aplicar depois).
- A prévia do CNEFE feita antes da correção 7.1 (que guardava os endereços em JSON) não é aplicada: 422
  `PREVIA_VENCIDA`, "A prévia foi feita antes de uma atualização do sistema: envie o arquivo de novo". A prévia
  continua aberta e vence em 24 horas, como as outras.
- A aplicação do CNEFE lê o arquivo dentro da transação, que vai até 5 minutos (abaixo dos 20 depois dos quais a
  aplicação presa pode ser refeita): no teto aceito, leva uns 6 a 12 s sozinha na máquina de testes e até uns 1,5
  minuto com outra instituição fazendo prévias, uma atrás da outra, ao mesmo tempo. Na produção, cada consulta ao banco
  soma a ida e volta da rede: com uns 45 ms (simulados numa medida à parte), as 250 mil linhas curtas levaram uns 140 s,
  e as 10.500 linhas perto de 4 KB (uns 3 endereços por lote, uns 3.500 INSERTs) levam uns 160 s só nas idas e voltas,
  pouco mais da metade do prazo; o máximo que os tetos aceitam chega a uns 5.600 INSERTs, uns 250 s só nas idas e
  voltas, perto dos 5 minutos, e o CSV de Palmas (149 mil endereços), a uns 1.500 INSERTs e uns 70 s. Passando dos 5
  minutos, a transação é desfeita e a prévia continua aberta. Os CSV públicos do CNEFE 2022 de Gurupi, Araguaína e
  Palmas passam sem recusa e sem linha de fora, com o mesmo resultado da leitura da entrega 7. O tempo na produção, com
  menos CPU, e o arquivo baixado na primeira carga real se conferem nela ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 7).
- O mapa de casos traz até 5.000 notificações por consulta (aviso na tela para encurtar o período).
