# Ensaio da importação do legado

Este documento é para quem vai fazer a importação de verdade na UNIRG: a gestão (quem tem a aba "Migração do
legado"), a TI que exporta o legado e a operação da plataforma. Ele conta o que o ensaio com dados fictícios mostrou
e dá o passo a passo do Dia D.

As regras da importação estão no [MIGRACAO.md](../MIGRACAO.md). O plano do Dia D está no [VIRADA.md](VIRADA.md).

Nada aqui usa dado real. Os arquivos do ensaio foram gerados por um programa: nomes sorteados, CPF e CNS calculados
como nos testes do projeto (válidos no formato, sem vir de cadastro nenhum) e endereços inventados. Desde 23/12/2026,
o programa põe os e-mails no domínio reservado `.invalid`, que não existe na internet, e telefones do DDD 63 que
começam por 90. O 90 é o prefixo da chamada a cobrar; até onde se sabe, não é dado a assinante. Um DDD que não existe
não serviria, porque a importação recusa o telefone com DDD fora da lista dos DDDs em uso.

## Resumo

- Uma clínica-escola média com 8 anos de histórico (25 mil pessoas, 66 mil agendamentos, 48 mil atendimentos e 18 mil
  encaminhamentos) foi importada em cerca de 4 minutos de máquina, num computador de 4 núcleos dividido com outros
  trabalhos. No servidor de produção (um quarto de núcleo, com o banco em outro lugar), conte com várias vezes isso.
  Meça no ensaio em produção (seção 12.2).
- As 99 conferências bateram. Reimportar os mesmos arquivos não duplicou nada. A aplicação derrubada no meio
  continuou da linha em que parou. A ordem errada foi recusada com mensagem clara. Os 94 problemas postos de propósito
  apareceram na prévia, cada um com o seu motivo. Os horários perto da meia-noite caíram no dia certo.
- Dois cuidados para o Dia D: a aplicação dos agendamentos pode ficar parada no fim, com a barra cheia, até alguém da
  operação da plataforma agir (seção 9.3); e os arquivos grandes: acima de 30 MB, divida em partes; acima de cerca
  de 200 mil linhas, peça o servidor maior (seção 7).
- Reserve 4 horas (a confirmar no ensaio em produção) para importar e conferir tudo, com folga para uma retomada.

## 1. O que foi feito

- Quando: 22/12/2026, das 20h19 às 20h37, horário de Araguaína (a rodada completa). Antes, por volta das 19h, uma
  rodada menor (1.500 pessoas e 15 mil agendamentos) achou o caso da seção 9.3; às 20h38, ele foi repetido de
  propósito.
- Segunda rodada: no mesmo dia, das 22h04 às 22h22 de Araguaína (já 23/12 no horário UTC), a revisão rodou de novo a
  rodada completa, com os programas como estão no repositório. Deu o mesmo resultado: 99 conferências e 137 linhas
  com problema posto, sem nenhuma diferença, e tempos parecidos (seção 3.5).
- Código: o que vai ser publicado (o repositório com a entrega 7, ainda não publicada, como estava nessa noite).
- Caminho: a mesma API que a tela usa, com as mesmas chamadas e na ordem do [MIGRACAO.md](../MIGRACAO.md): enviar o
  arquivo, mapear as colunas, gerar a prévia, escolher o de-para, aplicar, acompanhar e conferir. O ensaio não passou
  pelo navegador; os nomes de botões e telas da seção 5 foram conferidos no código das telas.
- A instituição do ensaio foi criada como a UNIRG: fuso America/Araguaina, módulos da Fase 1 e a regulação própria
  desligada. A IA dos relatórios também fica desligada na UNIRG. A importação não depende de nenhuma das duas.
- Os programas do ensaio ficam no repositório, em `apps/api/ensaio/` (seção 12.1).

## 2. Os arquivos do ensaio

### 2.1 Conjunto principal

O volume foi escolhido a partir do que o projeto já usa como referência para a UNIRG
([RELATORIOS.md](../RELATORIOS.md)): uma unidade com cerca de 7 mil agendamentos, 6 mil atendimentos e 2 mil
encaminhamentos por ano, e 36 profissionais com agenda. O ensaio usou um pouco mais por ano, para ter folga, ao longo
de 8 anos (quantos anos o legado tem: a confirmar). Entram também 24 profissionais que já saíram e as férias da
clínica-escola (janeiro, a primeira quinzena de julho, o fim de dezembro), os feriados nacionais e os meses fechados
de 2020.

| Arquivo | Linhas | Tamanho | O que traz |
|---|---:|---:|---|
| pessoas.csv | 25.000 | 5,4 MB | Quem passou pela clínica em 8 anos, com documentos, contato, endereço e alguns óbitos |
| agendas.csv | 188 | 0,03 MB | 49 agendas de 60 profissionais, com as versões de cada semestre; 32 encerradas, 24 de quem já saiu |
| cotas-dia.csv | 11.721 | 0,2 MB | As cotas de cada dia que passou (o AG04), 2.386 delas zeradas |
| agendamentos.csv | 66.195 | 8,8 MB | 46.188 atendidos, 7.861 agendados, 7.259 cancelados, 3.009 remarcados e 1.878 faltas; 1.436 encaixes |
| atendimentos.csv | 47.762 | 6,0 MB | 46.188 vindos de agendamentos e 1.574 sem agendamento; 394 evasões e 132 cancelados |
| encaminhamentos.csv | 18.030 | 2,9 MB | 600 sem o atendimento de origem; pendentes, agendados, realizados, com contrarreferência e cancelados |
| agendamentos-delta.csv | 1.508 | 0,2 MB | Os agendamentos dos últimos 60 dias exportados de novo, com 50 mudanças e 25 novos |

Os arquivos seguem os modelos da tela ("Baixar modelo CSV"), em UTF-8 com BOM e separados por ponto e vírgula.

### 2.2 Conjunto com problemas

Um conjunto menor, de 2 anos, com o que uma exportação de verdade costuma trazer: 636 pessoas (em Latin-1, com
cabeçalhos de sistema antigo, espaços a mais e nomes em minúsculas), 19 linhas de agenda, 2.109 agendamentos, 2.033
atendimentos e 1.008 encaminhamentos. Foram postos 94 problemas, um por linha: 36 nas pessoas, 11 nas agendas, 18 nos
agendamentos, 15 nos atendimentos e 14 nos encaminhamentos. A seção 10 lista cada um.

### 2.3 Arquivo grande

pessoas-grande.csv: 236.149 pessoas, 61,0 MB. Passa do teto de 60 MB de um envio, para ensaiar a divisão.

## 3. O que o ensaio mostrou

### 3.1 Tempos da importação completa

Na ordem do MIGRACAO.md, no computador do ensaio (seção 3.5).

| Entidade | Linhas | Envio | Prévia | Aplicação |
|---|---:|---:|---:|---:|
| Pessoas | 25.000 | 0,3 s | 2,8 s | 17,2 s |
| Agendas | 188 (49 agendas) | 0,0 s | 0,1 s | 6,9 s |
| Cotas do dia | 11.721 | 0,0 s | 0,5 s | 20,2 s |
| Agendamentos | 66.195 | 0,3 s | 10,3 s | 103,9 s |
| Atendimentos | 47.762 | 0,2 s | 6,4 s | 57,5 s |
| Encaminhamentos | 18.030 | 0,1 s | 2,6 s | 26,8 s |
| Total | 169.896 | 0,9 s | 22,7 s | 232,5 s (3,9 min) |

A aplicação grava em lotes de 250 linhas: foram 678 lotes no total.

### 3.2 Reimportar e carga final

- Os seis arquivos enviados de novo: o envio avisou "Este arquivo (o mesmo conteúdo) já foi aplicado em 22/12/2026:
  a prévia deve mostrar tudo igual. Reaplicar não duplica."; a prévia mostrou tudo em "Iguais"; a aplicação não
  gravou nada; o banco ficou com os mesmos números. Prévia e aplicação dos seis levaram 1,5 minuto.
- A carga final (agendamentos-delta.csv, 1.508 linhas): 25 "Novos", 50 "Alterados" e 1.433 "Iguais", em 0,4 s de
  prévia e 0,9 s de aplicação. É o que acontece na véspera do Dia D quando a carga completa foi antecipada
  ([VIRADA.md](VIRADA.md), seção 3.4).

### 3.3 Parar no meio e retomar

- Pessoas: o servidor foi derrubado com 22.000 de 25.000 linhas gravadas. Ao voltar, durante 2 minutos (122 s), a
  importação ainda aparecia como em andamento. Na tela, isso é "Gravando em lotes há ...", com a barra parada e sem o
  botão de retomar. Pedida direto à API nesse tempo, a retomada respondeu "A importação já está sendo aplicada:
  acompanhe nesta tela.". Depois apareceu "A aplicação foi interrompida (o servidor reiniciou). Retome: ela continua
  de onde parou, sem repetir o que já foi gravado.". "Retomar a aplicação" terminou em 5,0 s, com as 25.000 pessoas no
  banco, nenhuma repetida, e a conferência sem diferença.
- Agendamentos: o servidor foi derrubado com 33.250 de 66.195 linhas. A aplicação foi encerrada sem terminar: as
  33.250 ficaram. O mesmo arquivo, enviado de novo, mostrou 33.250 "Iguais" e 32.945 "Novos" e terminou com os 66.195
  agendamentos, nenhum repetido, e as 3.009 remarcações ligadas.

### 3.4 O que foi conferido

| Verificação | Resultado |
|---|---|
| Totais de cada entidade contra o gerado: novos, recusados, linhas no banco, códigos distintos | Bateram |
| Agendamentos por mês e por situação, cotas por mês, atendimentos e encaminhamentos por mês e por situação | Bateram em todos os meses |
| Remarcações ligadas à de origem (3.009) e atendimentos sem agendamento (1.574) | Bateram |
| Conferência da tela ("Confere: a diferença está toda explicada") | Em todas as importações |
| Reimportar os mesmos arquivos | Nada duplicado, nada alterado |
| Parar no meio e retomar; encerrar e enviar de novo | Continuou de onde parou, sem repetir |
| Ordem errada (5 entidades antes da anterior, mais atendimentos sem os agendamentos) | Recusada no envio, com a mensagem da seção 5 |
| Os 94 problemas do conjunto 2 | Todos na prévia com o motivo esperado |
| 8 atendimentos e 8 encaminhamentos entre 23h40 e 00h10, e 12 agendamentos digitados perto da meia-noite | Todos no dia certo, no fuso de Araguaína |
| Arquivo de 61 MB | Recusado no envio; dividido em 3 partes, entrou inteiro |

Os casos da meia-noite incluem as viradas de ano de 2012 para 2013 (quando Araguaína tinha horário de verão), de 2023
para 2024, de 30 de junho para 1º de julho de 2025 e o 29 de fevereiro de 2024.

No total, 99 conferências e 137 linhas com problema posto (os 94 na primeira prévia e, de novo, os das entidades com
de-para na segunda), sem nenhuma diferença.

Na revisão (22/12/2026, das 22h23 às 22h32 de Araguaína), em pessoas, também foram testados:

- Arquivo de exatamente 60 MB: aceito. Com 1 byte a mais: recusado (a tela avisa antes de enviar, seção 7; a API
  responde "Arquivo maior que o permitido").
- 400.000 linhas curtas: prévia em 18 s e aplicação em 229 s (1.600 lotes), tudo no banco. Com 400.001 linhas:
  aceito no envio e recusado na prévia (seção 7).
- O mesmo CPF escrito de jeitos diferentes e um arquivo mais antigo enviado depois de um mais novo (seções 10.1 e 11).
- O servidor derrubado durante a prévia (seção 9.4).
- O "hoje" perto da meia-noite: às 22h29 de 22/12 em Araguaína (já 23/12 em UTC), o nascimento em 23/12 foi recusado
  ("Data de nascimento depois de hoje") e o de 22/12 entrou: o "hoje" dessa conferência é o dia no fuso da
  instituição.

### 3.5 Sob que carga e o que muda em produção

- O computador do ensaio tem 4 núcleos e 16 GB. O banco (Postgres 16) estava na mesma máquina.
- O servidor da API rodou com 512 MB de memória para os objetos do programa (`--max-old-space-size=512`).
- O ensaio rodou com prioridade baixa (`nice -n 10`), ao mesmo tempo que outros trabalhos rodavam suítes de teste na
  mesma máquina. A carga média ficou entre 2,7 e 11 (com 4 núcleos, acima de 4 é fila). Os tempos acima estão do lado
  pior para esta máquina. A parte de 59 MB da seção 7 foi medida depois, às 20h51, com a carga entre 1,3 e 2,2.
- Na segunda rodada (seção 1), com a carga entre 0,5 e 7, os tempos ficaram perto dos da tabela da seção 3.1: as
  prévias somaram 28 s e as aplicações 242 s (4,0 minutos), com cerca de 4 minutos de processador da API. As partes
  de 30 MB do arquivo grande levaram de 18 a 24 s de prévia e de 90 a 96 s de aplicação. Depois da queda do servidor,
  a espera foi de 121 e 122 s.
- Em produção, o servidor tem um quarto de núcleo e o banco fica em outro lugar, a cada consulta uma ida e volta pela
  rede. Nesta máquina, a API gastou cerca de 3,5 minutos de processador na importação inteira; com um quarto de núcleo,
  isso vira uns 15 minutos, mais o tempo das idas e voltas ao banco nos 678 lotes. Estimativa: de 15 a 40 minutos de
  máquina para tudo (a confirmar no ensaio em produção, seção 12.2).

## 4. Antes de importar

O [VIRADA.md](VIRADA.md) (seções 1, 2 e 3.4) diz quem faz cada coisa e quando. Para a importação, confira:

1. O encarregado de dados deu o aval para importar os dados dos pacientes. Até lá, só arquivos de ensaio.
2. As unidades estão cadastradas com o CNES certo. O código da unidade no legado só passa a valer depois que ela casa
   pelo CNES numa importação ([VIRADA.md](VIRADA.md), seção 1, item 6).
3. Todos os profissionais que têm agenda no legado estão cadastrados com o CPF, também os que já saíram (cadastrados
   e desativados com "Desativar").
4. O catálogo de destinos dos encaminhamentos ("Encaminhamentos", aba "Destinos") tem os destinos internos e os
   externos que o legado usa.
5. A TI sabe exportar cada arquivo no leiaute combinado, com as datas em dd/mm/aaaa (ano com 4 dígitos), o CPF e o CNS
   como texto e a codificação conhecida.
6. A gestão tem, do legado, os números para comparar: o AG04, o AG07 e o AG09 de cada mês, o total de atendimentos e
   de encaminhamentos por mês e o total de pessoas.
7. A operação da plataforma sabe a noite da importação e fica de prontidão (seção 9.3). Se algum arquivo passar de
   cerca de 200 mil linhas, combine antes o servidor maior (seção 7).

## 5. Passo a passo na tela

Cada importação exige que aquela de que ela depende já esteja aplicada (a tela mostra "Depois de:"): as agendas exigem
as pessoas; as cotas do dia e os agendamentos, as agendas; os atendimentos, os agendamentos; os encaminhamentos, os
atendimentos. A ordem é sempre esta:

1. "Pessoas".
2. "Agendas".
3. "Cotas do dia" (só se o legado exportar).
4. "Agendamentos".
5. "Atendimentos".
6. "Encaminhamentos".

Para cada arquivo:

1. Entre com a conta da gestão. Abra "Administração" e a aba "Migração do legado".
2. Em "O que você vai importar", escolha a entidade da vez. Cada opção mostra "Depois de:" e a entidade que precisa
   estar aplicada antes. Clique em "Continuar".

   [captura: aba "Migração do legado", etapa "Entidade"]

3. Em "Modelo do arquivo", confira as colunas. As marcadas "Obrigatória" precisam vir no arquivo. Se precisar, use
   "Baixar modelo XLSX" ou "Baixar modelo CSV". Clique em "Continuar para o envio".
4. Em "Enviar o arquivo":
   1. Em "Arquivo do sistema anterior (CSV ou XLSX)", escolha o arquivo (até 60 MB e 400 mil linhas).
   2. Em "Sistema de origem", deixe "Assessor Público".
   3. Em "Codificação do CSV", deixe "Automática (recomendada)".
   4. Clique em "Enviar e ler o arquivo".
5. Se aparecer "Falta uma importação antes desta", a anterior ainda não foi aplicada. A mensagem diz qual. Aplique-a
   antes. Se o arquivo for enviado assim mesmo, ele volta com "O arquivo não foi recebido" e "Aplique antes a
   importação de (...). A ordem da migração é pessoas, agendas (e as cotas do dia, se houver), agendamentos,
   atendimentos e encaminhamentos (...)".
6. Em "Mapeamento das colunas", confira cada campo. Os nomes de coluna mais comuns já chegam ligados. Escolha a coluna
   do arquivo para o campo que ficou sem; para o que o arquivo não traz, deixe "— Nenhuma coluna —". Na lista de cada
   campo, as colunas do arquivo vêm com até 2 exemplos. Nos exemplos, o CPF e o CNS aparecem escondidos, só com os 2
   últimos dígitos. Deixe marcado "Guardar este mapeamento para os próximos arquivos da instituição (...)". Clique em
   "Gerar a prévia".

   [captura: etapa "Mapeamento", com um campo obrigatório sem coluna]

7. Espere "Gerando a prévia (<tempo>)…". Na "Prévia", nada foi gravado ainda. Leia:
   1. Os números: "Linhas do arquivo", "Novos", "Alterados", "Iguais", "Recusados", "Duplicados" e "Entram com
      aviso". Nas pessoas, também "Já cadastrados" e "Possíveis duplicidades". Nas outras entidades, também "Já
      existiam" e os números da entidade (por exemplo, "Com conflito" e "Encaixes" nos agendamentos).
   2. Os quadros "Recusas por motivo" e "Avisos por motivo".
   3. As abas das listas: "Recusados", "Duplicados", "Avisos" e as da entidade (por exemplo, "Com conflito" nos
      agendamentos).
   4. Se os acentos aparecerem trocados nas listas ou nos exemplos do mapeamento, clique em "Enviar outro arquivo" e
      escolha "Latin-1 (Windows-1252)" em "Codificação do CSV".
8. Nas agendas, agendamentos, atendimentos e encaminhamentos, veja o quadro "De-para dos valores". O valor sem
   correspondência aparece em destaque, com "— Sem correspondência: as linhas ficam de fora —". Escolha o que ele é no
   OmniSaúde e clique em "Gerar a prévia com este de-para". Deixe marcado "Guardar este de-para (e o mapeamento) para
   os próximos arquivos da instituição".

   [captura: quadro "De-para dos valores" com um valor sem correspondência]

9. Clique em "Pendências (CSV)" e guarde o arquivo onde o encarregado combinou: ele tem dados de pacientes.
10. Clique em "Aplicar" e, no quadro "Aplicar a importação?", em "Aplicar agora".
11. Na "Aplicação", acompanhe "<n> de <total> linhas". Pode sair da tela: a aplicação continua no servidor e aparece
    no "Histórico".
12. Na "Conferência de totais", leia o quadro do alto: "Confere: a diferença está toda explicada" ou "Não confere: <n>
    sem explicação". Faça as conferências da seção 8. Clique em "Conferência (CSV)" e guarde o arquivo.
13. Clique em "Nova importação" e siga com a próxima entidade.

O sistema faz uma importação por vez na instituição. Se outra estiver rodando, aparece "Outra importação do legado
está sendo processada agora. Acompanhe no histórico e tente de novo quando ela terminar.".

Anote as escolhas do mapeamento e do de-para do ensaio: elas ficam guardadas na instituição em que foram feitas, e a
primeira importação na UNIRG precisa refazê-las.

## 6. Quanto tempo reservar no Dia D

| Etapa | No ensaio | Em produção (estimativa, a confirmar) |
|---|---:|---:|
| Envio e prévia das 6 entidades | 24 s | 2 a 5 min |
| Aplicação das 6 entidades | 3,9 min | 15 a 40 min |
| Mapeamento, de-para e leitura da prévia, pela gestão | — | 10 a 20 min por entidade |
| Conferência de cada entidade, com os números do legado | — | 15 a 30 min por entidade |
| Folga para uma retomada ou para a parada da seção 9.3 | — | 30 min |

Reserve 4 horas para importar e conferir tudo. A maior parte é o trabalho da gestão de ler as prévias e comparar com o
legado, não a máquina. Com 8 anos de histórico, as tabelas por mês têm cerca de 96 linhas cada: compare todos os meses
do último ano e uma amostra dos anteriores, mais os totais (a confirmar com a gestão).

Se o ensaio em produção mostrar que a importação inteira não cabe na noite, faça a carga completa antes, com o legado
ainda em uso, e na véspera importe de novo só para aplicar as mudanças ([VIRADA.md](VIRADA.md), seção 3.4). No ensaio,
a carga final de 1.508 agendamentos levou menos de 2 segundos de máquina.

## 7. Como dividir um arquivo grande

O limite de um envio é de 60 MB e 400 mil linhas. A tela recusa antes de enviar: "O arquivo passa de 60 MB: separe
em arquivos menores". O limite de linhas só aparece na prévia: o envio aceita o arquivo e, depois de ler tudo, a
prévia para com "O arquivo passa de 400.000 linhas: separe em arquivos menores.", no quadro "A última prévia não
terminou" (na revisão, com 400.001 linhas curtas, levou 18 segundos). Numa planilha XLSX, a mensagem é "A planilha
passa de 400.000 linhas: separe em arquivos menores.". Divida o CSV com `--linhas` (passo 2, abaixo).

Há ainda outros tetos. O ensaio usou só CSV e não chegou perto deles. A mensagem vem no envio, em "O arquivo não foi
recebido", ou na prévia, em "A última prévia não terminou":

- CSV: cada linha vai até 8 Mi caracteres, contando as quebras de linha dentro das aspas. Acima disso, a mensagem é
  "O registro da linha <n> passa de 8 Mi caracteres (uns 8 MB): confira se falta a aspa que fecha um valor (sem ela,
  o resto do arquivo vira um valor só).".
