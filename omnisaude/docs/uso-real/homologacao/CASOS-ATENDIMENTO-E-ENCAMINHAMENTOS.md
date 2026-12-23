# Casos de homologação: atendimento e encaminhamentos

Este caderno confere, com a entrega 7, três funções do módulo "Gestão da Saúde" do Assessor Público: "Gerar
Atendimentos" (a chegada que abre o atendimento e o fechamento do dia), "Atendimento" (a lista do profissional, o
registro até a assinatura, o encerramento, o acadêmico com o preceptor) e "Encaminhamentos" (o interno, o externo com a
guia de referência e o acompanhamento). Executam a recepção, a médica, a enfermeira, a psicóloga, o acadêmico, a
preceptora e a gestão, cada um com a própria conta. Leva cerca de 4 horas e meia num dia útil, mais 15 minutos no dia
útil anterior. Roda na instituição de treino, nunca na UNIRG ([../VIRADA.md](../VIRADA.md): dado fictício não entra
lá). As contas, a preceptoria, a CID-10, as agendas e o destino interno "Psicologia" são os que a carga de treinamento
deixa ([../TREINAMENTO.md](../TREINAMENTO.md), seções 2.2 e 2.3). Os agendamentos e os atendimentos são criados na
hora, com as pessoas fictícias da seção 3 do mesmo guia, como diz cada "Preparar". A regulação própria
(`regulacaoEnabled`) e a IA dos relatórios (`iaRelatoriosEnabled`) estão desligadas na UNIRG e na instituição de
treino: não são testadas aqui. O HOM-ATD-35 só confere que a regulação não aparece.

## Antes de começar

- Os passos de cada tela estão nos guias: [../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md) (marcar, chegada, fechar o dia,
  comprovantes, encaminhamentos), [../GUIA-PROFISSIONAL.md](../GUIA-PROFISSIONAL.md) (registro, documentos,
  encaminhar), [../GUIA-ACADEMICO-PRECEPTOR.md](../GUIA-ACADEMICO-PRECEPTOR.md) e
  [../GUIA-GESTAO.md](../GUIA-GESTAO.md). Os casos dizem só o que conferir.
- No dia útil anterior, a recepção marca e deixa assim: "Carla Treino Nunes" (pessoa 3) na agenda da "Médica Treino
  B", com a chegada registrada e o atendimento aberto; "Marcos Treino Freitas" (pessoa 13) na agenda da "Médica Treino
  A", sem chegada. Ninguém fecha esse dia (HOM-ATD-09 fecha).
- No dia, antes da hora de começar, a recepção marca os agendamentos de hoje da tabela abaixo, em "Primeira
  consulta". Ninguém registra chegada antes do caso que pede.
- Os casos do acadêmico usam três das contas "Acadêmico Treino": duas com o CBO 225125 ("acadêmico de medicina 1" e
  "acadêmico de medicina 2") e uma com o CBO 251510 ("acadêmico de psicologia"). O guia de treinamento diz só "Dois de
  cada curso" ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.2): anote antes qual letra é de qual curso. Onde o
  resultado esperado traz `<acadêmico de medicina 1>`, a tela mostra o nome da conta.
- Os avisos de sucesso somem em 5 segundos. Os avisos de erro ficam até fechar no "×" ou com Esc: anote o texto.
- Anote, em cada caso, o número do atendimento (nº) e o protocolo do encaminhamento (ENC-2026-…).
- Caso que não passa: anote o passo, o texto exato da tela e a hora. Não refaça com a conta de outro papel.
- No fim do dia, a gestão deixa a instituição de treino limpa ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3,
  passo 8).

| Pessoa ([../TREINAMENTO.md](../TREINAMENTO.md), seção 3) | Agendamento | Casos |
|---|---|---|
| 1 "Ana Treino Rocha" | hoje, "Médica Treino A", manhã | 01, 10, 12 a 15, 18, 35 |
| 2 "Bruno Treino Matos" | hoje, "Médica Treino A", manhã | 02, 07 |
| 3 "Carla Treino Nunes" | dia útil anterior (aberto) e hoje, "Médica Treino B", no último horário da tarde | 03, 07, 11 |
| 4 "Davi Treino Lopes" | hoje, "Médica Treino A", manhã | 02, 20 a 24 |
| 5 "Elisa Treino Prado" | hoje, "Enfermeira Treino B", manhã | 02, 15 |
| 6 "Fábio Treino Reis" | hoje, "Médica Treino A", manhã | 02, 25 |
| 7 "Gabriela Treino Souto" | hoje, "Psicóloga Treino B", manhã | 02, 20, 26 |
| 8 "Hugo Treino Barros" | hoje, "Médica Treino B", manhã | 02, 11, 17 |
| 9 "Íris Treino Campos" | hoje, "Médica Treino B", manhã | 02, 27 |
| 10 "João Treino Dantas" | hoje, "Médica Treino B", manhã | 02, 29 a 31, 34, 35 |
| 11 "Kátia Treino Moura" | hoje, "Médica Treino A", no último horário da tarde | 02, 05, 06 |
| 12 "Lucas Treino Pires" | hoje, "Psicóloga Treino A", manhã | 02, 07 |
| 13 "Marcos Treino Freitas" | dia útil anterior, "Médica Treino A", sem chegada | 09, 19, 31 |
| 14 "Nair Treino Queiroz" | hoje, "Médica Treino B", no primeiro horário, antes da hora de começar | 06, 08 |
| 15 "Otávio Treino Brandão" | hoje, "Médica Treino B", manhã | 02, 07, 28, 32 |
| 16 "Paulo Treino Seixas" | sem agendamento no começo (HOM-ATD-04 marca) | 04, 06 |
| 17 "Quitéria Treino Alves" | sem agendamento | 18 |
| 18 "Renato Treino Gomes" | hoje, "Médica Treino A", manhã | 02, 16 |

## Gerar Atendimentos

### HOM-ATD-01 — A chegada de um agendado abre o atendimento
- Função do legado: Gerar Atendimentos
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: o agendamento de hoje da "Ana Treino Rocha" na agenda da "Médica Treino A", sem chegada. A pessoa não tem
  atendimento aberto.
- Passos:
  1. No menu, abra "Gerar atendimentos". Na aba "Chegadas", o campo "Dia" mostra hoje.
  2. Em "Profissional", escolha "Médica Treino A".
  3. Na linha da "Ana Treino Rocha", clique em "Chegada".
- Resultado esperado: aparece "Chegada de Ana Treino Rocha registrada (atendimento nº N)." (anote o N). A linha passa a
  "Chegou", sai do chip "A chegar" e entra em "Presentes". Ela ganha os botões "Comprovante" e "Desfazer chegada". Com a
  conta "Médica Treino A", em "Atendimentos", a pessoa aparece com o nº N e a situação "Aguardando".
- Conferido: `apps/web/src/components/gerar-atendimentos/regras.ts:262-268` (mensagemDaChegada) e
  `apps/web/src/components/gerar-atendimentos/tabela.tsx:65-92` (os botões da linha);
  `packages/shared/src/atendimento.ts:607-647` (situacaoNoDia e FILTROS_DO_DIA); teste da API
  `apps/api/test/gerar-atendimentos.test.ts`, "a chegada em lote: registrada, já registrada e recusada…" (rodado em
  22/12/2026, passou).

### HOM-ATD-02 — Chegada em lote, com a confirmação a partir de 10
- Função do legado: Gerar Atendimentos
- Quem executa: recepção
- Prioridade: essencial
- Preparar: os agendamentos de hoje das pessoas 2, 4 a 12, 15 e 18, sem chegada (são 12). Faça este caso logo no
  começo do dia: quem fica sem chegada depois do horário vira falta no HOM-ATD-06.
- Passos:
  1. Em "Gerar atendimentos", aba "Chegadas", deixe "Profissional" em "Todos" e clique no chip "A chegar".
  2. Marque a caixa de cada uma das 12 pessoas. "Selecionar os a chegar" (Alt+A) marca todos os que podem chegar:
     desmarque quem não é da lista. A barra de baixo mostra "12 selecionados".
  3. Clique em "Registrar chegada (12)".
  4. No diálogo "Registrar as chegadas", clique em "Registrar as 12 chegadas".
- Resultado esperado: o diálogo pergunta "Registrar a chegada de 12 pessoas? Cada uma abre um atendimento." e avisa
  "Desfazer é um a um, com o motivo (Desfazer chegada, na linha de cada pessoa).". Depois, o quadro do resultado diz
  "12 chegadas registradas." e lista cada pessoa com "Chegada registrada" e o nº do atendimento. As 12 linhas passam
  para "Presentes". Com 9 ou menos marcados, a chegada vai sem o diálogo.
- Conferido: `apps/web/src/components/gerar-atendimentos/regras.ts:187-217` (precisaConfirmar, perguntaDoLote,
  EXPLICACAO_DO_LOTE, resumoDoLote) e `dialogos.tsx:66-90`; teste da web
  `apps/web/test/atendimento-fluxos-regras.test.ts`, "o pedido vai na ordem do dia, sem repetir, até o limite; a partir
  de 10, confirma antes"; teste da API `gerar-atendimentos.test.ts`, "a chegada em lote: …, cada uma na sua transação"
  (rodados em 22/12/2026, passaram).

### HOM-ATD-03 — A pessoa com atendimento aberto não chega de novo
- Função do legado: Gerar Atendimentos
- Quem executa: recepção
- Prioridade: importante
- Preparar: "Carla Treino Nunes" com o atendimento do dia útil anterior ainda aberto e o agendamento de hoje sem
  chegada.
- Passos:
  1. Em "Gerar atendimentos", aba "Chegadas", na linha da "Carla Treino Nunes", clique em "Chegada".
  2. No quadro do resultado, clique em "Resolver o atendimento nº M".
- Resultado esperado: o aviso de erro "Chegada de Carla Treino Nunes não registrada: A pessoa já tem atendimento aberto
  nesta unidade: encerre, cancele ou marque a evasão antes. Atendimento aberto nº M." fica até ser fechado. O quadro do
  resultado mostra a pessoa com "Não registrada" e "Aberto que impede: atendimento nº M". "Resolver…" leva à aba
  "Fechar o dia", com o nº M na busca dos abertos. O agendamento de hoje continua em "A chegar".
- Diferença para o legado: um atendimento aberto por pessoa na unidade, como regra (docs/ATENDIMENTO.md, decisão (i)).
  Se o legado deixava abrir dois: (a confirmar).
