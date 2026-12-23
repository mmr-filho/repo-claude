# Migração do legado (Fase 1, critério 3 "mesmos dados")

Importação dos dados do sistema anterior (o módulo "Gestão da Saúde" do Assessor Público) para o OmniSaúde, com
modelo para baixar, leitura de CSV e XLSX, mapeamento de colunas, prévia sem gravar nada, aplicação em lotes idempotente
e retomável, vínculo origem → destino e conferência de totais. Começa pelas **pessoas** (entrega 1 da
[Fase 1](FASE-1.md)) e segue com as **agendas**, as **cotas do dia** e os **agendamentos** (entrega 2, seção
[Agendas, cotas do dia e agendamentos](#agendas-cotas-do-dia-e-agendamentos-entrega-2)) e com o histórico dos
**atendimentos** e dos **encaminhamentos** (entrega 3, seção
[Atendimentos e encaminhamentos](#atendimentos-e-encaminhamentos-entrega-3)). O cadastro de destino é o do módulo
[Pessoas](PESSOA.md); a agenda, a de [`AGENDA.md`](AGENDA.md); o atendimento e o encaminhamento, os de
[`ATENDIMENTO.md`](ATENDIMENTO.md).

> **Dados reais só depois de definido o encarregado de dados (LGPD)**, como diz
> [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md). Até lá, só arquivos sintéticos. A fonte do legado (cópia do banco,
> exportações ou relatórios) ainda vai ser consultada: o formato padrão é o modelo abaixo, e outra fonte entra como
> um leitor novo.

| Parte | Onde |
|---|---|
| Entidades, colunas do modelo, motivos, contratos da API | `packages/shared/src/migracao.ts` (`ENTIDADES_MIGRACAO`, `COLUNAS_PESSOAS`, `COLUNAS_AGENDAS`, `COLUNAS_COTAS_DIA`, `COLUNAS_AGENDAMENTOS`, `COLUNAS_ATENDIMENTOS`, `COLUNAS_ENCAMINHAMENTOS`, `MOTIVOS_RECUSA`, `MOTIVOS_AVISO`, `EXTRAS_MIGRACAO`) |
| Banco | migração `0033_migracao_legado` (só tabelas e um tipo novos): `legacy_imports`, `legacy_links` e `legacy_import_mappings` |
| API | `apps/api/src/modules/migracao`: `leitura/` (CSV e XLSX, interface `TabelaLida`), `modelo.ts`, `pessoas.ts` (normalização), `processamento.ts` (passada pelo arquivo), `pessoas-banco.ts` (identidade e gravação), `conferencia.ts`, `entidades.ts` (registro das entidades) e `migracao.service.ts`; da agenda, `agenda-legado.ts` (leitura comum, de-para, unidades e vínculos), `agendas.ts`, `cotas-dia.ts`, `agendamentos.ts` e `conferencia-agenda.ts`; do atendimento, `atendimentos.ts`, `encaminhamentos.ts` e `conferencia-atendimento.ts` |
| Tela | Administração > aba **Migração do legado** (`components/migracao`) |

## Permissão e tela

- Permissão própria **`migracao.importar`**, só do papel **GESTOR**; todas as rotas a exigem (a recepção recebe 403).
  O item Administração do menu aparece também com ela, e a aba "Migração do legado" só com ela.
- A tela é um assistente em 7 etapas, com o histórico das importações (que se atualiza sozinho):
  1. **Entidade**: as das próximas entregas aparecem travadas, com a entrega em que chegam; cada uma diz de qual depende.
  2. **Modelo**: a explicação de cada coluna, por grupo da entidade, e os downloads em XLSX e CSV.
  3. **Arquivo**: sistema de origem (Assessor Público ou outro) e codificação (detectada ou escolhida); o erro aparece
     no campo. Sem a importação anterior aplicada no sistema escolhido, um aviso diz qual falta antes do envio.
  4. **Mapeamento**: um seletor por campo, com a letra, o cabeçalho e exemplos da coluna; obrigatórios marcados; erro no
     próprio campo, com resumo e atalho; colunas que não serão lidas; guardar o mapeamento.
  5. **Prévia**: números, motivos e abas de recusados, duplicados, já cadastrados, alterados, novos, possíveis
     duplicidades e avisos (mais 100 a cada clique); pendências em CSV; mudar o mapeamento; descartar; aplicar, com
     confirmação. Nas entidades da agenda e do atendimento, os números próprios (do passado, de hoje em diante, com
     conflito, sem a ligação com o agendamento...), as listas delas no lugar das de pessoas e o **de-para dos valores**
     (um seletor por valor do arquivo; mudar gera a prévia de novo).
  6. **Aplicação**: barra de progresso; retomar a interrompida ou encerrá-la sem terminar (com confirmação: o que já
     foi gravado fica).
  7. **Conferência**: confere ou não confere, totais, quebras em abas, CSV e refazer. Nas entidades da agenda e do
     atendimento, as tabelas por mês para comparar com os relatórios do legado (o número do relatório digitado ao
     lado, com a diferença na hora) e os avisos da aplicação, com o que conferir em cada entidade.
- O foco vai ao título de cada etapa e uma região viva anuncia as mudanças. A tela pode ser fechada no meio: o trabalho
  continua no servidor e aparece no histórico. Testada no celular (390 px) e no tablet (820 px) sem rolagem lateral.

## Modelo de pessoas

`GET /api/migracao/entidades/PESSOAS/modelo?formato=xlsx|csv` (padrão XLSX) baixa `modelo-migracao-pessoas.*`:

- **CSV**: UTF-8 com BOM, ponto e vírgula, linhas `# ...` com a explicação de cada coluna, o cabeçalho e uma linha de
  exemplo sintética;
- **XLSX**: folha de dados com as colunas como texto (o CNS não vira notação científica) e uma folha "Instruções".

A linha de exemplo tem o código `EXEMPLO-...` e é recusada se ficar no arquivo.

São **36 colunas**, e quatro são obrigatórias: `codigo_legado` (até 40 caracteres; é a chave da migração), `nome`,
`data_nascimento` e `sexo`. As demais: nome social, CPF, CNS, nomes da mãe e do pai, raça/cor, etnia, nacionalidade,
celular, fixo, recado e com quem falar, e-mail, CEP, logradouro, número, complemento, bairro, município, UF, código
IBGE, ponto de referência, RG (número, órgão e UF), NIS, situação e motivo da inativação, data do óbito e o responsável
legal (nome, CPF e vínculo). Cada coluna tem sinônimos de cabeçalho para o mapeamento automático.

O modelo é genérico: os campos exatos do Assessor Público só virão com os prints e o dicionário de dados. O ponto de
extensão é `COLUNAS_PESSOAS` (com o sinônimo do cabeçalho do legado) mais a normalização em `pessoas.ts`. Ainda sem
lugar no modelo: mais de um CNS, certidão, título, CTPS, passaporte, escolaridade, ocupação e situação no trabalho.

## Leitura do arquivo

`POST /api/migracao/importacoes?entidade=PESSOAS|AGENDAS|COTAS_DIA|AGENDAMENTOS|ATENDIMENTOS|ENCAMINHAMENTOS&nome=&sistema=ASSESSOR_PUBLICO|OUTRO&codificacao=UTF8|LATIN1|UTF16`,
com o arquivo **cru** no corpo (`application/octet-stream`), até **60 MB**.

- O formato é reconhecido pelo conteúdo: zip é XLSX; o resto é texto com separador. `.xls` antigo e PDF são recusados
  com o que fazer.
- **CSV**: a codificação vem do BOM (UTF-8 ou UTF-16); sem BOM, UTF-8 válido ou Latin-1 (Windows-1252, com aviso). A
  escolhida no envio vale. O separador (`;`, `,`, tabulação ou `|`) é o mais frequente fora de aspas nos 64 KB do
  começo do cabeçalho, que é a primeira linha com duas células ou mais que não começa com `#` (linhas de comentário e
  de título são puladas; até a linha 200). Aspas, quebras de linha dentro das aspas e CRLF são aceitos. Cada registro
  (a linha, com as quebras de dentro das aspas) vai até 8 Mi caracteres (uns 8 MB), como a linha do XLSX, conferido
  pela posição no texto antes de montar os valores: acima disso, 422 `ARQUIVO_RECUSADO` com o número da linha (a aspa
  que não fecha faz do resto do arquivo um valor só). Antes do cabeçalho, a linha de título com uma aspa que não fecha
  é pulada, como as outras, mesmo com mais de 8 Mi caracteres de arquivo depois dela; a linha que sozinha passa do teto
  é recusada. Antes, o arquivo de 59 MB só de separadores ou só de aspas, no cabeçalho ou numa linha de dados,
  derrubava o processo da API, de todas as instituições; agora é recusado com menos de 1 s de CPU, com até 67 MB de
  heap (medido num processo com o heap de 512 MB da produção). As 199 linhas de 300 mil separadores antes do cabeçalho
  (57 MB), cujo separador era contado na linha inteira, letra a letra, prendiam o processo de 2 a 5 s; agora, menos
  de 1 s. Acima de 200 colunas, só as 200 primeiras são guardadas, no cabeçalho e nas linhas, e o aviso dá o total.
- **XLSX**: a primeira folha que não é de instruções; a célula de data vira AAAA-MM-DD (bases 1900 e 1904); o número
  sai como foi gravado (o CNS longo não perde dígitos); a fórmula vale pelo resultado guardado. É data a célula com
  formato de data: o código do formato tem dia ou ano fora do texto entre aspas, dos colchetes, do caractere escapado e
  do preenchimento. O "Geral" (General, que o LibreOffice grava como formato personalizado em toda célula sem
  formatação) e o "@" não são data: o número com eles sai como número (o "e" de "General" só contaria junto de mês,
  hora ou segundo).
- Como o XLSX é lido, sem pacote novo (`leitura/zip.ts` e `leitura/xlsx.ts`): o zip pelo diretório central (com zip64,
  nome em UTF-8 pela flag 0x800 e descritor de dados), e nenhuma parte descompacta muito além do tamanho que o próprio
  arquivo declara: a leitura para no primeiro pedaço que passa dele, no máximo 1.032 bytes depois (cerca de 1 MB logo
  depois de um trecho do fluxo sem saída), sem descompactar o resto. As partes pequenas (pasta de trabalho, relações e
  estilos, até 32 MB cada) saem inteiras, do zlib do Node com `maxOutputLength`; a folha e as strings compartilhadas
  saem em pedaços, do `Inflate` do `fflate` (que a API já tinha; o zlib síncrono do Node não descompacta aos pedaços),
  sem ficarem inteiras na memória. O deflate sem compressão (nível 0, em blocos guardados de até 64 KB, que só saem
  inteiros) é lido como o comprimido, e o que vem depois do fim do fluxo fica de fora. A soma declarada das partes
  lidas vai até 400 MB, conferida antes de descompactar. O XML é percorrido nos próprios bytes, sem montar a árvore e
  sem expressão que volte atrás no texto (o tempo cresce com o tamanho, e não com o quadrado dele). Cada valor sai
  numa string própria: a fatia da linha seguraria a linha inteira (até 8 MB) enquanto o valor vivesse, nos exemplos do
  envio, nas chaves da prévia e nas listas de pendências.
- Tetos contra a planilha montada para prender o processo (F1VMIG-09), com o tamanho declarado verdadeiro: toda linha
  conta, a vazia também, e a folha com mais de 1.048.576 linhas (o máximo do Excel) ou com linha numerada acima disso é
  recusada; também a linha ou o texto com mais de 8 MB, mais de 10.000 folhas e a parte que, passados 8 MB, descompacta
  mais de 100 vezes o compactado (a folha de uma planilha de verdade, mesmo com linhas e células vazias formatadas,
  compacta de 6 a 24 vezes; só a de linhas todas iguais e sem o número passa de 100). As células de uma linha são lidas
  só até a coluna 200 (a célula sem conteúdo, `<c .../>`, só conta a coluna dela), e as strings compartilhadas, só até a
  maior que uma célula usa, guardadas num só bloco de bytes fora do heap: no máximo 4.194.304 textos e 128 MB de texto.
  A conta supõe 10 textos diferentes por linha nas 400 mil linhas: o Excel e o LibreOffice gravam uma vez só cada texto
  repetido, mas o gerador que grava um texto por célula passa do teto com mais de 10 colunas de texto (a mensagem pede
  salvar de novo como "Pasta de Trabalho do Excel (.xlsx)" ou separar em arquivos menores). Os nomes das folhas são
  cortados em 31 caracteres (o máximo do Excel), e a estrutura lista só os 50 primeiros (o aviso dá o total de folhas):
  10.000 nomes longos, num zip de 136 KB, faziam uns 30 MB guardados e devolvidos em cada detalhe. A recusa é 422
  `ARQUIVO_RECUSADO`, também quando vem no meio do percurso das linhas. Como a folha é lida aos pedaços, o defeito no
  fim dela (o fluxo cortado) só aparece quando a leitura chega lá: na prévia, e não no envio.
- O que isso custa, medido (dezembro de 2026, cada medida num processo próprio com 512 MB de heap, de 1 a 5 vezes): os
  três casos da crítica (zips de 150 a 600 KB que declaram de 100 a 300 MB de linhas ou de textos vazios) são
  recusados em até 0,41 s, com até 26 MB a mais de memória (antes: aceitos ou recusados depois de 6 a 51 s, com até
  790 MB a mais); a planilha de 400 mil linhas (77 MiB descompactada) dá o mesmo resultado de antes, no mesmo tempo (a
  prévia, 2,2 s), com menos memória (de 30 a 42 MB a mais, antes 98); a gravada como o Excel grava (400 mil linhas,
  800 mil textos diferentes, zip de 14 MB), 3,4 s com 60 MB a mais. As strings compartilhadas de 4.194.304 textos
  diferentes de 40 ou 75 caracteres (zips de 25 MB) são recusadas pelos 128 MB em 2 a 3 s, com até 185 MB a mais
  (guardadas como strings do JavaScript, derrubavam o processo sem memória em 8 a 10 s); a de 4 milhões de textos
  curtos com o cabeçalho usando os últimos é aceita em 3,3 s, com 91 MB a mais (antes 210). Os exemplos do envio de
  50 linhas de 8 MB prendiam 422 MB; agora, 30 MB. O que ainda custa: a folha de linhas largas (400 mil linhas de 200
  células vazias, zip de 4 MB) leva 10 s por passada inteira, com 22 MB a mais (antes 25 s e 348 MB); a prévia e a
  aplicação passam uma vez cada, e o envio lê só o começo.
- Caracteres de controle saem dos valores. Tetos: 200 colunas, 400 mil linhas e 400 MB descompactados.
- Responde **201** com a importação **RECEBIDA**: a estrutura (formato, codificação, separador, planilha, linha do
  cabeçalho, colunas com até 3 exemplos, com os documentos escondidos), o mapeamento sugerido e de onde ele veio. O
  mesmo arquivo (SHA-256) já aplicado gera um aviso, não um bloqueio: reaplicar não duplica.
- **Documentos escondidos nos exemplos e nos cabeçalhos** (F1VMIG-08, `esconderDocumentos` em `pessoas.ts`): o trecho de
  números com a forma de um documento vira "•" com os 2 últimos dígitos. O trecho são os dígitos com separadores entre
  eles: espaço, ponto, hífen, barra, vírgula (o milhar no formato inglês), ponto e vírgula, barra vertical, asterisco,
  sublinhado, "+", barra invertida, os traços do Unicode (o traço médio que o editor de texto põe no lugar do hífen, o
  sinal de menos) e os caracteres invisíveis do texto copiado (o hífen suave e os espaços de largura zero, U+200B a
  U+200D e U+2060). O ":" e os parênteses não juntam o trecho: a data e a hora ficam separadas, e o celular com o DDD
  entre parênteses fica, a não ser que os dígitos fechem um CPF válido (cerca de 2 em 100: os 11 inteiros ou os 9 depois
  do DDD; o fixo, cerca de 1 em 100); o valor inteiro que o importador lê como documento (a máscara dele aceita também
  os parênteses e o "+": "(123)456789-09") sai escondido inteiro. A forma (a regra (a) do desenho), com ou sem máscara:
  11 ou 15 dígitos (o CPF e o CNS, válidos ou não); 9 ou 10 dígitos que fecham um CPF válido com os zeros à esquerda (o
  CPF que a planilha guardou como número, também com a máscara, "12.345.678-90": o importador o lê como CPF), mostrado
  com 11 posições; e mais de 11 dígitos que são um CPF válido completado com zeros à esquerda (a largura da coluna no
  legado). É pela forma, sem saber a coluna: o celular com o DDD fora dos parênteses (11 dígitos), o código de 11 ou 15
  dígitos, a data com hora ou o telefone cujos dígitos fecham um CPF por acaso (cerca de 1 em 100: "01/04/2024 08:30"
  sai "•••••••••08:30"), o valor com a vírgula decimal nesse caso ("R$ 3.144.273,09") e a lista com vírgula sem espaço
  de 11 ou 15 dígitos no total ("120/80,130/85,140/90": a vírgula sem espaço é também o milhar no formato inglês) também
  saem escondidos; mudam o exemplo e o cabeçalho, nunca o valor importado. O CNPJ (14 dígitos que não são um CPF com
  zeros), o telefone e a data com hora que não fecham um CPF ficam. O trecho que junta mais de um valor (a data e o CPF,
  dois CPFs) é conferido por partes: o CNS em grupos (3-4-4-4), o CPF em grupos ("123.456.789-09", "123 456 789 09",
  "12.345.678-90"), o CPF sem pontos ("123456789-09", "12345678-90") e, depois, cada pedaço entre espaços, barras e os
  separadores de lista (ponto e vírgula, barra vertical, asterisco, barra invertida); no pedaço, cada parte entre
  vírgulas, "+", "_" e os traços do Unicode ("123456789-09,10/05/1990" sai "•••••••••09,10/05/1990"; o CPF exportado com
  os centavos, "1234567890,00", sai "•••••••••90,00"); na parte, cada uma entre os invisíveis; e, por fim, os 9 ou mais
  dígitos seguidos (o número exportado como decimal, "12345678909.0", sai "•••••••••09.0"; o CPF sem o zero ligado por
  hífen a outro número, "10/05/1990-1234567890", sai "10/05/1990-•••••••••90"; dois CPFs ligados por hífen).
  O trecho com um separador de lista (o ponto e vírgula, a barra vertical, o asterisco, a barra invertida ou a vírgula
  seguida de espaço) junta mais de um valor e não é conferido inteiro: "Rua das Flores, 123, 77400-000" e "120/80,
  130/85, 140/90" ficam, com 11 e 15 dígitos no total. Esconder de novo não muda o que já saiu escondido; no valor que
  junta vários números, a segunda vez ainda pode esconder um trecho que a primeira conferiu junto com o vizinho (em
  menos de 1 de 100 valores sintéticos montados com documentos colados). O exemplo é escondido antes do corte em 60
  caracteres (o corte não deixa meio documento à mostra), e o cabeçalho, antes do corte em 200 (o de verdade é curto; a
  célula enorme na linha do cabeçalho seria escondida inteira a cada leitura: a de 8 milhões de dígitos estouraria a
  pilha da regex, e a de 8 milhões de caracteres "1.1.1..." levaria 2 s, contra 0,1 ms com o corte); dos dois, só os
  primeiros 1.000 caracteres da célula são lidos. Os exemplos vêm das 200 primeiras linhas, até 3 distintos e até 10.000
  caracteres lidos por coluna (`exemplosDasColunas`): a coluna com o mesmo valor longo em todas as linhas para depois de
  10; no pior caso (200 colunas assim), de 0,07 a cerca de 1 s de máscara no envio, conforme o valor (os mais caros
  achados são "123456789a" e "123456789-1a" repetidos), contra 1,3 a 20 s sem o teto. No arquivo sem linha de cabeçalho,
  a primeira linha de dados faz as vezes dele: o documento dela sai escondido na estrutura e no mapeamento guardado, e
  os cabeçalhos (o nome e o nascimento dessa pessoa) só vêm no detalhe completo e na leitura do mapeamento guardado, as
  duas na trilha; no acompanhamento, vêm como "Coluna N". O que foi gravado antes da máscara (os exemplos, os cabeçalhos
  e o mapeamento guardado) é escondido na leitura com a mesma regra; no mapeamento guardado, normalizado, o `_` volta a
  ser espaço antes (a célula que juntava a data e o CPF em grupos, `10_05_1990_123_456_789_09`, sai `10_05_1990_09`). Os
  exemplos servem só ao mapeamento: são apagados com o arquivo (na aplicação, no descarte, na expiração e no
  encerramento da aplicação parada), e os cabeçalhos ficam. O nome e os outros dados da coluna aparecem como estão (em
  "Limites e pendências").
- Erros: 413 acima do teto (antes de ler o corpo); 415 com corpo JSON, XML ou formulário; 400 `ARQUIVO_VAZIO`; 422
  `ARQUIVO_RECUSADO` (com o motivo), `ENTIDADE_INDISPONIVEL` (a entidade de outra entrega) e `DEPENDENCIA_PENDENTE`
  (a entidade anterior ainda não aplicada no mesmo sistema); 409
  `IMPORTACAO_SERVIDOR_OCUPADO` (o arquivo na memória conta nas cargas do processo, como os envios da vigilância).
- A leitura passa pela interface `TabelaLida` (`leitura/tabela.ts`): outra fonte (cópia do banco, outro layout) é só
  um leitor novo; o resto não muda.

## Mapeamento

- O sugerido junta o **mapeamento guardado** da instituição (por cabeçalho normalizado, em `legacy_import_mappings`,
  por entidade e sistema) com o **automático** (pelo nome do campo ou pelos sinônimos, sem acento, caixa ou
  pontuação). Origem: `SALVO`, `AUTOMATICO` ou `MISTO`. O "nenhuma coluna" guardado só vale se o cabeçalho já estava no
  arquivo em que foi guardado: a coluna nova de outro arquivo é reconhecida. Os cabeçalhos são guardados com os
  documentos escondidos, como na estrutura: o documento da primeira linha do arquivo sem cabeçalho fica só com os 2
  últimos dígitos e pode coincidir por acaso com outro arquivo assim (a sugestão é conferida na etapa de mapeamento).
- `GET /api/migracao/entidades/:entidade/mapeamento?sistema=` devolve o guardado (`{mapeamento, cabecalhos,
  atualizadoEm}`, com os documentos escondidos também no guardado antes da máscara) ou null. A leitura do guardado vai
  para a trilha (`migracao.ver_mapeamento`): no arquivo sem linha de cabeçalho, os cabeçalhos são a primeira pessoa. A
  tela não chama esta rota (a sugestão vem no envio). Cada instituição tem o seu banco: o mapeamento é da instituição.
- Na prévia, o mapeamento é conferido: obrigatório sem coluna, a mesma coluna em dois campos ou coluna fora do arquivo
  voltam 400 `VALIDACAO` com o caminho `mapeamento.<campo>`. Ele é guardado por padrão (`salvarMapeamento: false` não
  guarda).

## Prévia (sem gravar nada)

`POST /api/migracao/importacoes/:id/previa` com `{mapeamento: campo → índice da coluna ou null, salvarMapeamento?,
dePara?}` (o `dePara` é das entidades da agenda e do atendimento: abaixo).

- Lê o arquivo inteiro **em segundo plano**. O pedido espera até 15 s: terminou, responde 200 com a prévia; senão, 202
  `{id, status: 'PROCESSANDO', emSegundoPlano: true}` e a tela acompanha com `GET /importacoes/:id?acompanhar=1`.
- A passada é linha a linha, a mesma na prévia e na aplicação:
  1. a linha é normalizada nas regras do cadastro de Pessoas, com as recusas (a linha não entra) e os avisos (a linha
     entra sem o campo, ou com ele cortado);
  2. a duplicidade **dentro do arquivo** é achada: a primeira linha de uma pessoa vale, e uma linha seguinte é
     duplicada dela quando tem o mesmo código, o mesmo CPF ou CNS com o mesmo nome ou o mesmo nascimento, ou o mesmo
     nome, nascimento e mãe. O CPF ou o CNS de uma linha anterior com nome e nascimento diferentes é de outra pessoa
     (o CNS da mãe no bebê, por exemplo): a linha é recusada. O código da linha duplicada por CPF, CNS ou mãe também
     conta como visto: a linha seguinte com o mesmo código (a exportação que repete a linha do cadastro duplicado no
     legado) é duplicada pelo código, e o código fica com um vínculo só;
  3. a linha é comparada com o **banco**, em lotes de 500, só lendo (abaixo, "Identidade").
- Guarda as contagens por motivo e critério, amostras de até 200 por grupo e as listas completas (com a linha do
  arquivo) de recusados, duplicados e avisos, até 20 mil. Nenhum cadastro nem vínculo é criado.
- Recusas da linha (`MOTIVOS_RECUSA`): sem código ou código com mais de 40 caracteres; linha de exemplo; sem nome, ou
  nome com menos de 3 letras ou mais de 150 caracteres; nascimento ausente, inválido, futuro ou com ano de 2 dígitos;
  sexo ausente ou diferente de M/F (aceita Masculino/Feminino); CPF ou CNS inválido; número em notação científica;
  óbito inválido, futuro ou antes do nascimento; CPF ou CNS de outra pessoa do arquivo ou de outro cadastro do
  OmniSaúde.
- Avisos (`MOTIVOS_AVISO`): telefone, CEP, NIS, e-mail, UF ou código IBGE inválidos (entram vazios); raça/cor fora da
  tabela (entra 99); etnia inválida ou sem raça/cor indígena; nacionalidade inválida (entra 010); situação diferente de
  ativo ou inativo (entra ativo); responsável sem nome, com CPF inválido ou com vínculo fora da lista (entra "Outro
  vínculo"); texto maior que o campo (entra cortado); outro código já no cadastro vinculado; documento em outro
  cadastro.
- Leituras aceitas: datas em dd/mm/aaaa, aaaa-mm-dd, aaaammdd ou ddmmaaaa (a hora é ignorada) e o número de série da
  planilha; documentos só com zeros contam como "sem"; o CPF com 9 ou 10 dígitos ganha os zeros à esquerda e passa
  pelos dígitos verificadores; o CEP de 7 dígitos ganha o zero; telefone sem o 55 e o 0, como na tela; UF por extenso;
  raça/cor por nome; nacionalidade "Brasileira"; situação ATIVO/INATIVO ou S/N (o inativo sem motivo fica "Inativo no
  sistema anterior"); vínculo do responsável por nome (sem vínculo, OUTRO). Só os campos mapeados entram: o campo que
  não veio não apaga nada.
- `GET /importacoes/:id/pendencias.csv` exporta as pendências (Tipo, Linha, Código, Motivo, Campo, Valor, Detalhe).

## Identidade (no banco)

1. **Com vínculo próprio do código** (`legacy_links` CRIADO ou EXISTENTE): o mesmo conteúdo (SHA-256 dos valores
   normalizados) é **IGUAL**; o conteúdo diferente é **ALTERADO** e atualiza só os campos que mudaram no legado desde a
   última importação (comparando com os valores guardados no vínculo): o que a recepção mudou no OmniSaúde e não mudou
   no legado fica. A unificação de cadastros é seguida até o cadastro que ficou. O vínculo DUPLICADO (o código que
   entrou como duplicado do cadastro de outro código) não decide IGUAL nem ALTERADO, porque o cadastro é da outra
   pessoa: enquanto a linha tiver o nome e o nascimento desse cadastro (sem uma mãe diferente), ela continua duplicada
   dele (critério `DUPLICADO_ANTES`) e não mexe nele; senão (o CPF corrigido do homônimo, por exemplo), segue como sem
   vínculo.
2. **Sem vínculo**, a linha **vincula** um cadastro que já existe (VINCULADO, "já cadastrado"), achado pelo código
   digitado no cadastro, pelo CPF ou CNS (da mesma pessoa) ou pelo nome com nascimento e mãe. O código digitado num
   cadastro que depois foi unificado segue a unificação até o cadastro que ficou (o código, que é único, fica no
   unificado e não é copiado). O cadastro vinculado só recebe os campos vazios, o código e o óbito; a situação, a
   raça/cor (fora a 99) e a nacionalidade dele ficam. Se o cadastro já é de outro código, a linha é duplicada na base.
3. Senão, **NOVO**. O mesmo nome e nascimento sem a mãe para confirmar é **possível duplicidade**: entra como cadastro
   próprio e fica para a unificação manual em Pessoas > Possíveis duplicidades (não há unificação em lote).

A duplicada no arquivo de outro código ganha um vínculo DUPLICADO para o cadastro da primeira linha, a menos que já
tenha vínculo próprio de uma importação anterior (aí cada código fica no seu cadastro, e os dois ficam para a
unificação).

## Aplicação (idempotente e retomável)

`POST /api/migracao/importacoes/:id/aplicar` começa a aplicação da importação em PREVIA ou retoma a interrompida.
Responde 200 com a importação APLICADA (com a conferência) ou 202 `{id, status: 'APLICANDO', emSegundoPlano: true}`.

- Lotes de **250 linhas**, cada um numa transação, com a trava por entidade e sistema, a resolução de novo contra o
  banco de agora, a gravação, o cursor (`progress`) e o resultado acumulado. A aplicação parada continua do cursor,
  sem repetir o que foi gravado.
- Os cadastros novos entram por SQL com um parâmetro JSON por lote (o Prisma 7 guarda os argumentos das últimas
  chamadas, o mesmo cuidado da vigilância), com o código e o sistema de origem no cadastro (`legacy_code` e
  `legacy_source`) e o vínculo `CRIADO`; os vinculados ganham o vínculo `EXISTENTE`.
- **Idempotente**: reaplicar o mesmo arquivo dá tudo IGUAL, sem cadastro novo; o vínculo do código impede a
  duplicação, e o índice único de `patients (legacy_source, legacy_code)` também.
- Uma aplicação por entidade e sistema (índice único parcial `legacy_imports_uma_aplicando`: a interrompida segura a
  vez) e um trabalho em segundo plano por instituição (409 `MIGRACAO_OCUPADA`).
- O **óbito** que chega num cadastro que já existia tem os efeitos do registro na ficha ([PESSOA.md](PESSOA.md)):
  cancela os agendamentos a partir do dia do óbito, suspende as mensagens agendadas (a resposta da ouvidoria continua)
  e tira a pessoa da lista de espera. A fonte é `OUTRA`, com a observação "Óbito importado do sistema anterior (...)".
- `recusadosNaAplicacao` lista as recusas decididas contra o banco na hora da aplicação (até 1.000); o CSV de
  pendências passa a usar estas.
- O arquivo é apagado ao terminar a aplicação.
- Erros: 409 em RECEBIDA ("Gere a prévia antes de aplicar"), PROCESSANDO, APLICADA, DESCARTADA ou expirada e na que já
  está aplicando; 409 `MIGRACAO_OCUPADA` com outra aplicação da mesma entidade em andamento ou parada.

`POST /api/migracao/importacoes/:id/descartar` (RECEBIDA e PREVIA) apaga o arquivo e a prévia; quem descartou fica
gravado. Na aplicação **parada no meio** (APLICANDO sem trabalho em andamento, depois de `APLICACAO_INTERROMPIDA`), a
mesma rota a **encerra**: o que já foi gravado fica (cadastros, vínculos e a trilha de cada pessoa), o resto do arquivo
não entra, o arquivo e a prévia são apagados e a importação vira DESCARTADA com o resultado parcial, soltando a vez da
entidade; sem conferência (o arquivo não foi até o fim). Para terminar a carga, envie o arquivo de novo: reaplicar não
duplica. Com a aplicação em andamento, 409. Na tela, o botão "Encerrar sem terminar" (com confirmação) aparece na
aplicação parada, e o histórico mostra "Aplicação encerrada no meio" com o que foi gravado.

## Conferência de totais

Gerada no fim da aplicação e guardada com a importação (`conference`); a tela mostra "confere" ou "não confere".

- **Origem**: as linhas do arquivo. **Destino**: as pessoas ligadas pelos vínculos não duplicados desta importação,
  seguindo a unificação até o cadastro que ficou, cada uma uma vez; os cadastros unificados não contam.
- Quebras: sexo, faixa etária (idade na data do começo da aplicação, a mesma ao refazer), município (nome, ou o código
  IBGE), bairro, CPF (com, sem ou inválido) e CNS.
- Em cada categoria, diferença = origem − destino, explicada por recusados, duplicados, unificados depois e pelo saldo
  de pessoas que estão em outra categoria no OmniSaúde; o resto é "sem explicação". **Confere quando tudo isso é zero.**
- `pessoasNaBase`: todas as pessoas sem unificação, para comparar com o total do legado.
- `POST /importacoes/:id/conferencia` refaz o destino com o cadastro de agora, só na importação aplicada mais recente da
  entidade (os vínculos são os dela; nas outras, 409). `GET /importacoes/:id/conferencia.csv` exporta.
- Os CSVs (conferência e pendências) saem em UTF-8 com BOM e ponto e vírgula, e o texto que a planilha leria como
  fórmula vai com apóstrofo. PDF e Excel virão com o motor de relatórios (entrega 4).

## Agendas, cotas do dia e agendamentos (entrega 2)

O mesmo motor (leitura, mapeamento, prévia, aplicação em lotes, vínculos, conferência, estados e trilha), com três
entidades, no desenho de [`AGENDA.md`](AGENDA.md) (seção 12). A ordem é **PESSOAS → AGENDAS → COTAS_DIA (opcional) →
AGENDAMENTOS**: cada uma exige a anterior (`ENTIDADES_MIGRACAO[...].depende`; os agendamentos dependem das agendas, não
das cotas do dia) **aplicada no mesmo sistema**, porque acha os códigos do legado nos vínculos dela. Sem ela, o envio e
a aplicação voltam 422 `DEPENDENCIA_PENDENTE` com o que falta ("Aplique antes a importação de agendas (Assessor
Público)..."); `GET /migracao/entidades` traz `dependenciaAplicadaEm` (os sistemas em que a anterior já foi aplicada) e
a tela avisa antes do envio. Os testes estão em `apps/api/test/migracao-agenda.test.ts` e
`apps/web/test/migracao-agenda-telas.test.ts`.

### Modelos

`GET /api/migracao/entidades/AGENDAS|COTAS_DIA|AGENDAMENTOS/modelo?formato=xlsx|csv`, no formato do de pessoas
(explicação, linha de exemplo sintética `EXEMPLO-...`, sinônimos dos cabeçalhos).

- **Agendas** (19 colunas; uma linha por turno de uma versão da grade). Obrigatórias: `codigo_agenda` (a chave),
  `unidade` (código do legado ou CNES), `cpf_profissional`, `cbo`, `vigencia_de`, `dia_semana`, `inicio` e `fim`. As
  outras: CNES da unidade, código e nome do profissional, nome e situação da agenda (ativa ou inativa; sem a coluna,
  ativa), fim da vigência (vazio: até a véspera da próxima versão), a duração do horário **ou** as fichas, vagas por
  horário, cotas por tipo (`Tipo:quantidade;...`; vazio: primeira consulta e retorno, sem teto) e reservas por unidade
  solicitante (`Unidade:vagas;...`). As linhas com o mesmo código formam a agenda; com o mesmo começo de vigência, a
  versão.
- **Cotas do dia** (4 colunas, opcional: o AG04 do passado, se o legado o exportar em planilha): `codigo_agenda`,
  `data` (antes de hoje), `cotas` (as vagas oferecidas) e `solicitantes` (`Unidade:vagas;...`; vazio: o dia era aberto
  a todas).
- **Agendamentos** (21 colunas). Obrigatórias: `codigo_agendamento` (a chave), `codigo_agenda`, `codigo_paciente`,
  `data`, `hora_inicio` e `situacao`. As outras: fim do horário, ficha, tipo de vaga, encaixe (S/N), observação,
  prontuário, unidade solicitante (código, CNES e nome; vazio: a unidade da agenda), data de digitação, CPF e nome de
  quem marcou, cancelamento (data e motivo) e o código do agendamento de origem da remarcação.

### De-para

- **Cadastros**: a unidade (realizadora e solicitante) pelo código do legado gravado nela (`units.legacy_code`, do
  mesmo sistema) ou pelo CNES; achada pelo CNES, ganha o código do legado para as próximas. A realizadora que não
  existe recusa a agenda (`UNIDADE_NAO_ENCONTRADA`: a unidade própria se cadastra na Administração); a solicitante que
  não existe entra como **unidade externa** (com o CNES válido ou um provisório e o nome da coluna ou "Unidade X do
  sistema anterior"), com o vínculo `UNIDADE`, e vai para os avisos. O profissional pelo CPF entre os usuários (sem ele,
  `PROFISSIONAL_NAO_ENCONTRADO`: cadastre-o, inativo se já saiu, e importe de novo), com o código do legado no vínculo
  `PROFISSIONAL`. A pessoa pelo vínculo de PESSOAS, seguindo a unificação (`PESSOA_NAO_IMPORTADA`); a agenda pelo
  vínculo de AGENDAS (`AGENDA_NAO_IMPORTADA`).
- **Valores** das tabelas do legado (nas agendas, o dia da semana e os tipos das cotas; nos agendamentos, o tipo de
  vaga e a situação): a prévia traz cada valor do arquivo (sem acento nem caixa), em quantas linhas, e o que ele é no
  OmniSaúde (`previa.dePara`). Só o nome sem dúvida é reconhecido sozinho ("Segunda-feira", "Retorno", "Faltou",
  "Não compareceu"); os números do legado (o 1 é domingo ou segunda?), os nomes próprios e o valor vazio do tipo são
  escolhidos na tela. O valor sem correspondência recusa a linha (`VALOR_SEM_DE_PARA`), e a prévia avisa quantos
  faltam. O escolhido vai no corpo da prévia (`dePara: {campo: {valor: código ou null}}`; o null escolhido de propósito
  não avisa mais), fica na importação e, com `salvarMapeamento` (o padrão), no mapeamento guardado da instituição (a
  chave reservada `@dePara`, que o mapeamento sugerido ignora): o próximo arquivo já chega com ele.

### Agendas

- Erro em qualquer linha recusa a agenda inteira (`AGENDA_COM_ERRO` nas outras linhas); também recusam: as linhas da
  mesma agenda que discordam (`AGENDA_INCONSISTENTE`), as vigências sobrepostas (`VERSOES_SOBREPOSTAS`), o turno sem
  a duração nem as fichas, ou com as duas (`MODO_DO_TURNO`), a grade que `validarGrade` não aceita (com o passado
  permitido) e a agenda já importada com outra unidade, profissional ou CBO (`AGENDA_COM_OUTRO_DONO`). Os números da
  prévia contam agendas; as linhas são os turnos (`linhasDeTurno`).
- A agenda nova guarda o código do legado (`legacy_code`, e o número dele em `code` quando é número e está livre, com a
  sequência acertada depois de cada lote), as versões, as linhas dos dias que já passaram (pela grade de então, que o
  AG04 do passado lê) e as de hoje até o horizonte. A agenda inativa no legado entra encerrada ("Inativa no sistema
  anterior"). O profissional inativo ou sem lotação ativa na unidade não impede: a agenda entra, com o aviso
  `PROFISSIONAL_SEM_LOTACAO`, e não oferece vagas de hoje em diante até a lotação ser acertada.
- Reimportar a mesma agenda não muda nada (hash). A que mudou no legado muda só o que mudou: o nome, a situação
  (encerra ou reabre a encerrada pela importação) e a grade **de hoje em diante**, como versão nova
  (`planejarNovaVersao`), com os agendados que ela deixa fora contados (`afetados`, que aparecem na Manutenção da
  agenda). A versão do passado que mudou vira aviso (`VERSAO_PASSADA_MUDOU`: o passado não muda); a que faltava entra.

### Cotas do dia

- Uma linha por agenda e dia que já passou: grava a linha do dia com as cotas do legado (`schedule_days`, origem
  `LEGADO`) no lugar da que veio da grade, e as solicitantes do dia (`schedule_day_requesters`), para o AG04 do
  OmniSaúde dar, no passado, o mesmo que o do legado. O dia de hoje em diante é recusado (`COTAS_DE_DIA_FUTURO`: as
  vagas vêm da grade). Sem trava: no dia que passou ninguém marca.
- A chave é a agenda com a data: reimportar o mesmo dia não muda nada; o dia que mudou é regravado (`diasAtualizados`).

### Agendamentos

- **Passado** (antes de hoje): sem trava nem conferência da vaga (o que aconteceu, aconteceu). A posição é a seguinte
  à maior ocupada no mesmo horário, na ordem do arquivo; o encaixe é vaga extra, com quem importa como autorizador e o
  motivo "Encaixe importado do sistema anterior". A linha do dia é a que existe (das cotas do dia ou da grade
  importada); sem ela, a da grade de então ou, sem vaga na grade, uma linha com 0 vagas (`LEGADO`).
- **De hoje em diante**: pela trava da marcação (a pessoa, os agendamentos que mudam e as linhas dos dias, em ordem),
  mas sem recusar por grade ou cota, porque a pessoa já foi avisada no legado: o que cai fora da grade, num horário
  fechado, acima das vagas, num tipo que o turno não aceita, acima da cota, com a pessoa já marcada no dia ou acima do
  limite de encaixes **entra** e vai para as pendências com o motivo (a lista "Com conflito", os avisos e
  `avisosNaAplicacao`), para a gestão resolver. A pessoa com óbito registrado não recebe agendamento ativo
  (`PESSOA_FALECIDA`), e atendido ou falta numa data depois de hoje é recusado (`SITUACAO_FUTURA_INVALIDA`).
- Canal `IMPORTACAO`, evento `IMPORTADO` (com a importação e a linha), `created_at` = a data de digitação (vazia: a
  data da importação, com aviso), o código do legado em `legacy_code` (e o número em `code`, se livre, com a sequência
  acertada), a situação original e o usuário que marcou em `legacy_data` (o autor é o usuário com aquele CPF, se
  houver), o cancelado com a data e o motivo ("Cancelado no sistema anterior" sem ele; no que não entra cancelado, a
  data e o motivo do cancelamento ficam em `legacy_data`) e o prontuário em `patient_records` (o de outra pessoa na
  unidade vira aviso). A remarcação é ligada no fim da aplicação, pelo código de origem no mesmo arquivo ou importado
  antes; sem a origem, conta em `remarcacoesSemOrigem`. A origem ligada (remarcada ou faltosa) sem o evento ganha o
  `REMARCADO` para o AG08 ([`AGENDA.md`](AGENDA.md), seção 7): canal `IMPORTACAO`, o autor do agendamento novo, o motivo
  do cancelamento de lá ("Remarcado no sistema anterior" sem ele), `at` = a data do cancelamento de lá (sem ela, a
  digitação do novo) e `data` com o horário anterior, o novo e a agenda (quantos, em `eventosRemarcado` de
  `migracao.agendamento.ligar_remarcacoes`).
- Reimportar: a mesma linha não muda nada (hash); a situação que mudou no legado atualiza o agendamento (evento
  `IMPORTADO` com `data.mudou`) e, em `legacy_data`, a situação de lá e, fora do cancelado (que tem as colunas), a
  data e o motivo do cancelamento da linha. A linha que mudou sem mudar a situação (a falta remarcada no legado entre
  duas importações, ou a mudança que não entrou pelos avisos abaixo) também leva a data e o motivo para
  `legacy_data`, se o agendamento não está cancelado. O `||` troca só as chaves que a linha traz, e o cálculo do hash
  não mudou: o arquivo já importado continua igual. Assim a origem ligada nesta aplicação ganha o `REMARCADO` com a
  data e o motivo de lá (a ligada numa importação anterior não: em "Limites e pendências"). O resto que mudou fica
  como estava, com o aviso `MUDOU_SEM_EFEITO`; nada se apaga. O que o OmniSaúde gravou depois da última importação vale:
  o agendamento com evento de outro canal depois do último da importação (confirmação, cancelamento, falta, chegada,
  remarcação, óbito) ou com o atendimento ligado não muda (aviso `MUDOU_NO_OMNISAUDE`); e a situação que faria o
  agendamento voltar a ocupar um horário de hoje em diante sem vaga (ocupado, fora da grade, fechado ou acima da cota)
  não se aplica (aviso `VOLTA_SEM_VAGA`). Os dois vão para as pendências; a recepção confere na agenda.

### Prévia, aplicação e conferência

- Os números próprios (`contagens.extras`, `EXTRAS_MIGRACAO`, só os que aparecem): turnos, versões novas, agendas
  inativas, do passado, de hoje em diante, com conflito, encaixes, unidades externas novas, agendados afetados,
  remarcações ligadas e sem origem, dias atualizados. As listas próprias (`previa.listas`, amostras de até 200): as
  agendas novas e as que mudam, os dias novos e os que mudam, os agendamentos novos, a situação que muda, os com
  conflito e as unidades externas novas. As recusas e os avisos decididos contra o banco são refeitos na aplicação
  (`recusadosNaAplicacao`, até 1.000, e `avisosNaAplicacao`, até 5.000) e valem no CSV das pendências.
- A conferência compara os itens do arquivo (a agenda, o dia, o agendamento) com os registros do OmniSaúde ligados
  pelos vínculos desta importação, com os mesmos rótulos na tela e no CSV (`rotulos`): quebras por unidade e situação
  (agendas), por mês e unidade (cotas do dia) e por mês, situação e unidade (agendamentos). A situação mudada depois
  pela recepção é explicada como "em outra categoria".
- **Tabelas para os relatórios do legado** (`conferencia.tabelas`, também no CSV): **agendamentos por mês e situação**,
  com o total e o "Agendamentos (AG07)" (o total sem os remarcados, com os cancelados, como o AG07 desde a entrega 4),
  e **cotas e utilizadas por mês (AG04)**, das agendas e do período da importação: dias com linha, cotas (as vagas
  oferecidas), utilizadas (os que ocupam vaga, sem os encaixes), restante e encaixes. Na tela, ao lado de cada mês, o campo para o número do relatório
  do legado e a diferença na hora (o digitado não é guardado). Os números reais da conferência não vão para o
  repositório.

## Atendimentos e encaminhamentos (entrega 3)

O mesmo motor, com duas entidades, no desenho de [`ATENDIMENTO.md`](ATENDIMENTO.md) (seção 10). A ordem segue:
**AGENDAMENTOS → ATENDIMENTOS → ENCAMINHAMENTOS**. Os atendimentos exigem os agendamentos aplicados no mesmo sistema, e
os encaminhamentos, os atendimentos; sem eles, o envio e a aplicação voltam 422 `DEPENDENCIA_PENDENTE` ("Aplique antes a
importação de agendamentos (Assessor Público). A ordem da migração é pessoas, agendas (e as cotas do dia, se houver),
agendamentos, atendimentos e encaminhamentos: ..."), e a tela avisa antes do envio. O histórico importado **não gera
produção, mensagem para a pessoa nem pesquisa de satisfação** (saem só do encerramento feito no OmniSaúde) e não entra
nas fichas do e-SUS (as fontes leem o registro clínico e a triagem, que a importação não cria). Os testes estão em
`apps/api/test/migracao-atendimento.test.ts` e `apps/web/test/migracao-atendimento-telas.test.ts`.

### Modelos

`GET /api/migracao/entidades/ATENDIMENTOS|ENCAMINHAMENTOS/modelo?formato=xlsx|csv`, no formato dos outros (explicação,
linha de exemplo sintética `EXEMPLO-...`, sinônimos dos cabeçalhos). São modelos genéricos: sem os prints das telas de
atendimento do Assessor Público, as colunas são as que o OmniSaúde guarda (e o que o AG09 mostra). Um campo do legado
que faltar entra em `COLUNAS_ATENDIMENTOS` ou `COLUNAS_ENCAMINHAMENTOS` e na leitura da linha (`classificar`); o que não
tiver lugar no registro fica em `legacy_data`.

- **Atendimentos** (14 colunas; um por linha). Obrigatórias: `codigo_atendimento` (a chave), `codigo_paciente`,
  `inicio` (data e hora), `situacao`, `unidade` (código do legado ou CNES) e `cpf_profissional`. As outras: a hora do
  início em outra coluna, o fim (data e hora, ou só a hora no dia do início), o tipo, o CID-10, o código do agendamento
  importado, o CNES da unidade, o nome do profissional (só para as pendências) e o CBO.
- **Encaminhamentos** (19 colunas). Obrigatórias: `codigo_encaminhamento` (a chave), `data`, `codigo_paciente`,
  `destino` e `unidade`. As outras: o código do atendimento importado, a via (interno ou externo, também I ou E), a
  prioridade, o motivo (vazio: "Não informado no sistema anterior"), o CID-10, o CNES da unidade, o CPF e o nome de quem
  encaminhou, a situação e o acompanhamento (as datas da marcação, da realização, da contrarreferência e do
  cancelamento, e o motivo do cancelamento).

### De-para

- **Cadastros**, como na agenda: a pessoa pelo vínculo de PESSOAS, seguindo a unificação (`PESSOA_NAO_IMPORTADA`); a
  unidade pelo código do legado gravado nela ou pelo CNES (a que não existe, ou é externa, recusa a linha,
  `UNIDADE_NAO_ENCONTRADA`; achada pelo CNES, ganha o código do legado); o profissional do atendimento pelo CPF entre os
  usuários (`PROFISSIONAL_NAO_ENCONTRADO`: cadastre-o, inativo se já saiu, e importe de novo); o agendamento pelo vínculo
  de AGENDAMENTOS (`AGENDAMENTO_NAO_IMPORTADO` ou, de outra pessoa, `AGENDAMENTO_DE_OUTRA_PESSOA`); o atendimento de
  origem do encaminhamento pelo vínculo de ATENDIMENTOS (`ATENDIMENTO_NAO_IMPORTADO` ou `ATENDIMENTO_DE_OUTRA_PESSOA`).
  Quem encaminhou vem pelo CPF; sem o CPF, é o profissional do atendimento de origem; com um CPF que não é de nenhum
  usuário, o encaminhamento entra sem ele, com o nome e o CPF em `legacy_data` (aviso `SOLICITANTE_NAO_ENCONTRADO`).
- **Valores** (`previa.dePara`, guardado com o mapeamento, como na agenda; o valor sem correspondência recusa a linha,
  `VALOR_SEM_DE_PARA`):
  - **situação do atendimento**: Atendido, Realizado ou Executado é encerrado e realizado; Cancelado, cancelado;
    Faltou, Ausente ou "Não compareceu", não compareceu; Evadiu ou Evasão, evasão; **qualquer outro nome entra encerrado
    sem registro** (não conta como realizado), já escolhido na tela e trocável;
  - **tipo**: os nomes do OmniSaúde e os sinônimos (Consulta, Pronto atendimento, Visita domiciliar, Saúde bucal...);
    vazio ou sem a coluna, ambulatorial; outro nome, escolhido na tela;
  - **destino**: as opções são os destinos do catálogo dos encaminhamentos (também os inativos, para o histórico); o
    código ou o nome igual é reconhecido sozinho; o que falta se cadastra antes no catálogo;
  - **prioridade**: a cor ou o nome (emergência, urgência, prioridade, eletivo); vazia, eletivo (azul);
  - **situação do encaminhamento**: pendente, agendado, realizado, contrarreferência recebida ou cancelado; vazia ou sem
    a coluna, a da data mais adiantada do acompanhamento (contrarreferência, realização, cancelamento, marcação) ou
    pendente.

### Atendimentos

- Entram encerrados (realizados ou sem registro), em evasão (desfecho `EVASAO`) ou cancelados, com o código e o sistema
  do legado (`legacy_code`, `legacy_source`), a situação original, o CBO e o código do agendamento em `legacy_data`,
  `created_at` = o início e o número do legado em `code` quando é número e está livre (a sequência é acertada antes e
  depois de cada lote). O realizado tem o realizado no fim (sem o fim, no início); o cancelado, o motivo "Cancelado no
  sistema anterior", e o de quem não compareceu, "Não compareceu (sistema anterior)". Sem registro clínico.
- Recusas da linha, além das de cadastro: início ausente, inválido ou depois de hoje; fim inválido, depois de hoje ou
  antes do início; CPF do profissional inválido; texto maior que 40 caracteres nos códigos. Avisos: sem a hora do
  início (entra às 00:00 do dia, `HORA_DESCONHECIDA`); CID fora da CID-10 e CBO fora do formato (entram vazios).
- **A ligação com o agendamento importado** respeita "um atendimento por agendamento" (`encounters.appointment_id`
  único): o atendimento não cancelado liga o agendamento já atendido, ou o agendado ou confirmado até hoje, que passa a
  **atendido** (chegada = o início do atendimento, evento `IMPORTADO` no histórico do agendamento, com a importação, a
  linha e o atendimento). O agendamento que já tem outro atendimento (o do OmniSaúde ou o de outra linha) ou que está
  com falta, cancelado, remarcado ou numa data futura fica como está, e o atendimento entra **sem a ligação**, contado
  como "Sem Agenda" (avisos `AGENDAMENTO_COM_OUTRO_ATENDIMENTO` e `AGENDAMENTO_EM_OUTRA_SITUACAO`, com o agendamento e
  a situação dele). O cancelado e o de quem não compareceu só guardam o agendamento (`former_appointment_id`): o
  agendamento fica como o legado o deixou (a falta é da importação de agendamentos).
- Travas da aplicação, na ordem do atendimento ([`ATENDIMENTO.md`](ATENDIMENTO.md), seção 5.8): as pessoas
  (`FOR SHARE`: a unificação espera), os agendamentos ligados e os que se soltam (`FOR NO KEY UPDATE`) e os atendimentos
  que já existem, relidos depois das travas.
- Reimportar: a mesma linha não muda nada (hash), menos a que ficou sem a ligação, que tenta de novo (e liga o
  agendamento que ficou livre). O que mudou no legado é recalculado e gravado (situação, início, fim, unidade,
  profissional, tipo, CID, agendamento): a ligação desfeita devolve o agendamento que a importação marcou como atendido
  à situação de antes (evento `IMPORTADO`), e a nova pode passar outro a atendido. **O que o OmniSaúde gravou depois da
  última importação vale**: o atendimento com registro clínico, prescrição, exame, triagem, internação, produção ou
  encaminhamento feito no OmniSaúde, ou com outra situação que a importada, não muda (aviso `MUDOU_NO_OMNISAUDE`, com a
  situação de lá); o vínculo guarda o arquivo de agora, e a próxima importação igual não avisa de novo. Nada se apaga.

### Encaminhamentos

- Cada um ganha o **protocolo do OmniSaúde** `ENC-AAAA-NNNNNN` (o ano da data do encaminhamento e o próximo número da
  sequência), com o código do legado em `legacy_code` e o evento `IMPORTADO` (a importação, a linha e o código), sem
  mensagem para a pessoa. `created_at` = a data; o destino, o nome e o CBO dele ficam como eram na importação; a via é
  a do arquivo (vazia, a do destino no catálogo). O pendente é "guia emitida" no externo e "aguardando vaga" no
  interno; o interno não tem contrarreferência (fica realizado, com a data em `legacy_data`), e o interno agendado não
  liga agendamento (o legado não diz qual: a data marcada fica em `legacy_data`). O externo marcado guarda a data
  marcada; o cancelado, a data (vazia: a do encaminhamento) e o motivo ("Cancelado no sistema anterior" sem ele).
- Recusas da linha, além das de cadastro e do de-para: data ausente, inválida ou depois de hoje; data do acompanhamento
  inválida, antes da data do encaminhamento ou, fora a marcação, depois de hoje; via que não é interno nem externo; CPF
  de quem encaminhou inválido. Avisos: CID fora da CID-10 (entra vazio) e texto maior que o campo (entra cortado).
- Travas da aplicação: as pessoas e os atendimentos de origem (`FOR SHARE`) e os encaminhamentos que já existem
  (`FOR NO KEY UPDATE`), em ordem de id.
- Reimportar: a mesma linha não muda nada (hash); o que mudou no legado é gravado, com o evento `IMPORTADO` e
  `data.mudou` (o protocolo não muda). **O que o OmniSaúde acompanhou depois da última importação vale**: o
  encaminhamento com um evento que não é da importação nem a guia impressa, ou com o agendamento ligado no OmniSaúde,
  não muda (aviso `MUDOU_NO_OMNISAUDE`, com a situação e o protocolo). Nada se apaga.

### Prévia, aplicação e conferência

- Números próprios: realizados, encerrados sem registro (e as evasões), cancelados, ligados ao agendamento,
  agendamentos que passam a atendidos e **sem a ligação com o agendamento** (em destaque), nos atendimentos; cancelados,
  ligados ao atendimento e para acompanhar (pendentes ou agendados), nos encaminhamentos. Listas próprias: os
  atendimentos novos (código, início, profissional, situação e o agendamento ligado, "Sem agenda", o código com "(sem
  a ligação)" ou, no cancelado, "(só guardado)"), os que mudam (com o que muda), os agendamentos que mudam de situação,
  e os encaminhamentos novos e os que mudam (com o protocolo). As recusas e os avisos decididos contra o banco são
  refeitos na aplicação, como na agenda.
- A conferência liga os itens do arquivo aos registros pelos vínculos desta importação, com quebras por mês,
  profissional (ou destino), situação e unidade. **Tabelas para os relatórios do legado** (`conferencia.tabelas`,
  também no CSV), pela data local do início (ou do encaminhamento): **atendimentos por mês** e **por mês e
  profissional** (realizados, encerrados sem registro, evasão, cancelados, o total sem os cancelados, os "Executados
  (AG07)", que são os realizados ligados a um agendamento, e os "Sem Agenda (AG09)", sem agendamento e sem os
  cancelados); **encaminhamentos por mês** e **por mês e destino** (pendentes, agendados, realizados, com
  contrarreferência, cancelados e o total). Na tela, a comparação começa pelo total.
- **Antes de importar os atendimentos**, as visões dos relatórios devem estar refeitas (entrega 4): as publicadas
  (`0037`) contam como executado o atendimento encerrado, e o "Não Atendido" do legado (que entra encerrado sem
  registro) sairia como executado no construtor ([`ATENDIMENTO.md`](ATENDIMENTO.md), seção 11). A conferência desta
  importação já separa os realizados dos encerrados sem registro.

## Auditoria

Na trilha encadeada da instituição, sem o conteúdo das linhas:

- da importação: `migracao.receber` (arquivo, SHA-256, tamanho, formato), `migracao.previa` (contagens),
  `migracao.ver_previa` (cada leitura do detalhe com a prévia nominal, com as contagens) ou `migracao.ver_importacao`
  (cada leitura do detalhe completo sem a prévia, com a situação: os exemplos, os cabeçalhos do arquivo sem linha de
  cabeçalho e as listas da aplicação também citam pessoas), `migracao.aplicar` ou `migracao.retomar`,
  `migracao.aplicada` (resultado e totais da conferência), `migracao.descartar`, `migracao.encerrar` (a aplicação
  parada encerrada: quanto foi processado e gravado e o erro que a parou), `migracao.conferencia`,
  `migracao.exportar_conferencia` e `migracao.exportar_pendencias`;
- do mapeamento guardado: `migracao.ver_mapeamento` (cada leitura de `GET /entidades/:entidade/mapeamento` que acha o
  guardado, com a entidade, o sistema e quantos cabeçalhos; o mapeamento não tem id próprio, e a entrada leva
  `ENTIDADE:SISTEMA`, como `PESSOAS:ASSESSOR_PUBLICO`);
- por pessoa, na mesma transação do lote: `migracao.pessoa.criar`, `migracao.pessoa.atualizar` e
  `migracao.pessoa.vincular` (importação, código, campos e o hash do conteúdo);
- da agenda, também na transação do lote: `migracao.agenda.criar` e `migracao.agenda.atualizar`,
  `migracao.dia.criar` e `migracao.dia.atualizar`, `migracao.agendamento.criar`, `migracao.agendamento.atualizar` e
  `migracao.agendamento.vincular`, e `migracao.agendamento.ligar_remarcacoes` (no fim da aplicação);
- do atendimento, também na transação do lote: `migracao.atendimento.criar`, `migracao.atendimento.atualizar` e
  `migracao.atendimento.vincular` (com a situação, o agendamento ligado, o que mudou e os agendamentos que mudaram de
  situação) e `migracao.encaminhamento.criar`, `migracao.encaminhamento.atualizar` e
  `migracao.encaminhamento.vincular` (com o protocolo, a situação e o que mudou).

## Estados, prazos e trabalho em segundo plano

- `RECEBIDA → PROCESSANDO (prévia) → PREVIA → APLICANDO → APLICADA`; RECEBIDA, PREVIA e a aplicação parada (encerrada)
  podem virar `DESCARTADA`. Os
  CHECKs de `legacy_imports` garantem a coerência (etapa e status, arquivo guardado só até aplicar ou descartar,
  mapeamento e contagens na prévia, data e resultado na aplicada).
- O arquivo fica guardado no banco com gzip, gravado e lido em fatias de 4 MB, da recepção até a aplicação: o
  mapeamento é ajustado sem reenviar, e a aplicação interrompida continua do próprio arquivo.
- Sinal de vida a cada 10 s. Sinal parado há mais de 2 min, fora do processo, é trabalho interrompido: a prévia volta a
  RECEBIDA com o erro `PREVIA_INTERROMPIDA`; a aplicação fica APLICANDO, sem a marca, com o erro
  `APLICACAO_INTERROMPIDA`, para ser retomada.
- RECEBIDA e PREVIA paradas há **7 dias** (da prévia, ou do envio sem prévia) expiram: viram DESCARTADA (sem quem
  descartou: "expirada" na tela), com o arquivo, a prévia e os exemplos apagados. A conferência do sinal e do prazo
  roda ao abrir o histórico ou a importação, nas ações e na **tarefa periódica `migracao`** (`migracao.jobs.ts`), sem
  depender de alguém abrir a tela. A tarefa segue a da agenda no `JobsService`: de hora em hora, no mesmo tick
  (`POST /api/jobs/tick?tasks=migracao`; na Cloudflare, o cron de hora em hora roda `agenda,migracao`), por
  instituição, e o erro de uma não para as outras; devolve, por instituição, quantas prévias e aplicações
  interrompidas achou, quantas importações expirou e de quantas terminadas apagou os exemplos que ficaram
  (`exemplosAntigos`: as aplicadas ou descartadas antes de os exemplos irem com o arquivo; a leitura da importação
  também os apaga antes de mostrar).
- `GET /importacoes` devolve as 100 mais recentes, sem as listas da aplicação (`recusadosNaAplicacao` vazia, sem
  `avisosNaAplicacao`) e sem trilha. `GET /importacoes/:id` é o detalhe completo: os exemplos, as listas da aplicação e
  a prévia nominal em PREVIA, APLICANDO e APLICADA; cada leitura vai para a trilha (`migracao.ver_previa` com a prévia,
  `migracao.ver_importacao` sem ela). Com `?acompanhar=1` (a tela acompanhando o trabalho em segundo plano, a cada 2 s),
  vem sem a prévia, sem os exemplos, com "Coluna N" no lugar dos cabeçalhos (no arquivo sem linha de cabeçalho, eles são
  a primeira pessoa), sem os nomes das folhas e os avisos da leitura, sem as listas da aplicação e sem trilha; no fim, a
  tela lê o detalhe completo. As respostas das ações (envio, prévia, aplicação, descarte) trazem o detalhe sem uma
  leitura a mais na trilha: a ação já está nela.

## Limites e pendências

- **Prazo de guarda** do que fica depois da importação: decisão do encarregado de dados, e até lá nada disso é
  apagado. Ficam a prévia nominal e as listas da aplicação (`recusadosNaAplicacao` e `avisosNaAplicacao`, que citam a
  pessoa da base) da aplicada, com cada leitura na trilha; o arquivo da aplicação parada (APLICANDO sem trabalho), até
  ser retomada ou encerrada; e os cabeçalhos da estrutura de cada importação (`legacy_imports.structure`) e do
  mapeamento guardado (`legacy_import_mappings`), com os documentos escondidos: no arquivo sem linha de cabeçalho, eles
  são a primeira pessoa do arquivo (o nome, o nascimento), com a leitura na trilha. O prazo, quando decidido, entra na
  tarefa periódica `migracao`.
- Os exemplos e os cabeçalhos escondem o CPF e o CNS pela forma, mas não o nome da pessoa, o da mãe nem os outros dados
  que a coluna traga (endereço, telefone com máscara, um campo de texto livre), nem o documento fora das formas acima
  (com letras no meio, com ":" entre os grupos, com parênteses no meio de um texto, em grupos fora do 3-3-3-2 junto de
  outro número, "10/05/1990 4817 3620 571", em grupos separados por um separador de lista com espaço, "123, 456, 789,
  09", que tem a forma de uma lista de números e fica como ela, com as marcas de direção do texto, U+200E e U+200F, ou
  com os dígitos de largura total; em nenhum desses casos o importador lê o valor como documento). Do outro lado,
  esconde o que só tem a forma ou o que o importador leria como CPF: a lista com vírgula sem espaço, o valor com a
  vírgula decimal (acima), o número de 3 dígitos seguido do CEP sem vírgula entre eles, no endereço ("Rua das Flores 123
  77400-000" sai "Rua das Flores •••••••••00": são 11 dígitos), e o telefone com o DDD entre parênteses cujos dígitos
  fecham um CPF. Em 100 mil telefones sintéticos, o celular "(DD) 9XXXX-XXXX" sai escondido em 2,1% (antes da revisão do
  conjunto, em 1%, pelos 9 dígitos depois do DDD; agora também pelos 11 inteiros, que o importador lê como CPF) e o fixo
  "(DD) XXXX-XXXX", em 1% (antes, em nenhum; os 10 dígitos são, para o importador, o CPF que perdeu o zero). É o preço
  de esconder todo valor que o importador lê como CPF sem saber a coluna: muda só o exemplo e o cabeçalho, nunca o valor
  importado, e a coluna se reconhece pelos outros exemplos. Os exemplos servem para reconhecer a coluna no mapeamento e
  ficam só até o fim da importação; os cabeçalhos ficam (no arquivo sem linha de cabeçalho, com a primeira pessoa:
  acima, "Prazo de guarda"). Só a gestão os vê, com a leitura na trilha; o acompanhamento mostra "Coluna N".
- A importação RECEBIDA ou PREVIA enviada antes desta entrega guarda os exemplos como eram: sem a máscara e cortados
  em 60 caracteres. A leitura os esconde, mas o documento cortado no meio perde a forma, e o começo dele aparece até a
  importação terminar ou expirar (no máximo 7 dias). A aplicada ou descartada antes desta entrega perde os exemplos na
  tarefa periódica e ao ser aberta.
- Remarcação na reimportação (PENDENCIAS-94): o `REMARCADO` da origem só é gravado para o par ligado na própria
  aplicação (`finalizarAgendamentos` em `agendamentos.ts`, que liga só o agendamento sem `rescheduled_from_id`). O
  evento gravado antes com o padrão ("Remarcado no sistema anterior" e a digitação do novo, porque a data e o motivo
  ainda não estavam em `legacy_data`) não é refeito quando a reimportação os traz; e a origem ligada numa importação
  anterior que só depois fica remarcada ou faltosa no legado não ganha o evento. Nos dois casos, o AG08 fica com o
  padrão ou sem a linha. A decidir: refazer o evento gravado pela importação (canal `IMPORTACAO`) e dar o evento à
  origem já ligada.
- CPF ou CNS inválido ou repetido no legado: hoje a linha é recusada, com o motivo e a linha. A outra opção (importar
  sem o documento e listar como pendência) está em aberto no inventário.
- Valores do legado das **pessoas**: faltam as tabelas de-para ajustáveis na tela (sexo 1/2, situações próprias do
  legado, raça/cor em outro código), como as das entidades da agenda, e a regra do que o cadastro inativo impede.
- Volume: a passada guarda na memória só as chaves da duplicidade (algumas centenas de bytes por linha). Não houve
  teste de carga; para mais de cerca de 200 mil linhas no container de 1 GiB, convém a instância `standard-1` ou um
  comando de linha.
- Uma entidade nova segue o molde `ImplementacaoDaEntidade` em `entidades.ts` (classificar a linha, ou guardar as
  linhas e devolver o item no fim, como as agendas; resolver o lote; contar; gravar; finalizar; conferir).
  Profissionais e unidades do legado não viram entidades (acima, "De-para").
- Do atendimento, a confirmar com o legado (sem os prints das telas de atendimento): os nomes reais das situações (o
  que não for "atendido", "cancelado", "faltou" ou "evadiu" entra encerrado sem registro até o de-para dizer outra
  coisa); se os códigos do atendimento e do agendamento são números (viram o código no OmniSaúde quando livres);
  se o legado guarda a via do encaminhamento (sem a coluna, vale a via do destino no catálogo); e os campos que a
  exportação traz além destes (hora em coluna própria, CBO, CID, quem encaminhou). O registro clínico (as anotações e
  os CIDs secundários) não é importado.
- Da agenda, a confirmar com o legado (os campos exatos virão com os prints e os PDFs dos AG): o "Qtde Agendamentos"
  do AG07 já foi respondido na entrega 4 (conta os cancelados, como o legado; o remarcado só na data nova, e a tabela
  da conferência segue isso); se o agendamento de hoje em diante com
  conflito deve entrar com pendência (como está, pelo desenho) ou ser recusado; os valores das tabelas do legado
  (situação, tipo de vaga, números do dia da semana), que ficam no de-para; a numeração das fichas (a coluna `ficha`
  ou o minuto do horário); se o legado exporta as cotas do dia (o AG04) em planilha; e se a situação da reimportação
  que faria o agendamento voltar a um horário sem vaga entra como encaixe (hoje não se aplica, `VOLTA_SEM_VAGA`).
- Ao publicar, a `0033_migracao_legado` entra em `packages/database/prisma/migracoes-publicadas.json` no mesmo commit
  (junto com a `0032_pessoa_cadastro` e a `0034_sessoes_encerradas`, da correção das entregas 0 e 1).