- XLSX: a planilha vai até 400 MB descompactada ("A planilha passa de 400 MB descompactada: separe em arquivos
  menores."). Os textos que ela guarda à parte (as strings compartilhadas) vão até 4.194.304 e até 128 MB. Acima
  disso, a mensagem começa por "A planilha tem mais de" e pede para salvar de novo como "Pasta de Trabalho do Excel
  (.xlsx)" ou separar em arquivos menores. A planilha que descompacta mais de 100 vezes o tamanho compactado também
  é recusada, com o pedido de salvar de novo como "Pasta de Trabalho do Excel (.xlsx)" ou como CSV. O comando de
  dividir (passo 2, abaixo) só divide CSV, em UTF-8 ou Latin-1: para uma planilha grande, peça à TI a exportação em
  CSV.

No ensaio, 25 mil pessoas ocupam 5,4 MB e 66 mil agendamentos ocupam 8,8 MB. O tamanho depende do que cada linha
traz. No conjunto principal, 250 mil pessoas dariam cerca de 54 MB. Com mais campos preenchidos em cada linha, como no
arquivo grande (seção 2.3), pouco mais de 230 mil já passam de 60 MB. Confira o tamanho do arquivo exportado antes de
enviar.

Mesmo abaixo do limite, siga estas duas regras:

1. Divida o arquivo que passar de 30 MB em partes de até 30 MB.
2. Se algum arquivo passar de cerca de 200 mil linhas, peça à operação da plataforma o servidor maior (`standard-1`)
   para a noite da importação, como diz o [MIGRACAO.md](../MIGRACAO.md).

Para dividir:

1. Não abra o CSV no Excel para dividir. O Excel corta o zero à esquerda e põe o CPF em notação científica; a linha
   volta recusada ("Número em notação científica (a planilha cortou os dígitos): exporte a coluna como texto").
2. Peça a divisão à equipe do OmniSaúde, que tem o programa do ensaio, ou use o mesmo comando (seção 12.1):

   ```
   npx tsx --tsconfig apps/api/ensaio/tsconfig.json apps/api/ensaio/dividir.ts pessoas.csv --mb 30 --saida partes
   ```

   Cada parte repete a linha do cabeçalho e nenhuma linha é cortada no meio. Para limitar também o número de linhas
   de cada parte, acrescente `--linhas 100000` (o limite de 30 MB continua valendo).
3. Agendas: deixe o arquivo na ordem do código da agenda e acrescente `--agrupar codigo_agenda` (com o nome da coluna
   do código da agenda no arquivo, ou o número da coluna, contado a partir de 0). O programa só junta na mesma parte as
   linhas da mesma agenda que vêm uma depois da outra. Se a mesma agenda cair em duas partes, a segunda parte a trata
   como uma agenda que mudou no legado.
4. Agendamentos: mantenha a ordem por data. A remarcação é ligada à de origem que está na mesma parte ou numa parte
   já importada.
5. Pessoas: um código repetido em duas partes não aparece como "Duplicados": a segunda parte atualiza a pessoa. Se o
   legado tiver códigos repetidos, deixe o arquivo na ordem do código e acrescente `--agrupar` com o nome da coluna
   do código, para que as linhas do mesmo código fiquem na mesma parte.
6. Envie as partes na ordem, uma de cada vez, cada uma como uma importação. A próxima só depois da conferência da
   anterior. A conferência de cada parte conta só as linhas dela.

No ensaio, cada parte de 30 MB levou de 16 a 27 segundos de prévia e de 88 a 101 segundos de aplicação. Uma parte de
59 MB (228 mil pessoas), logo abaixo do limite, levou 25 segundos de prévia e 135 segundos de aplicação.

## 8. O que conferir depois de cada entidade

Em todas: o quadro do alto diz "Confere: a diferença está toda explicada". Se disser "Não confere", cada diferença
precisa de explicação escrita (recusadas, duplicadas ou unificadas), com o motivo no "Pendências (CSV)".

Como comparar com um relatório do legado, nas tabelas por mês da conferência:

1. Embaixo da tabela, em "Comparar com o relatório do legado", escolha a coluna.
2. Na coluna "No legado", digite o número do relatório do legado em cada mês.
3. Leia a coluna "Diferença": "Confere", "N a mais no OmniSaúde" ou "N a menos no OmniSaúde". A linha com diferença
   fica destacada. Os números digitados não ficam guardados: anote as diferenças antes de sair da tela.

Em cada entidade:

1. Pessoas:
   1. Veja as abas da conferência ("Sexo", "Faixa etária", "Município", "Bairro", "CPF" e "CNS") e compare o total
      com o do legado.
   2. Abra cinco pessoas em "Pessoas" e compare com a tela do legado: nome, nascimento, CPF, CNS, mãe e endereço.
   3. As "Possíveis duplicidades" entram como cadastros separados. Unifique depois em "Pessoas", aba "Possíveis
      duplicidades".
2. Agendas:
   1. Leia "Avisos da aplicação". O aviso "O profissional está inativo ou sem lotação ativa na unidade: a agenda
      entra, mas não oferece vagas de hoje em diante até a lotação ser acertada" é esperado para quem já saiu. Para
      quem continua, acerte a lotação antes de abrir.
   2. Em "Gerar agenda", compare três agendas ativas com o legado: dias, horários, vagas e cotas.
3. Cotas do dia: na tabela "Cotas e utilizadas por mês (AG04)", com "Cotas" escolhido, digite as cotas do AG04 do
   legado. As "Utilizadas" só valem depois dos agendamentos: a mesma tabela aparece na conferência deles.
4. Agendamentos:
   1. Na tabela "Agendamentos por mês e situação", com "Agendamentos (AG07)" escolhido, digite o AG07 do legado.
      Na tabela "Cotas e utilizadas por mês (AG04)", escolha "Utilizadas" e digite as utilizadas do AG04.
   2. Veja a lista "Com conflito" da prévia e os avisos. Os do Dia D e do dia seguinte são decididos antes da abertura.
   3. Tire no OmniSaúde o AG02 do Dia D e compare com a cópia impressa do legado ([VIRADA.md](VIRADA.md), seção 3.5).
5. Atendimentos: na tabela "Atendimentos por mês", a coluna que vem escolhida é "Atendimentos" (todos, sem os
   cancelados). Para comparar com o AG07, escolha "Executados (AG07)"; com o AG09, "Sem Agenda (AG09)". Faça o mesmo
   em "Atendimentos por mês e profissional" para os profissionais com mais atendimentos.
6. Encaminhamentos: nas tabelas "Encaminhamentos por mês" e "Encaminhamentos por mês e destino", a coluna que vem
   escolhida é "Encaminhamentos" (todos, também os cancelados). Compare com o total do legado; se o total do legado
   não conta os cancelados, desconte a coluna "Cancelados" (a confirmar como o legado conta).

[captura: "Conferência de totais" dos agendamentos, com o AG07 do legado digitado]

## 9. Quando algo para no meio

### 9.1 "A aplicação parou no meio"

1. Clique em "Retomar a aplicação". Ela continua da linha em que parou, sem repetir.
2. Se o erro voltar a cada retomada, clique em "Encerrar sem terminar" e confirme em "Encerrar a aplicação". O que já
   foi gravado fica.
3. Envie o mesmo arquivo de novo. O já gravado aparece em "Iguais" e o resto em "Novos". No ensaio, assim terminou a
   carga dos agendamentos encerrada no meio.

### 9.2 O servidor reiniciou durante a aplicação

Durante uns 2 minutos, a tela ainda mostra "Gravando em lotes há ...", com a barra parada e sem o botão de retomar.
Nesse tempo, nenhuma outra importação começa. Espere. Depois aparece "A aplicação parou no meio", com "A aplicação
foi interrompida (o servidor reiniciou). Retome: ela continua de onde parou, sem repetir o que já foi gravado.", e o
botão "Retomar a aplicação" (seção 9.1). No ensaio, a espera foi de 122 segundos (121 na segunda rodada).

### 9.3 A barra chega ao fim e a aplicação não termina

O que se vê: na importação dos agendamentos, todas as linhas gravadas ("<total> de <total> linhas"), a barra cheia e
"Gravando em lotes há ..." passando dos minutos, sem chegar à "Conferência".

O que é: no fim, a importação liga cada remarcação à de origem numa consulta só. Logo depois de uma carga grande, o
banco pode não ter atualizado ainda as estatísticas das tabelas (as contas que ele usa para escolher o caminho de uma
consulta) e escolher um caminho muito lento. No ensaio, com 15 mil agendamentos, aconteceu duas vezes: a consulta
passou de 4 minutos na primeira e ficou 8 minutos parada na segunda, até ser cancelada. Com as estatísticas em dia, a
mesma consulta levou 11 milésimos de segundo. Na rodada completa, com 66 mil agendamentos, o banco atualizou as
estatísticas durante a carga e nada parou. Com o arquivo inteiro e as estatísticas velhas, seriam horas (estimativa).
A importação da entrega 7 não atualiza as estatísticas antes dessa consulta. Enquanto o produto não mudar isso, siga
os passos abaixo.

O que fazer:

1. Espere até 5 minutos com a barra cheia. Nada se perde: as linhas já estão gravadas.
2. Se não terminar, avise a TI, que chama a operação da plataforma.
3. A operação da plataforma atualiza as estatísticas e cancela a consulta parada, no banco da instituição:

   ```
   ANALYZE appointments, legacy_links;
   SELECT pid, pg_cancel_backend(pid) FROM pg_stat_activity
    WHERE datname = current_database() AND state = 'active' AND pid <> pg_backend_pid()
      AND query LIKE '%rescheduled_from_id = o.target_id%';
   ```

   O `pid <> pg_backend_pid()` é necessário: sem ele, o próprio comando também tem o texto procurado e cancela a si
   mesmo ("canceling statement due to user request"), e a consulta parada continua. O resultado certo é uma linha com
   `t`. O papel usado no banco precisa poder rodar o ANALYZE nessas tabelas e cancelar consultas do papel da API (a
   confirmar com a operação da plataforma).

4. Em seguida, aparece "A aplicação parou no meio". Clique em "Retomar a aplicação" (seção 9.1). No ensaio, a
   retomada terminou em 1 segundo.

Enquanto isso, nenhuma outra importação começa: a vez fica com a aplicação parada.

### 9.4 O servidor reiniciou durante a prévia

Durante uns 2 minutos, a tela continua em "Gerando a prévia (<tempo>)…", com o tempo correndo. Depois ela volta ao
"Mapeamento das colunas", com o quadro "A última prévia não terminou" e "A prévia foi interrompida (o servidor
reiniciou). Gere a prévia de novo.". Clique em "Gerar a prévia". Nada foi gravado. Na revisão, com 400 mil linhas, a
espera foi de 115 segundos e a prévia nova terminou sem erro.

