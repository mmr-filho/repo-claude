# Migração do legado (Fase 1, critério 3 "mesmos dados")

Importação dos dados do sistema anterior (o módulo "Gestão da Saúde" do Assessor Público) para o OmniSaúde, com
modelo para baixar, leitura de CSV e XLSX, mapeamento de colunas, prévia sem gravar nada, aplicação em lotes idempotente
e retomável, vínculo origem → destino e conferência de totais. Começa pelas **pessoas** (entrega 1 da
[Fase 1](FASE-1.md)); agendas e agendamentos (entrega 2), atendimentos e encaminhamentos (entrega 3) já estão
registrados e chegam com as entregas deles. O cadastro de destino é o do módulo [Pessoas](PESSOA.md).

> **Dados reais só depois de definido o encarregado de dados (LGPD)**, como diz
> [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md). Até lá, só arquivos sintéticos. A fonte do legado (cópia do banco,
> exportações ou relatórios) ainda vai ser consultada: o formato padrão é o modelo abaixo, e outra fonte entra como
> um leitor novo.

| Parte | Onde |
|---|---|
| Entidades, colunas do modelo, motivos, contratos da API | `packages/shared/src/migracao.ts` (`ENTIDADES_MIGRACAO`, `COLUNAS_PESSOAS`, `MOTIVOS_RECUSA`, `MOTIVOS_AVISO`) |
| Banco | migração `0033_migracao_legado` (só tabelas e um tipo novos): `legacy_imports`, `legacy_links` e `legacy_import_mappings` |
| API | `apps/api/src/modules/migracao`: `leitura/` (CSV e XLSX, interface `TabelaLida`), `modelo.ts`, `pessoas.ts` (normalização), `processamento.ts` (passada pelo arquivo), `pessoas-banco.ts` (identidade e gravação), `conferencia.ts`, `entidades.ts` (registro das entidades) e `migracao.service.ts` |
| Tela | Administração > aba **Migração do legado** (`components/migracao`) |

## Permissão e tela

- Permissão própria **`migracao.importar`**, só do papel **GESTOR**; todas as rotas a exigem (a recepção recebe 403).
  O item Administração do menu aparece também com ela, e a aba "Migração do legado" só com ela.
- A tela é um assistente em 7 etapas, com o histórico das importações (que se atualiza sozinho):
  1. **Entidade**: as das próximas entregas aparecem travadas, com a entrega em que chegam.
  2. **Modelo**: a explicação de cada coluna e os downloads em XLSX e CSV.
  3. **Arquivo**: sistema de origem (Assessor Público ou outro) e codificação (detectada ou escolhida); o erro aparece
     no campo.
  4. **Mapeamento**: um seletor por campo, com a letra, o cabeçalho e exemplos da coluna; obrigatórios marcados; erro no
     próprio campo, com resumo e atalho; colunas que não serão lidas; guardar o mapeamento.
  5. **Prévia**: números, motivos e abas de recusados, duplicados, já cadastrados, alterados, novos, possíveis
     duplicidades e avisos (mais 100 a cada clique); pendências em CSV; mudar o mapeamento; descartar; aplicar, com
     confirmação.
  6. **Aplicação**: barra de progresso; retomar a interrompida ou encerrá-la sem terminar (com confirmação: o que já
     foi gravado fica).
  7. **Conferência**: confere ou não confere, totais, quebras em abas, CSV e refazer.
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

`POST /api/migracao/importacoes?entidade=PESSOAS&nome=&sistema=ASSESSOR_PUBLICO|OUTRO&codificacao=UTF8|LATIN1|UTF16`,
com o arquivo **cru** no corpo (`application/octet-stream`), até **60 MB**.

- O formato é reconhecido pelo conteúdo: zip é XLSX; o resto é texto com separador. `.xls` antigo e PDF são recusados
  com o que fazer.
- **CSV**: a codificação vem do BOM (UTF-8 ou UTF-16); sem BOM, UTF-8 válido ou Latin-1 (Windows-1252, com aviso). A
  escolhida no envio vale. O separador (`;`, `,`, tabulação ou `|`) é o mais frequente fora de aspas no cabeçalho, que
  é a primeira linha com duas células ou mais que não começa com `#` (linhas de comentário e de título são puladas).
  Aspas, quebras de linha dentro das aspas e CRLF são aceitos.
- **XLSX** (sem pacote novo: `fflate` e `fast-xml-parser`, que a API já tinha): a primeira folha que não é de
  instruções; a célula de data vira AAAA-MM-DD (bases 1900 e 1904); o número sai como foi gravado (o CNS longo não
  perde dígitos); a fórmula vale pelo resultado guardado. É data a célula com formato de data: o código do formato tem
  dia ou ano fora do texto entre aspas, dos colchetes, do caractere escapado e do preenchimento. O "Geral" (General,
  que o LibreOffice grava como formato personalizado em toda célula sem formatação) e o "@" não são data: o número
  com eles sai como número (o "e" de "General" só contaria junto de mês, hora ou segundo).
- Caracteres de controle saem dos valores. Tetos: 200 colunas, 400 mil linhas e 400 MB descompactados.
- Responde **201** com a importação **RECEBIDA**: a estrutura (formato, codificação, separador, planilha, linha do
  cabeçalho, colunas com até 3 exemplos), o mapeamento sugerido e de onde ele veio. O mesmo arquivo (SHA-256) já
  aplicado gera um aviso, não um bloqueio: reaplicar não duplica.