- Conferido: `packages/shared/src/atendimento.ts:592-600` (decidirChegada) e
  `packages/shared/src/atendimento-api.ts:1051` (a mensagem);
  `apps/web/src/components/gerar-atendimentos/regras.ts:262-268` e `resultado.tsx:63-76`;
  `apps/web/src/app/(app)/atendimentos/gerar/page.tsx:178-190` (a recusa da linha mostra o resultado) e `:206-210` (o
  "Resolver"); testes `apps/api/test/atendimento.test.ts`, "chegada: … outro aberto recusa (409 ATENDIMENTO_ABERTO)", e
  `apps/web/test/atendimento-fluxos-telas.test.ts`, "o resultado do lote: …, com o aberto que impede e o "Resolver""
  (rodados em 22/12/2026, passaram).

### HOM-ATD-04 — O acolhido sem agendamento que tem agendamento hoje fica com um atendimento só
- Função do legado: Gerar Atendimentos
- Quem executa: recepção
- Prioridade: importante
- Preparar: "Paulo Treino Seixas" sem atendimento aberto e sem agendamento hoje.
- Passos:
  1. Em "Recepção", acolha a pessoa sem agendamento, com "Tipo de atendimento" em "Ambulatorial"
     ([../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md), seção 9). O aviso "Paulo Treino Seixas acolhido(a)." não traz o
     número: anote o nº do atendimento (N) na aba "Comprovantes" da "Recepção", na linha "nº N · Sem agendamento ·
     Ambulatorial".
  2. Ninguém assume esse atendimento. Marque para a pessoa um horário de hoje na agenda da "Médica Treino A".
  3. Em "Gerar atendimentos", aba "Chegadas", clique em "Chegada" na linha do "Paulo Treino Seixas".
- Resultado esperado: "Chegada de Paulo Treino Seixas registrada (atendimento nº N)." com o mesmo N do passo 1. Na
  conta "Médica Treino A", em "Atendimentos", há um atendimento só da pessoa. No cabeçalho dele aparece a linha
  "Agendamento:" com o agendamento de hoje.
- Conferido: `packages/shared/src/atendimento.ts:592-600` (decidirChegada: o avulso de hoje do mesmo tipo, sem
  responsável, é ligado); `apps/web/src/components/agenda/agendamentos-regras.ts:819-822` (o aviso do acolhimento, sem o
  nº) e `apps/web/src/components/atendimento/comprovantes.tsx:75` (a linha com o nº); testes
  `apps/api/test/atendimento.test.ts`, "chegada: sem aberto abre com o tipo da agenda; o avulso de hoje que combina é
  ligado…", e `apps/api/test/atendimento-concorrencia.test.ts`, "a chegada e o acolhimento sem agendamento da mesma
  pessoa ao mesmo tempo abrem um atendimento só…" (o primeiro rodado em 22/12/2026, passou).

### HOM-ATD-05 — Desfazer a chegada registrada por engano
- Função do legado: Gerar Atendimentos
- Quem executa: recepção
- Prioridade: essencial
- Preparar: "Kátia Treino Moura" chegou no HOM-ATD-02. Ninguém escreveu no atendimento dela.
- Passos:
  1. Em "Gerar atendimentos", aba "Chegadas", na linha da "Kátia Treino Moura", clique em "Desfazer chegada".
  2. Leia a lista "O que vai acontecer".
  3. Clique em "Desfazer a chegada" sem escrever o motivo. Depois escreva "Chegada marcada na pessoa errada" em
     "Motivo de desfazer a chegada" e clique de novo.
- Resultado esperado: o diálogo "Desfazer a chegada" diz "A pessoa não chegou de fato (chegada registrada por
  engano).". A lista diz que o atendimento nº N é cancelado e sai dos abertos, que o agendamento nº … "volta para
  Agendado (ou Confirmado, se a presença tinha sido confirmada), com a mesma vaga" e que "A chegada pode ser registrada
  de novo". Sem motivo, o campo pede "Informe o motivo". Com ele, aparece "Chegada desfeita e atendimento cancelado." e
  a linha volta para "A chegar". O botão só existe até 7 dias depois do agendamento.
- Conferido: `apps/web/src/components/gerar-atendimentos/regras.ts:291-298` e `dialogos.tsx:207-227`;
  `apps/web/src/components/atendimento/regras.ts:326-330` (mensagemDoCancelamento);
  `packages/shared/src/atendimento.ts:210-249` (RECUSAS_CANCELAMENTO, o prazo) e `:497` (validarMotivo); testes
  `apps/api/test/atendimento.test.ts`, "cancelar: as recusas (rascunho de outro, registro assinado, prazo)…", e
  `apps/api/test/atendimento-bordas.test.ts`, "desfazer a chegada do confirmado: volta a confirmado no mesmo horário…"
  (rodados em 22/12/2026, passaram).

### HOM-ATD-06 — Fechar o dia lança as faltas e mostra o resumo
- Função do legado: Gerar Atendimentos
- Quem executa: recepção (a gestão também fecha)
- Prioridade: essencial
- Preparar: depois do HOM-ATD-02 e do HOM-ATD-05, ainda de manhã. O horário da "Nair Treino Queiroz" já passou, sem
  chegada. Os outros agendados de hoje sem chegada têm o horário por vir: a Carla e a Kátia, no último horário da
  tarde (o Paulo já chegou no HOM-ATD-04).
- Passos:
  1. Em "Gerar atendimentos", abra a aba "Fechar o dia" (o "Dia" é hoje).
  2. Leia os quatro números da prévia.
  3. Clique em "Lançar a falta e fechar o dia" e leia a confirmação. Confirme.
  4. Volte à aba "Chegadas" e clique no chip "Faltas".
- Resultado esperado: a prévia mostra "Faltas a lançar" 1, "Ainda no horário" (2, a Carla e a Kátia, se a unidade não
  tem outros agendados hoje), "Abertos do dia" e "Pendentes de antes" (ao menos 1: o atendimento da Carla, do dia útil
  anterior). A confirmação diz "1 agendado sem chegada vira falta." e "Quem chegar depois, no mesmo dia, entra pela
  chegada tardia (a falta se desfaz com o motivo).". Depois aparece "Dia fechado: 1 falta lançada." e o "Resumo do
  fechamento", com "Agendados", "Chegadas", "Faltas do dia" ("1 (1 lançada agora)"), "Realizados", "Aguardando o
  preceptor", "Encerrados sem registro", "Cancelados", "Evasões", "Deixados abertos" e "Pendentes de dias anteriores". O
  alto da tela diz "Fechado às HH:MM por Recepção Treino A." e a aba vira "Fechar o dia (fechado)". A Nair aparece em
  "Faltas", com "Faltou".
- Conferido: `apps/web/src/components/gerar-atendimentos/regras.ts:334-399` (números, rótulo do botão, avisos, texto do
  fechado, resumo) e `fechar-dia.tsx:200-222`; testes `apps/api/test/gerar-atendimentos.test.ts`, "o fechamento do dia:
  a prévia, só as vencidas viram falta, o resumo, idempotente…", e `apps/web/test/atendimento-fluxos-regras.test.ts`, "o
  dia fechado: "Fechado às 18:02 por <nome>", as vezes, a mensagem e o resumo" (rodados em 22/12/2026, passaram).

### HOM-ATD-07 — Os abertos no fechamento: encerrar, cancelar, evasão ou deixar aberto
- Função do legado: Gerar Atendimentos
- Quem executa: recepção (antes, a "Médica Treino A" prepara o do Bruno)
- Prioridade: essencial
- Preparar: no fim do dia, depois dos casos que usam estes atendimentos. A "Médica Treino A" assume o do "Bruno Treino
  Matos", escreve e assina o SOAP, sem encerrar. "Lucas Treino Pires" aberto, sem registro. "Carla Treino Nunes"
  aberta desde o dia útil anterior, sem registro (depois do HOM-ATD-11). "Otávio Treino Brandão" aberto, com o SOAP
  assinado (depois do HOM-ATD-32).
- Passos:
  1. Em "Gerar atendimentos", aba "Fechar o dia", olhe a lista dos abertos: cada um tem "Encerrar", "Cancelar (aberto
     por engano)", "Evasão (saiu sem terminar)" e "Deixar aberto". Leia o motivo embaixo do botão desligado.
  2. No do Bruno, clique em "Encerrar", escolha "Alta" e encerre.
  3. No do Lucas, clique em "Cancelar (aberto por engano)", leia a lista, escreva o motivo e confirme.
  4. No da Carla, clique em "Evasão (saiu sem terminar)" e confirme em "Registrar a evasão".
  5. No do Otávio, clique em "Deixar aberto". Depois clique de novo no botão de fechar o dia e confirme.
  6. Por fim, encerre o do Otávio com "Encerrar" e "Alta". Os outros abertos do dia ficam para a limpeza do fim do
     dia ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3, passo 8).
- Resultado esperado: sem registro, ninguém encerra. No do Lucas e no da Carla, "Encerrar" fica desligado com
  "Encerrar: Não há registro clínico assinado nem enviado ao preceptor neste atendimento". No do Bruno e no do Otávio,
  "Cancelar (aberto por engano)" fica desligado com "Cancelar: Há registro clínico assinado ou enviado ao preceptor: o
  atendimento aconteceu (encerre-o)". O diálogo "Encerrar o atendimento" só oferece desfechos administrativos, e
  aparece "Atendimento nº … de Bruno Treino Matos encerrado (alta).". O diálogo do cancelamento lista "O agendamento nº
  … volta para Agendado (ou Confirmado), com a mesma vaga"; aparecem "Atendimento cancelado." e "Evasão de Carla
  Treino Nunes registrada.". O do Otávio ganha a marca "Fica aberto". O agendamento do Lucas, de manhã, virou falta a
  lançar: o botão diz "Lançar a falta e fechar o dia" (ou "Lançar as N faltas…", com a Carla e a Kátia, se o último
  horário da tarde já passou) e o diálogo se chama "Fechar o dia de novo". No resumo, o Bruno conta em "Realizados", o
  Lucas em "Cancelados" e o Otávio em "Deixados abertos" (os números somam os outros casos do dia). A evasão da Carla
  não entra em "Evasões", que conta só os atendimentos que começaram no dia: o dela sai de "Pendentes de dias
  anteriores". O alto diz "Fechado às HH:MM por …; fechado 2 vezes, a última às HH:MM por …".
- Diferença para o legado: o fechamento não encerra sozinho os abertos; quem fecha decide um a um (docs/ATENDIMENTO.md,
  seção 13, pergunta 1). A internação fica fora da lista, mas não há leitos na UNIRG nesta fase.