## 10. Problemas da exportação e como tratar

Cada linha abaixo foi posta no conjunto 2 e apareceu na prévia com o texto da coluna do meio; as marcadas "fora do
conjunto 2" foram conferidas à parte, na revisão. "Recusada" quer dizer que a linha não entra; "com aviso", que entra
com a ressalva. A linha recusada fica no "Pendências (CSV)".

### 10.1 Pessoas

| No arquivo | Na prévia | O que fazer |
|---|---|---|
| Mesmo código duas vezes, igual ou com outro nome | "Duplicados" (só a primeira linha entra) | Corrija o código repetido no legado |
| CPF de outra pessoa do arquivo | Recusada: "CPF igual ao de outra pessoa do arquivo" | Corrija o CPF errado no legado |
| CPF com o dígito errado ou com todos os dígitos iguais | Recusada: "CPF inválido" | Corrija no legado. A pessoa inteira fica de fora (a confirmar se a gestão prefere tirar o CPF da linha para a pessoa entrar sem ele) |
| CPF em notação científica | Recusada: "Número em notação científica (a planilha cortou os dígitos): exporte a coluna como texto" | Exporte direto do legado, sem abrir e salvar no Excel |
| CPF sem o zero à esquerda, ou só com zeros | Entra (o zero volta; só zeros conta como sem CPF) | Nada |
| O mesmo CPF escrito de jeitos diferentes: com pontos e traço, com espaços, com barras, sem os zeros à esquerda | Entra e conta como o mesmo CPF: o mesmo código em outro envio fica em "Iguais", o cadastro feito antes na recepção é achado ("Já cadastrados") e outra pessoa com o mesmo CPF é recusada | Nada (testado na revisão, fora do conjunto 2) |
| CPF com zeros a mais à esquerda (12 a 14 dígitos), com ".0" no fim ou com texto junto ("CPF 123...") | Recusada: "CPF inválido" | Exporte só os 11 dígitos, como texto (testado na revisão, fora do conjunto 2) |
| CNS com o dígito errado | Recusada: "CNS inválido" | Corrija no legado |
| Data em aaaa-mm-dd, aaaammdd ou dd-mm-aaaa | Entra | Nada |
| Ano com 2 dígitos, dia que não existe ou data americana (mês/dia) | Recusada: "Data de nascimento inválida" | Exporte em dd/mm/aaaa, com 4 dígitos no ano. A data americana só é recusada quando o dia passa de 12; as outras entram trocadas, sem aviso: confirme o formato antes |
| Sem a data de nascimento, ou depois de hoje | Recusada: "Sem a data de nascimento" ou "Data de nascimento depois de hoje" | Corrija no legado |
| Sem o nome, nome com menos de 3 letras ou com mais de 150 caracteres | Recusada: "Sem o nome" ou "Nome com menos de 3 letras ou mais de 150 caracteres" | Corrija no legado |
| Sexo "Ignorado" ou vazio | Recusada: "Sexo diferente de M ou F" ou "Sem o sexo" | Corrija no legado (a confirmar o que fazer com quem não tem o sexo) |
| Sexo "fem" ou "masc" | Entra | Nada |
| Linha sem o código do legado | Recusada: "Sem o código do sistema anterior" | Exporte com o código |
| Linha de exemplo do modelo esquecida | Recusada: "Linha de exemplo do modelo: apague-a antes de enviar" | Apague a linha |
| Óbito antes do nascimento | Recusada: "Data do óbito inválida, futura ou antes do nascimento" | Corrija no legado |
| Telefone, e-mail, CEP ou UF inválidos | Com aviso: entra sem o campo (por exemplo, "Telefone inválido: entrou sem o telefone") | Corrija depois no OmniSaúde, se quiser |
| Raça/cor fora da tabela | Com aviso: "Raça/cor fora da tabela: entrou como 99 (sem informação)" | Idem |
| Situação diferente de ativo ou inativo | Com aviso: "Situação diferente de ativo ou inativo: entrou como ativo" | Idem |
| Latin-1, cabeçalhos do sistema antigo, espaços a mais, nomes em minúsculas | Entra, com os nomes acertados e os acentos certos | Confira os acentos nos exemplos do mapeamento e nas listas da prévia |
| Mesmo nome e nascimento de outra pessoa, sem a mãe | Entra e vai para "Possíveis duplicidades" | Unifique depois, se for a mesma pessoa |

