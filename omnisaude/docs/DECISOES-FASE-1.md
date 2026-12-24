# Decisões da Fase 1

Registro das decisões tomadas com o usuário (rodadas de perguntas) e das decisões de baixo impacto tomadas na execução,
para não repetir a pergunta em outra sessão. Escopo e plano em [`FASE-1.md`](FASE-1.md); o que ficou congelado, em
[`BACKLOG-FASE-2.md`](BACKLOG-FASE-2.md).

## Rodada 1 (07/12/2026, depois do inventário)

| Assunto | Decisão | Efeito |
|---|---|---|
| Plano | Aprovado como está | Começa pela entrega 0 (base para uso real) e pela 1 (Pessoa) e segue a ordem: Agenda, Atendimento e encaminhamentos, relatórios fixos, construtor dinâmico, IA. Cada entrega é publicada com o resumo do que já pode ser usado |
| Dados do legado | A fonte ainda vai ser consultada | O importador nasce com um formato padrão (CSV ou planilha, com modelo por entidade); a leitura se adapta quando soubermos o que o legado entrega (cópia do banco, exportações ou relatórios) |
| Ambiente | Instituição própria da UNIRG na publicação atual (mm.api.br) | Separada da demonstração e sem simulador; cada entrega fica disponível no mesmo dia. Dados reais só entram depois de definido o encarregado de dados (LGPD) |
| IA de relatórios | Claude (Anthropic), enviando só o esquema dos relatórios e o texto do pedido, com CPF e CNS mascarados; nunca registros de pacientes | A IA de relatórios ganha interruptor e chave próprios; OCR, ditado e assistente do WhatsApp seguem desligados para a UNIRG |

## Rodada 2 (07/12/2026, criação da instituição UNIRG)

| Assunto | Decisão | Efeito |
|---|---|---|
| Primeiro gestor da UNIRG | O próprio usuário, com o CPF já usado na demonstração | O gestor nasce com o nome do cadastro da demonstração ("Administrador Geral") e uma senha provisória, trocada no primeiro acesso |
| CNES do Ambulatório de Saúde Comunitária UNIRG | Buscar o CNES oficial no DATASUS. Como a base aberta do CNES recusa as conexões do ambiente de desenvolvimento, a unidade nasce sem CNES e recebe número, tipo e endereço oficiais pela importação do CNES da Administração, que roda no servidor publicado | Até a importação, a produção em BPA da unidade fica bloqueada |

## Decisões de execução (baixo impacto, reversíveis)

- Os documentos da fase ficam em `omnisaude/docs/` (`FASE-1.md`, `DECISOES-FASE-1.md`, `BACKLOG-FASE-2.md`), ao lado do
  cronograma e do STATUS.
- A UNIRG vê no menu só os módulos da Fase 1 (Pessoas, Agenda, Recepção, Atendimento, Encaminhamentos, Relatórios e a
  Administração); os demais módulos ficam fora do menu dela, sem mudar a demonstração.
- O BI conversacional (`/bi`), que hoje aceita SQL, fica fora do menu da UNIRG até a entrega 6, que o troca pela
  especificação validada.
- Cada entrega passa por uma revisão adversarial focada e uma rodada de correções (e não pelas várias rodadas da
  semana 27), para ganhar tempo sem abrir mão da verificação.

### Entrega 0 (base para uso real, 08/12/2026)

- Sem CNES na criação, a unidade recebe a sentinela `CNES_PENDENTE` (0000000), porque `units.cnes` é obrigatório e
  único; ela não passa em `isValidCnes` (7 dígitos, não todos iguais, a mesma regra da montagem FHIR da regulação) e é
  trocada em Administração > Unidades.
- Repetir a criação com a mesma sigla e o mesmo CNPJ completa a criação interrompida; antes de qualquer acesso e com o
  mesmo CPF de gestor, refaz a senha provisória; depois do primeiro acesso, 409. As conferências de sigla e CNPJ valem
  só na criação (plataforma e linha de comando), não na carga da demonstração, para não arriscar a partida.
- O provisionamento só passa a ATIVO a instituição que estava PROVISIONANDO (antes, repetir, ou a carga da
  demonstração na partida, reativava a instituição suspensa).
- O corpo novo da API é em português (`unidade`, `gestor`, `modulos`), como as chaves das preferências; as opções novas
  da linha de comando seguem o inglês das existentes (`--unit-*`, `--manager-*`, `--modules`). O CBO padrão do
  primeiro gestor é 131205. O gerador da senha provisória foi para `packages/database` (a linha de comando precisa
  dele), e a Administração o reexporta: uma regra só.
- Auditoria da plataforma com o IP na criação e no PATCH, com o CPF do gestor mascarado; o registro completo vai para a
  trilha encadeada da instituição.
- Módulos: um por item do menu, com os grupos óbvios (vigilância com 3 itens, endemias e APS com 2, administração com a
  auditoria, pessoas com `/pessoas` e `/pacientes`); POPs virou módulo, e o botão do cabeçalho segue o mesmo indicador;
  Início, Validar documento e Minha conta ficam sempre. A API expõe `me.modulos` (a lista resolvida), não as
  preferências; na web o campo é opcional, e a cópia guardada de uma versão anterior conta como "todos".
- A guarda genérica de módulo (`core/modulo.guard.ts`) só foi aplicada ao BI conversacional (aceita SQL) e roda depois
  da guarda global: a falta de permissão continua dando `PROIBIDO`, e o módulo desligado dá `MODULO_DESLIGADO`.
- Nenhuma migração do mestre: `modulos` e `simulador` são chaves de `tenants.settings` (JSONB). A demonstração que já
  existe ganha `simulador: true` pela carga na partida, só se não tiver a chave.
- Simulador ligado exclui os padrões reais do container (URLs e credenciais), mantendo o solicitante da RNDS, o CNES
  regulador e o segredo e o token de verificação do WhatsApp: a demonstração nunca manda dado fictício a um serviço
  real quando o container tiver a configuração da UNIRG. A consulta da NF-e passou a usar a configuração por
  instituição, e o webhook do WhatsApp sem configuração responde 404, em vez de processar eventos sem conferir a
  assinatura.

### Entrega 1, Pessoa (08/12/2026)

- Rotas novas em português, como os módulos recentes (`/patients/lista`, `/:id/obito`, `/:id/obito/desfazer`,
  `/:id/situacao`); `GET /patients?q=` continua com a lista simples de até 20, para os clientes que já a usam. A lista
  paginada exige o mesmo critério do item Pessoas do menu (`paciente.cadastrar`, `paciente.unificar` ou
  `prontuario.ler`), e não só `paciente.ler`, para que não se percorra a população inteira.
- As chaves de busca do nome social e da mãe são calculadas por gatilho no banco, e valem para qualquer gravação (tela,
  app do ACS, carga da demonstração e migração); o acento sai por substituição de texto, para dar o mesmo resultado em
  UTF8 e no cluster de testes (SQL_ASCII). *Mudou na entrega 7 (abaixo): a `0043_chave_do_nome` tira o acento pela
  decomposição Unicode, com a regra de `personNameKey`, e exige o banco em UTF8.*
- Nacionalidade: o código de 3 dígitos da coluna que já existia (010 = brasileira), com "Brasileira" ou "Estrangeira"
  na tela. A etnia (4 dígitos) só é guardada com raça/cor 05, como no BPA e no e-SUS. NIS conferido só pelo tamanho.
  Telefone com DDD que existe, 10 ou 11 dígitos e o celular começando com 9; o 55 e o 0 saem antes de gravar.
- Na edição, a validação nova só confere os campos enviados; o valor que não cabe na coluna para com 400 no serviço (o
  caminho do app do ACS).
- Na busca, letras com números são código do sistema anterior (nome não tem número).
- Óbito: os efeitos valem a partir do início do dia do óbito, no fuso da instituição; a resposta da ouvidoria e a
  conversa do assistente não são suspensas (a manifestação pode ter sido aberta pela família). O cadastro inativo não
  bloqueia nada até virem as regras do legado. Registrar e desfazer o óbito e mudar a situação usam
  `paciente.cadastrar`, sem permissão nova.
- "Nova pessoa" é uma página (`/pessoas/nova`), não um diálogo: o formulário é longo e o celular está no escopo.
- Os diálogos (`ui/dialog.tsx`) passaram a devolver o foco a quem os abriu, em todo o sistema.

### Entrega 1, migração do legado (08/12/2026)

- Formato padrão CSV ou XLSX, reconhecido pelo conteúdo; a leitura passa pela interface `TabelaLida`, para que outra
  fonte seja só um leitor novo. Nenhuma dependência nova (`fflate` e `fast-xml-parser` já estavam na API).
- O arquivo fica no banco (gzip, em fatias, como o envio da vigilância) da recepção até a aplicação: o mapeamento é
  ajustado sem reenviar, e a aplicação interrompida continua do próprio arquivo. Ele é apagado ao aplicar, descartar ou
  expirar (7 dias).
- A linha só é recusada quando a pessoa entraria errada (identidade, documento, nascimento, sexo, óbito ou conflito de
  documento); o campo secundário inválido (telefone, CEP, NIS, e-mail, UF, códigos) entra vazio, com aviso, para não
  perder a pessoa inteira por um telefone.
- No arquivo, a primeira linha de uma pessoa vale. CPF ou CNS repetidos só são a mesma pessoa com o mesmo nome ou o
  mesmo nascimento; senão, a linha é recusada (o CNS da mãe no bebê). Nome, nascimento e mãe são a chave
  determinística; sem a mãe, é só possível duplicidade.
- O cadastro que já existia no OmniSaúde é vinculado (sem criar outro) e só recebe os campos vazios, o código e o óbito;
  a situação, a raça/cor (fora a 99) e a nacionalidade dele ficam. O registro alterado no legado atualiza só os campos
  que mudaram lá desde a última importação (comparando com os valores guardados no vínculo); a coluna nova vazia não
  conta como alteração.
- O óbito vindo do legado é gravado com a fonte `OUTRA` e a observação de onde veio. Num cadastro existente, tem os
  efeitos do registro na ficha, repetidos no importador para não mexer no `PatientsService`.
- Aplicação em lotes de 250 linhas, cada um numa transação com o cursor e o resultado acumulado: retomável e
  idempotente pelos vínculos. Uma APLICANDO por entidade e sistema (índice único parcial) e um trabalho em segundo plano
  por instituição. O INSERT dos cadastros é SQL com um parâmetro JSON por lote (o Prisma 7 retém os argumentos das
  últimas chamadas), e a trilha tem uma entrada por pessoa, além das da importação.
- O mapeamento é guardado por cabeçalho normalizado, no banco da instituição; o "nenhuma coluna" guardado só vale se o
  cabeçalho já estava no arquivo em que foi guardado.
- Conferência: o destino conta as pessoas pelos vínculos da importação, seguindo a unificação, e não o total da base
  (que vai à parte, em `pessoasNaBase`); cada categoria é explicada por recusados, duplicados, unificados e mudança de
  categoria; a data de referência da idade é a do começo da aplicação, a mesma ao refazer.
- Permissão `migracao.importar` só para o GESTOR; a tela é uma aba da Administração (como "Importar do CNES"), e o item
  Administração do menu passou a aceitar a permissão.

### Integração das entregas 0 e 1 (08/12/2026)

- CNES pendente: a importação do CNES casa as unidades pelo número, então a unidade criada com o 0000000 não recebe o
  número oficial por ela (a importação criaria outra unidade). Até isso mudar (a decidir), o número oficial entra à mão
  em Administração > Unidades antes da importação, que então completa os dados do estabelecimento. A geração do BPA,
  do e-SUS e da RNDS não barra o CNES pendente: para a UNIRG, o Faturamento e o e-SUS ficam fora do menu
  (`MODULOS_FASE_1`), mas a API ainda os atende a quem tem a permissão. *Mudou na rodada de correção (abaixo): a
  importação completa a unidade pendente, e o BPA, o e-SUS e a RNDS recusam o CNES pendente.*
- A busca global mostra pessoas a quem tem `paciente.ler`, mesmo com o módulo Pessoas desligado (a busca de pessoa
  serve à recepção, à agenda e às outras telas); o "Ver todas" só aparece com o item Pessoas no menu.

### Lacunas da integração, decididas na rodada de correção (08/12/2026)

- CNES pendente: a importação do CNES passa a completar a unidade pendente. Na prévia, quem importa escolhe qual
  estabelecimento do CNES é a unidade sem número (com sugestões pelo nome); essa linha atualiza a unidade que já existe
  (o gestor e tudo que aponta para ela continuam), em vez de criar outra. Sem escolha, a importação segue como antes.
  Digitar o número em Administração > Unidades continua valendo.
- O BPA, o e-SUS e a RNDS recusam a unidade com CNES pendente, com a mensagem de onde informar o número: cumpre a
  rodada 2 ("até lá, a produção em BPA fica bloqueada").
- Ditado clínico: chave própria `ditadoEnabled` nas preferências, desligada nas instituições novas e ligada na
  demonstração. Sem ela o botão some e a estruturação do ditado recusa, porque o reconhecimento de voz do navegador
  envia o áudio a terceiros (no Chrome, ao Google). Não depende de `aiEnabled`: ligar a IA de relatórios na entrega 6
  não liga o ditado.
- Recuperação de acesso: a plataforma pode gerar uma nova senha provisória para um gestor da instituição (troca
  obrigatória no acesso seguinte), com registro na trilha da plataforma e na da instituição. Sem isso, a instituição
  que perde a senha do único gestor fica sem administração.
- Ambiente de testes: o Postgres de testes foi recriado em UTF8, como o de produção; as 7 falhas por SQL_ASCII da
  integração eram do ambiente.

Decisões de execução da correção (detalhes em [`ARQUITETURA.md`](ARQUITETURA.md)):
- CNES pendente na RNDS: o documento da unidade pendente não é recusado na criação nem descartado; espera na fila de
  envio, em ERRO com o motivo, e é tentado de novo a cada hora sem gastar tentativa, saindo quando o número chega. No
  e-SUS, além de gerar e enviar, também o reprocessamento e o zip do lote recusam; na RNDS, também o teste da conexão.
- Importação do CNES: a sugestão compara palavras de 3+ letras sem as partículas (DAS, DOS, NAS, NOS, COM e PARA),
  só entre os estabelecimentos ativos que não são de outra unidade, e não vem marcada para virar unidade nova; a
  unidade pendente sai da lista "não constam no CNES" (tem o aviso próprio).
- Sessões encerradas na recuperação do gestor: coluna nova `users.sessions_valid_from` (migração 0034, só a coluna
  nula), conferida a cada requisição; o token emitido no mesmo segundo da recuperação continua valendo (o `iat` é em
  segundos). A migração da segunda frente, prevista como 0034, passa a 0035 na integração (regra da rodada 3).

## Rodada 3 (08/12/2026): acelerar

| Pergunta | Resposta | Efeito |
| --- | --- | --- |
| Retomada quando o limite de uso acaba | Sim, retomar sozinho | Tarefa agendada de hora em hora (minuto 24) nesta conversa: retoma o trabalho parado pelo limite e segue o plano. Sai no fim da fase ou a pedido. |
| Segunda frente em paralelo | Amplio o limite; abra a 2ª frente | O motor de relatórios (base dos relatórios fixos, do construtor e da IA) começa já, em paralelo com as entregas 0 e 1 e a 2. |
| Material do legado | Mando tudo agora | Prints de todas as telas e PDFs dos relatórios AG02 a AG09 de uma vez; cada entrega já sai com os campos do legado. |

Decisões de execução:
- A segunda frente trabalha numa cópia separada do código (worktree em `.wt/relatorios`, fora do controle de versão),
  a partir do backup das entregas 0 e 1, e entra no código principal depois que elas forem publicadas. A migração dela
  é a 0034 (renumerada na integração, se outra entrega publicar antes).
- Etapas mais enxutas em cada entrega: a integração (tipos, formatação, suítes completas) vai junto com a verificação,
  e a reprodução dos achados graves vai junto com a correção (sem juiz separado): cerca de uma hora a menos por entrega.
- O material do legado fica fora do repositório, que é público.

### Relatórios do legado (08/12/2026)

- O usuário mandou os PDFs dos sete AG, com dados de 2026. A estrutura (filtros, grupos, colunas e totais) foi tirada
  para fora do repositório, sem dados de pessoas; os PDFs não entram no repositório nem vão aos agentes.