- Conferido: `packages/shared/src/atendimento.ts:134-153` (conferirEncerramento: sem registro, não encerra), `:210-249`
  (RECUSAS_CANCELAMENTO, recusaDoCancelamento) e `:682-722` (ACOES_FECHAMENTO, acoesDoFechamento, validarFechamento);
  `apps/web/src/components/gerar-atendimentos/fechar-dia.tsx:247-273` (o motivo embaixo dos botões);
  `apps/web/src/components/gerar-atendimentos/dialogos.tsx:268-421` e `:453`; `regras.ts:302-308`, `:345-348` e
  `:370-376`; `apps/api/src/modules/gerar-atendimentos/dia.service.ts:321-352` (o resumo: os que começaram no dia e os
  pendentes de antes); testes `apps/api/test/atendimento-clinico.test.ts`, "quem fecha o dia encerra (evasão e alta, sem
  óbito)…" (a recepção recebe 422 SEM_REGISTRO no atendimento sem registro), `apps/api/test/gerar-atendimentos.test.ts`,
  "a internação fica fora do Fechar o dia…", e `apps/web/test/atendimento-fluxos-telas.test.ts`, "os diálogos do
  fechamento: a confirmação clara, encerrar com o desfecho, cancelar com o motivo e a evasão" (rodados em 22/12/2026,
  passaram; o motivo do "Encerrar" na lista e a chegada desfeita pelo cancelamento, conferidos de novo em 23/12/2026
  numa conferência pontual, que não fica no repositório).

### HOM-ATD-08 — Chegada tardia depois do fechamento
- Função do legado: Gerar Atendimentos
- Quem executa: recepção
- Prioridade: importante
- Preparar: a falta da "Nair Treino Queiroz" lançada hoje no HOM-ATD-06.
- Passos:
  1. Em "Gerar atendimentos", aba "Chegadas", chip "Faltas", clique em "Chegada tardia" na linha da Nair.
  2. Escreva "Chegou às 10h, depois do fechamento" em "Motivo da chegada tardia" e confirme.
- Resultado esperado: o alto da aba avisa "Quem chegar agora, no mesmo dia, entra pela chegada tardia (o botão na
  linha da falta).". O diálogo "Chegada tardia" explica "A pessoa chegou depois que a falta foi lançada (no fechamento
  do dia). A falta se desfaz, com o motivo, e a chegada abre o atendimento. Vale só no próprio dia.". Depois aparece
  "Chegada tardia de Nair Treino Queiroz registrada: a falta foi desfeita e o atendimento, aberto." e a linha vai para
  "Presentes". Em dia passado, o botão não aparece.
- Conferido: `packages/shared/src/atendimento.ts:665-667` (chegadaTardiaPermitida);
  `apps/web/src/components/gerar-atendimentos/regras.ts:289` e `dialogos.tsx:120-159`;
  `apps/web/src/app/(app)/atendimentos/gerar/page.tsx:306-310`; teste `apps/api/test/atendimento.test.ts`, "chegada
  tardia: a falta de hoje volta e a chegada abre o atendimento (só da falta, só no dia)" (rodado em 22/12/2026,
  passou).

### HOM-ATD-09 — Dia passado: consultar e fechar, sem registrar chegada
- Função do legado: Gerar Atendimentos
- Quem executa: recepção
- Prioridade: importante
- Preparar: o dia útil anterior sem fechar, com o agendamento do "Marcos Treino Freitas" sem chegada.
- Passos:
  1. Em "Gerar atendimentos", mude o "Dia" para o dia útil anterior.
  2. Na aba "Chegadas", procure o Marcos. Depois abra "Fechar o dia" e feche.
  3. Tente escolher em "Dia" uma data de 8 dias atrás e a de amanhã.
- Resultado esperado: aparece "Dia passado: a chegada só se registra no próprio dia. Aqui você consulta o dia e o fecha
  (aba Fechar o dia).". A linha do Marcos não tem "Chegada". O fechamento lança a falta dele ("Dia fechado: 1 falta
  lançada.", se ele é o único agendado sem chegada naquele dia). A dica do campo diz "Hoje ou até <dia de 7 dias
  atrás>, para fechar": o calendário não aceita 8 dias atrás nem amanhã.
- Conferido: `apps/web/src/app/(app)/atendimentos/gerar/page.tsx:277-279` e `:311`;
  `packages/shared/src/atendimento.ts:717-722` (validarFechamento: "O dia ainda não chegou", "Só os últimos 7 dias");
  testes `apps/web/test/atendimento-fluxos-regras.test.ts`, "o dia: hoje e até 7 dias atrás (para fechar)…", e
  `apps/api/test/gerar-atendimentos.test.ts`, "o fechamento confere o dia: futuro (422), além dos 7 dias (422)…"
  (rodados em 22/12/2026, passaram).

### HOM-ATD-10 — Comprovante de comparecimento
- Função do legado: Gerar Atendimentos
- Quem executa: recepção e gestão
- Prioridade: importante
- Preparar: "Ana Treino Rocha" com a chegada do HOM-ATD-01.
- Passos:
  1. Recepção: em "Gerar atendimentos", aba "Chegadas", clique em "Comprovante" na linha da Ana.
  2. Em "Documentos para imprimir", escreva "Lúcia Treino Rocha" em "Acompanhante (opcional)" e clique em "Imprimir"
     no comprovante.
  3. Recepção: refaça pela "Recepção", aba "Comprovantes", em "Buscar o atendimento de hoje"
     ([../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md), seção 11).
  4. Gestão ("Gestão Treino A"): abra "Gerar atendimentos" e olhe a linha da Ana.
- Resultado esperado: o diálogo diz "PDF sem certificado digital, com o espaço da assinatura e do carimbo.". O PDF
  "Comprovante de comparecimento" abre em outra aba ("Documento aberto em outra aba: imprima por lá."), com o nome do
  acompanhante. A gestão não vê o botão "Comprovante" na linha.
- Conferido: `apps/web/src/app/(app)/atendimentos/gerar/page.tsx:253-258` (o comprovante só com `fila.emitir`);
  `apps/web/src/components/atendimento/documentos.tsx:49` e `:144-163`; testes
  `apps/web/test/atendimento-fluxos-telas.test.ts`, "Gerar atendimentos: a recepção tem o Comprovante na linha…; a
  gestão, sem fila.emitir, não" e "Recepção: a aba Comprovantes busca os atendimentos de hoje…", e
  `apps/api/test/atendimento-clinico.test.ts`, "documentos: a lista, o comprovante e o atestado em PDF com o sha256 na
  trilha…" (rodados em 22/12/2026, passaram).

## Atendimento

### HOM-ATD-11 — A lista "Atendimentos" do profissional
- Função do legado: Atendimento
- Quem executa: profissional ("Médica Treino B")
- Prioridade: essencial
- Preparar: os atendimentos de hoje da agenda da "Médica Treino B" (HOM-ATD-02) e o da "Carla Treino Nunes", aberto
  desde o dia útil anterior.
- Passos:
  1. No menu, abra "Atendimentos". Olhe o "Dia" e os chips da situação.
  2. Clique no chip "Aguardando". Depois volte a "Todos".
  3. Em "Buscar", digite "treino barros"; depois o CPF da pessoa 8 (seção 3 do guia de treinamento); depois o nº de
     um atendimento de hoje. A Carla não serve aqui: sem "Abertos de dias anteriores", a lista é só a do dia.
  4. Marque "Abertos de dias anteriores". Depois desmarque e marque "Meus".
  5. Mude o "Dia" para o dia útil anterior.
- Resultado esperado: o "Dia" vem com hoje e não aceita amanhã. Os chips, com a contagem, são "Todos", "Aguardando",
  "Em atendimento", "Aguardando o preceptor", "Realizados", "Encerrados sem registro", "Cancelados" e "Evasão". A busca
  acha pelo nome, pelo CPF e pelo número (a dica diz "Nome, CNS, CPF ou número do atendimento"). Com "Abertos de dias
  anteriores", a linha da Carla tem a marca "Aberto desde <data>". "Meus" deixa só os atendimentos de que a médica é
  responsável. Em outro dia, a lista é a daquele dia. Nada mostra um período de vários dias (veja a diferença).
- Diferença para o legado: a tela mostra um dia por vez. A API aceita um período de até 31 dias (docs/ATENDIMENTO.md,
  seção 5.4), mas nenhuma tela o oferece. Se o legado listava um período: (a confirmar).
- Conferido: `apps/web/src/app/(app)/atendimentos/page.tsx:103-120`;
  `apps/web/src/components/atendimento/regras.ts:70-79` (FILTROS_RAPIDOS), `:107-125` (erroDaData e consultaDaLista, só
  com `data`) e `:214-219` (marcasDaLinha); `apps/api/src/modules/atendimento/atendimento.service.ts:155` (sem
  "Abertos de dias anteriores", só o dia); `apps/api/src/modules/atendimento/atendimento.schemas.ts:47` e `:76` (o
  período de até 31 dias, só na API); testes `apps/web/test/atendimento-telas.test.ts`, "o profissional: a consulta do
  dia, os filtros com a contagem…", e `apps/api/test/atendimento.test.ts`, "lista: período, situação, texto e
  paginação…" (rodados em 22/12/2026, passaram).

### HOM-ATD-12 — Assumir, registrar o SOAP com o CID buscado pelo nome e assinar
- Função do legado: Atendimento
- Quem executa: profissional ("Médica Treino A")
- Prioridade: essencial
- Preparar: o atendimento da "Ana Treino Rocha" (HOM-ATD-01), em "Aguardando". A tabela CID-10 carregada.
- Passos:
  1. Em "Atendimentos", clique em "Assumir" na linha da Ana.
  2. Na aba "Evolução (SOAP)", escreva em "S · Subjetivo" e "O · Objetivo" e clique em "Salvar rascunho".
  3. Clique em "Assinar" sem "A · Avaliação" e sem código.
  4. Escreva a avaliação e o plano. Em "Problemas / diagnósticos (CID-10 ou CIAP-2)", digite "hipertensao" (sem acento)
     e escolha "I10" na lista.
  5. Clique em "Assinar" (ou Ctrl+Enter).
- Resultado esperado: depois de "Assumir", a situação vira "Em atendimento" e a médica é a responsável. Aparece
  "Rascunho salvo". A assinatura sem avaliação pede "Preencha a avaliação"; sem código, "Informe ao menos um código
  (CID-10 ou CIAP-2)". A busca acha o I10 pela palavra sem acento. Na assinatura aparece "Registro assinado · hash"
  seguido de 12 caracteres, e o registro vai para "Registros assinados neste atendimento".