### 10.2 Agendas

| No arquivo | Na prévia | O que fazer |
|---|---|---|
| Profissional sem cadastro no OmniSaúde | Recusada: "Nenhum usuário do OmniSaúde com este CPF: cadastre o profissional na Administração (inativo, se já saiu) e importe de novo" | Cadastre e importe de novo |
| CBO escrito por extenso | Recusada: "CBO inválido (6 dígitos)" | Exporte o código de 6 dígitos |
| Dia da semana em número, tipo de vaga que o OmniSaúde não tem | Recusada: "Valor sem correspondência no de-para: escolha na prévia o que ele é no OmniSaúde" | Escolha no "De-para dos valores" |
| Situação da agenda "Suspensa" | Recusada: "Situação da agenda diferente de ativa ou inativa" | Exporte como ativa ou inativa |
| Duração e fichas no mesmo turno | Recusada: "O turno precisa da duração do horário ou das fichas (um dos dois)" | Corrija no legado ou no arquivo |
| Unidade não cadastrada | Recusada: "Unidade realizadora não encontrada pelo código do sistema anterior nem pelo CNES: cadastre-a na Administração" | Cadastre a unidade com o CNES |
| Versões da mesma agenda com vigências sobrepostas | Recusada: "Vigências que se sobrepõem na mesma agenda", e as outras linhas dela: "Outra linha da mesma agenda tem erro: a agenda inteira fica de fora" | Acerte as datas de vigência |
| Sem o começo da vigência | Recusada: "Campo obrigatório vazio" | Exporte com a data |
| Horário escrito como 7h30 | Entra | Nada |