- Erros: 413 acima do teto (antes de ler o corpo); 415 com corpo JSON, XML ou formulário; 400 `ARQUIVO_VAZIO`; 422
  `ARQUIVO_RECUSADO` (com o motivo) e `ENTIDADE_INDISPONIVEL` (a entidade de outra entrega); 409
  `IMPORTACAO_SERVIDOR_OCUPADO` (o arquivo na memória conta nas cargas do processo, como os envios da vigilância).
- A leitura passa pela interface `TabelaLida` (`leitura/tabela.ts`): outra fonte (cópia do banco, outro layout) é só
  um leitor novo; o resto não muda.

## Mapeamento

- O sugerido junta o **mapeamento guardado** da instituição (por cabeçalho normalizado, em `legacy_import_mappings`,
  por entidade e sistema) com o **automático** (pelo nome do campo ou pelos sinônimos, sem acento, caixa ou
  pontuação). Origem: `SALVO`, `AUTOMATICO` ou `MISTO`. O "nenhuma coluna" guardado só vale se o cabeçalho já estava no
  arquivo em que foi guardado: a coluna nova de outro arquivo é reconhecida.
- `GET /api/migracao/entidades/:entidade/mapeamento?sistema=` devolve o guardado (`{mapeamento, cabecalhos,
  atualizadoEm}`) ou null. Cada instituição tem o seu banco: o mapeamento é da instituição.
- Na prévia, o mapeamento é conferido: obrigatório sem coluna, a mesma coluna em dois campos ou coluna fora do arquivo
  voltam 400 `VALIDACAO` com o caminho `mapeamento.<campo>`. Ele é guardado por padrão (`salvarMapeamento: false` não
  guarda).

## Prévia (sem gravar nada)

`POST /api/migracao/importacoes/:id/previa` com `{mapeamento: campo → índice da coluna ou null, salvarMapeamento?}`.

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

## Auditoria

Na trilha encadeada da instituição, sem o conteúdo das linhas:

- da importação: `migracao.receber` (arquivo, SHA-256, tamanho, formato), `migracao.previa` (contagens),
  `migracao.ver_previa` (cada leitura da prévia nominal), `migracao.aplicar` ou `migracao.retomar`,
  `migracao.aplicada` (resultado e totais da conferência), `migracao.descartar`, `migracao.encerrar` (a aplicação
  parada encerrada: quanto foi processado e gravado e o erro que a parou), `migracao.conferencia`,
  `migracao.exportar_conferencia` e `migracao.exportar_pendencias`;
- por pessoa, na mesma transação do lote: `migracao.pessoa.criar`, `migracao.pessoa.atualizar` e
  `migracao.pessoa.vincular` (importação, código, campos e o hash do conteúdo).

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
- RECEBIDA e PREVIA paradas há **7 dias** (da prévia, ou do envio sem prévia) expiram: viram DESCARTADA, com o arquivo e a
  prévia apagados. A conferência do sinal e do prazo roda ao abrir o histórico ou a importação e nas ações.
- `GET /importacoes` devolve as 100 mais recentes; `GET /importacoes/:id` traz a prévia nominal em PREVIA, APLICANDO e
  APLICADA (cada leitura vai para a trilha); com `?acompanhar=1`, vem sem a prévia e sem trilha.

## Limites e pendências

- A prévia nominal fica guardada depois de aplicada (cada leitura vai para a trilha); o prazo de guarda é decisão do
  encarregado de dados.
- CPF ou CNS inválido ou repetido no legado: hoje a linha é recusada, com o motivo e a linha. A outra opção (importar
  sem o documento e listar como pendência) está em aberto no inventário.
- Valores do legado: faltam as tabelas de-para ajustáveis na tela (sexo 1/2, situações próprias do legado, raça/cor
  em outro código) e a regra do que o cadastro inativo impede.
- Volume: a passada guarda na memória só as chaves da duplicidade (algumas centenas de bytes por linha). Não houve
  teste de carga; para mais de cerca de 200 mil linhas no container de 1 GiB, convém a instância `standard-1` ou um
  comando de linha.
- Agendas, agendamentos, atendimentos e encaminhamentos estão registrados (`ENTIDADES_MIGRACAO`) sem implementação
  (422 `ENTIDADE_INDISPONIVEL`); o molde é `ImplementacaoDaEntidade` em `entidades.ts` (classificar a linha, resolver
  o lote, contar, gravar e conferir). Profissionais e unidades do legado, de que agendas e agendamentos precisam, não
  viram entidades: a unidade é achada pelo código do legado (`units.legacy_code`) ou pelo CNES, e a solicitante que
  falta entra como unidade externa; o profissional, pelo CPF do usuário, com o código do legado em `legacy_links`. O
  desenho das duas importações (de-para, passado sem trava, futuro pela trava do dia, conferência de totais) está em
  [`AGENDA.md`](AGENDA.md) (Importação do legado).
- Ao publicar, a `0033_migracao_legado` entra em `packages/database/prisma/migracoes-publicadas.json` no mesmo commit
  (junto com a `0032_pessoa_cadastro` e a `0034_sessoes_encerradas`, da correção das entregas 0 e 1).