- Conferido: `apps/web/src/components/clinical/soap-editor.tsx:241-242`, `:304`, `:338` e `:550-566`;
  `apps/web/src/components/atendimento/regras.ts` (faltaParaAssinar); testes `apps/web/test/atendimento-telas.test.ts`,
  "o médico: as quatro abas, Encerrar com o motivo, Atestado, Imprimir, Descartar o rascunho…", e
  `apps/api/test/atendimento-clinico.test.ts`, "CID-10: sem a tabela a busca volta vazia; a carga do zip do DATASUS…,
  a busca sem acento e por sexo" (rodados em 22/12/2026, passaram).

### HOM-ATD-13 — Procedimentos da SIGTAP e a produção que sai sozinha
- Função do legado: Atendimento (e a produção lançada no Gerar Atendimentos)
- Quem executa: profissional ("Médica Treino A")
- Prioridade: importante
- Preparar: o atendimento da Ana aberto, com um rascunho novo. A unidade não é do tipo UBS e a tabela SIGTAP está
  carregada na instituição de treino: (a confirmar) as duas coisas antes do dia.
- Passos:
  1. Na aba "Evolução (SOAP)", olhe o quadro "Procedimentos realizados".
  2. Em "Adicionar procedimento (SIGTAP)", digite parte do nome de um procedimento da sua ocupação e escolha.
  3. Repita o mesmo procedimento; depois ajuste a "Quantidade". Assine.
- Resultado esperado: o quadro mostra "A consulta 03.01.01.007-2 entra sozinha na assinatura" (o CBO 225125 é médico;
  para a psicóloga, 03.01.01.004-8). O procedimento repetido avisa "<código> já está na lista: some a quantidade nele.".
  A marca "CBO incompatível" ou "Exige CID" avisa o que corrigir, e o bloqueio impede a assinatura ("Há procedimento com
  bloqueio na crítica: corrija antes."). O registro assinado lista "Procedimentos:" com o código e o nome. Na unidade
  UBS, o quadro não aparece (a produção vai pelo e-SUS APS). Onde a gestão confere a produção gravada: (a confirmar).
- Diferença para o legado: não há "lançamento de produção em lote"; a consulta e os procedimentos entram na assinatura
  (docs/DECISOES-FASE-1.md, entrega 3: Gerar Atendimentos é a chegada em lote e o fechamento do dia).
- Conferido: `packages/shared/src/atendimento.ts:768-781` (validarProcedimentos) e `:819-838` (CONSULTAS_AUTOMATICAS,
  consultaAutomatica); `apps/web/src/components/atendimento/regras.ts:366-368` e `:453-457`;
  `apps/web/src/components/atendimento/procedimentos.tsx:151`, `:164`, `:184-185` e `:235`;
  `apps/web/src/components/clinical/soap-editor.tsx:93` e `:319-326`; testes
  `apps/api/test/atendimento-clinico.test.ts`, "procedimentos: data.procedimentos conferido, a crítica, a assinatura
  bloqueada e a produção do registro (consulta automática pelo CBO)", e `apps/web/test/atendimento-regras.test.ts`, "os
  procedimentos ficam fora da UBS; a consulta que entra sozinha pelo CBO de quem assina" (rodados em 22/12/2026,
  passaram).

### HOM-ATD-14 — Receita, pedido de exames e atestado impressos
- Função do legado: Atendimento
- Quem executa: profissional ("Médica Treino A")
- Prioridade: importante
- Preparar: o atendimento da Ana aberto. Se a UNIRG vai emitir receita no sistema nesta fase: (a confirmar com a
  gestão, [../GUIA-PROFISSIONAL.md](../GUIA-PROFISSIONAL.md), seção 5).
- Passos:
  1. Na aba "Prescrição", prescreva um medicamento comum, clique em "Emitir prescrição ambulatorial".
  2. Na aba "Exames", escolha um exame e clique em "Solicitar".
  3. Clique em "Atestado", preencha "Dias de afastamento" com 3 e clique em "Emitir e imprimir".
  4. Clique em "Imprimir" e, em "Documentos para imprimir", imprima a receita e o pedido de exames.
- Resultado esperado: aparecem "Prescrição emitida" e "Exame solicitado". O diálogo lista "Receita", "Pedido de exames",
  "Atestado" e "Comprovante de comparecimento". A receita comum sai em duas vias, "1ª via: farmácia" e "2ª via:
  paciente". Cada PDF tem o espaço da assinatura e do carimbo, sem certificado digital. O atestado sozinho não faz o
  atendimento contar como realizado.
- Conferido: `packages/shared/src/atendimento.ts:906-912` (TIPOS_DOCUMENTO) e `:942-945` (VIAS_DA_RECEITA);
  `apps/web/src/components/atendimento/documentos.tsx:163-176`; testes `apps/api/test/atendimento-bordas.test.ts`,
  "documentos: a receita comum e a de controle especial em duas vias cada…", e
  `apps/web/test/atendimento-telas.test.ts`, "documentos: as vias da receita, o que fica fora dela…" e "atestado e
  pedido de exame: os dias de 1 a 365…" (rodados em 22/12/2026, passaram).

### HOM-ATD-15 — Encerrar: o médico e a enfermagem, cada um com os seus desfechos
- Função do legado: Atendimento
- Quem executa: profissional ("Médica Treino A" e "Enfermeira Treino B")
- Prioridade: essencial
- Preparar: o atendimento da Ana com o registro assinado (HOM-ATD-12). O da "Elisa Treino Prado", na agenda da
  "Enfermeira Treino B", que a enfermeira assume e assina.
- Passos:
  1. Médica: no atendimento da Ana, clique em "Encerrar". Olhe a lista "Desfecho" e o campo "CID principal (opcional)".
     Escolha "Alta" e o CID "I10" pela busca. Clique em "Encerrar".
  2. Enfermeira: no atendimento da Elisa, clique em "Encerrar" e olhe a lista "Desfecho". Encerre com "Alta".
  3. Médica: em "Atendimentos", chip "Realizados".
- Resultado esperado: a médica vê "Alta", "Internação (aciona o NIR)", "Encaminhamento", "Transferência", "Óbito" e
  "Evasão". A enfermeira vê só "Alta", "Encaminhamento" e "Evasão", com a dica "Internação, transferência e óbito são
  do médico ou da equipe multiprofissional", e não vê o campo do CID principal. Cada um vê "Atendimento encerrado". A
  UNIRG não tem leitos: não escolha "Internação (aciona o NIR)" na homologação. O cabeçalho diz "Encerrado
  em … por … · Alta · realizado em …". Os dois aparecem em "Realizados".
- Diferença para o legado: "realizado" é o atendimento encerrado com registro assinado (docs/ATENDIMENTO.md, decisão
  (b)). Como o legado contava: (a confirmar; seção 13, pergunta 4).
- Conferido: `apps/web/src/components/clinical/close-dialog.tsx:78`, `:94-124`;
  `apps/web/src/components/atendimento/regras.ts:263-270` (desfechosDoEncerramento, com a evasão quando ela vale);
  `packages/shared/src/atendimento.ts:370-386` (desfechoPermitido, podeInformarCidPrincipal);
  `apps/web/src/components/atendimento/cabecalho.tsx:63-70`; testes `apps/api/test/atendimento-clinico.test.ts`,
  "enfermagem: assume, pede exame, assina e encerra o dela com desfecho administrativo…" e "o CID principal do
  encerramento é do profissional…", e `apps/web/test/atendimento-telas.test.ts`, "encerrar: a enfermagem dá alta,
  encaminhamento e evasão (com a dica)…" (rodados em 22/12/2026, passaram).

### HOM-ATD-16 — Encerrar não vale com rascunho pendente
- Função do legado: Atendimento
- Quem executa: profissional ("Médica Treino A")
- Prioridade: importante
- Preparar: o atendimento do "Renato Treino Gomes", aberto pela chegada do HOM-ATD-02.
- Passos:
  1. Assuma o atendimento, escreva o SOAP e clique em "Salvar rascunho" (sem assinar).
  2. Olhe o botão "Encerrar" e o botão "Evasão".
  3. Clique em "Descartar rascunho" e confirme em "Descartar".
- Resultado esperado: com o rascunho, "Encerrar" fica desligado e embaixo aparece "Para encerrar: Assine ou descarte os
  registros em rascunho antes de encerrar (o do acadêmico vai ao preceptor)"; o botão "Evasão" não aparece. Depois do
  descarte ("Rascunho descartado"), "Evasão" volta e, sem registro assinado, aparece "Para encerrar: Não há registro
  clínico assinado nem enviado ao preceptor neste atendimento". Sem registro, ninguém encerra: no "Fechar o dia", o
  "Encerrar" dele fica desligado com o mesmo motivo, e o atendimento só sai dos abertos cancelado (aberto por engano)
  ou com a evasão (HOM-ATD-07).
- Conferido: `packages/shared/src/atendimento.ts:134-153` (RECUSAS_ENCERRAMENTO, conferirEncerramento) e `:343-344`;
  `apps/web/src/app/(app)/atendimento/page.tsx:277` (o botão "Evasão" só com a evasão valendo) e `:289-293`;
  `apps/web/src/components/clinical/soap-editor.tsx:371` e `:572-590`; testes `apps/web/test/atendimento-telas.test.ts`,
  "o médico: … Encerrar com o motivo…", e `apps/api/test/atendimento-clinico.test.ts`, "quem fecha o dia encerra…"
  (422 SEM_REGISTRO para quem fecha o dia) (rodados em 22/12/2026, passaram).

### HOM-ATD-17 — Evasão pelo atendimento
- Função do legado: Atendimento
- Quem executa: profissional ("Médica Treino B")
- Prioridade: importante
- Preparar: o atendimento do "Hugo Treino Barros" (HOM-ATD-02), assumido pela médica, sem rascunho.
- Passos:
  1. No atendimento, clique em "Evasão".
  2. Confirme em "Registrar a evasão".
  3. Em "Atendimentos", clique no chip "Evasão".
- Resultado esperado: o diálogo "Registrar a evasão" diz "A pessoa foi embora sem terminar o atendimento. Ele fica
  encerrado com evasão e não conta como realizado.". Aparece "Evasão de Hugo Treino Barros registrada." e a linha fica
  em "Evasão". Com um rascunho aberto, o botão "Evasão" nem aparece no atendimento (HOM-ATD-16); no "Fechar o dia",
  fica desligado com "Evasão: Assine ou descarte os registros em rascunho antes de encerrar (o do acadêmico vai ao
  preceptor)".
- Conferido: `apps/web/src/components/atendimento/dialogos.tsx:413-453` (EvasaoDialog);
  `packages/shared/src/atendimento.ts:344` (evasão sem rascunho) e `:358` (o motivo);
  `apps/web/src/app/(app)/atendimento/page.tsx:277`; `apps/web/src/components/gerar-atendimentos/fechar-dia.tsx:271`;
  teste `apps/api/test/atendimento-clinico.test.ts`, "quem fecha o dia encerra (evasão e alta, sem óbito); o encerrado
  e a evasão não recebem registro…" (rodado em 22/12/2026, passou).