### 10.3 Agendamentos

| No arquivo | Na prévia | O que fazer |
|---|---|---|
| Mesmo código duas vezes | "Duplicados" | Corrija no legado |
| Pessoa ou agenda que não foi importada | Recusada: "Pessoa não importada: ..." ou "Agenda não importada: ..." | Importe a pessoa ou a agenda e envie de novo |
| Situação "Desmarcado", "Não atendido" ou em código ("3"); sem o tipo de vaga | Recusada: "Valor sem correspondência no de-para: ..." | Escolha no "De-para dos valores" (no ensaio: Cancelado, Faltou) |
| Sem a situação | Recusada: "Campo obrigatório vazio" | Exporte com a situação |
| Ano com 2 dígitos; data do cancelamento por extenso | Recusada: "Data inválida" | Exporte em dd/mm/aaaa |
| Data em aaaa-mm-dd ou aaaammdd; hora como 7h30 | Entra | Nada |
| Hora que não existe (25:00) | Recusada: "Horário inválido (HH:MM)" | Corrija no legado |
| Atendido numa data depois de hoje | Recusada: "Atendido ou falta numa data depois de hoje" | Corrija a situação no legado |
| Encaixe com valor diferente de sim ou não | Recusada: "Valor fora do formato da coluna" | Exporte S ou N |
| Marcação de hoje em diante num dia sem turno na agenda | Com aviso: "Horário fora da grade da agenda neste dia: entrou e aparece nos afetados da agenda" | A recepção remaneja |