- AG08 (Reagendamento de Pacientes): o legado não tem dados em nenhum período. O usuário liberou desenhá-lo ("pode usar
  a criatividade para fazer o relatório, podemos organizar depois com o sistema em produção, de acordo com a
  preferência do usuário"): filtros de período, unidade, profissional e especialidade; colunas data do reagendamento,
  paciente, data e hora anteriores, nova data e hora, motivo, canal e usuário; totais por profissional e geral. A
  entrega 2 passa a guardar motivo, canal e autor da remarcação.
- O motor de relatórios (segunda frente) tem de expressar os sete AG (até 4 níveis de grupo, totais com os rótulos
  do legado, contagens condicionais, restante de cotas, quebra de página por grupo); os AG entram na entrega 4.
- Para perguntar na entrega 4: o AG02 e o AG03 de 01/01 a 08/12 trouxeram só o dia 08/12 (e o AG03, só uma parte
  dele), o que sugere uma regra implícita (só os ainda não atendidos?); e, no AG07, "Não Executados" é zero em tudo
  no legado (ninguém registra a falta): repetir o zero ou mostrar as faltas reais.

### Publicação das entregas 0 e 1 (08/12/2026)

- Quatro achados menores da verificação, baratos e no caminho do uso imediato, foram corrigidos antes de publicar: o
  fuso horário é conferido (`fusoHorarioValido`, em shared) no corpo da criação e no provisionamento, o que cobre a
  linha de comando; a busca por telefone usa a mesma regra do cadastro (`normalizarTelefone`: sai o +55 e o 0 da
  discagem); os valores guardados no vínculo do legado juntam os de antes com os da linha (a coluna que não veio
  guarda o valor anterior); e o corte de texto da migração não parte um emoji (`cortarTexto`).
- A chave do nome com letras fora do português e do espanhol (ś, š, ć) não mudou a 0032 na véspera da publicação: o
  ganho é pequeno para os nomes da região e um erro numa migração travada custa uma migração de correção. Se aparecer
  caso real, vai numa migração nova. *Mudou na entrega 7 (abaixo): a migração nova `0043_chave_do_nome` passou a tirar
  esses acentos, com a regra de `personNameKey`.*
- Os demais menores ficaram em `PENDENCIAS.md` (Publicação, riscos conhecidos e pendências nossas). O prazo de guarda
  dos exemplos e da prévia das importações depende do encarregado de dados. *Mudou na entrega 7 (abaixo): os exemplos
  escondem o CPF e o CNS e são apagados com o arquivo; o prazo do que fica depois da importação continua com o
  encarregado de dados.*

### Entrega 2, Agenda (09/12/2026)

- O desenho, com as decisões uma a uma, está em [`AGENDA.md`](AGENDA.md) (seção 14); aqui fica o essencial. Rotas
  novas em `/api/agenda`, em português; `/api/scheduling` e os componentes `scheduling` saíram, e todo caminho que muda
  um agendamento passa pelo módulo da agenda, com o evento do histórico na mesma transação: a recepção, a regulação, o
  assistente do WhatsApp e o aplicativo pelo `AgendamentosService`; o óbito e a importação pela trava e pelo registro
  dos eventos dele (`VagasService`, `agenda/eventos.ts`).
- Uma migração só, a `0036_agenda` (SQL à mão), que converte o que existe sem perda. Publicada sozinha; a da segunda
  frente entra depois dela, como `0037` (ver "Publicação da entrega 2").
- Linha do dia gravada (`schedule_days`): é o retrato do AG04 (o passado não muda com grade, feriado ou bloqueio) e a
  trava da marcação (`FOR UPDATE`), com o índice único parcial da posição como última defesa; sem `SERIALIZABLE` nem
  trava consultiva. Uma ordem só de travas em todo caminho (agenda, pessoa, agendamentos, dias, lista de espera).
- Grade com versões: mudar a grade é criar versão de hoje em diante, e os agendados afetados nunca mudam sozinhos (vão
  para a lista de afetados, com o remanejamento e o cancelamento em lote e o aviso pronto para a recepção mandar).
- O modo é do turno (hora marcada ou fichas, os dois na mesma agenda); a ficha é uma posição de 1 minuto a partir do
  início do turno, como no AG05 do legado, e a pessoa lê o começo do turno e a ficha ("07:00, ficha 5").
- Feriados nacionais calculados (sempre fecham); pontos facultativos nacionais só sugeridos; os estaduais, os
  municipais e os da instituição são cadastrados.
- Unidade externa (só solicitante) na tabela de unidades, com CNES provisório `X` + 6 dígitos, fora das listas de
  unidades em operação.
- Permissão nova `agenda.encaixar` (recepção e gestor); o gestor não marca, mas remaneja e cancela os afetados em
  lote; a enfermagem continua sem a agenda (os dois pontos estão nas perguntas).
- Comprovante impresso no navegador ou em PDF feito no servidor (`pdf-lib`, sem dependência nova), sem CPF nem
  telefone; o aviso do lote vai sem o profissional, a especialidade e o tipo de vaga (o telefone de recado pode ser de
  outra pessoa).
- Sem baixa automática de faltas (o legado não lança a falta, e os totais da conferência mudariam); os agendados sem
  baixa aparecem à parte no absenteísmo.
- Importação: o passado entra sem trava nem conferência (o que aconteceu, aconteceu); o futuro, pela trava e sem
  recusa (o que cai fora da grade entra e vira pendência); a entidade `COTAS_DIA`, opcional, faz o AG04 do passado
  bater com o do legado. Ordem: pessoas, agendas, cotas do dia, agendamentos.
- Correção (depois da verificação do desenho, das telas, dos dados e do legado): o acolhimento da recepção de quem tem
  agendamento hoje passou a ser a chegada dele (antes abria outro atendimento, e a baixa lançava a falta de quem foi
  atendido). Liga sozinho só o agendamento único do dia que combina com o tipo (o odontológico com a agenda de saúde
  bucal); com mais de um, com outro tipo ou na urgência, a recepção escolhe o agendamento ou acolhe sem ele. A
  urgência ficou como pergunta.
- A agenda e a grade são relidas depois da trava dos dias (a leitura de antes só acha os dias a travar): a versão
  nova, o encerramento ou o bloqueio gravado no meio passava despercebido pela marcação e pelo encaixe.
- Desmarcar pela regulação e cancelar valem de hoje em diante (o dia que passou é falta), e o horário que já passou
  não se oferece à lista de espera.
- Reimportação: o que o OmniSaúde gravou depois da última importação vale (aviso `MUDOU_NO_OMNISAUDE`), e a situação
  que faria o agendamento voltar a um horário sem vaga não se aplica (aviso `VOLTA_SEM_VAGA`); as duas são o mais
  conservador, e a segunda ficou como pergunta.
- A remarcação importada grava o `REMARCADO` na origem, com a data e o motivo do cancelamento do legado (guardados em
  `legacy_data`), para o AG08 mostrar também as remarcações feitas lá.
- Os instantes do histórico (`inicio`, `de`, `novoInicio`) ficam em UTC no formato da API, também os que a `0036`
  reconstrói (ela ainda não foi publicada, então mudou): o AG08 lê um formato só. A falta do encaixe num turno de
  fichas, como a da ficha, só depois do fim do turno.
- Os menores que ficaram estão em `PENDENCIAS.md` (entrega 2): a vaga oferecida na lista de espera, a chegada pela
  agenda com atendimento já aberto e o tipo do atendimento (entrega 3), o motivo do cancelamento na reimportação e a
  tabela de ocupações.

### Publicação da entrega 2 (09/12/2026)

- A agenda foi publicada sozinha, sem esperar o motor de relatórios: assim a recepção pode usá-la antes, e a migração
  dos relatórios, que seria a `0035`, entra como `0037`, depois da `0036`. Com a `0035` publicada depois, a ordem de
  aplicação mudaria de um banco para outro (depois da `0036` nos que já existem, antes nos novos), e as visões dos
  relatórios travariam a troca de tipo das colunas que a `0036` tira. O número `0035` fica sem uso; o teste de
  `migracoes-publicadas.json` recusa migração nova com nome menor que a última publicada.
- O A6 das telas (qual vaga foi oferecida na lista de espera) e os outros menores ficaram em `PENDENCIAS.md`; as
  perguntas da agenda (seção 15 de `AGENDA.md`) seguem para a UNIRG com os prints do legado.

### Motor de relatórios (segunda frente)

Decisões das etapas da segunda frente (contrato, API, tela, verificação e correção, 08 e 09/12/2026). A lista completa,
com os detalhes, está em [`RELATORIOS.md`](RELATORIOS.md) (Decisões).

- Contrato: o relatório é uma especificação JSON versionada (`v: 1`), sem SQL, sobre um catálogo fechado de 6 fontes
  (pessoas, agendamentos, vagas, atendimentos, encaminhamentos e a conferência, que existe para o AG09). O SQL de cada
  campo fica só na API. O campo que o sistema ainda não grava fica no contrato como pendente, fora do catálogo do
  usuário, para os AG e os modelos não mudarem de forma quando o dado chegar.
- Escopo e permissões pela tela equivalente: a unidade da sessão (a rede só com `relatorios.rede`); o campo pessoal pede
  `paciente.ler` e o clínico `prontuario.ler`; nenhum texto clínico livre entra em fonte nenhuma. Cinco permissões
  novas: a recepção lê e baixa os relatórios prontos e os modelos compartilhados; a gestão também monta, compartilha e vê
  a rede. Baixar pede também a leitura equivalente, então a recepção não exporta relatório avulso.
- Auditoria: toda execução (inclusive a troca de página) e toda exportação, também as que falham, vão para
  `report_runs` e para a trilha; a trilha não leva os valores dos filtros pessoais e clínicos. O prazo de guarda da
  especificação em `report_runs` fica para a UNIRG decidir.
- Totais sempre de todas as linhas, mesmo com a tela cortada em 10.000; o arquivo nunca é cortado: acima do teto do
  formato (PDF 30.000, XLSX 100.000 e CSV 200.000 linhas), a exportação é recusada com a mensagem. Exportação síncrona,
  em lotes de 1.000; em segundo plano só se os tetos não bastarem.
- XLSX com o fflate e PDF com o pdf-lib, sem dependência nova; CSV com BOM, ponto e vírgula e proteção contra fórmula.
- Os AG são definições em código (especificação, formulário e layout), registradas na entrega 4 depois da conferência
  com os PDFs do legado. Esta frente provou o contrato com rascunhos dos sete; os relatórios de teste ficam só nos
  testes, e o registro de produção continua vazio.
- API: execução na réplica, no papel `omni_bi`, em views `bi.rel_*` com grant explícito (o BI conversacional não as
  alcança), com o guarda de SQL como segunda barreira; no máximo 2 relatórios por instituição ao mesmo tempo, 15 s na
  tela e 60 s na exportação. A migração `0035_relatorios` só cria (2 tabelas, 7 views e os 4 índices que o `EXPLAIN`
  justificou), sem mudar as tabelas que existem.
- Tela: duas abas, "Relatórios" e "Relatórios Personalizados", cada uma com busca; o construtor fica na segunda ("Novo
  relatório") e o histórico, num painel. A prévia só roda pelo botão (cada execução vai para a auditoria); os atalhos de
  período ficam relativos no modelo salvo; a ordem das listas muda por botões de subir e descer, sem arrastar.
- O zod fica no pacote compartilhado (a tela valida com o mesmo esquema da API); o peso dele na web se resolve na
  integração.

Decisões da correção (09/12/2026, achados da verificação; os 4 graves e os 12 menores foram corrigidos):

- Um retrato só do banco por execução (`REPEATABLE READ READ ONLY`): a contagem, os grupos, os totais e as linhas veem os
  mesmos dados, mesmo com a agenda gravando no meio.
- A página da tela vai até 50 (as 10.000 linhas da tela em páginas de 200) e a do histórico até 10.000, recusadas no
  pedido, sem leitura. Se a execução não fica registrada, a resposta é o erro genérico: o que a consulta apurou não sai
  sem registro.
- PDF: o cabeçalho de cada página tem altura limitada (os filtros em até duas linhas; a lista inteira sai uma vez, na
  primeira página) e o corte com reticências mede só o que pode caber (antes, um texto longo parava a API). XLSX: a
  célula vai até 32.767 caracteres, o teto do Excel.
- O guarda de SQL ganhou um limite de nós por chamada: os relatórios usam 20.000 (a maior especificação válida mede
  5.685), e o BI continua com 5.000.
- O nome padrão de um total diz as condições e numera o repetido ("Quantidade (Situação é Faltou)", "Quantidade (2)").
  Sem critério de ordem, as linhas saem pela data do período, como a tela promete; a ordem pelo campo de um grupo por
  mês ou ano continua valendo dentro do grupo.
- O teto do tamanho do motivo do cancelamento fica com a entrega 2, que mexe na agenda: os arquivos dos relatórios já
  cortam o texto longo ([`PENDENCIAS.md`](PENDENCIAS.md)).

### Integração dos relatórios com a agenda (09/12/2026)

Feita em 09/12/2026, sobre a agenda publicada, e corrigida em 10/12/2026, depois da verificação. A lista numerada
(decisões 33 a 41 da integração e 42 a 49 da correção) está em [`RELATORIOS.md`](RELATORIOS.md) (Decisões).

- A migração dos relatórios é a `0037_relatorios`, depois da `0036_agenda`; o `0035` fica sem uso (decisão acima, na
  publicação da entrega 2). Ela só acrescenta (2 tabelas, 8 views e 3 índices em tabelas que existem), sem mudar dado
  nem coluna da agenda, e entra em `migracoes-publicadas.json` só na publicação.
- As views foram refeitas sobre o modelo da `0036`. A fonte `vagas` lê a linha do dia da agenda (cotas, utilizadas,
  encaixes à parte, restante e reservas por solicitante), e a remarcação ganhou fonte própria (`remarcacoes`, uma linha
  por evento do histórico); os campos do turno, da cota por tipo e da remarcação saíram de `vagas` e `agendamentos`.
- Códigos como a agenda: a unidade pelo código do sistema anterior ou pelo CNES, o profissional pelo vínculo da
  importação, a agenda e o agendamento pelo sequencial. Só o código do atendimento espera a entrega 3.
- Escopo: agendamentos e remarcações são da unidade realizadora, como a lista da agenda; a unidade solicitante é filtro.
- "Não Compareceram" (AG09) tem duas leituras lado a lado, a falta lançada e o agendado sem atendimento; a entrega 4
  escolhe.
- O modelo salvo com campo que saiu do catálogo abre com aviso e com o nome antigo do campo, sem erro 500; executar e
  exportar ficam recusados até o dono ajustar.
- Índices medidos de novo com `EXPLAIN ANALYZE` (números em `RELATORIOS.md`): ficam os de
  `regulation_requests (appointment_id)`, `encounters (unit_id, started_at)` e `appointments (unit_id, starts_at)`; sai
  o de `encounters (appointment_id)`, que a `0036` já cobre com o índice único.
- O peso do zod na web, que ficara para a integração, já estava resolvido na cópia dos relatórios: eles saíram do barril
  do shared para o subcaminho `@omnisaude/shared/relatorios`, que só a rota `/relatorios` carrega.

Correção da integração (10/12/2026, achados da verificação):

- PDF: cada coluna tem pelo menos a largura do valor de formato fixo (data, data e hora, hora, número, máscaras) e do
  título inteiro em até duas linhas; o resto se divide pelos pesos. A data e a hora não saem mais cortadas nas colunas
  padrão (a fonte Remarcações cortava as duas, que são o dado central dela). O subtotal do grupo que passa de página
  sai depois do cabeçalho do grupo com "(continuação)".
- "Sem Agenda" (AG09) conta o atendimento sem agendamento de todo tipo, fora os cancelados, como a seção 13 do
  [`AGENDA.md`](AGENDA.md) e o legado; a conferência traz o tipo do atendimento, e a entrega 4, se quiser só alguns
  tipos, filtra na definição, sem migração nova.
- AG07: até a entrega 4 conferir com o PDF, a "Qtde Agendamentos" fica sem os cancelados e os remarcados, pela seção 13
  e pela conferência da migração.
- Remarcação importada entre unidades: cada unidade vê só a sua parte (o agendamento da outra unidade não aparece na
  linha; a nova data e hora sai do próprio evento), como o escopo da unidade realizadora.
- O tipo de vaga criado pela instituição sai pelo nome na tela, nos filtros e nos arquivos (a especificação continua
  gravando o código). A lista de unidades dos filtros segue a decisão da agenda: a unidade externa fica fora das
  unidades em operação e só aparece entre as solicitantes, marcada.
- Na tela, o campo que saiu do catálogo aparece sempre pelo nome antigo, e a lista "Corrija N itens" diz onde fica cada
  item. O link de Relatórios no menu não busca a tela antes do clique: o validador (zod) só baixa para quem a abre.

### Entrega 3, Atendimento e Encaminhamentos (12/12/2026)

O desenho, com as decisões uma a uma, está em [`ATENDIMENTO.md`](ATENDIMENTO.md) (seção 12); aqui fica o essencial.

Do usuário (rodadas 4 e 5, 09/12/2026; rodada 6, 10/12/2026):

- Gerar Atendimentos é a chegada em lote dos agendados do dia e o fechamento do dia (quem não chegou vira falta).
- Encaminhamento interno marca direto na agenda de outra especialidade da UNIRG; o externo imprime a guia de referência
  para a regulação do município (SISREG) e fica registrado para o acompanhamento. A regulação própria (REG-1 a REG-4)
  continua como está.
- O acadêmico registra, e o atendimento só conta como realizado depois que o preceptor confere e assina.
- A enfermagem encerra os próprios atendimentos e pede exames. A odontologia fica fora (backlog).
- Para a entrega 4: o "Não Compareceram" do AG09 é o agendado que não virou atendimento, sem depender de lançar a falta;
  os totais do AG05 e a "Qtde Agendamentos" do AG07 contam os cancelados, como o legado; o AG02 e o AG03 abrem com o
  filtro de situação nos pendentes.

Das etapas (desenho, revisão, API, telas, importação, verificação e correção):

- Papel novo `ACADEMICO`, recusado por padrão na API (`@PermiteAcademico` nas rotas que ele usa), só no atendimento
  que conduz; o preceptor é escolhido por atendimento entre os habilitados da unidade e da mesma profissão, e o
  registro validado passa a ser dele (autor, papel e CBO), com o acadêmico guardado à parte.
- O "realizado" é uma coluna mantida pelo banco (`realized_at`, por gatilhos), com uma regra só para todo caminho. As
  visões dos relatórios publicadas (`0037`) continuam contando o encerrado até a entrega 4 refazê-las: risco conhecido,
  com pergunta em [`PENDENCIAS.md`](PENDENCIAS.md) (pode ir para o ar antes?).
- A seção 11 do `ATENDIMENTO.md` (impacto nos relatórios) segue o legado e as respostas acima: o "Não Compareceram" é o
  agendado sem atendimento realizado (o "Não Atendido" mais o sem atendimento: 19 + 5 = 24 no PDF do legado), a
  Situação do AG09 é "Atendido", "Não Atendido" ou em branco, e o "Sem Agenda" é de todo tipo, fora os cancelados (o
  sem responsável num grupo "Sem profissional"). Isso substitui as duas leituras lado a lado da integração dos
  relatórios; o resto do desenho dos AG fica para a entrega 4 registrar.
- Uma migração só, a `0038_atendimento` (SQL à mão), que converte o que existe sem perda; a `0035` fica sem uso, e a
  `0038` entra em `migracoes-publicadas.json` só na publicação.
- A chegada com atendimento aberto liga o avulso de hoje do mesmo tipo e recusa o resto; o tipo vem da agenda. O
  fechamento do dia é ação de quem fecha (sem tarefa automática) e não encerra nada sozinho.
- Documentos sem certificado com o `renderDocument` de hoje (a guia com a opção `compacto`, para caber numa folha); a
  recepção vê e imprime só o comprovante, na linha de Gerar atendimentos e na aba Comprovantes da Recepção; o registro
  com data passada leva "Registrado depois" no rodapé.
- O CID principal do encerramento é do médico e da equipe multiprofissional: a recepção e a gestão que fecham o dia, a
  enfermagem e o acadêmico encerram sem ele (o diagnóstico do acadêmico notifica a vigilância na validação, em nome do
  preceptor).
- Os 13 destinos com protocolo entram como externos, com o CBO certo; a chave `regulacaoEnabled` tira a regulação
  própria da UNIRG (desligada na publicação).
- O motivo do encaminhamento vem do último SOAP ou evolução, nunca do atestado; o CID sugerido ao encaminhar é o do
  mesmo registro (sem ele, o CID principal da internação), e ao encerrar e no atestado, o CID principal já gravado ou o
  desse registro: nunca o de um SOAP substituído ou do acadêmico ainda não validado (reverificação).
- A internação se encerra pela alta do leito: quem só fecha o dia, a enfermagem e o acadêmico não a encerram nem marcam
  a evasão pelo atendimento (422 `INTERNACAO_ATIVA`), e o Fechar o dia não a mostra nem a conta. O médico e a equipe
  multiprofissional continuam encerrando por ali, como antes da entrega (o óbito aciona a vigilância por esse caminho;
  a alta do leito não): pergunta 13 do `ATENDIMENTO.md` e pendência em `PENDENCIAS.md` (reverificação).
- A alta do leito não reescreve o atendimento que o médico encerrou ou de que marcou a evasão: a situação, o desfecho,
  a hora, quem encerrou e o realizado ficam, e a alta só encerra a internação e as prescrições, libera o leito e manda
  o sumário. O atendimento ainda aberto ela encerra em nome de quem a deu, e a internação em outra unidade encerra o de
  origem em nome de quem internou (`ended_by`); as duas travam o atendimento e releem (segunda reverificação).
- A contrarreferência do especialista interno fica no backlog (pergunta em `PENDENCIAS.md`); o motivo da troca de
  preceptor, que ainda não fica gravado, é pendência.
- Na publicação (orquestrador): a entrega 3 vai para o ar antes de a entrega 4 refazer as visões dos relatórios (a UNIRG
  ainda não existe em produção, então a importação do histórico e o primeiro acadêmico vêm depois da `0039`); o rodapé
  do documento sem certificado mostra só os dígitos do meio do CPF de quem o emitiu (`***.982.247-**`, como a trilha da
  plataforma), pela minimização da LGPD: a guia e o comprovante vão para a mão da pessoa. O documento assinado com
  certificado continua com o CPF de quem assina.
- A alta, a transferência de leito, a internação e a classificação de risco travam na ordem da seção 5.8 do
  `ATENDIMENTO.md` (pessoa → atendimento → internação → leitos) e releem depois das travas: a alta e a transferência ao
  mesmo tempo não deixam o leito de destino ocupado sem ninguém, a segunda internação da mesma pessoa recebe 409 e a
  classificação não devolve a `TRIADO` a origem que a internação encerrou; a transação que vence esperando uma trava
  (P2028) responde 409 `OPERACAO_SIMULTANEA`, como o impasse (verificação da alta, quarta correção). Só a transação vencida
  esperando a trava (o P2028 com o tempo gasto) vira 409; o P2028 sem ele (pool esgotado, transação já encerrada)
  continua 500, para que defeito e falta de conexão não apareçam como "outra operação alterou os mesmos dados".
- Na publicação (orquestrador): a verificação da quarta correção confirmou as travas e achou quatro falhas de trava
  antigas em Leitos e na central de leitos (iguais às do código já publicado, num módulo hospitalar que a UNIRG não
  usa). Pelo escopo congelado da fase, ficaram em [`PENDENCIAS.md`](PENDENCIAS.md) sem correção agora, e a entrega 3 não
  espera por elas.

### Entrega 4, relatórios fixos: o modelo e o motor (13/12/2026)

As respostas do usuário estão acima (entrega 3: "Para a entrega 4"). A especificação final de cada AG está em
[`RELATORIOS.md`](RELATORIOS.md) ("Os AG do legado"), e a lista numerada (decisões 50 a 60), em "Decisões".

Do orquestrador (desenho dos AG):

- AG02 e AG03: a situação é uma lista de vários valores, que abre nos pendentes (Agendado e Confirmado sem chegada); o
  valor escolhido sai no cabeçalho.
- AG04: as "Utilizadas" ficam sem o cancelado, o remarcado e o encaixe (o encaixe não ocupa cota, e a descrição do campo
  diz isso); o "Restante" é cotas menos utilizadas e pode ser negativo; as "Unidades Solicitantes" vão na linha da
  agenda.
- AG05: conta todos, com o cancelado; o remarcado só na data nova; as linhas pela agenda e depois pela hora inicial.
- AG07: a "Qtde Agendamentos" conta o cancelado, e o remarcado só na data nova; "Não Executados" é a falta lançada;
  "Executados" é o atendimento realizado.
- AG08: a remarcação depois da falta entra.
- AG09: o detalhe lista só os agendados (sem o cancelado e o remarcado); o atendimento sem agendamento não é linha e
  conta só no "Total Sem Agenda" (de todo tipo, fora o cancelado); a "Situação" é "Atendido", "Não Atendido" ou vazia, e
  o "Código do Atendimento" fica vazio sem atendimento; o "Total Não Compareceram" é o agendado sem atendimento
  realizado; o rodapé, nesta ordem: "Total de Agendados", "Total Não Compareceram", "Total Sem Agenda"; o grupo do
  profissional no dia aparece quando havia agenda dele no dia (mesmo com os totais 0), agendado ou atendimento sem
  agenda; quebra de página por profissional e por data; as linhas pela hora.
- Regras gerais: o atendimento cancelado não conta em nada; a chegada desfeita devolve o agendamento; o remarcado conta
  só na data nova (sai a situação Remarcado).
- Aceite: os filtros e rótulos, grupos, colunas, totais, quebras de página e ordem do legado; AG02, AG03 e AG08 em
  paisagem e os outros em retrato; cabeçalho com a instituição, o título, o período, a data e a hora da emissão e
  "Página X de Y", e rodapé com o usuário; os números iguais na tela, no PDF, no XLSX e no CSV; a recepção vê o AG02 sem
  o CPF de quem marcou; desempenho no volume da UNIRG sem estourar a memória.

Da etapa do modelo e do motor (execução):

- As views passam ao atendimento da entrega 3 numa migração só de views, a `0039_relatorios_ag` (`CREATE OR REPLACE`, as
  colunas novas no fim, o GRANT de novo, nenhum dado mudado); ela entra em `migracoes-publicadas.json` só na
  publicação. Nenhum índice novo: medido com `EXPLAIN ANALYZE` num volume sintético da UNIRG (números em
  `RELATORIOS.md`).
- "Não compareceu" ficou com uma leitura só, a do usuário, sem trocar chave: `nao_compareceu_sem_atendimento` ("Não
  compareceu") é o agendado sem atendimento realizado, e `nao_compareceu` continua a falta lançada, com o rótulo "Falta
  lançada". Os modelos salvos continuam valendo e rodam sem ajuste, com a regra nova.
- O dia de agenda entra na conferência (registro `DIA_AGENDA`) só com vaga oferecida: o dia fechado aparece no AG09 só
  com agendado ou atendimento sem agenda. A situação Cancelado continua nas listas (sem linha), para o modelo salvo que
  a usa não quebrar. _Na correção da entrega 4, o dia de agenda passou a entrar só a pedido (o filtro do registro, que
  o AG09 tem): a especificação gravada antes da `0039` não muda de sentido._
- O motor ganhou o que os AG pediam, no padrão do que existe: os filtros do detalhe (a linha conta nos totais e não
  aparece), o texto do grupo sem valor ("Profissional: Sem profissional"), o padrão de lista com vários valores e a data
  da linha sem horário no período e no grupo.
- A etapa das definições escreve os sete AG pelo desenho de `RELATORIOS.md`; a tela ainda não usa o texto do grupo sem
  valor nem lê os filtros do detalhe no construtor (pendência da etapa da web, em `RELATORIOS.md`). _A etapa da tela
  passou a usar o texto do grupo sem valor e a avisar quando as linhas só estão escondidas; o construtor ainda não lê os
  filtros do detalhe (pendência em [`PENDENCIAS.md`](PENDENCIAS.md), entrega 4)._

### Entrega 4, Relatórios fixos (AG) (13/12/2026)

Os sete AG (AG02, AG03, AG04, AG05, AG07, AG08 e AG09) estão em `packages/shared/src/relatorios-ag.ts`, no registro dos
relatórios fixos (aba "Relatórios" de `/relatorios`, com busca). O desenho de cada um está em
[`RELATORIOS.md`](RELATORIOS.md) ("Os AG do legado"), e a lista numerada desta etapa (decisões 61 a 66), em "Decisões".

Do usuário (entrega 3, "Para a entrega 4"):

- AG02 e AG03: "Filtro de situação, padrão pendentes": abrem com Agendado e Confirmado (sem chegada), e a Situação troca
  para ver os que chegaram, os cancelados, as faltas e os remarcados.
- AG09: o "Não Compareceram" é o "Agendado que não virou atendimento".
- O AG05 e a "Qtde Agendamentos" do AG07 contam o cancelado ("Sim, como o legado"); as "Utilizadas" do AG04 e o AG09, não.
- AG08: o legado não tinha dado, e o desenho é desta fase ("pode usar a criatividade para fazer o relatório, podemos
  organizar depois com o sistema em produção, de acordo com a preferência do usuário").

Do orquestrador: o desenho dos AG da seção anterior (a situação de vários valores com a escolha no cabeçalho; as
Utilizadas sem cancelado, remarcado e encaixe, e o restante que pode ficar negativo; o remarcado só na data nova;
Executados é o atendimento realizado e Não Executados, a falta lançada; a remarcação depois da falta no AG08; no AG09, só
os agendados no detalhe, os três totais na ordem do legado e o grupo do dia de agenda), seguido nas definições sem
mudança.

Da etapa das definições (execução):

- Os rótulos do formulário são os dos filtros do PDF do legado ("Dt. Agendamento", "Dt. Digitação", "Período",
  "Período Solicitado"), com uma ajuda curta onde o rótulo não diz tudo. O AG08 usa "Período" (o filtro do PDF dele, que
  veio vazio), com a ajuda "Data em que o reagendamento foi feito.", e os filtros do desenho proposto: "Unidade
  Realizadora", "Profissional" e "Especialidade".
- AG02: as linhas de cada grupo pela data e pela hora (o período pode ter mais de um dia).
- Os sete na categoria "Agenda", sem permissão a mais: veem a recepção (a unidade da sessão; o AG02 sem o CPF de quem
  marcou) e a gestão (a rede). A descrição de cada um diz as regras de contagem, e a busca acha pelos nomes que a
  recepção usa ("pendentes", "faltosos", "cotas", "reagendamento", "conferência").
- O motor, o catálogo e as views não mudaram. Os cinco relatórios de teste no desenho dos AG saíram dos testes: os AG de
  verdade conferem os mesmos números na tela, no PDF, no XLSX e no CSV. _Na correção, mudaram: a linha do dia da agenda
  ganhou o dia de agenda (AG04) e o compilador, as linhas a pedido (a seção seguinte)._
- Desempenho no volume da UNIRG (uma unidade, um ano), pela API: a tela em até 0,2 s; o PDF mais pesado (o AG02 do ano
  com todas as situações, 204 páginas) em 2,2 s e o do AG09 (1.661 páginas) em 1,9 s; nada perto dos tetos de linhas.
  O PDF guarda o documento na memória (uns 20 KB por linha): no teto de 30.000 linhas seriam de 0,5 a 0,7 GB, a conferir
  no servidor de produção (pendência em `RELATORIOS.md`). _Na correção: com a linha de todo dia do horizonte, como a
  agenda grava, o AG04 de um ano de 36 agendas passava do teto da tela; com só os dias de agenda, fica abaixo dele._

### Correção da entrega 4 (13/12/2026)

Verificação em três frentes (dados, telas e paridade com o legado), com os cenários de cada uma em testes de
verificação, e correção no mesmo dia. A lista numerada (decisões 67 a 72) está em [`RELATORIOS.md`](RELATORIOS.md)
("Decisões"); o que ficou, em [`PENDENCIAS.md`](PENDENCIAS.md) (entrega 4).

Graves, os três corrigidos, cada um com teste regular que falha no código de antes e passa no de agora:

- **AG09 na tela sem grupos**: o grupo sem linha visível dentro de outro sem linha (o "Sem profissional", com só o dia
  de agenda ou o atendimento sem agenda) caía numa página e o de fora noutra, e a tela não mostrava nenhum dos dois (na
  semana da recepção, um profissional e um dia sumiam; a aba Totais do XLSX tinha um grupo a mais). A tela passa a pôr
  o grupo vazio na página do grupo de fora (`gruposDaPagina`), e o teste de cada AG confere que a aba Totais tem os
  grupos da tela.
- **AG04 com todo dia do horizonte**: a agenda grava a linha do dia para todo dia (capacidade 0 no fim de semana e fora
  do turno), e o AG04 listava esses dias com 0 cotas; um ano de 36 agendas dava 13.140 linhas, acima do teto da tela,
  contra cerca de 900 do legado. A `0039` refaz também `bi.rel_agenda_dias`, com `dia_de_agenda`, e o AG04 filtra por
  ele. Os totais não mudam.
- **A especificação gravada mudava de sentido com a `0039`**: o modelo salvo e o histórico da conferência passavam a
  contar o dia de agenda (linhas, total geral, grupo pelo registro). O dia de agenda passa a entrar só quando um filtro
  `igual` do registro o pede (`FonteSql.sobPedido`), como o AG09 faz; os números da especificação v1 voltam aos de
  antes.

Decisões de execução (baixo impacto, reversíveis):

- Dia de agenda (AG04) = o dia com turno na grade (`capacity > 0`, mesmo que tenha fechado depois: continua, com 0
  cotas e os agendados que ficaram) ou com agendado que ocupa vaga (o que ficou de uma grade antiga, para o restante
  negativo aparecer). Só o filtro da definição muda o AG04; a fonte Vagas continua com todas as linhas para o
  construtor.
- A linha a pedido entra só por `filtros` com `igual` (o filtro do detalhe e a condição do totalizador não pedem): o
  pedido fica explícito na especificação, e nenhuma gravada antes o tem.
- Nos AG, o rótulo de cada totalizador é o título do legado, que vira o título da coluna no XLSX e no CSV; a data do
  AG07 também ("Data Agendada"). A parte do texto ganhou o separador, que só sai entre dois valores (o telefone fixo sem
  o celular, sem a barra; o código sem o nome, sem o traço); o sufixo continua só com o valor (a unidade, como "30
  anos").
- Na aba Relatórios, o foco vai ao título do formulário ao abrir um AG e volta ao botão Abrir dele; repetir um AG pelo
  histórico abre com o período da execução e avisa que os outros filtros estão no padrão (o histórico guarda a
  especificação, não os valores do formulário: refazer o formulário inteiro ficou pendente).
- A tabela da conferência da importação do legado conta o "Agendamentos (AG07)" como o AG07 entregue (com os
  cancelados, sem os remarcados); antes, sem os cancelados, e a comparação com o legado acusaria diferença.
- Os documentos com a regra antiga foram acertados: a seção 13 e as perguntas da seção 15 de
  [`AGENDA.md`](AGENDA.md), a seção 11 e a pergunta 5 de [`ATENDIMENTO.md`](ATENDIMENTO.md), a conferência em
  [`MIGRACAO.md`](MIGRACAO.md) e as perguntas respondidas em [`PENDENCIAS.md`](PENDENCIAS.md).

Ficaram para depois (pendências da entrega 4): repetir um AG pelo histórico com todos os filtros; o nome da
especialidade com CBO fora das 27 sugestões (sai o código no lugar do nome); o "Sem profissional" na aba Totais do XLSX;
os filtros do detalhe no construtor; a memória do PDF grande no servidor de produção; e as perguntas que os AG não
precisaram responder (o código de quem não veio do legado, o escopo da unidade que pede o agendamento e a conferência do
AG08 com quem usa).

### Entrega 5, Construtor dinâmico (13/12/2026)

O construtor passa a cobrir o que as entregas 1 a 3 criaram. O contrato está em [`RELATORIOS.md`](RELATORIOS.md) (a
fonte `referencias`, os campos novos, a chave da regulação, as colunas no PDF e a migração `0040_construtor`), e a lista
numerada (decisões 73 a 85), em "Decisões".

Do orquestrador:

- Os encaminhamentos da entrega 3 entram numa fonte nova, "Encaminhamentos" (chave `referencias`, view
  `bi.rel_referencias`), com a permissão e o escopo da tela de Encaminhamentos. A fonte antiga mantém a chave
  `encaminhamentos`, passa a se chamar "Solicitações à regulação" e sai do catálogo com `settings.regulacaoEnabled =
  false`: o motor a trata como fonte sem permissão.
- Na fonte nova, nenhum texto clínico nem justificativa; o CID é clínico; a situação e a prioridade com os rótulos e a
  ordem da tela.
- Atendimentos ganham o acadêmico, o preceptor que validou e quando, a revisão do preceptor, o lançado em com o
  "lançado com data passada", quem encerrou, o realizado em e a quantidade de procedimentos.
- Migração `0040_construtor` à mão: só views (as colunas novas no fim), o GRANT ao `omni_bi` e os `COMMENT ON VIEW`;
  tabela, dado ou índice só se o `EXPLAIN ANALYZE` pedisse (não pediu). Fora de `migracoes-publicadas.json` até a
  publicação.
- A view do BI `bi.agendamentos` não ganha coluna: o SQL vindo do navegador sai na entrega 6, e as colunas novas da
  agenda já estão em `bi.rel_agendamentos` ([`AGENDA.md`](AGENDA.md), 3.9).
- O teste de navegador do foco continua pendente. *Mudou na entrega 7 (abaixo): a suíte no navegador mede o foco dos
  relatórios (e o do Gerar atendimentos e da Validação) no Chromium, em 1366×860 e 768×1024.*
- A demonstração ganha destinos e encaminhamentos sintéticos em todas as situações (abaixo, a etapa da demonstração).
- Outras ideias de fonte vão para o [`BACKLOG-FASE-2.md`](BACKLOG-FASE-2.md).

Da etapa do modelo e do motor (execução):

- A situação da fonte nova é a exibida pela tela (as oito dos chips), não as seis gravadas: o interno agendado segue o
  agendamento no fim da cadeia das remarcações, como a lista, que conta e filtra pela exibida. O "recebidos" segue a
  unidade do agendamento gravado no encaminhamento, como o filtro da tela; o teste confere o relatório contra a lista
  da tela, enviados e recebidos, nas duas unidades.
- A chave da regulação é genérica (`exigeChave` na fonte, `CHAVES_DO_CATALOGO`): a tela recebe `chaves` e
  `fontesDesligadas` no catálogo, o modelo salvo da fonte desligada fica na lista indisponível, com a mensagem, e volta
  a rodar quando a regulação volta.
- Sem índice novo, e com o JIT desligado na transação dos relatórios: no volume da UNIRG, a compilação do JIT levava de
  200 a 970 ms em consultas que rodam em 30 a 190 ms (a cadeia recursiva infla o custo estimado). Sem ele, a pior
  consulta de encaminhamentos de um ano leva uns 0,2 s. A view mantém a cadeia por encaminhamento (`LATERAL`), como a
  tela; a variante num CTE único não escapava do JIT.
- A medida das colunas do PDF foi para o contrato (`colunasNoPdf` e `avisoDasColunasNoPdf`), com a medida do Helvetica
  copiada do pdf-lib e conferida em todos os caracteres: o PDF usa a mesma conta (os arquivos dos testes saíram iguais)
  e a tela pode avisar antes de exportar, sem impedir.
- Pessoas ganham a fonte do óbito e quando a situação do cadastro mudou; Agendamentos, Remarcações, Vagas e Conferência
  não ganharam campo (o que as telas mostram e ficou de fora está, com o motivo, em cada fonte de
  [`RELATORIOS.md`](RELATORIOS.md)).

Das etapas da tela e da demonstração:

- Fonte desligada pela instituição: o modelo salvo fica na lista com o aviso, sem executar, alterar nem duplicar
  (excluir e compartilhar continuam), e a execução dela no histórico não se repete; a mensagem diz por quê.
- Filtros do detalhe (`filtrosDoDetalhe`): o construtor mostra, edita, tira e mantém ao salvar os que vêm do modelo ou
  da execução, com a regra explicada na tela, mas não os cria.
- O aviso das colunas no PDF sai antes de baixar, sem impedir: no construtor, em "Como vai sair" e numa linha junto dos
  botões; no modelo, junto dos botões (quem não muda as colunas lê "baixe em XLSX ou CSV").
- O "hoje" da tela vira à meia-noite pelo relógio do aparelho, no fuso da instituição; se o aparelho não batia com a API
  quando o catálogo chegou, fica o da API.
- No PDF do construtor e dos modelos, a lista longa dos filtros sai numa faixa antes dos títulos das colunas; o AG fica
  como o validado com o legado (a lista depois dos títulos).
- A carga do zero cria destinos internos e externos e encaminhamentos sintéticos nas oito situações. A complementação,
  a cada partida, cria os mesmos só na demonstração sem nenhum encaminhamento nem destino da gestão (o criado ou alterado
  pela tela: `created_by` preenchido ou `updated_at` diferente de `created_at`), porque a `0038` semeia destinos
  externos em toda instituição e "nenhum destino" nunca valeria; numa transação com trava, sem duplicar nem mexer no que
  existe ou foi desativado.
- O erro na complementação fica no log e a API sobe assim mesmo, como antes da entrega 5 (a decisão 7 do orquestrador
  dizia que ele derrubaria a partida): a demonstração incompleta não tira a produção do ar. O erro na carga do zero
  continua derrubando a partida.

Da correção (verificação em três frentes, dados, telas e cobertura das telas das entregas 1 a 3, sem achado grave):

- Entram os campos baratos que as telas mostram e a gestão conta, no fim das views da `0040` (ainda não publicada): na
  pessoa, os campos codificados do cadastro (etnia, nacionalidade, escolaridade, situação no mercado de trabalho,
  ocupação e situação de rua), que um motivo errado nos documentos deixava de fora; nos atendimentos, a agenda do
  agendamento e o importado; nos encaminhamentos, a agenda e o profissional do agendamento. O que pede fonte nova ou é
  texto livre fica de fora, com o motivo em [`RELATORIOS.md`](RELATORIOS.md) e no
  [`BACKLOG-FASE-2.md`](BACKLOG-FASE-2.md).
- O CBO da fonte Encaminhamentos passa a se chamar "CBO do destino" (a chave continua `cbo`), ao lado do "CBO do
  solicitante": a IA da entrega 6 escolhe o campo pela descrição.
- O botão ocupado da tela de relatórios não perde o foco (`aria-busy`, sem desabilitar); quando a API recusa a
  especificação, o foco vai ao resumo dos erros; depois de Repetir pelo histórico, fica na vista que abriu.
- Fica para depois ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 5): a realização antes da emissão aceita no
  acompanhamento do encaminhamento externo (entrega 3). O valor cortado no PDF, que esta correção também deixava para
  depois, foi resolvido na correção 2 (abaixo).

Da correção 2 (a reverificação achou um grave: o PDF do construtor cortava valores até saírem iguais, sem aviso):

- O adiamento partia de duas premissas erradas: o corte não ficava só na coluna de umas 8 letras (as colunas da
  escolaridade e do protocolo tinham espaço para 15 a 22), e a largura pelo valor não mudaria a página dos AG, que usam
  o layout próprio (`def.layout`), e não o do construtor.
- O layout do construtor e dos modelos pede a largura do valor de texto (`LayoutColuna.valorInteiro`): a enumeração, a
  do maior rótulo até 1/4 da página e, no mínimo, a em que nenhum rótulo sai igual a outro; o protocolo, a do maior
  valor. O valor sem colisão vem antes do título inteiro (o título cortado sai uma vez; o valor igual, em toda linha).
- Sem espaço nem para isso, o construtor avisa antes de baixar ("o texto de Protocolo sai cortado, e valores
  diferentes podem sair iguais"), sem impedir. O PDF do construtor e dos modelos muda de propósito; o dos AG saiu
  igual ao validado com o legado (os nove PDFs da comparação com o escritor de antes da entrega, e as larguras fixadas
  no teste).

Da correção 3 (a reverificação 2 achou um grave: com os tipos de vaga da instituição, o aviso da tela e o PDF da API
contavam colunas diferentes):

- O aviso media no Tipo de vaga só os tipos do sistema (primeira consulta e retorno), e o PDF, também os da
  instituição: com nomes longos de começo igual ("Fisioterapia - avaliação" e "Fisioterapia - sessão"), a página
  inteira caía para a divisão só pelos títulos, com o tipo, a situação e a faixa etária cortados ("Fisiote…",
  "Agend…", "60 a 6…"), e a tela dizia que as colunas cabiam.
- As duas saídas sugeridas, juntas: a tela conta os mesmos tipos (o construtor e a aba Modelos leem a lista de opções
  do tipo de vaga quando o relatório tem a coluna, e o contrato junta o cadastro às colunas, como a API); e, quando os
  valores sem colisão não cabem juntos, as colunas abrem mão deles uma a uma, a que pede mais largura primeiro, e só
  essa sai cortada, com o aviso. O PDF dos AG não muda (sem a marca do layout do construtor, nenhuma coluna cede).

### Entrega 6, IA para saída de dados (13/12/2026)

O pedido em português vira a especificação do construtor, conferida pela mesma validação; ao modelo vão o catálogo de
quem pede, a data, as unidades e os tipos de vaga que ela pode usar e o pedido mascarado, nunca linhas de dados. O
contrato está em [`RELATORIOS.md`](RELATORIOS.md) ("IA que monta a especificação", a rota no quadro das rotas e a
migração `0041_relatorios_ia`), e a lista numerada (decisões 86 a 100), em "Decisões".

Do orquestrador:

- Na aba Relatórios Personalizados, o campo "Descreva o relatório" e o botão "Montar com a IA". A IA devolve só a
  especificação, um título e uma explicação curta, e a pessoa revisa antes da prévia, do arquivo e do modelo; a IA nunca
  executa nada nem vê linha de dado. A execução é a de sempre (`POST /relatorios/executar` e `/relatorios/exportar`), com
  a origem `IA` enquanto a especificação não muda e `AVULSO` depois de qualquer mudança. O ajuste por conversa vai para o
  backlog.
- A rota `POST /relatorios/ia/montar` (`relatorios.personalizar`, módulo `relatorios`) usa o catálogo de quem pede
  (`catalogoPermitido` com as permissões do papel e as chaves da instituição); a especificação só sai montada se passar
  por `validarEspecificacao` com esse catálogo e as opções da API (hoje e chaves), e a execução valida de novo.
- Interruptor próprio, `settings.iaRelatoriosEnabled`, independente do `aiEnabled`: desligado nas instituições novas e
  na UNIRG, ligado na demonstração; e a chave `ANTHROPIC_API_KEY` no servidor. O catálogo diz a disponibilidade e o
  motivo: desligada ou sem `relatorios.personalizar`, o painel some; sem provedor, aparece desativado, com a mensagem. Na
  rota, desligada dá 403 `IA_DESATIVADA` e sem chave, 503 `IA_INDISPONIVEL`.
- Ao modelo vão o prompt de sistema estável, com o catálogo do usuário em JSON determinístico, e a mensagem com a data de
  hoje e o fuso, os nomes das unidades e dos tipos de vaga e o pedido mascarado. Nunca linhas, resultados nem nomes de
  pacientes, profissionais ou usuários: o filtro por uma pessoa volta como pendência.
- CPF, CNS, telefone e e-mail viram `[CPF_1]`, `[CNS_1]`, `[TELEFONE_1]` e `[EMAIL_1]`; os valores voltam só nos valores
  de filtro, e o marcador em outro lugar vai ao laço de correção ou sai. A tela avisa para não escrever nomes e mostra
  quando houve máscara.
- A resposta do modelo é um objeto sem recursão, com todas as propriedades presentes e `additionalProperties: false`
  (situação montado, fora do escopo ou esclarecer; título, explicação, pendências, motivo e especificação). Com erro, os
  erros da validação voltam ao modelo, até 3 tentativas; sem nenhuma válida, 422 `IA_NAO_MONTOU`.
- Migração `0041_relatorios_ia` (a tabela `report_ai_requests`, só tabela e índices novos) e a trilha encadeada
  `relatorio.ia_montar` na mesma transação, com o sha256 do pedido, e não o texto; toda situação fica registrada. A
  execução e a exportação levam a origem `IA` e o `pedidoIa`, conferido (o mesmo usuário e montado) e incluído no
  conteúdo da trilha. Limites: 20 pedidos por usuário por hora e 300 por instituição por dia (429 `LIMITE_IA`); pedido de
  5 a 1.000 caracteres; a guarda segue a do histórico (pendência da UNIRG).
- O módulo `bi` e o `TextToSqlEngine` saem (outra etapa); o `sql-guard` fica.
- Modelo `claude-opus-5-5` pelo `AnthropicLlmClient`, esforço medium (`OMNI_AI_MODEL` troca); prazo de 90 s no pedido
  inteiro (503 `IA_DEMOROU`); recusa, 422 `IA_RECUSOU`; provedor fora, 503 `IA_INDISPONIVEL`.
- O script de avaliação é de outra etapa e reaproveita as funções do motor.
- Com `OMNI_AI_SIMULADO=1` e fora da produção, a API usa um modelo simulado (`FakeLlmClient` roteirizado); em produção
  a variável é ignorada, com um aviso no log.

Da etapa do motor (execução):

- Na resposta, só `motivo` e `especificacao` aceitam null: a saída estruturada aceita até 16 propriedades com união de
  tipos e 24 opcionais por pedido, e a especificação v1 com os opcionais em null passaria disso. A especificação da
  resposta é a v1 sem null (o vazio é "", [], o período "nenhum", -1 nas casas decimais e 0 no limite) e com os valores
  de filtro em texto; `converterRespostaIa` a leva à v1.
- O SDK leva as enumerações e os limites do esquema para a descrição e confere a resposta com o zod no cliente: essa
  falha vira `LlmOutputError` e vai ao laço de correção (só ela: os outros erros do SDK seguem como eram).
- O pedido grava em duas fases, sob a trava da tabela: a reserva `EM_ANDAMENTO`, que já conta no limite, e o
  fechamento, com a linha e uma única entrada da trilha na mesma transação. A trilha guarda só o hash do conteúdo, então
  o conteúdo fica na coluna `audit_payload` (como em `report_runs`). O pedido barrado pelo limite também grava (linha e
  trilha), e o erro interno inesperado fecha como `FALHOU` e responde 500; o pedido inválido, sem permissão, com a chave
  desligada ou sem provedor não grava, porque nada saiu do servidor.
- O limite do usuário é uma janela móvel de uma hora; o da instituição, o dia no fuso dela. A linha barrada não conta, a
  em andamento conta, e com os dois limites vale o que libera mais tarde (a mensagem diz a hora, ou "amanhã").
- A conferência do `pedidoIa` também compara o sha256 da especificação normalizada com o da montada: a especificação
  mudada com o `pedidoIa` dá 400 `PEDIDO_IA_INVALIDO`, sem gravar. O esquema exige a origem `IA` com o `pedidoIa` e o
  `pedidoIa` só com ela.
- Os marcadores saem numerados pela ordem em que aparecem no pedido; os valores voltam só no valor de filtro de um campo
  da mesma máscara, e o texto do modelo que volta à tela (título, explicação, pendências, motivo) sai sem eles ("[CPF]").
- Na mensagem, cada lista vai só quando o catálogo do usuário a usa: as unidades no escopo dele, as solicitantes e os
  tipos de vaga. O prompt de sistema do GESTOR tem uns 98 mil caracteres com a regulação própria ligada (da ordem de 28
  mil tokens) e uns 89 mil sem ela, como na UNIRG, e fica no cache do provedor.
- O interruptor fica gravado como `false` na instituição nova e não vira recurso do login: a tela lê `catalogo.ia`, que
  junta a permissão, a chave e o provedor. A demonstração liga o interruptor (etapa da demonstração).
- O modelo simulado é um cliente novo a cada chamada e reconhece os pedidos de exemplo pelo texto mascarado
  (`PEDIDOS_SIMULADOS_IA`, com o que cada um devolve, em [`RELATORIOS.md`](RELATORIOS.md)).

Da etapa do BI, da demonstração e da avaliação (execução):

- O módulo `bi` saiu inteiro da API (controlador, serviço, catálogo e o registro no `app.module`), com o
  `TextToSqlEngine`, o teste dele e o `TextToSqlError`; o `sql-guard` ficou, com os comentários e os testes falando só
  dos relatórios. As rotas `/bi/*` dão o 404 padrão do Nest (sem `code`), com ou sem sessão; o `bi.test.ts` confere as
  cinco, que o SQL no corpo não chega ao banco e que o papel `omni_bi` não lê tabela nem escreve.
- A chave `bi` e a permissão `bi.consultar` ficaram sem efeito, e o que depende delas continua (a plataforma aceita e
  normaliza a chave; o GESTOR tem a permissão). A guarda de módulo só serve aos relatórios, e o teste da instituição nova
  passou a conferi-la por eles. `bi_query_logs` e as views antigas do schema `bi` ficam, sem migração (backlog).
- Nenhuma outra rota recebe SQL do cliente: nos esquemas zod não há campo de SQL ou consulta, e o SQL montado em código
  (conciliação da vigilância, território, `SET LOCAL` dos relatórios) vem só de constantes e de números calculados.
- A demonstração grava `iaRelatoriosEnabled: true` na carga do zero; na partida, a chave entra no mesmo `UPDATE` do
  simulador e do ditado, só quando nunca foi escrita (o valor gravado vence no `||`), e o `false` da plataforma fica.
- O script de avaliação fica em `apps/api/scripts` (o `tsconfig.json` da API só compila `src/`, e o vitest só lê
  `test/`), com um `tsconfig.json` que aponta os pacotes para as fontes, para o `tsx` rodar sem compilar. Não usa o banco
  (listas sintéticas pela regra de escopo da API) e roda a recepção com o catálogo dela, embora na produção ela não tenha
  `relatorios.personalizar`.
- Na conferência, filtro ou grupo a mais (fora dos aceitos do caso) é erro e campo a mais não é; o período confere o
  tipo e as datas resolvidas com o mesmo "hoje"; o fora do escopo aceita também a recusa do modelo. Os tokens de entrada
  não contam o cache (o cliente não os devolve), e o relatório avisa.

Da etapa da tela (execução):

- As regras do painel ficam sem React (`ia-regras.ts`, testáveis sem navegador), e o painel (`painel-ia.tsx`) só as
  liga ao construtor. O painel fica no relatório novo (o vazio, a cópia e o histórico): aberto no vazio e pelo botão
  "Montar com a IA" da lista, fechado na cópia e no histórico; o modelo salvo que se altera não tem o painel.
- A origem da execução sai da comparação: enquanto a especificação normalizada do construtor é a que a IA montou (a
  ordem das chaves e os nulos não contam; o título fica fora), a prévia e o arquivo levam a da IA, sem transformar, com
  a origem `IA` e o `pedidoIa`; depois de qualquer mudança, a do construtor, com `AVULSO`. Se a API recusa o `pedidoIa`
  (`PEDIDO_IA_INVALIDO`), a tela repete como `AVULSO`, sem a pessoa perceber.
- A resposta montada preenche o construtor direto quando ninguém mexeu nele; com mudanças que a pessoa fez, pergunta
  antes de substituir ("Usar o que a IA montou substitui tudo o que está nele"). O fora do escopo e o esclarecer nunca
  mexem no construtor.
- As pendências ficam no lugar delas: no filtro do campo (resolvida quando ele ganha valor), como um filtro a
  adicionar (o campo filtra, mas não há filtro dele) ou só na lista do painel.
- Cada recusa da API tem o título, a mensagem e o que fazer: tentar de novo (o provedor fora, a demora, a rede, o
  tempo esgotado na borda), montar à mão (desligada, sem provedor, o limite, não montou, com os erros da última
  tentativa) ou reescrever (a recusa do modelo). A hora do limite sai no fuso da instituição.
- "Cancelar" (e o Esc) só para de esperar: o pedido que já chegou à API segue, conta no limite e fica registrado, e o
  construtor não muda. A região viva anuncia o começo, a espera aos 30 s, a resposta e o cancelamento; Ctrl+Enter monta.
- O pedido vai sem os caracteres de controle (o texto colado de um PDF) e sem os espaços das pontas, e o aviso do que
  vai trocado por marcador usa a mesma `mascararPedido` da API. Os exemplos do painel são só os das fontes do papel (até
  quatro), e o modelo simulado monta todos.
- O endereço antigo `/bi` leva a `/relatorios?aba=personalizados&ia=1` (sem a IA, só à aba), o item "BI
  conversacional" saiu do menu e do Início, e a busca global acha Relatórios por "bi" e "inteligência artificial" ("ia"
  saiu: casava com muitas telas e o corte de oito resultados tirava os Relatórios). O histórico mostra a origem
  "Montado com a IA".

Da correção (verificação em três frentes, segurança, tela no navegador e qualidade da IA; quatro graves):

- A máscara do pedido foi refeita: em vez de uma lista de jeitos de escrever, cada número do pedido é lido como grupos
  de dígitos (separados por espaço, ponto, hífen, barra ou parênteses, com o "+" do país) e classificado pelos formatos
  do CPF, do CNS e do telefone (o celular e o fixo, com os DDDs do país, o +55 e o 0 da discagem) e pelo rótulo que vem
  antes ("CPF", "cartão do SUS", "telefone fixo", "código"...). Na dúvida, mascara: 11 ou 15 dígitos em até 5 grupos são
  CPF ou CNS, e o par "3001-3010" sai como telefone (aceito; pendência). Depois de "código", "protocolo" ou
  "prontuário", só o CPF ou o CNS válido vira marcador (o código de 11 dígitos não se perde como `[CPF_1]`). O e-mail
  com acento sai inteiro. Data, hora, quantidade, dinheiro, CBO, CNES, CEP, CNPJ, SIGTAP e intervalo de anos continuam
  intactos (o teste confere uma lista deles, e os 69 textos de exemplo e da avaliação saíram sem falso positivo).
- O filtro de referência só passa com um id das listas que foram na mensagem (`conferirListas`, com
  `listasEnviadasIa`): o de profissional, agenda ou usuário (listas que não vão ao modelo) ou o de uma unidade fora da
  lista volta ao laço de correção, com a instrução de tirar o filtro e deixar a pendência. Era um relatório montado que
  sairia vazio (a validação aceita qualquer id bem formado), e a recepção montava o filtro pela unidade de outra.
- A chave que o modelo escreve volta citada no erro (`FONTE_DESCONHECIDA`, `CAMPO_DESCONHECIDO`): com um caractere
  nulo, a gravação do registro falhava (400, a linha ficava `EM_ANDAMENTO` e sem trilha). O texto dos erros sai sem
  caractere de controle (no laço, na tela e no registro), e a falha ao gravar o fechamento tenta fechar como `FALHOU`
  (com a trilha) antes de responder 500; só se essa também falhar a linha fica `EM_ANDAMENTO`, com o erro no log.
- O prompt resolve o mês ou a data sem o ano pelo que o pedido conta: o que já aconteceu fica na ocorrência mais recente
  que já começou, e o que vai acontecer (vagas, cotas e agendamentos para a frente), na próxima que ainda não terminou;
  o ano vai na explicação. A regra antiga ("com o ano da data de hoje") errava nas duas viradas. No que está pendente ou
  em aberto (a fila), sem período no pedido, os últimos 24 meses (o maior período em meses que cabe nos 732 dias), com
  um exemplo no prompt (os encaminhamentos aguardando vaga por destino) no lugar do de encaminhamentos por destino e
  situação nos últimos 30 dias. A avaliação ganhou o dia por caso e três casos (o mês sem o ano nas duas viradas e a
  fila sem período): 36 por papel.
- Na tela: "Tentar de novo" leva o foco ao pedido; o Esc cancela em qualquer ponto do painel; o painel some quando o
  relatório novo vira modelo (a regra lia o modelo da abertura, e um pedido novo trocava o modelo salvo sem perguntar);
  o subtítulo só fala da IA com o painel ativo; e o texto do modelo quebra a palavra comprida (no celular, a página
  rolava 50 a 75 px de lado).
- Nos documentos: os tamanhos do prompt (com e sem a regulação), o que o `aiEnabled` liga (o OCR, o ditado estruturado
  e o assistente), as menções ao BI em README, STATUS, ROADMAP e PENDENCIAS, a seção da tela em
  [`RELATORIOS.md`](RELATORIOS.md) e estas decisões da tela.
- Ficam como estão: a especificação gravada em `report_ai_requests` leva o valor recolocado no filtro (o CPF), como a
  de `report_runs` (o texto do pedido fica mascarado; o prazo de guarda dos dois é pendência da UNIRG); e o nome
  digitado não é mascarado (a tela avisa). As provas da verificação viraram testes regulares (a máscara no shared e na API, a conferência das listas e o
  caractere de controle no ai-engine e na API, as regras de período no ai-engine e a falha do fechamento na API), que
  falham no código de antes.

Da segunda correção (reverificação da máscara; um grave e três menores):

- O número colado de um PDF, do Word ou de uma página passava sem máscara ao provedor e ao registro: com o hífen
  tipográfico, o inseparável, o travessão ou o sinal de menos, com " - " ou dois espaços entre os grupos, com a quebra
  de linha, a tabulação, o espaço fino ou um caractere invisível (o espaço de largura zero, o hífen suave), também logo
  depois de "CPF" ou "cartão SUS" (a seção da máscara em [`RELATORIOS.md`](RELATORIOS.md) prometia, depois de "CPF", os
  11 primeiros dígitos "escritos de qualquer jeito"). O pedido agora se normaliza antes da máscara (`normalizarPedido`:
  NFC, a largura total como a comum, sem os caracteres de formatação, todo traço como hífen, a quebra de linha como uma
  quebra comum e os outros espaços como um espaço), e é o texto normalizado que vai ao modelo, ao registro e ao aviso da
  tela.
- Na leitura dos números, o hífen e a barra ligam os grupos com ou sem espaços em volta, e os espaços (também a quebra
  de linha) ligam como o espaço; a vírgula e o ponto seguido de espaço continuam começando outro número. Depois de
  "CPF" e de "CNS", "cartão" ou "carteirinha", os grupos ligados por até quatro caracteres que não sejam letra contam
  até os 11 ou os 15 dígitos; com menos, o número se lê como qualquer outro, e o que nenhum formato reconheceu ainda é o
  documento a partir de 9 dígitos (o CPF sem os verificadores) ou de 11 (o CNS).
- Rede de segurança no fim da máscara: o CPF e o CNS válidos, com até três caracteres que não sejam letra entre os
  grupos ("529,982,247,25", "164;8598;7320;0008"), viram marcador; com o dígito errado, não, para não esconder uma lista
  de códigos separados por vírgula. O que ainda não se pega fica escrito em [`RELATORIOS.md`](RELATORIOS.md) (letras
  entre os grupos, algarismos de outra escrita e, sem o rótulo, o documento de dígito errado separado por vírgula).
- Sem rótulo, 11 ou 15 dígitos em até 5 grupos ganham da divisão que só achou telefone e deixa dígitos de fora: o CPF em
  4-4-3 ("5299 8224 725") saía "[TELEFONE_1] 725". O preço da dúvida continua o da correção anterior: o par de 4
  dígitos ligado por hífen, agora também com espaços ("3001 - 3010"), sai como telefone, e "20 98765-4321" (com um DDD
  que não existe) sai como CPF.
- O e-mail aceita, na parte local, os sinais que o padrão admite (o apóstrofo, "!", "#", "+", "/", "=", "{", "~"...) e a
  letra com o acento combinado, e a aspa antes dele fica no texto: "maria.d'avila@exemplo.com" e o "joão" com o acento
  combinado deixavam o começo fora do marcador.
- A mensagem ao modelo leva das unidades, além do id e do nome, o CNES, o código do sistema anterior e a situação
  ("externa", "inativa"), como a lista de opções do construtor, e dos tipos de vaga o "inativo": é cadastro da
  instituição, ajuda o modelo a achar a unidade citada pelo CNES ou pelo código antigo e já era assim desde o motor (o
  teste do ai-engine confere). Ficou como está; a decisão do orquestrador fala das listas que vão (as unidades e os
  tipos de vaga, nunca as de pessoas), e os documentos que descrevem a mensagem passaram a dizer o detalhe
  ([`RELATORIOS.md`](RELATORIOS.md), "O que vai ao modelo" e decisão 87; [`PENDENCIAS.md`](PENDENCIAS.md), o item do
  aval jurídico; [`ARQUITETURA.md`](ARQUITETURA.md)).
- As provas da reverificação viraram testes regulares, que falham no código de antes: no shared, cada separador de texto
  colado com cada jeito de escrever o CPF, o CNS e o telefone (com e sem rótulo), a rede de segurança, o documento
  incompleto depois do rótulo, o CPF em 4-4-3, o e-mail e uma lista de textos sem dado pessoal que só se normalizam; na
  API, o pedido colado de PDF ponta a ponta (provedor, registro e trilha); na web, o aviso da máscara com o texto
  colado.

### Fechamento da fase (14/12/2026)

- O menu da UNIRG fica sem grupos. Com os módulos da fase, são 13 itens para a gestão, 10 para a recepção e de 3 a 8
  para os outros papéis: agrupar não ajuda. O critério 1 ("Aparência moderna") fica pronto sem isso, e o menu com grupos
  foi para o [`BACKLOG-FASE-2.md`](BACKLOG-FASE-2.md), se a gestão pedir.
- A máscara do pedido à IA dos relatórios para de mudar na entrega 6. A verificação 3 da máscara (14/12/2026), feita
  depois das três correções desse dia ([`RELATORIOS.md`](RELATORIOS.md), decisões 98 a 100), achou 0 graves e 13
  menores, todos em grafias raras: 9 para o lado seguro (mascarar demais ou com o tipo errado) e 4 que deixam o número
  passar sem marcador. Cada rodada de correção trouxe efeitos colaterais, e a IA fica desligada até a instituição ter a
  chave e o aval da LGPD. Os 13 ficam escritos no preço da dúvida e no "Não pega" ([`RELATORIOS.md`](RELATORIOS.md),
  "Máscara do pedido") e se revisam junto com a avaliação do modelo de verdade, antes de ligar `iaRelatoriosEnabled` na
  UNIRG ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 6).
- Os critérios de aceite 1 a 3 do [`FASE-1.md`](FASE-1.md), que estavam como no inventário de 07/12, passaram a dizer o
  que foi entregue e o que falta (o logotipo da UNIRG nos PDFs; os testes automáticos de acessibilidade e em tablet e o
  aviso de erro que some em 7 s; a importação real, que depende do encarregado de dados e do formato da exportação).

### Entrega 7, Pendências da equipe (22/12/2026)

As pendências que dependiam só da equipe (PENDENCIAS 66, 67, 68, 92, 94, 113, 116, 152, 153, 154, 178, 179, 181 e 204),
o aviso de erro do critério 2 (U1), a suíte no navegador (U2) e a vaga oferecida na lista de espera (U3), e mais o teto
da carga da SIGTAP, achado na revisão da leitura do XLSX. Cada grupo teve um desenho e uma crítica (a SIGTAP partiu do
achado, sem eles); valeu o desenho com as correções da crítica, salvo onde a equipe decidiu outra coisa, e cada frente
passou depois por uma revisão e uma correção. Todas são de impacto baixo (a equipe decide e registra aqui), salvo a de
rodar a suíte no navegador antes de cada publicação, de impacto médio (decisão de processo da equipe), e cada uma diz o
que muda. O detalhe fica nos documentos dos módulos ([`PESSOA.md`](PESSOA.md), [`MIGRACAO.md`](MIGRACAO.md),
[`AGENDA.md`](AGENDA.md), [`ATENDIMENTO.md`](ATENDIMENTO.md) e [`RELATORIOS.md`](RELATORIOS.md), decisões 101 a 104), e
o que ficou para depois, em [`PENDENCIAS.md`](PENDENCIAS.md) (entrega 7) e no [`BACKLOG-FASE-2.md`](BACKLOG-FASE-2.md).

Banco (migrações):

- Duas migrações novas no banco da instituição, nesta ordem, travadas em `migracoes-publicadas.json` só na publicação.
  A `0042_pendencias_da_equipe` só cria tabelas: `encounter_events` (o histórico do atendimento, PENDENCIAS-152) e
  `institution_logo` (PENDENCIAS-116, com `updated_by` anulável, para a equipe poder gravar depois pela plataforma sem
  migração nova); nada muda nas tabelas que já existem, e nenhuma linha é gravada. A `0043_chave_do_nome`
  (PENDENCIAS-66) é separada porque o executor para na primeira falha: se ela falhar (pela trava ou pela codificação),
  a `0042` já entrou, a API nova funciona e a `0043` é tentada de novo na próxima partida; nada no código depende
  dela. Impacto baixo: na publicação, o log da partida diz se cada instituição aplicou as duas
  ([`PUBLICACAO.md`](PUBLICACAO.md), "Nova versão").
- A `0042` não tem lock_timeout, de propósito: a trava da chave estrangeira em `encounters` (SHARE ROW EXCLUSIVE) é
  curta depois de obtida, mas a espera por ela não tem limite. Se um lote da importação de atendimentos do legado
  estiver gravando em `encounters` (até 120 s), a `0042` espera, e as gravações novas em `encounters` esperam junto (a
  leitura segue), em vez de a `0042` falhar e deixar a API nova sem as tabelas. Impacto baixo: só a publicação feita
  durante uma importação de atendimentos espera, no máximo o tempo do lote.
- A chave de busca do nome social e do nome da mãe (`omni_chave_nome`) passa a seguir a regra de `personNameKey`, a do
  nome civil e do termo digitado: a decomposição Unicode (NFD) sem os sinais U+0300 a U+036F, as trocas que o
  `toUpperCase` do JavaScript faz (ß para SS, as ligaduras, ı e ſ), as maiúsculas e só A-Z e espaço; as 663 letras do
  teste dão o mesmo resultado nas duas funções. As letras sem decomposição (ł, đ, ø, æ, œ, ð, þ) saem, como no nome
  civil: a grafia exata acha, e a sem o traço não (transliterá-las nas duas chaves está no backlog). A `0043` recalcula
  só as linhas cuja chave muda, sem disparar o gatilho da `0032` e sem mudar `updated_at` (459 ms com 30 mil pessoas
  sintéticas, 300 regravadas; 2,9 s com 300 mil). Muda duas decisões anteriores: a da entrega 1 (o acento por
  substituição de texto, para o mesmo resultado em UTF8 e SQL_ASCII) e a da publicação das entregas 0 e 1 (a migração
  nova só se aparecesse caso real). Impacto baixo: a mãe e o nome social com ś, š, ć e afins passam a ser achados como
  o nome civil.
- A `0043` exige o banco em UTF8, por causa do `normalize()`: em outra codificação, para com a mensagem, sem mudar
  nada (a produção e os testes estão em UTF8). Impacto baixo.
- A trava da `0043`: `patients` em SHARE ROW EXCLUSIVE, com `SET LOCAL lock_timeout = '30s'`. Ninguém grava; quem lê
  ou só trava linhas (FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE) continua. Cada espera tem limite de 30 s: a espera
  pela trava, em que a `0043` já segura as gravações novas em `patients`, e, já com a trava, a espera pela linha de uma
  pessoa cuja chave muda e que outra transação travou (a unificação, a agenda, o atendimento, um lote da importação),
  em que nenhuma gravação em `patients` anda. Ao desistir, a `0043` não muda nada e volta na próxima partida. A `0043`
  trava só `patients`, e a `0042` só `encounters`: entre as duas tabelas não há a ordem inversa à da unificação de
  pessoas. Mas a revisão do banco mostrou que SHARE ROW EXCLUSIVE não barra FOR UPDATE nem FOR SHARE, e que a
  unificação de uma pessoa cuja chave muda (FOR UPDATE das pessoas e depois UPDATE em `patients`) pode se travar com a
  `0043` (impasse): o banco desfaz uma das duas, e a `0043` volta na próxima partida, ou a unificação responde 409
  `OPERACAO_SIMULTANEA` ("Outra operação alterou os mesmos dados ao mesmo tempo") e é tentada de novo. A equipe mantém
  SHARE ROW EXCLUSIVE. EXCLUSIVE tiraria o impasse, mas, na espera pela trava (até 30 s), seguraria também o FOR SHARE
  da agenda e a conferência das chaves estrangeiras de quem grava nas tabelas que apontam para `patients`, quase todo o
  fluxo clínico; com SHARE ROW EXCLUSIVE, só as gravações em `patients` esperam. A instituição criada depois da
  publicação aplica a `0043` num banco vazio, sem disputa. Impacto baixo.

Importação do legado (PENDENCIAS 67, 68 e 94; [`MIGRACAO.md`](MIGRACAO.md)):

- Os documentos dos exemplos e dos cabeçalhos são escondidos pela forma, sem saber a coluna (`esconderDocumentos`, a
  regra (a) do desenho, à letra): 11 ou 15 dígitos, com ou sem máscara, e de 9 dígitos em diante que fecham um CPF
  válido com os zeros à esquerda viram "•" com os 2 últimos dígitos, e o trecho que junta mais de um valor é conferido
  por partes. Vale nos exemplos (antes do corte de 60 caracteres), nos cabeçalhos (antes do corte de 200), no mapeamento
  guardado e na leitura do que foi gravado antes. Erra para o lado seguro: o celular com o DDD fora dos parênteses, o
  código de 11 ou 15 dígitos e a data com hora ou o telefone que fecham um CPF por acaso (cerca de 1 em 100) também saem
  escondidos. Os exemplos vêm das 200 primeiras linhas, até 3 distintos e até 10.000 caracteres lidos por coluna, o que
  limita o custo da máscara no envio. Na revisão do conjunto, o trecho passou a juntar também os separadores que o
  importador aceita ou que um texto copiado traz (vírgula, ponto e vírgula, barra vertical, asterisco, sublinhado, "+",
  barra invertida, os traços do Unicode e os caracteres invisíveis), e o valor que o importador lê como documento sai
  escondido inteiro; o ":" e os parênteses ficam de fora, para a data com hora e o celular com o DDD entre parênteses
  não virarem um trecho só. Na verificação dessa mudança, o trecho maior escondia a lista cujos números somavam 11 ou
  15 dígitos (o endereço com o número e o CEP, as pressões) e deixava à mostra o CPF sem pontos ou sem o zero colado a
  outro número por vírgula, "+", "_" ou traço: o trecho com um separador de lista (o ponto e vírgula, a barra vertical,
  o asterisco, a barra invertida, a vírgula seguida de espaço) deixou de ser conferido inteiro, e cada parte entre
  vírgulas, "+", "_", traços e invisíveis passou a ser conferida, com os 9 ou mais dígitos seguidos dentro dela (o CPF
  sem o zero ligado por hífen a outro número, que já escapava antes da revisão). Impacto baixo: mudam o exemplo e o
  cabeçalho guardado (no arquivo sem linha de cabeçalho, a primeira pessoa), nunca o valor importado. O documento em
  grupos separados por um separador de lista com espaço ("123, 456, 789, 09", que o importador não lê como CPF) fica à
  mostra, como a lista de números. Saem escondidos a mais a lista com vírgula sem espaço, o valor com a vírgula decimal
  (o milhar no formato inglês tem a mesma forma) e o telefone com o DDD entre parênteses que o importador leria como
  CPF: em 100 mil telefones sintéticos, o celular passou de 1%, antes da revisão, para 2,1% (os 11 dígitos inteiros,
  além dos 9 depois do DDD) e o fixo, de 0% para 1% (os 10 dígitos, o CPF que perdeu o zero). Fica assim de propósito:
  sem saber a coluna, esse telefone não se separa do CPF digitado com a máscara do importador, que aceita os parênteses;
  esconder a mais só muda o exemplo e o cabeçalho, e a coluna se reconhece pelos outros exemplos.
- O nome, o nome da mãe e os dados de saúde dos exemplos (o CID, o motivo, a observação) não são escondidos: servem
  para reconhecer a coluna, só existem durante o mapeamento, só a gestão os vê e cada leitura vai para a trilha. Isso
  e o prazo de guarda da prévia e das listas da importação aplicada vão para a lista do encarregado de dados
  (pendência nova). Impacto baixo até a importação real, que espera o encarregado.
- Os exemplos são apagados (`exemplos: []`) no fim da importação, nos quatro UPDATEs que já apagam o arquivo e a
  prévia (a expiração, a aplicação, o descarte e o encerramento): o fim da finalidade não depende de prazo. Os das
  importações terminadas antes da entrega saem na tarefa periódica e na leitura (`exemplosAntigos`); a RECEBIDA ou
  PREVIA enviada antes guarda os de antes (sem a máscara, cortados em 60 caracteres) até terminar ou expirar, no
  máximo 7 dias, e a leitura os esconde. Impacto baixo.
- Toda leitura do detalhe completo vai para a trilha: `migracao.ver_previa` com a prévia nominal, a ação nova
  `migracao.ver_importacao` sem ela (com a situação) e `migracao.ver_mapeamento` na leitura do mapeamento guardado
  (no arquivo sem linha de cabeçalho, os cabeçalhos são a primeira pessoa). O acompanhamento da tela (`?acompanhar=1`,
  a cada 2 s) vem sem os exemplos e sem as listas da aplicação, com "Coluna N" no lugar dos cabeçalhos, e não grava
  trilha; a lista vem sem as listas da aplicação. Impacto baixo: a trilha ganha uma linha a cada abertura do detalhe.
- A expiração de 7 dias da importação RECEBIDA ou PREVIA passa a rodar também na tarefa periódica `migracao`, por
  instituição, no mesmo tick de hora em hora da agenda (o `JobsService`; na Cloudflare, o cron de hora em hora roda
  `agenda,migracao`), e o erro de uma instituição não para as outras. É a regra já documentada, cumprida sem depender
  de alguém abrir a tela. O prazo de guarda do que fica depois da importação entra nessa tarefa quando o encarregado
  de dados decidir; até lá, nada disso é apagado. Impacto baixo.
- O XLSX passa por um leitor de zip próprio da migração (`leitura/zip.ts`), sem pacote novo: nenhuma parte descompacta
  muito além do tamanho que declara (a leitura para no primeiro pedaço que passa dele, no máximo 1.032 bytes depois,
  ou cerca de 1 MB logo depois de um trecho do fluxo sem saída), a soma declarada até 400 MB é conferida antes, e o
  zip64, o nome em UTF-8 (flag 0x800) e o descritor de dados são aceitos. Desvio do desenho: a folha e as strings
  compartilhadas saem em pedaços do `Inflate` do `fflate`, e não do zlib, porque o zlib síncrono do Node não
  descompacta aos pedaços; o zlib com `maxOutputLength` ficou para as partes pequenas. Impacto baixo.
- A leitura da planilha fecha a amplificação (o achado grave da crítica): toda linha conta, a vazia também, e a folha
  com mais de 1.048.576 linhas (o máximo do Excel) é recusada, como a linha ou o texto com mais de 8 MB, mais de 10.000
  folhas e a parte que, passados 8 MB, descompacta mais de 100 vezes o compactado; as células são lidas só até a coluna
  200; e as strings compartilhadas, só até a maior que uma célula usa, guardadas num bloco de bytes fora do heap, até
  4.194.304 textos e 128 MB (subir o teto só alongaria o tempo com o laço de eventos parado). A recusa é 422
  `ARQUIVO_RECUSADO`. Como a folha é lida aos pedaços, o defeito no fim dela aparece na prévia, e não no envio. O
  critério de aceite, medido com o heap de 512 MB: os três casos da crítica são recusados em até 0,41 s, com até 26 MB a
  mais, e a planilha legítima de 400 mil linhas dá o mesmo resultado de antes, no mesmo tempo (uns 2,2 s). Impacto
  baixo: o gerador que grava um texto por célula, com mais de 10 colunas de texto, passa do teto, e a mensagem pede
  salvar de novo como pasta de trabalho do Excel ou separar o arquivo. Na revisão do conjunto: os nomes das folhas são
  cortados em 31 caracteres, e a estrutura lista até 50 (10.000 nomes longos faziam uns 30 MB guardados e devolvidos em
  cada detalhe); e o CSV, de antes da entrega, passou a ter o teto de 8 MB por registro e a guardar só as 200 primeiras
  colunas (o arquivo de 59 MB só de separadores ou só de aspas derrubava o processo da API, de todas as instituições).
- O leitor de zip comum (`billing/zip.ts`, que a carga da CID-10 usa) descompacta cada entrada só até o tamanho que ela
  declara (`maxOutputLength`) e aceita um teto opcional da soma declarada. A CID-10 usa 16 MB de soma, e não os 100 MB
  do exemplo da decisão, e conta as quebras de linha de cada planilha antes de virar texto, até 100.000 (o DATASUS tem
  menos de 15 mil subcategorias). Na revisão do conjunto, a linha passou a ter o teto de 4.096 caracteres, e os campos
  saem de fatias da linha: o campo entre aspas de 16 MB, num zip de 16 KB, era montado letra a letra e derrubava o
  processo. O leitor da malha do território fica para o backlog. Impacto baixo.
- A reimportação dos agendamentos junta (`||`) em `legacy_data` a data e o motivo do cancelamento da linha: quando a
  situação muda (com a situação de lá) e também na linha que muda sem mudar a situação (a falta remarcada no legado
  entre duas importações, num UPDATE por lote), fora do agendamento cancelado, que tem as colunas; a situação de lá só
  é atualizada quando a situação muda. A data vai em ISO UTC, pela hora local da linha no fuso da instituição; a chave
  que a linha não traz fica de fora (o `||` nunca apaga o que estava guardado); o agendamento achado só pelo código
  (sem vínculo) que não muda de situação não recebe; e `updated_at` não muda. O cálculo do hash da linha não mudou. A
  origem ligada antes que só depois vira remarcada, e o `REMARCADO` gravado antes com o padrão, ficam como pendência
  nova (a opção (a) do desenho). Impacto baixo.

Carga da SIGTAP (o achado 5 da revisão da leitura do XLSX, PENDENCIAS-68; [`PENDENCIAS.md`](PENDENCIAS.md), entrega 7):

- Corrigir agora, embora o faturamento esteja fora do escopo da fase, porque é a segurança do processo que a UNIRG vai
  usar: um zip honesto de uns 64 KB, com 64 MiB de quebras de linha na tabela de procedimentos, derrubava a API de todas
  as instituições em uns 4 s (o texto inteiro era cortado em linhas na memória), pelo upload ou pela sincronização, e a
  demonstração pública tem usuários com o papel Faturamento, que tem a permissão `sigtap.sincronizar`. A correção da
  frente da importação recusou mudar a carga (fora da lista, anterior à entrega e com tetos a calibrar) e pediu a
  pendência; o orquestrador abriu uma frente própria, com implementação, revisão e correção. Só o teto da carga, sem
  mudar o que ela faz com um pacote legítimo: o resultado no banco é o mesmo de antes (conferido campo a campo no pacote
  de proporções reais; em 6.000 pacotes pequenos aleatórios, a leitura dá o mesmo que a do código anterior, fora os
  valores que o banco recusaria). Impacto baixo.
- A carga (o upload e a sincronização, os dois por `loadSigtap`) lê do zip só as partes que usa: as quatro tabelas e os
  layouts, a primeira de cada nome; as outras nem são descompactadas. O tamanho declarado de cada parte (até 24 MiB a
  tabela de procedimentos, 64 MiB cada outra tabela e 64 KiB o layout) e a soma das lidas (até 96 MiB) são conferidos
  antes de descompactar. As linhas de cada tabela são contadas nos bytes, antes de virar texto, e a linha em branco
  também conta: até 50 mil procedimentos, 800 mil pares procedimento × ocupação, 1,5 milhão de pares procedimento × CID
  e 200 mil instrumentos de registro. Cada linha tem até 4.096 caracteres, sem a quebra, e nenhum byte nulo. O layout
  vai até 1.000 linhas, cada coluna dele fica dentro da linha (início e fim inteiros, de 1 a 4.096) e a soma das
  larguras vai até 4.096 (a linha real mais larga, a de procedimentos, tem 336); as linhas × colunas do layout de cada
  tabela vão até 8 milhões. Assim, o trabalho de cada linha e o maior valor que sai dela ficam em 4.096 caracteres. Fora
  dos tetos, 422 `SIGTAP_INVALIDA` ("Pacote SIGTAP inválido: tb_procedimento.txt passa de 50.000 linhas"), antes do
  banco, com o histórico em ERRO. Impacto baixo.
- O que o banco não guardaria não chega a ele: o CID só entra com 3 ou 4 letras ou algarismos (em maiúsculas), a
  competência do procedimento só com 6 algarismos (senão, vale a do pacote), o inteiro até o máximo do INTEGER e o valor
  até 9.999.999.999,99 (fora disso, 0); o procedimento repetido recusa o pacote. Antes, cada um desses casos fazia o
  banco recusar a carga inteira com 500, sem o ERRO no histórico. Impacto baixo.
- Os tetos têm folga de 4 a 20 vezes sobre a estimativa do pacote real, feita sem rede, pelo layout: uns 5 mil
  procedimentos, de 100 a 200 mil ocupações, de 150 a 300 mil CIDs e uns 10 mil registros, ou de 13 a 33 MB lidos. Ficam
  a conferir com o primeiro pacote (pendência da entrega 7). Impacto baixo.
- Além do que a frente pedia (só a leitura do pacote), a gravação mudou, porque a carga inteira do pior caso aceito não
  cabia no heap de 512 MB: a leitura deixou de montar as listas de pares, e a gravação deixou o createMany em lotes de
  5.000. Os procedimentos viram lista, e os instrumentos, um mapa por procedimento; os pares com ocupação e com CID são
  lidos do pacote em lotes de 2.500, dentro da transação, e cada lote (também o dos procedimentos) vai num INSERT com um
  vetor por coluna, como a carga da CID-10; os pares repetidos, o banco descarta (ON CONFLICT DO NOTHING). A causa: o
  Prisma guarda os argumentos das 100 últimas chamadas, mesmo sem DEBUG. Medido num processo com o heap de 512 MB, banco
  de verdade e 66 MB ocupados no lugar da API: o pior caso aceito (as tabelas no teto de linhas, os layouts no de
  células e a de procedimentos no de bytes) chega a 146 MB de pico acima da base (255 MB de heap) e segura uns 35 MB
  depois, em uns 24 s; antes, o pacote de proporções reais já chegava a 341 MB acima da base (413 dos 512), e o pior
  caso derrubava o processo. A tabela de procedimentos tem o teto de 24 MiB, e não 64, porque é a única que vira lista
  na memória, e os textos dela passam pelo Prisma na gravação (medido em lotes de 5.000: com 56,7 MiB de nomes largos,
  229 MB de pico acima da base; com 24 MiB, 168 MB). A revisão sugeriu lotes de 500 e tetos de linhas menores; os
  INSERTs em lotes de 2.500 cabem com folga sem baixar os tetos (com lotes de 500, a revisão mediu 467 MB de heap, em
  140 s). A gravação que falha deixa o ERRO "Gravação falhou: …" no histórico. Impacto baixo.
- A sincronização (o botão e a tarefa mensal) também é uma carga do processo: reserva antes de baixar, como o envio (no
  serviço, e não no controlador, para valer também na tarefa mensal); com o processo ou a instituição no teto, 409
  `IMPORTACAO_SERVIDOR_OCUPADO` e o ERRO "Não iniciada: …" no histórico. O download tem o teto do envio, 60 MB
  (`SIGTAP_ZIP_MAX_BYTES`, a mesma constante do envio), conferido pelo Content-Length e, sem ele, pedaço a pedaço, em
  até 120 s (502 `SIGTAP_DOWNLOAD` e o ERRO "Download falhou: …"). A SIGTAP não ganhou uma vez só dela no processo: duas
  cargas da SIGTAP (66 + 2 × 146 MB) e a SIGTAP com a importação da vigilância (66 + 146 + 250 MB) cabem nos 512 (com a
  base de 66 MB; com três instituições conectadas, a base de uns 145 MB leva a segunda conta a uns 541 MB: ver a entrega
  7 de `PENDENCIAS.md`); o caso que passa (as duas cargas e um PDF no teto ao mesmo tempo) vem de antes e ficou como
  risco. Impacto baixo.
- O leitor de zip comum (`billing/zip.ts`) ganha a escolha das entradas pelo nome (`select`). Com teto, ele descompacta
  num pedaço só, do tamanho declarado, sem a cópia que dobrava a memória. Antes de descompactar qualquer entrada,
  confere que as entradas lidas não dividem bytes e que o fluxo de cada uma cabe no tamanho declarado (mais 1/8 e 1 KB):
  um fluxo de blocos deflate vazios não gera saída e escapava dos tetos, e um zip de 10 MB com 65 mil entradas sobre o
  mesmo fluxo pararia a carga da CID-10 por quase uma hora. A folga de 1/8 (e não de 1/1024, como a revisão sugeriu)
  aceita os zips de quem esvazia o fluxo a cada pedaço pequeno; o trabalho do zlib fica limitado pelo tamanho do zip,
  porque cada byte passa por ele uma vez só. As mensagens dão o tamanho em MB ou KB e o nome da parte sem a pasta e sem
  caracteres de controle, e o motivo vai para a tela e o histórico sem os caracteres de controle e com até 500
  caracteres. O pacote com uma parte não lida corrompida, antes recusado, agora é aceito. Impacto baixo.

Leitores do CNEFE e do CNES (L1 e L2 da conferência dos leitores; [`TERRITORIO.md`](TERRITORIO.md) e
[`ARQUITETURA.md`](ARQUITETURA.md), entrega 7):

- Corrigir agora, embora os dois leitores estejam fora dos arquivos da entrega, porque são o mesmo defeito dos achados
  3 e 4 da revisão do conjunto (a CID-10 e o CSV da migração: os valores montados letra a letra, sem teto), já em
  produção e ao alcance das contas públicas da demonstração (Gestão e Vigilância epidemiológica): o zip de 98 KB com
  uma linha de 100 MB na prévia do CNEFE derrubava a API de todas as instituições, mesmo com 1 GB de heap, e a planilha
  de profissionais do CNES com um valor entre aspas de 7,4 milhões de caracteres (um JSON de 14 MB, dentro dos 15 MB
  da rota) também, com o heap de 512 MB da produção. Decisão do orquestrador, como a da carga da SIGTAP: só os tetos,
  sem mudar o que os leitores fazem com um arquivo legítimo (em 100 mil CSVs do CNEFE e 600 mil planilhas do CNES
  gerados ao acaso, dentro dos tetos, a leitura dá o mesmo que a do código anterior). Impacto baixo.
- CNEFE (`territorio/leitor-malha.ts`): o CSV até 40 MB, cada linha até 4.096 bytes e até 250.000 linhas, conferidos nos
  bytes antes de virar texto, e o cabeçalho até 100 colunas; fora disso, 400 `ARQUIVO_INVALIDO`, como os outros defeitos
  do arquivo. Os campos saem de fatias da linha, só até a última coluna do cabeçalho. Os tetos de tamanho e de linhas
  vinham da prévia, que guardava os endereços na memória até a correção 7.1: só com o teto de linha, 37 mil linhas de 4
  KB (um zip de 529 KB) ainda derrubavam o processo. O município com mais de uns 200 mil endereços passa dos 40 MB e é
  recusado: ler o CSV aos pedaços fica para depois. Impacto baixo.
- CNES (`admin/csv.ts`, as planilhas de profissionais e de equipes): cada registro até 65.536 caracteres e até 50.000
  linhas com valor (o cabeçalho conta; 30.000 desde a correção 7.1), conferidos antes de montar os valores; fora disso,
  422 `PLANILHA_INVALIDA`, com a linha em que o registro começa. Os valores saem de fatias do texto. A planilha maior
  vai em arquivos menores, como pede a mensagem. Impacto baixo.
- Aplicação do CNEFE (`territorio/importacao.service.ts`; achado desta conferência, de antes da entrega 7): a prévia
  aceita o município de uns 200 mil endereços, mas a aplicação gravava com `createMany` em lotes de 2.000, e o Prisma
  guarda os argumentos das 100 últimas chamadas (o caso da SIGTAP). Num processo de teste com o heap de 1 GB, 50 mil
  endereços sintéticos (um zip de 870 KB) prendiam uns 460 MB depois da aplicação; com o heap de 640 MB, o processo
  caía; e 230 mil não terminavam nos 120 s da transação. Agora a gravação é um INSERT por lote com um vetor por coluna,
  como a carga da CID-10, em lotes de até 2.000 endereços e uns 128 mil caracteres (com linhas de 4 KB, uns 16 endereços
  por lote): ficam menos de 30 MB presos depois (na correção 7.1, lotes de até 250 endereços e uns 16 mil caracteres: a
  entrada abaixo). O banco fica igual (campo a campo, e o código já gravado fica de fora, como no `skipDuplicates`).
  Impacto baixo.
- Feito na correção 7.1 (a entrada abaixo): a prévia e a aplicação do CNEFE leem o arquivo linha a linha, sem a lista
  dos endereços, as linhas da prévia das planilhas do CNES vão para o armazenamento, e as prévias e aplicações do
  território e das planilhas tomam a vez do processo, como as importações da vigilância e da migração. O leitor de zip
  da malha (`unzipSync`, até 150 MB descompactados) continua no backlog. Impacto médio.

Memória das prévias do CNEFE e das planilhas do CNES (correção 7.1; [`TERRITORIO.md`](TERRITORIO.md),
[`ARQUITETURA.md`](ARQUITETURA.md) e [`RELATORIOS.md`](RELATORIOS.md), "A conta do teto"):

- Decisão do orquestrador: baixar a memória das duas prévias e da aplicação do CNEFE sem baixar os tetos da entrega 7
  (o das planilhas do CNES podia baixar para 30.000 linhas, se a memória delas no teto passasse do alvo de uns 130 MB
  de heap acima da base) e sem mudar o que um arquivo legítimo dá, e pôr essas operações na vez do processo
  (`CargasDoProcesso`, sem mudar os limites: 2 cargas no processo e 1 por instituição), com a memória baixa o bastante
  para duas delas caberem junto com o orçamento do PDF. Impacto baixo.
- CNEFE (`territorio/leitor-malha.ts` e `territorio/importacao.service.ts`): a leitura vai linha a linha, direto dos
  bytes, sem o texto inteiro e sem a lista dos endereços; na memória ficam o conjunto dos códigos já vistos e o
  endereço da vez. A prévia conta e guarda o arquivo enviado (`<id>.cnefe.zip` ou `<id>.cnefe.csv`, no lugar do JSON
  dos endereços), e a aplicação relê esse arquivo em duas passadas: a primeira acha os municípios, cuja base é
  apagada antes de gravar, como antes; a segunda grava em lotes de até 250 endereços e uns 16 mil caracteres (eram
  2.000 e 128 mil: o Prisma guarda os argumentos das 100 últimas chamadas, e com lotes menores fica menos preso).
  A leitura linha a linha trouxe quatro regras: o caractere de controle, o código do município fora dos 7 algarismos e
  mais de 100 municípios recusam o arquivo, e a linha com nível fora de 0 a 9 ou com código de mais de 40 caracteres
  fica de fora. Em 90 mil arquivos gerados ao acaso (CSV e zip), a leitura nova dá o mesmo que a da entrega 7 acrescida
  dessas regras, também nas mensagens de recusa; com os CSV públicos do CNEFE 2022 de Gurupi, Araguaína e Palmas (de 44
  a 149 mil endereços), dá o mesmo resultado, endereço a endereço, sem recusa e sem linha de fora. A prévia gravada
  antes (os endereços em JSON) recebe 422 `PREVIA_VENCIDA` na aplicação, sem trava e sem a vez; ela venceria em 24 horas
  de qualquer jeito. Impacto baixo.
- Histórico do território: a lista deixa de trazer o resumo da prévia, e o resultado vem sem os municípios e os erros
  (a tela usa só o resto). O resumo da malha, guardado com a prévia, ganhou teto: até 300 propriedades, só as de nome
  com até 80 caracteres (o limite do mapeamento), exemplos de até 100 caracteres e um aviso para as de fora.
  Impacto baixo.
- Planilhas do CNES (`admin/csv.ts` e `admin/cnes.service.ts`): a planilha com caractere de controle (menos TAB, CR e
  LF) é recusada antes de montar os valores; depois do cabeçalho, só as células das colunas conhecidas viram texto, e
  a prévia lê a planilha uma linha por vez, sem guardar a tabela; as linhas da prévia vão para o armazenamento
  (`cnes/<slug>/importacoes/<id>.linhas`), a importação guarda só o marcador, e a resposta sai em bytes, com o mesmo
  JSON de antes. O teto baixou de 50.000 para 30.000 linhas, a saída que a decisão previa; a planilha maior vai em
  arquivos menores, como pede a mensagem. A prévia gravada antes, com as linhas na importação, continua aplicável até
  30.000 linhas, lidas do banco em páginas; acima disso, 422 `PREVIA_VENCIDA`, para separar a planilha e fazer a
  prévia de novo. Impacto baixo.
- A vez: as prévias e as aplicações do território (CNEFE, GeoJSON e shapefile) e das planilhas do CNES (profissionais
  e equipes) tomam a vez no começo do serviço e a soltam no fim, com qualquer resposta. Com mais rotas na vez, o 409
  `IMPORTACAO_SERVIDOR_OCUPADO` fica mais frequente com uso ao mesmo tempo, e as contas públicas da demonstração podem
  ocupar uma das duas vagas. Impacto baixo.
- Descartados: (1) baixar os tetos do CNEFE para 14 MB e 80 mil linhas, que deixavam de fora municípios do Tocantins
  que a entrega 7 aceitava; (2) guardar a prévia em NDJSON comprimido, um formato novo, com cabeçalho e versão, quando
  o próprio arquivo enviado já serve de fonte para a aplicação; (3) pesar cada carga pela memória que usa, que mexeria
  na vigilância, no faturamento e na migração, o que hoje funciona. Impacto baixo.
- Medido na API compilada (com o heap de 512 MB da produção e três instituições conectadas) e pela rota (a API dos
  testes, com uns 494 MB livres no heap), no teto aceito: 250 mil endereços curtos com todos os campos, ou com
  códigos de 40 caracteres, 10.500 linhas perto de 4 KB e 100 municípios; e a planilha de 29.999 linhas,
  com o nome acentuado, até perto dos 15 MB do corpo, também com muitas colunas por linha. A prévia do CNEFE usa até
  uns 50 MB de heap acima da base, e a aplicação uns 90 a 100 MB na API compilada (de uns 105 a 147 pela rota, com o
  lixo), em uns 6 a 12 s, com quase nada preso depois; seis prévias seguidas não sobem a base. A prévia das planilhas
  usa até uns 50 MB (até uns 60 pela rota), e duas ao mesmo tempo, de instituições diferentes, de uns 75 a 90 pela rota;
  a aplicação de 29.999 linhas válidas, uns 110 na API compilada (pela rota, com uns 40 a 50 MB vivos, o heap sobe a uns
  160 a 175 antes da coleta completa), com quase nada preso depois. O histórico com 50 resumos de prévias grandes já
  gravados responde em menos de 10 KB. Duas dessas operações de instituições diferentes ao mesmo tempo (as aplicações
  das planilhas, de prévias feitas depois da correção 7.1), com 150 MB presos no lugar do PDF e os argumentos guardados
  pelo Prisma de uma aplicação anterior, cabem no heap, e um terceiro pedido recebe 409 (a conta em
  [`RELATORIOS.md`](RELATORIOS.md)). Impacto baixo.
- O alvo de uns 130 MB de heap acima da base foi conferido na API compilada, que é o que roda na produção: lá, a
  aplicação do CNEFE no teto aceito fica em uns 90 a 100 MB. Pela rota, ela passa dos 130 MB em parte das medidas (até
  uns 147, com códigos de 40 caracteres), pelo lixo que o heap maior dos testes demora a recolher; o heap vivo fica
  abaixo de 30 MB. Baixar mais pediria outro jeito de guardar os códigos já vistos, sem ganho na produção. Impacto
  baixo.

Relatórios (PENDENCIAS 178, 181, 179 e 116; [`RELATORIOS.md`](RELATORIOS.md), decisões 101 a 104):

- O PDF dos relatórios cabe na memória pela folha compactada e pelo teto do peso, e não só pelo teto das linhas. Cada
  folha pronta vira os bytes já comprimidos, com as chaves fixas das três fontes; foi adotada porque passou no
  critério da equipe: o heap retido por unidade caiu de uns 2,1 KB para uns 0,03 KB no AG02 do ano, e o texto e o
  número de folhas não mudaram no AG02, no AG09 e no construtor. Com isso, o `TETO_PESO_PDF` foi recalibrado para o
  mesmo orçamento de 150 MB: 200.000 (dois terços do orçamento divididos pelo pior caso medido, 0,5 KB por unidade nas
  folhas só com o cabeçalho do grupo), e não os uns 70.000 da conta sem a compactação. Acima dele, 422
  `LINHAS_DEMAIS` com o motivo (`peso`, ou `paginas` quando só os grupos passam do teto) e a mensagem que aponta o
  XLSX e o CSV; o teto de 30.000 linhas continua. Impacto baixo: o AG02 e o AG09 do ano cabem; o construtor com muitas
  colunas para antes (com 40 colunas, em 4.878 linhas), e o XLSX e o CSV levam tudo.
- Um PDF por vez no processo inteiro (todas as instituições), tomada no baixar antes de exportar e solta depois do
  `arquivo()`, com o prazo de 60 s contando a espera; por instituição, continuam 2 relatórios. O desenho cede a vez ao
  laço de eventos a cada 100 linhas, grupos ou folhas (o motor já esperava o escritor, a condição da decisão), e a
  maior pausa do AG02 do ano caiu de 2,8 s para 0,1 s. A revisão mostrou que a vez do processo, tomada antes da vaga
  da instituição, fica presa enquanto o PDF espera a vaga da própria instituição, e que a fila não limita os PDFs por
  instituição: a equipe manteve a ordem decidida, registrou o risco (sem limite de pedidos nas rotas, quem enche a
  própria fila e pede um PDF barra os PDFs das outras instituições, até 60 s a cada pedido) e deixou para decidir se a
  vez passa para depois da vaga e se a fila fica com no máximo 1 PDF por instituição. Impacto baixo: um PDF grande
  espera o outro (de 12 a 14 s o maior aceito), e o XLSX e o CSV não esperam.
- A aba Totais do XLSX escreve o grupo sem valor pelo critério do PDF (`textoDasPartes(...).temValor`): "Sem
  profissional" na coluna do campo do nível, na linha do grupo e nas dos grupos de dentro dele, sem o texto fixo do
  começo do cabeçalho, e com o código vazio. Impacto baixo.
- Repetir um relatório fixo pelo histórico traz todos os filtros sem guardar os valores do formulário:
  `formularioDaExecucao` faz o caminho de volta do `aplicarFormulario` a partir da especificação gravada; o vazio volta
  vazio, e o campo com máscara volta só com os dígitos. O que a definição de hoje não tem deixa o formulário
  incompleto, com o aviso, até "Voltar aos padrões"; o escolhido que não está na lista de quem repete aparece como
  "Item fora da sua lista", com o aviso no próprio campo (na revisão, o aviso saiu do alto do formulário para o campo).
  A limpeza futura do prazo de guarda de `report_runs` precisa marcar a execução mascarada, que a repetição trata como
  incompleta. Impacto baixo.
- O logotipo fica numa tabela de uma linha no banco da instituição (`institution_logo`), e não no `tenants.settings`
  do mestre, que é lido inteiro a cada resolução do catálogo. A gestão o troca em Administração > Instituição
  (`parametros.gerir`); a opção só pela plataforma (`PUT` e `DELETE /platform/tenants/:id/logo`, sem tela) foi
  comparada e descartada: o logotipo é da instituição, e cada troca dependeria da equipe. Por isso o "Quem" da
  pendência passou a ser a gestão da UNIRG, que envia em Administração > Instituição, com a equipe ajudando se pedirem.
  O upsert e a trilha (só o resumo, com o sha256) vão na mesma transação, no modelo de `documents.controller.ts`. A aba
  é carregada sob demanda (`next/dynamic`), para o zod de `@omnisaude/shared/relatorios` não pesar no começo da
  Administração. Impacto baixo.
- O arquivo do logotipo é conferido pelo conteúdo: PNG ou JPEG pela assinatura, até 300 KB, até 600 pixels no lado maior
  (lidos do cabeçalho; a imagem maior é recusada com mensagem, e não reduzida), os dados do PNG no tamanho exato que o
  cabeçalho declara (contra a bomba de descompressão, que o pdf-lib aceitava e que custava até 1,1 s a cada PDF) e um
  embed de teste; a falha é 400 `LOGOTIPO_INVALIDO`. Na revisão, a conferência passou a recusar também o que um logotipo
  não usa e que o leitor de PNG do pdf-lib abre sem limite: a animação (APNG), a paleta acima de 256 cores, um segundo
  IHDR e o arquivo sem o IEND no fim (com um tEXt sem o byte nulo, o pdf-lib ficava num laço sem fim, que travava o
  processo inteiro já no envio). A prévia da tela mostra a imagem como o PDF a desenha, sem girar pela orientação do
  EXIF. Na revisão do conjunto, o JPEG passou a ser gravado limpo, só com o que a decodificação usa: ele vai cru para
  cada PDF, e o EXIF de uma foto de celular (a localização, o aparelho), o XMP, os comentários e o que vem depois do fim
  do arquivo iam junto em todo relatório. Impacto baixo: os PNG de um programa de imagem e os JPEG continuam aceitos.
- No PDF, o logotipo fica no canto de cima à esquerda de toda página, no maior tamanho que cabe em 110 × 32 pt, sem
  deformar; só as linhas que começam ao lado dele ficam recuadas (a correção da crítica, que evita cortar os filtros).
  Os documentos clínicos (a guia, a receita e o atestado) ficam para depois, com a mesma tabela. Impacto baixo.

Atendimento e encaminhamentos (PENDENCIAS 152, 153 e 204; [`ATENDIMENTO.md`](ATENDIMENTO.md)):

- A troca de preceptor fica no histórico do atendimento (`encounter_events`, da `0042`, no molde de
  `appointment_events` e `referral_events`) como `PRECEPTOR_TROCADO`, com o motivo, na mesma transação do preceptor
  novo; o banco exige o usuário e um motivo não vazio na troca. O motivo é texto livre: fica na tabela, como
  `cancel_reason` e `late_entry_reason`, e não vai para a trilha, que guarda os ids e o `eventoId`. O painel traz cada
  troca (quando, quem trocou, de quem, para quem e o motivo), e o cabeçalho mostra a marca "Preceptor trocado". As
  trocas de antes da `0042` não são reconstruídas (o motivo nunca foi gravado), e a tabela não vai ao BI (sem GRANT ao
  `omni_bi`). Impacto baixo.
- A assinatura com o rodapé é uma opção do `renderDocument` (`assinaturaComORodape`), ligada só na guia de referência:
  o desenho de hoje fica intacto, e só com a opção se mede o fim e se abre a folha seguinte (a saída mais segura da
  crítica). O sha256 do conteúdo de cada folha (a receita longa com e sem o campo da assinatura digital, a guia longa
  sem a opção) prova que os outros documentos não mudam. A opção vale só no documento sem o campo da assinatura
  digital: ligá-la noutros pede medir também esse campo (backlog). Impacto baixo.
- No acompanhamento do encaminhamento externo, a emissão é o dia mais antigo entre o registro do encaminhamento
  (`created_at`) e o início do atendimento de origem (`started_at`); sem atendimento, só o registro. A comparação é
  pelo dia, no fuso da instituição: no mesmo dia, uma hora anterior à da emissão passa. Vale para a realização (também
  a informada com a contrarreferência) e para a data marcada, e confere só a data enviada, nunca a já gravada. Na
  correção, o dia fora dos anos da tela (1900 a 2200) passou a ser recusado também na API, a mensagem passou a dizer
  "antes do início do atendimento de origem" quando o dia vem dele, e o documento do módulo passou a dizer que o
  atendimento deixado aberto de um dia anterior não tem limite de dias. Esse caso e o registrado com data passada
  ainda podem dar dias negativos no construtor (na fonte Encaminhamentos de [`RELATORIOS.md`](RELATORIOS.md) e em
  [`PENDENCIAS.md`](PENDENCIAS.md)). Impacto baixo.

Telas: os avisos e a lista de espera (U1 e U3; [`AGENDA.md`](AGENDA.md), seção 10 e decisão 41):

- O aviso (`toast`) passou a ser um componente próprio (a opção (a) do desenho): o erro fica até a pessoa fechar (o ×
  ou o Esc), e o sucesso e a informação ficam 5 s, com pausa sob o ponteiro e o foco. Dois anunciadores ocultos,
  montados desde a carga: o assertivo para o erro e o educado para o resto, cada aviso falado uma vez, com o tipo
  antes do texto; no máximo 3 erros à vista (o quarto tira o mais antigo), e a repetição junta num cartão. A crítica
  via impacto médio no "o erro fica até fechar", porque o texto pode ter nome de paciente e o computador da recepção é
  compartilhado; a equipe decidiu com a mitigação: os avisos saem na saída, no 401 e na troca de lotação aceita (a
  recusada os mantém), e, na saída e no 401 com a sessão aberta, a sessão dos avisos termina, e o que uma tela dela
  ainda pedir depois não entra. Por isso a tela de entrada deixou de mostrar o "Sessão encerrada" depois do 401 (um
  aviso próprio da tela de entrada está no backlog). Impacto baixo, com a mitigação.
- Nas camadas modais do Radix (os diálogos, a gaveta do encaminhamento, a do menu, a busca global, o painel de POPs e
  a troca de lotação), o clique no aviso nunca conta como clique fora (também no cartão que o × acabou de tirar), e o
  Esc vem em duas etapas: primeiro o aviso que chegou depois da abertura, depois a camada (o de antes fica). A pilha
  sobe, por uma variável CSS, acima das barras fixas do rodapé (o Gerar atendimentos, a Validação, o construtor, a
  gaveta do encaminhamento) e do rodapé do diálogo ou da gaveta, quando passaria por cima dele. Ao fechar um aviso, o
  foco vai ao × do seguinte ou do anterior; sem outro, a quem tinha o foco, se continua habilitado, ou ao conteúdo.
  Impacto baixo.
- A pilha de avisos sobe pela posição da barra fixa do rodapé, e não pela altura dela. A suíte no navegador achou, no
  Gerar atendimentos com a lista curta, a barra no meio da janela (onde a página acaba) e a pilha sobre o Registrar
  chegada. A folga passou a ser a mesma do rodapé das camadas: nada quando a pilha fica à direita da barra ou cabe
  embaixo dos botões dela (pode ficar sobre o espaçamento de baixo da barra, onde não há botão); nos outros casos, do
  topo da barra até o fim da janela. Com a pilha erguida por uma barra da página, a folga da rolagem leva também a pilha
  e mais 24 px: o campo que recebe o foco pelo Tab rola para cima dela (WCAG 2.4.11). O fim da página ganha a altura da
  pilha (`--avisos-sobre-a-pagina`, no fim de `#conteudo`), para as últimas linhas saírem de baixo dela. As barras são
  medidas de novo na rolagem, quando a página, a barra ou a janela mudam de tamanho e quando a pilha muda. Impacto
  baixo.
- No Gerar atendimentos, o Registrar chegada do lote e o Chegada da linha ficam ocupados sem desabilitar enquanto a API
  responde: `aria-busy` e `aria-disabled`, e o clique repetido não faz nada. Desabilitado, o Chromium tirava o foco do
  botão, e depois da recusa quem usa o teclado ficava no corpo da página, porque o aviso não devolve o foco (a revisão
  da suíte achou). É o mesmo `BotaoOcupavel` da tela de relatórios, que passou para `components/ui/button.tsx`. A
  Validação ainda usa o botão desabilitado (pendência da entrega 7). Impacto baixo.
- O item da lista de espera com a vaga oferecida diz o dia, a hora e a agenda; na agenda por ordem de chegada, só o
  turno, sem o número da ficha, que a marcação não garante (ela dá a menor ficha livre do turno), e o encaixe dito
  (`encaixe` na `VagaOfertada`). A linha aparece só no `OFERTADO`, e o Agendar com a vaga oferecida já escolhida ficou
  para depois (backlog). Impacto baixo.

Suíte no navegador (U2; PENDENCIAS 113 e 154; [`ARQUITETURA.md`](ARQUITETURA.md) e [`PUBLICACAO.md`](PUBLICACAO.md)):

- A suíte usa o playwright-core 1.63.0 e o axe-core 4.14.1 (versões exatas, só para desenvolvimento, no `package.json`
  da raiz) dentro do Vitest, o mesmo executor das outras suítes, numa configuração própria fora do `npm test`
  (`vitest.navegador.config.ts`, com os atalhos dos pacotes em `vitest.atalhos.ts`, os mesmos do `vitest.config.ts`); o
  `npm run test:navegador` gera as telas (o `build:web` da Cloudflare) e roda a suíte. O @playwright/test não entrou: a
  suíte usa o harness dos testes da API, no próprio processo, e o mesmo executor. Um arquivo por vez
  (`fileParallelism: false` na raiz da configuração, onde o Vitest lê a opção), com 60 s por teste e 180 s para subir.
  Sem o PostgreSQL dos testes, a suíte falha em vez de pular: cada arquivo para na subida com a mensagem de falha do
  ambiente, e o `npm run test:navegador` sai com erro. Impacto baixo.
- A matriz do axe (as regras do axe de WCAG 2.0 e 2.1, níveis A e AA, e a de WCAG 2.2, o tamanho do alvo, de nível AA:
  `TAGS_WCAG`, em navegador.ts) varre 40 estados das telas da fase, com os papéis de recepção, médica, gestora e
  acadêmica (também as abas, o editor da grade, as gavetas, o menu do tablet, o Remarcar, o Cancelar e a troca de
  lotação), no computador (1366×860, o tamanho do teste de fumaça da publicação) e nos tablets em pé e deitado (768×1024
  e 1024×768, com toque): 118 varreduras (o menu do tablet, só no tablet em pé). Falha na violação nova, na rolagem
  lateral de mais de 1 px e na exceção que deixa de acontecer; as incompletas do axe só entram no relatório, com a rota
  e o tamanho de cada varredura. Os testes de foco rodam em 1366×860 e 768×1024; os dos avisos, em 1366×860 (os três
  erros à vista também em 768×1024, e o menu do tablet só nele), com o Marcar ainda em 1280×720, 1366×768 e 390×844. O
  celular na matriz e nos testes de foco ficou para depois (pendência da entrega 7). Impacto baixo.
- O relógio fica em hoje às 13:00 no fuso da instituição, na API (`AgendasService.agora`) e no navegador (o relógio do
  Playwright: fixo, ou instalado nos testes que andam com o tempo), e cada arquivo sobe bancos próprios, com a carga de
  demonstração (fictícia) e os dados que a suíte cria pela API, só sintéticos. O dia é o de verdade: em feriado
  nacional, a agenda fecha o dia, e a suíte, sem as vagas de hoje, para antes, com a mensagem (pendência da entrega 7).
  Sem nova tentativa automática; a espera é pela tela pronta (o marcador da tela à vista, sem `aria-busy` nem o giro, o
  DOM parado por 300 ms e as animações terminadas), nunca por tempo fixo nem pela rede parada. O teste de foco nunca
  aceita o foco no corpo da página. Impacto baixo.
- As exceções do axe ficam em `apps/web/test-navegador/excecoes.ts`, cada uma casada pela regra, pelo estado da matriz,
  pelo tamanho e por um seletor estável (nunca o alvo bruto do axe, que muda com os ids gerados), com o motivo e o item
  da [`PENDENCIAS.md`](PENDENCIAS.md) que a resolve; a que deixa de acontecer num estado varrido faz a suíte falhar,
  para sair da lista. A lista começou e ficou vazia: as seis violações achadas eram baratas e foram corrigidas (o
  contraste do aviso de acesso restrito, na tela de entrada, o nome do botão da busca e o do Desfazer chegada, o nome da
  célula da semana na ordem do texto visível, os espaços entre os textos da célula e o alvo dos links do resumo de erros
  do cadastro). Impacto baixo.
- Rodar a suíte antes de cada publicação: o `npm run test:navegador` passa a ser um passo da publicação
  ([`PUBLICACAO.md`](PUBLICACAO.md), "Atualizações e operação"), na máquina de quem publica, e tem de passar inteiro
  (uns 6 minutos). Publicar sem ele só numa correção urgente ou com o ambiente falhando (o Chromium ou o banco dos
  testes fora do ar, ou o feriado nacional, em que a suíte para de propósito), com o motivo e o que foi conferido à mão
  no registro da publicação, e a suíte rodada logo depois, com o resultado registrado. Não há verificação automática no
  repositório que a rode em outro lugar (backlog). Impacto médio (decisão de processo da equipe): muda o processo de
  publicação, acrescenta uns 6 minutos e depende do PostgreSQL dos testes e do Chromium da máquina de quem publica; a
  regra da publicação sem a suíte existe para uma correção urgente não ficar presa à máquina de quem publica.

Do orquestrador (testes):

- O teste de desempenho da importação da vigilância (`apps/api/test/vigilancia-importacao-banco.test.ts`) passou a
  aumentar a espera do pedido (`ImportacaoService.esperaMs = 200_000`, devolvida no fim do arquivo). Com a máquina
  ocupada por outras suítes, a aplicação das 60 mil linhas passava dos 20 s e a API respondia 202 em vez de 200. O
  teste mede o heap e o laço de eventos, não a velocidade. Impacto baixo.