### HOM-ATD-18 — Cancelar o atendimento aberto por engano
- Função do legado: Atendimento
- Quem executa: recepção e profissional ("Médica Treino A")
- Prioridade: essencial
- Preparar: a recepção acolhe por engano a "Quitéria Treino Alves", sem agendamento.
- Passos:
  1. Médica: assuma o atendimento e salve um rascunho.
  2. Recepção: tente cancelar o atendimento pela aba "Fechar o dia" ("Cancelar (aberto por engano)").
  3. Médica: no atendimento, abra "Mais" > "Cancelar atendimento", escreva o motivo e confirme.
  4. Médica: no atendimento da Ana, encerrado no HOM-ATD-15, abra "Mais".
- Resultado esperado: no passo 2 o botão fica desligado e embaixo aparece "Cancelar: Há registro em rascunho de outro
  profissional: quem escreveu assina ou descarta antes". No passo 3 o diálogo "Cancelar o atendimento" diz
  "O atendimento foi aberto por engano e nada foi feito nele." e lista "1 rascunho seu será descartado" e "O atendimento
  fica cancelado e sai dos abertos". Aparece "Atendimento cancelado. 1 rascunho(s) descartado(s).". O cabeçalho mostra
  "Atendimento cancelado em … por …. Motivo: …". No passo 4, "Cancelar atendimento" e "Desfazer chegada" aparecem
  como "Não disponível: Só se cancela o atendimento aberto (o encerrado tem registro; a evasão fica como está)". A
  recusa do atendimento aberto com registro assinado aparece no HOM-ATD-07 (o do Bruno).
- Conferido: `packages/shared/src/atendimento.ts:210-249` (RECUSAS_CANCELAMENTO, recusaDoCancelamento) e `:345` (quem
  cancela); `apps/web/src/components/atendimento/regras.ts` (motivoDoCancelamento, consequenciasDoCancelamento) e
  `:305-330`; `apps/web/src/components/atendimento/dialogos.tsx:131`;
  `apps/web/src/components/gerar-atendimentos/fechar-dia.tsx:250-273` (o motivo embaixo dos botões);
  `apps/web/src/components/atendimento/cabecalho.tsx:82-90` e `:167` ("Não disponível: …");
  `apps/web/src/app/(app)/atendimento/page.tsx:149-153` (os itens do "Mais"); testes
  `apps/api/test/atendimento.test.ts`, "cancelar: as recusas (rascunho de outro, registro assinado, prazo), quem
  cancela…", e `apps/web/test/atendimento-regras.test.ts`, "o motivo de não poder, com o nome de quem tem o rascunho"
  (rodados em 22/12/2026, passaram; a recusa do encerrado, conferida em 23/12/2026 numa conferência pontual, que não
  fica no repositório).

### HOM-ATD-19 — Registrar o atendimento de outro dia
- Função do legado: Atendimento
- Quem executa: profissional ("Médica Treino A")
- Prioridade: essencial
- Preparar: a falta do "Marcos Treino Freitas" no dia útil anterior, lançada no HOM-ATD-09.
- Passos:
  1. Em "Atendimentos", clique em "Registrar atendimento de outro dia".
  2. Em "Data do atendimento", tente hoje e uma data de 8 dias atrás. Depois escolha o dia útil anterior.
  3. Em "Buscar a pessoa atendida", escolha o Marcos. Escolha o agendamento daquele dia na lista.
  4. Escreva "Sistema fora do ar no dia" em "Motivo do registro depois" e clique em "Registrar".
  5. No atendimento aberto, escreva e assine o SOAP. Não encerre ainda: o HOM-ATD-31 usa este atendimento.
  6. Clique em "Imprimir" e imprima o pedido de exames ou o comprovante.
- Resultado esperado: a dica da data diz "De <7 dias atrás> a <ontem>": hoje e 8 dias atrás não valem. Aparece
  "Atendimento nº N registrado com a data de dd/mm/aaaa." e o atendimento abre. O cabeçalho tem a marca "Registrado
  depois", com "Registrado em … por Médica Treino A. Motivo: Sistema fora do ar no dia". O agendamento do Marcos sai de
  "Faltou" (a falta se desfaz). O PDF traz no rodapé "Registrado depois (em …, por Médica Treino A)", sem o motivo.
- Diferença para o legado: o registro tardio fica marcado e só vale até 7 dias atrás (docs/ATENDIMENTO.md, decisão
  (f)). O acadêmico e a recepção não têm o botão ([../VIRADA.md](../VIRADA.md), seção 5.1).
- Conferido: `packages/shared/src/atendimento.ts:530-541` (validarDataPassada);
  `apps/web/src/components/atendimento/data-passada.tsx:50` e `:68-135`;
  `apps/web/src/components/atendimento/regras.ts:196-211` (marcasDoPainel);
  `apps/api/src/modules/atendimento/documentos.service.ts:114`; testes `apps/api/test/atendimento.test.ts`, "data
  passada: o prazo, o formato…, e o agendamento daquele dia (a falta se desfaz)",
  `apps/api/test/atendimento-bordas.test.ts`, "o registro com data passada: o comprovante e o pedido de exames trazem
  "Registrado depois"…", e `apps/web/test/atendimento-telas.test.ts`, "registrar atendimento de outro dia: de 7 dias
  atrás a ontem…" (rodados em 22/12/2026, passaram).

## Atendimento: acadêmico e preceptor

### HOM-ATD-20 — O acadêmico vê só o que é da profissão dele, sem documentos da pessoa
- Função do legado: Atendimento
- Quem executa: acadêmico de medicina 1
- Prioridade: essencial
- Preparar: atendimentos de hoje em "Aguardando" nas agendas de medicina (o do "Davi Treino Lopes") e de psicologia
  (o da "Gabriela Treino Souto").
- Passos:
  1. Entre com a conta do acadêmico e olhe o menu.
  2. Abra "Atendimentos" e olhe a lista e o campo "Buscar".
  3. Abra o atendimento do Davi sem assumir.
- Resultado esperado: o menu tem só "Início", "Atendimentos", "Validar documento" e "Minha conta". A lista mostra o
  Davi e não mostra a Gabriela (outra profissão). Não há "Registrar atendimento de outro dia" nem a aba "Validação". A
  dica da busca é "Nome ou número do atendimento". O cabeçalho não mostra CNS e a tela diz "Este atendimento aguarda.
  Assuma como acadêmico, escolhendo o preceptor, para ver o conteúdo clínico e registrar.".
- Diferença para o legado: o papel "Acadêmico (estágio supervisionado)" é novo (docs/ATENDIMENTO.md, decisão (c)). Se
  o legado tinha papel próprio para o estágio: (a confirmar).
- Conferido: `packages/shared/src/roles.ts:485` (as quatro permissões) e `packages/shared/src/atendimento.ts:409-414`
  (visivelAoAcademico); `apps/web/src/app/(app)/atendimento/page.tsx:307`; testes
  `apps/api/test/atendimento-preceptoria.test.ts`, "o acadêmico: a guarda recusa as rotas sem permissão do acadêmico; vê
  só os aguardando da profissão dele, sem CNS nem prontuário", e `apps/web/test/atendimento-telas.test.ts`, "o
  acadêmico: Início, Atendimentos, Validar documento e Minha conta…" e "o acadêmico que ainda não assumiu…" (rodados em
  22/12/2026, passaram).

### HOM-ATD-21 — Assumir como acadêmico, com o preceptor sugerido
- Função do legado: Atendimento
- Quem executa: acadêmico de medicina 1
- Prioridade: essencial
- Preparar: o atendimento do Davi em "Aguardando", na agenda da "Médica Treino A" (preceptora habilitada).
- Passos:
  1. No atendimento do Davi, clique em "Assumir como acadêmico".
  2. Olhe a lista "Preceptor *" e a marca de cada opção.
  3. Clique em "Assumir o atendimento".
  4. Com a conta "Médica Treino B", abra o mesmo atendimento.
- Resultado esperado: o diálogo diz "O preceptor confere e assina o seu registro: o atendimento só conta como
  realizado depois disso.". A "Médica Treino A" vem primeiro e marcada, com "sugerido", "profissional da agenda" e
  "preceptor padrão" (ela é a padrão dos acadêmicos: [../TREINAMENTO.md](../TREINAMENTO.md), seção 2.2); a "Médica
  Treino B" vem depois, sem marca. Aparece "Você assumiu o atendimento de Davi Treino Lopes.". O cabeçalho diz
  "Acadêmico: <acadêmico de medicina 1> · Preceptor: Médica Treino A". A "Médica Treino B" não tem "Assumir": quem
  conduz é o acadêmico.
- Conferido: `packages/shared/src/atendimento.ts:471-484` (preceptorElegivel, preceptorSugerido) e `:339-340`;
  `apps/web/src/components/atendimento/dialogos.tsx` (AssumirComoAcademicoDialog) e
  `apps/web/src/components/atendimento/regras.ts:177-180` e `:554-562` (ordenarPreceptores, marcasDoPreceptor);
  testes `apps/web/test/atendimento-telas.test.ts`, "assumir como acadêmico: o sugerido marcado e primeiro…", e
  `apps/web/test/atendimento-regras.test.ts`, "os preceptores na ordem do diálogo: o sugerido, o da agenda, o padrão e
  o nome" (rodados em 22/12/2026, passaram).

### HOM-ATD-22 — O acadêmico registra, envia ao preceptor e encerra
- Função do legado: Atendimento
- Quem executa: acadêmico de medicina 1
- Prioridade: essencial
- Preparar: o atendimento do Davi assumido no HOM-ATD-21.
- Passos:
  1. Na aba "Evolução (SOAP)" (a única), escreva o SOAP com a avaliação e um código.
  2. Clique em "Enviar ao preceptor" (não há "Assinar").
  3. Tente mudar o texto enviado.
  4. Clique em "Encerrar", escolha "Alta" e encerre.
- Resultado esperado: a tela avisa "O acadêmico não assina: o preceptor (Médica Treino A) confere, pode corrigir e
  assina. O atendimento só conta como realizado depois disso.". Aparece "Registro enviado ao preceptor Médica Treino A.
  Ele confere e assina." e o quadro "Enviado ao preceptor", sem campos para editar. O diálogo de encerrar diz "O
  registro enviado ao preceptor não impede: o atendimento fica aguardando a validação.", só com desfechos
  administrativos e sem CID principal. Depois aparece "Atendimento encerrado: aguarda o preceptor validar o registro"
  e a situação fica "Aguardando o preceptor".