### 10.4 Atendimentos e encaminhamentos

| No arquivo | Na prévia | O que fazer |
|---|---|---|
| Mesmo código duas vezes | "Duplicados" | Corrija no legado |
| Situação "Transferido" ou "Em atendimento" | Entra como encerrado sem registro | Confira se é isso que a gestão quer |
| Início sem a hora | Com aviso: "Sem a hora do início: entrou às 00:00 do dia (a data vale nos relatórios)" | Nada |
| Data depois de hoje | Recusada: "Data depois de hoje: o histórico só traz o que já aconteceu" | Corrija no legado |
| Fim antes do início | Recusada: "Horário inválido (HH:MM): o fim é antes do início" | Corrija no legado |
| Fim só com a hora num atendimento que passa da meia-noite (23:50 a 00:10), ou fim 00:00 quando o legado não tem a hora | Recusada: "Horário inválido (HH:MM): o fim é antes do início" (o fim só com a hora fica no dia do início; fora do conjunto 2, conferido no código e nos testes da API) | Exporte o fim com a data e a hora. Se o legado não guarda a hora do fim, deixe o campo do fim em "— Nenhuma coluna —": o encerramento fica com o início |
| CID-10 que não existe | Com aviso: "CID-10 inválido: entrou sem o CID" | Nada (carregue a tabela CID-10 antes) |
| Profissional sem cadastro; CPF do profissional inválido | Recusada: "Nenhum usuário do OmniSaúde com este CPF: ..." ou "CPF inválido" | Cadastre o profissional e envie de novo |
| Pessoa, agendamento ou atendimento de origem que não foi importado | Recusada: "Pessoa não importada: ...", "Agendamento não importado: ..." ou "Atendimento não importado: ..." | Importe o que falta e envie de novo |
| Agendamento ou atendimento de origem de outra pessoa | Recusada: "O agendamento informado é de outra pessoa" ou "O atendimento informado é de outra pessoa" | Corrija no legado |
| Unidade não cadastrada | Recusada: "Unidade realizadora não encontrada ..." | Cadastre a unidade |
| Tipo de atendimento, destino, prioridade ("P1") ou situação ("Em análise") fora do de-para | Recusada: "Valor sem correspondência no de-para: ..." | Escolha no "De-para dos valores"; o destino que falta, cadastre no catálogo antes |
| Sem a situação ou sem o destino | Recusada: "Campo obrigatório vazio" | Exporte com o campo |
| Via diferente de interno ou externo | Recusada: "Valor fora do formato da coluna" | Exporte interno ou externo |
| Realização antes da data do encaminhamento | Recusada: "Data inválida: antes da data do encaminhamento" | Corrija no legado |
| Quem encaminhou sem cadastro | Com aviso: entra sem o solicitante (o nome e o CPF ficam guardados) | Nada |