- Conferido: `apps/web/src/components/clinical/soap-editor.tsx:388`, `:435`, `:448-461` e `:562-565`;
  `apps/web/src/components/clinical/close-dialog.tsx:78` e `:95`; `packages/shared/src/atendimento-api.ts:1056` e
  `:1060`; teste `apps/api/test/atendimento-preceptoria.test.ts`, "assumir, registrar, enviar, devolver, corrigir,
  encerrar aguardando o preceptor e validar (o duplo clique), com o realizado" (rodado em 22/12/2026, passou).

### HOM-ATD-23 — O preceptor devolve e o acadêmico corrige
- Função do legado: Atendimento
- Quem executa: preceptor ("Médica Treino A") e acadêmico de medicina 1
- Prioridade: essencial
- Preparar: o registro do Davi enviado no HOM-ATD-22.
- Passos:
  1. Preceptora: em "Atendimentos", aba "Validação", abra o registro do Davi.
  2. Clique em "Devolver" e, sem texto, em "Devolver" de novo. Depois escreva "Descreva a pressão arterial" em "O que
     corrigir" e devolva.
  3. Acadêmico: abra o atendimento do Davi, corrija e clique em "Enviar ao preceptor".
- Resultado esperado: a fila mostra "Aguardando" com o número e, em cada item, o nome da pessoa, "nº … · <acadêmico de
  medicina 1>" e "desde …". Sem texto, o campo pede "Diga ao acadêmico o que corrigir". Depois aparece "Registro
  devolvido a <acadêmico de medicina 1>." e o item passa para "Devolvidos, aguardando o acadêmico", com o comentário. O
  acadêmico vê "Devolvido para correção por Médica Treino A em …", o comentário e "Corrija o registro e envie de novo ao
  preceptor.", mesmo com o atendimento encerrado.
- Conferido: `apps/web/src/app/(app)/atendimentos/validacao/page.tsx:20-36` e `:173-201`;
  `apps/web/src/components/atendimento/validacao.tsx:32-77` e `:245`; `packages/shared/src/atendimento.ts:504`
  (validarComentarioDevolucao); `apps/web/src/components/clinical/soap-editor.tsx:442-445`; testes
  `apps/web/test/atendimento-telas.test.ts`, "o acadêmico que conduz, com o registro devolvido: o comentário, Enviar ao
  preceptor…" e "a conferência pelo link (?registro=)…" (rodados em 22/12/2026, passaram).

### HOM-ATD-24 — O preceptor valida e assina: o atendimento vira realizado
- Função do legado: Atendimento
- Quem executa: preceptor ("Médica Treino A")
- Prioridade: essencial
- Preparar: o registro do Davi reenviado no HOM-ATD-23.
- Passos:
  1. Na aba "Validação", abra o registro, apague a avaliação e clique em "Validar e assinar".
  2. Escreva a avaliação de novo e clique em "Validar e assinar" (ou Ctrl+Enter).
  3. Abra o atendimento do Davi.
- Resultado esperado: sem avaliação aparece "Preencha a avaliação". Depois aparece "Registro de <acadêmico de
  medicina 1> validado e assinado." e a fila passa ao próximo (sem próximo: "Nenhum registro aguardando"). O
  atendimento fica "Realizado" e o registro diz "Registrado por <acadêmico de medicina 1>; validado por Médica Treino
  A". Fora da UBS, a consulta entra em nome da preceptora (HOM-ATD-13).
- Conferido: `apps/web/src/components/atendimento/validacao.tsx:114-156`;
  `apps/web/src/components/atendimento/regras.ts:338-341` (autoriaDoRegistro); testes
  `apps/api/test/atendimento-preceptoria.test.ts`, "o registro validado é assinado com o certificado pela preceptora (a
  autora), e o PDF diz quem registrou e quem validou; o acadêmico não assina" e "na UPA, a validação do preceptor lança
  a produção em nome dele…" (rodados em 22/12/2026, passaram).

### HOM-ATD-25 — Trocar o preceptor deixa a marca no atendimento (entrega 7)
- Função do legado: Atendimento
- Quem executa: acadêmico de medicina 2 (e a "Médica Treino A", como preceptora, no passo 5)
- Prioridade: essencial
- Preparar: confira em "Administração" > "Preceptoria" que a "Médica Treino B" tem "Preceptor habilitado" (a carga de
  treinamento marca as duas médicas: [../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3, passo 1). O acadêmico assume o
  atendimento do "Fábio Treino Reis" com a "Médica Treino A" e salva um rascunho.
- Passos:
  1. No atendimento, abra "Mais" > "Trocar preceptor".
  2. Escolha "Médica Treino B" e clique em "Trocar o preceptor" sem motivo. Depois escreva "Preceptora saiu mais cedo"
     em "Motivo da troca" e troque.
  3. Troque de novo, para a "Médica Treino A", com outro motivo.
  4. Com a conta "Médica Treino A", abra o mesmo atendimento e olhe o cabeçalho.
  5. O acadêmico envia o registro ao preceptor; a "Médica Treino A" valida e assina, na aba "Validação". O acadêmico
     abre o atendimento de novo.
- Resultado esperado: o diálogo "Trocar o preceptor" diz "Hoje: Médica Treino A. O novo preceptor confere os registros
  do acadêmico ainda não validados." e não oferece a preceptora de hoje. A dica do motivo diz "Fica no histórico do
  atendimento, com quem trocou e quando."; sem ele, o campo pede "Informe o motivo". Aparece "Preceptor trocado: Médica
  Treino B.". O cabeçalho ganha uma marca "Preceptor trocado" por troca (duas), cada uma com "Em … por <acadêmico de
  medicina 2>: de Médica Treino A para Médica Treino B. Motivo: Preceptora saiu mais cedo" (e a segunda, ao contrário).
  Depois da validação, não há registro a conferir: "Trocar preceptor" some e, com ele, o botão "Mais" do acadêmico.
  Pela tela, só o acadêmico troca: a gestão não abre o atendimento, como dizem o
  [../GUIA-GESTAO.md](../GUIA-GESTAO.md) e o [../GUIA-ACADEMICO-PRECEPTOR.md](../GUIA-ACADEMICO-PRECEPTOR.md). A
  decisão (c) do docs/ATENDIMENTO.md e a API deixam a gestão trocar também. Se a UNIRG quer a troca pela gestão
  quando o acadêmico já saiu: (a confirmar).
- Conferido: `packages/shared/src/atendimento.ts:352` (trocarPreceptor: só com registro não validado);
  `apps/web/src/components/atendimento/dialogos.tsx:318-410` (TrocarPreceptorDialog);
  `apps/web/src/app/(app)/atendimento/page.tsx:153` e `apps/web/src/components/atendimento/cabecalho.tsx:132` (o item
  e o "Mais" somem sem ação); `apps/web/src/components/atendimento/regras.ts:196-211` (a marca e a dica); testes
  `apps/api/test/atendimento-preceptoria.test.ts`, "a troca de preceptor (o acadêmico ou a gestão, com motivo, no
  histórico do atendimento)…", `apps/web/test/atendimento-regras.test.ts`, "as trocas de preceptor: uma marca "Preceptor
  trocado" por troca…", e `apps/web/test/atendimento-telas.test.ts`, "trocar o preceptor: o motivo diz que fica no
  histórico…" (rodados em 22/12/2026, passaram).

### HOM-ATD-26 — Sem preceptor habilitado: o aviso de quem habilita
- Função do legado: Atendimento
- Quem executa: acadêmico de psicologia, profissional ("Psicóloga Treino A") e gestão
- Prioridade: importante
- Preparar: o atendimento da "Gabriela Treino Souto" em "Aguardando", na agenda da "Psicóloga Treino B". A gestão
  desmarca, por um momento, "Preceptor habilitado" das duas psicólogas ("Psicóloga Treino A" e "Psicóloga Treino B"),
  em "Administração" > "Preceptoria": com uma só desmarcada, a outra continua disponível e o aviso não aparece.
- Passos:
  1. Acadêmico: no atendimento da Gabriela, clique em "Assumir como acadêmico". Feche o diálogo.
  2. Psicóloga Treino A: em "Atendimentos", abra a aba "Validação".
  3. A gestão marca de novo "Preceptor habilitado" das duas psicólogas, como a carga de treinamento deixa
     ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3, passo 1).
  4. Acadêmico: clique de novo em "Assumir como acadêmico", olhe a lista "Preceptor *" e assuma.
- Resultado esperado: no passo 1, o diálogo mostra "Nenhum preceptor disponível" com "Não há preceptor habilitado da
  sua profissão nesta unidade. A gestão habilita em Administração > Preceptoria." e o botão "Assumir o atendimento"
  desligado. No passo 2, a psicóloga vê "Sem habilitação de preceptor" e "Você não está habilitado como preceptor nesta
  unidade. A gestão habilita em Administração > Preceptoria.". No passo 4, a "Psicóloga Treino B" vem primeiro e
  marcada, com "sugerido" e "profissional da agenda"; a "Psicóloga Treino A" vem depois, com "preceptor padrão". O
  acadêmico assume com a "Psicóloga Treino B".
- Conferido: `packages/shared/src/atendimento.ts:471-484` (preceptorElegivel, preceptorSugerido: o profissional da
  agenda antes do padrão); `apps/web/src/components/atendimento/dialogos.tsx:196-202` e `:290-310` (EscolhaDoPreceptor,
  o botão desligado); `apps/web/src/components/atendimento/regras.ts:554-562`;
  `apps/web/src/components/atendimento/lista.tsx:24` (a aba "Validação" com `prontuario.validar`, que a equipe
  multiprofissional tem) e `apps/web/src/app/(app)/atendimentos/validacao/page.tsx:164-167`; testes
  `apps/web/test/atendimento-telas.test.ts`, "sem a habilitação de preceptor na unidade: o aviso de quem habilita" e
  "assumir como acadêmico: … sem preceptor habilitado, o aviso e o botão desligado", e
  `apps/web/test/atendimento-regras.test.ts`, "os preceptores na ordem do diálogo: o sugerido, o da agenda, o padrão e o
  nome" (rodados em 22/12/2026, passaram).

## Encaminhamentos

### HOM-ATD-27 — Encaminhamento interno no próximo horário livre
- Função do legado: Encaminhamentos
- Quem executa: profissional ("Médica Treino B")
- Prioridade: essencial
- Preparar: o atendimento da "Íris Treino Campos" aberto e assumido pela médica, com o SOAP assinado. A agenda da
  "Psicóloga Treino A" com horários livres.