## 11. Desfazer ou repetir uma importação

1. Antes de aplicar: clique em "Descartar". O arquivo e a prévia são apagados. Sem descartar, a prévia vale 7 dias.
2. Depois de aplicar, não há desfazer. Uma importação nova também não apaga nada do que entrou antes.
3. Enviar o mesmo arquivo de novo não muda nada: tudo aparece em "Iguais". Isso vale enquanto nenhum arquivo mais
   novo da mesma entidade foi aplicado depois dele. Um arquivo mais antigo enviado depois de um mais novo desfaz as
   mudanças do mais novo: elas aparecem em "Alterados", mesmo com o aviso "Este arquivo (o mesmo conteúdo) já foi
   aplicado em (...): a prévia deve mostrar tudo igual. Reaplicar não duplica." (testado na revisão). Se a prévia de
   um arquivo repetido mostrar "Alterados", clique em "Descartar".
4. Enviar o arquivo corrigido atualiza só o que mudou no legado ("Alterados"). O que a equipe mudou no OmniSaúde e
   não mudou no legado fica como está.
5. Se uma importação entrou com o mapeamento errado (por exemplo, duas colunas trocadas), envie de novo com o
   mapeamento certo, antes de alguém mexer nesses cadastros no OmniSaúde: as linhas aparecem em "Alterados" e os
   campos são acertados.
6. Se entraram linhas que não deviam (por exemplo, um arquivo de outra unidade), não há exclusão em lote. Antes do
   uso real, fale com a operação da plataforma (a confirmar o que ela pode fazer). Depois do uso real, trate um a um.
7. Aplicação parada no meio: seção 9.

## 12. Como repetir o ensaio

### 12.1 No computador da equipe do OmniSaúde

Para a equipe técnica, com o repositório, o Node 22 e um Postgres de testes (o mesmo das suítes). Os programas ficam
fora do build e, menos um teste da API, fora das suítes: `apps/api/test/cnes-planilha-ensaio.test.ts` gera a planilha
de profissionais com o `gerar.ts` numa pasta temporária e confere que ela passa na prévia e na aplicação (seção 12.2,
passo 2). Os programas:

- `apps/api/ensaio/gerar.ts`: gera os arquivos fictícios (o conjunto principal, o com problemas e, com `--grande`, o
  arquivo grande).
- `apps/api/ensaio/ensaio.ts`: sobe a API compilada, cria as instituições do ensaio, importa pela API como a tela e
  confere tudo.
- `apps/api/ensaio/dividir.ts`: divide um CSV grande (seção 7).
- `apps/api/ensaio/tsconfig.json`: a configuração dos três.

Passos, da raiz do repositório:

1. Prepare: `npm ci`, `npm run build:libs` e `npm run build -w @omnisaude/api` (o ensaio usa a API compilada em
   `apps/api/dist`).
2. Gere os arquivos (6 s com o arquivo grande; o mesmo comando no mesmo dia gera os mesmos arquivos):

   ```
   npx tsx --tsconfig apps/api/ensaio/tsconfig.json apps/api/ensaio/gerar.ts --saida /tmp/ensaio/dados --grande
   ```

3. Rode o ensaio (18 minutos nesta máquina). Ele apaga e cria os bancos com o sufixo dado:

   ```
   OMNI_TEST_PG=postgresql://<superusuário>:<senha>@127.0.0.1:54329/postgres OMNI_TEST_SUFFIX=<sufixo> \
     nice -n 10 npx tsx --tsconfig apps/api/ensaio/tsconfig.json apps/api/ensaio/ensaio.ts \
     --dados /tmp/ensaio/dados --saida /tmp/ensaio/saida 2>&1 | tee /tmp/ensaio/saida.txt
   ```

4. Leia `/tmp/ensaio/saida.txt` (o andamento que o ensaio escreve na tela, com tempo, processador, memória e carga de
   cada etapa; o `tee` guarda uma cópia) e `/tmp/ensaio/saida/resultado.json` (as medidas, as conferências, as linhas
   com problema e os eventos). A última linha do andamento diz quantas conferências tiveram diferença.
5. Apague os bancos do sufixo, como depois das suítes.

Opções úteis do `ensaio.ts`: `--etapas principal,reimportar,delta,retomada,problemas,grande` (o padrão é todas),
`--heap 512` (a memória do servidor da API), `--parte-mb 30` (o tamanho das partes do arquivo grande) e
`--vigia-acao observar` (só registra a parada da seção 9.3, sem agir, até `--vigia-max` minutos). Sem essa opção, o
ensaio faz sozinho o que a seção 9.3 manda, depois de 4 minutos com tudo gravado (`--vigia-min`), e escreve "VIGIA"
no andamento: procure essa palavra antes de dizer que nada parou. Do `gerar.ts`: `--anos`, `--pessoas`, `--hoje` e
`--cnes`.

### 12.2 Pela tela, em produção, com dados fictícios

É o ensaio que mede o tempo de verdade ([VIRADA.md](VIRADA.md), etapa D-15). Nunca use dado fictício na UNIRG: use a
instituição de treino ou uma instituição só para o ensaio (a confirmar com a operação da plataforma). As 25 mil
pessoas fictícias ficam nas buscas da instituição usada; faça o ensaio depois do treinamento ou numa instituição à
parte.

1. A equipe do OmniSaúde gera os arquivos com o CNES da unidade da instituição do ensaio:

   ```
   npx tsx --tsconfig apps/api/ensaio/tsconfig.json apps/api/ensaio/gerar.ts --saida ensaio-tela --cnes <CNES>
   ```

2. Em "Administração" > "Importar do CNES" > "Profissionais por planilha", envie `principal/profissionais-planilha.csv`
   (os 60 profissionais fictícios) com "Criar acessos (senha provisória) para quem tem CPF" marcado e clique em
   "Aplicar". As senhas mostradas não serão usadas. Se quiser o mesmo cenário do ensaio, desative com "Desativar" os
   24 que o `principal/profissionais.json` marca como inativos; para medir o tempo, não faz diferença.
3. Em "Encaminhamentos", aba "Destinos", clique em "Novo destino" e cadastre os quatro destinos internos de
   `principal/destinos.json`, ou escolha outros no "De-para dos valores".
4. Importe os arquivos de `principal/` na ordem da seção 5, com um cronômetro. Anote, para cada entidade, o tempo da
   prévia e o da aplicação.
5. Envie `principal/agendamentos-delta.csv` depois dos agendamentos, para medir a carga final.
6. Leve os tempos para a decisão da carga antecipada ([VIRADA.md](VIRADA.md), seção 3.4) e corrija a seção 6 deste
   documento.

Para o exercício D9 do [TREINAMENTO.md](TREINAMENTO.md), basta um arquivo de pessoas pequeno: gere com
`--pessoas 300 --anos 1` e use `principal/pessoas.csv`.