- Passos:
  1. No atendimento, aba "Encaminhamentos", clique em "Encaminhar".
  2. Em "Destino", escolha "Psicologia". Escolha a "Prioridade" "Eletivo".
  3. Confira o "Motivo do encaminhamento" (já vem com a avaliação e o plano do SOAP) e o "CID-10 (opcional)".
  4. Deixe "O próximo horário livre" e clique em "Encaminhar e marcar".
  5. Recepção: em "Encaminhamentos", olhe as abas "Enviados" e "Recebidos". Na agenda da psicóloga, olhe o horário
     marcado ([../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md), seção 3).
- Resultado esperado: a dica do destino diz "Interno: marca na agenda da instituição." (ou as orientações que a gestão
  escreveu). Aparece "Encaminhado (ENC-2026-…): agendado para … · <nome da agenda>." e o cartão do encaminhamento, com
  a situação "Agendado". Ele aparece em "Enviados" e em "Recebidos" (a agenda é da mesma unidade). Na agenda, o
  agendamento tem o canal "Encaminhamento interno".
- Diferença para o legado: na UNIRG o interno marca direto na agenda, sem regulador (docs/DECISOES-FASE-1.md, entrega
  3). Como o legado marcava: (a confirmar).
- Conferido: `apps/web/src/components/encaminhamentos/regras.ts:357-361` e `:400-404`;
  `apps/web/src/components/encaminhamentos/encaminhar.tsx:223-230`; `packages/shared/src/agenda.ts:50`;
  `apps/api/src/modules/encaminhamentos/encaminhamentos.service.ts:99` (os recebidos); testes
  `apps/api/test/encaminhamentos.test.ts`, "o interno: no próximo horário, no escolhido e aguardando vaga; o canal
  ENCAMINHADO…", e `apps/web/test/atendimento-fluxos-telas.test.ts`, "os destinos ativos agrupados…, a prioridade, o
  motivo pré-preenchido, o CID e o atalho" (rodados em 22/12/2026, passaram).

### HOM-ATD-28 — Interno aguardando vaga e agendado depois pela recepção
- Função do legado: Encaminhamentos
- Quem executa: profissional ("Médica Treino B") e recepção
- Prioridade: importante
- Preparar: o atendimento do "Otávio Treino Brandão" (chegada do HOM-ATD-02), assumido pela médica, com o SOAP
  (avaliação e plano) salvo em rascunho, sem assinar: o HOM-ATD-32 precisa do atendimento sem registro assinado. O
  "Motivo do encaminhamento" vem do rascunho de quem encaminha.
- Passos:
  1. Médica: "Encaminhar" para "Psicologia", escolha "Deixar aguardando vaga" e clique em "Encaminhar (aguardando
     vaga)".
  2. Médica: num segundo encaminhamento de teste, escolha um horário em "Ou escolha um horário" e, antes de confirmar,
     peça à recepção que marque esse mesmo horário para outra pessoa; então confirme. Depois feche o diálogo sem
     encaminhar (opcional, com duas pessoas).
  3. Recepção: em "Encaminhamentos", aba "Enviados", abra o do Otávio e clique em "Agendar". Deixe "O próximo horário
     livre" e clique em "Agendar".
- Resultado esperado: aparece "Encaminhado (ENC-2026-…): aguardando vaga." e a situação "Aguardando vaga". No passo 2,
  a tela diz "Esse horário acabou de ser ocupado: os horários foram atualizados, escolha outro." e nada é gravado. O
  diálogo "Agendar o encaminhamento" diz "Na agenda de Psicologia, com o canal Encaminhado." e não tem "Deixar
  aguardando vaga". Depois, a situação vira "Agendado".
- Conferido: `apps/web/src/components/encaminhamentos/regras.ts:267-272`, `:316-318` (o motivo do rascunho de quem
  encaminha) e `:400-404`; `apps/web/src/components/encaminhamentos/horarios.tsx:88-119` ("Ver mais horários" só aparece
  com a lista cheia); `apps/web/src/components/encaminhamentos/dialogos.tsx:63-102`;
  `packages/shared/src/atendimento.ts:1248` (agendar: `encaminhamento.registrar` ou `agenda.marcar`); testes
  `apps/api/test/encaminhamentos.test.ts`, "a última vaga disputada com a recepção: um marca, o outro recebe 409 sem
  nada gravado…", e `apps/web/test/atendimento-fluxos-telas.test.ts`, "os diálogos: agendar (sem "aguardando vaga")…"
  (rodados em 22/12/2026, passaram).

### HOM-ATD-29 — Encaminhamento externo com a guia de referência
- Função do legado: Encaminhamentos
- Quem executa: profissional ("Médica Treino B")
- Prioridade: essencial
- Preparar: o atendimento do "João Treino Dantas" aberto, assumido e com o SOAP assinado.
- Passos:
  1. "Encaminhar" para "Cardiologia". Marque um dos "Critérios do protocolo de …" e use "Usar a sugerida", se aparecer.
  2. Escreva um motivo longo (umas 40 linhas) e clique em "Encaminhar e gerar a guia".
  3. No diálogo "Guia de referência", clique em "Imprimir a guia".
- Resultado esperado: aparece "Encaminhado (ENC-2026-…): a guia de referência está pronta para imprimir.". O PDF
  "Guia de referência" traz as partes "Encaminhamento" ("Protocolo ENC-2026-… · emitido em …", "Destino: Cardiologia
  · CBO …", "Prioridade: …"), "Dados da pessoa", "Motivo do encaminhamento", "Critérios do protocolo" e a assinatura.
  O rodapé diz "Guia de referência ENC-2026-… · encaminhamento nº … · apresente esta guia na regulação do município".
  Com o motivo longo, a assinatura, a faixa e o rodapé saem juntos na mesma folha (entrega 7). A situação fica "Guia
  emitida".
- Diferença para o legado: na UNIRG o externo não passa pela regulação própria: a pessoa leva a guia à regulação do
  município (docs/DECISOES-FASE-1.md, entrega 3). Quais campos a regulação de Gurupi pede: (a confirmar;
  docs/ATENDIMENTO.md, seção 13, pergunta 6).
- Conferido: `apps/api/src/modules/encaminhamentos/guia.ts:89-127` (as partes, o rodapé, `assinaturaComORodape`);
  `apps/web/src/components/encaminhamentos/encaminhar.tsx:150-178`; testes `apps/api/test/encaminhamentos-guia.test.ts`,
  "a guia longa leva a assinatura, a faixa e o rodapé juntos para a folha seguinte…", e
  `apps/api/test/encaminhamentos.test.ts`, "o externo: emitido, com a guia de referência (os dados que a regulação
  pede)…" (rodados em 22/12/2026, passaram).

### HOM-ATD-30 — Acompanhamento do externo até a contrarreferência
- Função do legado: Encaminhamentos
- Quem executa: recepção
- Prioridade: essencial
- Preparar: o encaminhamento externo do João (HOM-ATD-29), em "Guia emitida".
- Passos:
  1. Em "Encaminhamentos", abra o do João e clique em "Registrar acompanhamento".
  2. Escolha "Marcado na regulação do município", preencha "Data" e "Hora" (daqui a 10 dias, 08:30), "Local (o serviço
     de destino)" e "Código na regulação do município". Clique em "Registrar".
  3. Registre "Desmarcado pela regulação", com o texto em "Por que foi desmarcado". Depois marque de novo. Faça
     aqui a parte 1 do HOM-ATD-31, que precisa do externo antes da contrarreferência.
  4. Registre "Contrarreferência recebida", sem data, com o texto em "O que o serviço de destino devolveu".
  5. Registre uma "Observação".
- Resultado esperado: cada registro mostra "<o que aconteceu>: registrado no encaminhamento ENC-2026-….". A situação
  passa por "Agendado", volta a "Guia emitida" na desmarcação, fica "Agendado" de novo e termina em "Contrarreferência
  recebida". O histórico mostra cada passagem, com quem e quando. Depois da contrarreferência, "Registrar
  acompanhamento" só oferece "Observação", "Cancelar" some e "Imprimir a guia" continua.
- Conferido: `packages/shared/src/atendimento.ts:1122-1146` (ACOES_ACOMPANHAMENTO, situacaoDepoisDoAcompanhamento) e
  `:1239-1255` (acoesDoEncaminhamento); `apps/web/src/components/encaminhamentos/dialogos.tsx:174-278` e
  `detalhe.tsx:211-216` ("só consulta" aparece só sem nenhuma ação); teste `apps/api/test/encaminhamentos.test.ts`, "o
  externo: emitido…, e o acompanhamento até a contrarreferência…" (rodado em 22/12/2026, passou).

### HOM-ATD-31 — A data marcada e a realização não podem ser antes da emissão (entrega 7)
- Função do legado: Encaminhamentos
- Quem executa: recepção (a parte 2 pede antes a médica)
- Prioridade: essencial
- Preparar: para a parte 1, um externo emitido hoje e ainda em "Guia emitida" ou "Agendado": o do João, entre os
  passos 3 e 4 do HOM-ATD-30. Depois da contrarreferência, "Marcado…" e "Realizado" não são mais oferecidos: se ela já
  foi registrada, a "Médica Treino B" faz um externo novo para "Cardiologia" no atendimento do João, ainda aberto.
  Para a parte 2: no atendimento de outro dia do Marcos (HOM-ATD-19), a "Médica Treino A" encaminha para
  "Cardiologia" antes de encerrar.
- Passos:
  1. Parte 1: no externo da parte 1, em "Registrar acompanhamento", escolha "Marcado na regulação do município" com a
     data de ontem. Depois "Realizado" com a data de amanhã.
  2. No mesmo externo, escolha "Marcado na regulação do município" e deixe "Data" e "Hora" vazias.
  3. Parte 2: no encaminhamento do Marcos, escolha "Realizado" com a data de 2 dias antes do atendimento dele. Depois
     com a data do próprio atendimento, às 10:00.
  4. Por fim, a "Médica Treino A" encerra o atendimento do Marcos com "Alta".
- Resultado esperado: na parte 1 aparecem "A data marcada não pode ser antes da emissão do encaminhamento
  (dd/mm/aaaa)", com a data de hoje, e "A realização não pode ser no futuro". Na parte 2 aparece "A realização não
  pode ser antes do início do atendimento de origem (dd/mm/aaaa)", com a data do atendimento do Marcos; com a data do
  próprio atendimento, o registro vale. Sem data, o campo pede "Informe a data e a hora marcadas". A comparação é pelo
  dia: no dia da emissão, qualquer hora vale.
- Conferido: `packages/shared/src/atendimento.ts:1136-1146` (situacaoDepoisDoAcompanhamento: "Marcado…" e
  "Realizado" só em "Guia emitida" e "Agendado") e `:1175-1222` (diaDaEmissao, validarAcompanhamento); testes
  `apps/api/test/encaminhamentos.test.ts`, "o encaminhamento feito no atendimento com data passada: vale o dia do
  atendimento, que a mensagem nomeia… (PENDENCIAS-204)" e "o acompanhamento confere só a data enviada…
  (PENDENCIAS-204)", e `apps/web/test/atendimento-fluxos-regras.test.ts`, "a realização e a data marcada não podem ser
  antes do dia da emissão…" (rodados em 22/12/2026, passaram).

### HOM-ATD-32 — Cancelar o encaminhamento; o atendimento só se cancela sem ele
- Função do legado: Encaminhamentos
- Quem executa: recepção e profissional ("Médica Treino B")
- Prioridade: importante
- Preparar: o interno do Otávio agendado no HOM-ATD-28, com o SOAP dele ainda em rascunho da médica. Com registro
  assinado, o passo 1 mostra outro motivo ("Há registro clínico assinado ou enviado ao preceptor…"), que vem antes do
  encaminhamento.
- Passos:
  1. Médica: no atendimento do Otávio, abra "Mais" > "Cancelar atendimento".
  2. Recepção: em "Encaminhamentos", abra o do Otávio, clique em "Cancelar" e leia a lista. Escreva o motivo em "Motivo
     do cancelamento" e confirme.
  3. Olhe a agenda da psicóloga no horário que era do Otávio.
  4. Médica: abra "Mais" > "Cancelar atendimento" de novo, leia o diálogo e clique em "Voltar", sem cancelar. Depois
     assine o SOAP: o HOM-ATD-07 usa este atendimento.
- Resultado esperado: no passo 1, "Cancelar atendimento" aparece como "Não disponível: Há encaminhamento neste
  atendimento: cancele-o antes". O diálogo "Cancelar o encaminhamento" diz "Para o encaminhamento feito por engano ou
  que não é mais necessário." e lista "O encaminhamento fica cancelado (o histórico guarda quem, quando e o motivo)" e
  "O agendamento de dd/mm/aaaa é desmarcado junto e a vaga fica livre". Aparece "Encaminhamento ENC-2026-…
  cancelado." e o horário fica livre na agenda. O detalhe mostra "Cancelado em … por …" com o motivo e, sem ação que
  sobre, "Encaminhamento concluído: só consulta.". No passo 4, o item vale: o diálogo "Cancelar o atendimento" abre e
  lista "1 rascunho seu será descartado".
- Conferido: `packages/shared/src/atendimento.ts:210-249` (RECUSAS_CANCELAMENTO e a ordem de recusaDoCancelamento: o
  registro assinado antes do encaminhamento) e `:1239-1255` (acoesDoEncaminhamento);
  `apps/web/src/components/encaminhamentos/regras.ts:503-507`, `dialogos.tsx:311-345` e `detalhe.tsx:211-216`; teste
  `apps/api/test/encaminhamentos.test.ts`, "cancelar: o interno agendado desmarca o agendamento…; o atendimento só se
  cancela sem encaminhamento ativo" (rodado em 22/12/2026, passou; o teste usa atendimento sem registro). Com o registro
  assinado, o motivo do registro aparece no lugar do encaminhamento: conferido em 23/12/2026 numa conferência pontual,
  que não fica no repositório.

### HOM-ATD-33 — A lista dos encaminhamentos: busca e período
- Função do legado: Encaminhamentos
- Quem executa: recepção
- Prioridade: importante
- Preparar: os encaminhamentos dos casos HOM-ATD-27 a 32.
- Passos:
  1. Abra "Encaminhamentos", aba "Enviados". Olhe o "Período".
  2. Em "Buscar", digite o protocolo de um deles (completo e só o número); depois "treino dantas"; depois o CNS da
     pessoa 10 (seção 3 do guia de treinamento).
  3. Em "Período", escolha "Escolher as datas" e ponha "Até" antes de "De". Depois um período de mais de 366 dias.
- Resultado esperado: o período vem em "Últimos 30 dias". A busca acha pelo protocolo, pelo nome e pelo CNS, também
  fora dos últimos 30 dias quando não há datas escolhidas. As datas trocadas pedem "A data final vem depois da
  inicial"; o período longo, "Período de até 366 dias". A lista mostra 50 por página.
- Conferido: `apps/web/src/app/(app)/encaminhamentos/page.tsx:144-165`;
  `apps/web/src/components/encaminhamentos/regras.ts:131-143`;
  `apps/api/src/modules/encaminhamentos/encaminhamentos.service.ts:601-607` (sem datas e com busca, sem período);
  `packages/shared/src/atendimento.ts:1259-1261`; testes `apps/api/test/encaminhamentos.test.ts`, "a busca: por pessoa,
  CNS, CPF, protocolo, número e período, paginada e estável…", e `apps/web/test/atendimento-fluxos-regras.test.ts`, "o
  período: os últimos 30 dias (sem mandar datas) ou o escolhido, em ordem e até 366 dias" (rodados em 22/12/2026,
  passaram).

### HOM-ATD-34 — O catálogo de destinos
- Função do legado: Encaminhamentos
- Quem executa: gestão ("Gestão Treino A"); no passo 4, a "Médica Treino B"
- Prioridade: importante
- Preparar: o catálogo como a carga de treinamento deixa (13 externos e "Psicologia").
- Passos:
  1. Em "Encaminhamentos", aba "Destinos", conte os ativos.
  2. Crie um destino interno "Nutrição (treino)" sem CBO e sem tipo de vaga; depois com o CBO 223710 e um tipo de vaga.
  3. Desative-o. Depois reative e desative de novo: o catálogo volta ao que a carga de treinamento deixa.
  4. Médica: no atendimento do João (aberto desde o HOM-ATD-29), clique em "Encaminhar" e procure "Nutrição (treino)"
     em "Destino". Feche sem encaminhar.
- Resultado esperado: há 13 externos, como "Cardiologia", e o interno "Psicologia". Sem CBO e tipo de vaga, a tela
  pede "O interno precisa do CBO das agendas em que marca" e "Escolha o tipo de vaga em que o encaminhamento marca". O
  interno mostra "Nenhuma agenda ativa: o encaminhamento fica aguardando vaga" se a nutricionista de treino não tem
  agenda; se a turma de gestão já fez o exercício G2 ([../TREINAMENTO.md](../TREINAMENTO.md)), que cria uma, mostra
  "1 agenda ativa". A confirmação de desativar diz que os encaminhamentos já feitos continuam e que "Reativar traz o
  destino de volta". O desativado não aparece em "Encaminhar".
- Conferido: `packages/shared/src/atendimento.ts:1075-1092` (validarDestino);
  `apps/web/src/components/encaminhamentos/regras.ts:647-651` (agendasAtivasDoDestino) e `:712-717`; testes
  `apps/api/test/encaminhamentos.test.ts`, "o catálogo: os 13 destinos da 0038 com o CBO de ESPECIALIDADES; os filtros;
  cadastrar e alterar…", e `apps/web/test/atendimento-fluxos-telas.test.ts`, "novo destino: o código sugerido editável…"
  e "desativar confirma o que acontece…" (rodados em 22/12/2026, passaram).

## Quem faz o quê

### HOM-ATD-35 — O menu e as ações de cada papel
- Função do legado: Atendimento, Gerar Atendimentos e Encaminhamentos
- Quem executa: recepção, profissional (médica e enfermeira), acadêmico e gestão, cada um na sua conta
- Prioridade: essencial
- Preparar: os encaminhamentos dos casos anteriores já estão concluídos, cancelados ou agendados. A "Médica Treino B",
  no atendimento do João (aberto desde o HOM-ATD-29), faz um externo para "Cardiologia" (ou usa o novo do HOM-ATD-31,
  se houver) e um interno para "Psicologia" com "Deixar aguardando vaga".
- Passos:
  1. Cada um olha, no menu, os itens do atendimento e dos encaminhamentos (o menu inteiro de cada papel está nos
     HOM-PES-11 a HOM-PES-15).
  2. Médica: abre "Gerar atendimentos" pelo endereço (o do sistema seguido de `/atendimentos/gerar`), sem o item no
     menu.
  3. Gestão: em "Encaminhamentos", abre o externo e o interno do João. Depois cancela os dois, com o motivo "Teste de
     homologação".
  4. Médica ("Médica Treino A"): abre o atendimento da Ana, encerrado no HOM-ATD-15, aba "Encaminhamentos".
  5. Todos: procuram o item "Regulação".
- Resultado esperado: a recepção e a gestão têm "Gerar atendimentos" e "Encaminhamentos", sem "Atendimentos". A médica e
  a enfermeira têm "Atendimentos" e "Encaminhamentos", sem "Gerar atendimentos"; a médica vê "Só a recepção e a gestão
  registram as chegadas e fecham o dia". O acadêmico não tem "Encaminhamentos". No externo, a gestão vê "Imprimir a
  guia", "Registrar acompanhamento" e "Cancelar"; no interno, só "Cancelar", sem "Agendar"; em nenhum dos dois,
  "Encaminhar". No atendimento encerrado, "Encaminhar" fica desligado com "O atendimento está encerrado: encaminhe num
  atendimento aberto.". Ninguém vê "Regulação": a aba do atendimento só tem os encaminhamentos.
- Conferido: `apps/web/src/lib/nav.ts:66`, `:68` e `:77` (os itens do menu e as permissões de cada um);
  `packages/shared/src/roles.ts:204-230` (recepção), `:266-297` (médico), `:379-437` (gestão) e `:485` (acadêmico);
  `packages/shared/src/atendimento.ts:1239-1255` (acoesDoEncaminhamento: o agendar pede `encaminhamento.registrar` ou
  `agenda.marcar`, que a gestão não tem); `apps/web/src/app/(app)/atendimentos/gerar/page.tsx:237-249`;
  `apps/web/src/components/encaminhamentos/regras.ts:169-172`; testes `apps/web/test/atendimento-telas.test.ts`, "a
  Validação é aba de Atendimentos…; a recepção e a gestão, Gerar atendimentos",
  `apps/web/test/atendimento-fluxos-telas.test.ts`, "com a regulação desligada (a UNIRG), a aba só tem os
  encaminhamentos", "no atendimento encerrado, Encaminhar fica desabilitado com o motivo…" e "o acadêmico não lê nem
  encaminha…", `apps/web/test/nav-modulos.test.ts`, e `apps/api/test/atendimento-permissoes.test.ts`, "cada papel em
  cada rota da etapa…" (rodados em 22/12/2026, passaram).
