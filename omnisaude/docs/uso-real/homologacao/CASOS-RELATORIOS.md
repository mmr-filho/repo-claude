# Casos de homologação: relatórios

Este caderno confere, com a entrega 7, a função "Relatórios" do módulo "Gestão da Saúde" do Assessor Público. Cobre os
relatórios prontos AG02, AG03, AG04, AG05, AG07, AG08 e AG09 na tela, em PDF e em Excel: filtros, quebras, subtotais,
totais e o cabeçalho com o logotipo da instituição. Cobre também as abas "Relatórios" e "Relatórios Personalizados", o
construtor (fonte, colunas, filtros e grupos), os modelos, as permissões de cada papel e a trilha de auditoria de cada
consulta e exportação. Executam a recepção, a psicóloga, o acadêmico com a preceptora, a gestão e a administração da
instituição, cada um com a própria conta. Os casos HOM-REL-01 a HOM-REL-24 rodam na instituição de treino, nunca na
UNIRG ([../VIRADA.md](../VIRADA.md): dado fictício não entra lá). Levam cerca de 4 horas num dia útil (o D1), mais 40
minutos no dia útil anterior (o D0). Os dados são criados na hora, no Cenário R abaixo, numa unidade só deste caderno:
os relatórios prontos não filtram por profissional (só o AG08), e as agendas da carga de treinamento mudariam os totais
da unidade e do dia. As contas e as pessoas são as que a carga de treinamento deixa
([../TREINAMENTO.md](../TREINAMENTO.md), seções 2.2 e 3). Os casos HOM-REL-25 a HOM-REL-33 rodam na UNIRG, com os dados
importados e sem criar nada: cerca de 1 hora por relatório e mês, nas datas de [../VIRADA.md](../VIRADA.md). A IA dos
relatórios (`iaRelatoriosEnabled`) e a regulação própria (`regulacaoEnabled`) estão desligadas na UNIRG: não são
testadas aqui, nem o "Montar com a IA" nem a fonte "Solicitações à regulação" do construtor. Que elas não aparecem é o
critério 11 de [../VIRADA.md](../VIRADA.md).

## Antes de começar

- Os passos de cada tela estão nos guias: [../GUIA-GESTAO.md](../GUIA-GESTAO.md) ("Relatórios prontos (AG02 a AG09)",
  "Relatórios personalizados" e "Histórico de relatórios"), [../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md) (seções 4 a 10
  e 14), [../GUIA-PROFISSIONAL.md](../GUIA-PROFISSIONAL.md),
  [../GUIA-ACADEMICO-PRECEPTOR.md](../GUIA-ACADEMICO-PRECEPTOR.md) e
  [../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md). Os casos dizem só o que conferir.
- Nos textos esperados, D1, D2 e D3 são as datas do cenário, no formato dd/mm/aaaa. [agenda] é o código da agenda
  criada no passo 4 do cenário: é o mesmo no AG02, no AG04 e no AG09.
- O código da pessoa nos relatórios é o do sistema anterior. Quem foi cadastrado no OmniSaúde fica sem ele, e o
  relatório mostra só o nome ([../../RELATORIOS.md](../../RELATORIOS.md), campo `paciente_codigo`). O código do
  profissional também fica vazio nas contas de treino.
- Não rode no mesmo dia do caderno de atendimento
  ([CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md](CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md)): ele usa as mesmas pessoas.
- Os avisos de sucesso somem em 5 segundos: anote o texto na hora. Guarde os arquivos baixados até o fim do caderno.
- Caso que não passa: anote o passo, o texto exato da tela e a hora. Não refaça com a conta de outro papel.
- "Treinamento UNIRG (dados fictícios)" e "Ambulatório de Treino (fictício)" são os nomes que
  [../TREINAMENTO.md](../TREINAMENTO.md) (seção 2.1) sugere. Se a instituição ou a unidade de treino tiverem outro
  nome, troque-o nos textos esperados.
- Os textos dos grupos e dos rodapés seguem o PDF. Na tela, as partes de um cabeçalho de grupo aparecem separadas,
  sem o "·"; cada total de um rodapé aparece como "rótulo: valor"; e o "Total geral" vem em quadros, com o rótulo em
  cima do número. No PDF, as partes de uma linha ficam separadas por espaços, e os totais de um rodapé, lado a lado.
- A "conferência pontual do Cenário R" citada no "Conferido" foi um teste feito só para o caderno, que reproduziu o
  Cenário R em 22 e 23/12/2026. Ele foi apagado e não fica no repositório. Nele, as duas faltas do HOM-REL-22 foram
  gravadas direto no banco, sem passar pela tela "Fechar o dia".
- Os rótulos foram conferidos com o código da entrega 7. Se a tela mostrar outro texto, anote-o e siga o caso.

## Preparação: Cenário R

Escolha o D1 entre segunda e quarta-feira, sem feriado no D1 nem nos dois dias úteis seguintes (o D2 e o D3). O D0 é o
dia útil anterior ao D1.

No D0, com a conta "Condutor Treino" no papel de gestão (passo a passo em
[../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md), "Unidades e CNES" e "Mudar os dados ou as lotações", e em
[../GUIA-GESTAO.md](../GUIA-GESTAO.md), "Criar uma agenda nova"):

1. "Administração" > "Unidades" > "Nova unidade": "Unidade Homologação (fictícia)", com o CNES fictício 9990052. Se ele
   já existir na instituição de treino, use outro de 7 dígitos e troque-o nos textos esperados. O 0000000 não serve: é
   o da unidade de treino, e o CNES não se repete.
2. "Administração" > "Profissionais": em "Editar", "Adicionar" uma lotação na unidade nova para "Gestão Treino A"
   (gestão), "Recepção Treino A" (recepção, CBO 422105) e "Psicóloga Treino B" (Equipe Multiprofissional, CBO 251510).
   "Salvar".
3. Entre com "Gestão Treino A" e troque para a unidade nova ("Trocar unidade ou papel"): a agenda é criada na unidade
   da sessão.
4. "Gerar agenda" > "Nova agenda": "Profissional" "Psicóloga Treino B", "Ocupação (CBO)" 251510, vigência a partir de
   hoje, um turno de segunda a sexta das 08:00 às 10:00, na hora marcada, com horários de 20 minutos e 1 vaga por
   horário (6 vagas por dia). Tipo de vaga "Primeira consulta", com cota 6. "Encaixes por dia" vazio. "Criar a agenda".

Ainda no D0, com "Recepção Treino A" na unidade nova (passo a passo em [../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md),
seções 2, 4, 5 e 6):

5. Confira que as pessoas 1, 2, 3, 5, 6, 7, 8, 9 e 10 de [../TREINAMENTO.md](../TREINAMENTO.md) (seção 3) estão
   cadastradas. Cadastre a que faltar.
6. Marque para o D1, na agenda da "Psicóloga Treino B", com o tipo "Primeira consulta", a "Unidade solicitante" da
   própria unidade (o padrão) e o "Canal" "Recepção":

| Pessoa | Horário no D1 | Logo depois de marcar |
|---|---|---|
| 1 "Ana Treino Rocha" | 08:00 | nada |
| 2 "Bruno Treino Matos" | 08:20 | nada |
| 3 "Carla Treino Nunes" | 08:40 | "Confirmar presença", "Canal" "Telefone" |
| 5 "Elisa Treino Prado" | 09:00 | nada |
| 6 "Fábio Treino Reis" | 09:20 | "Cancelar", "Motivo do cancelamento" "Pessoa pediu para desmarcar", "Canal" "Telefone" |
| 7 "Gabriela Treino Souto" | 09:40, pelo "Encaixe", com o "Motivo do encaixe" "Homologação dos relatórios" | nada |

No D1, a partir das 10:00 (passo a passo em [../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md), seções 5, 7 e 9, e em
[../GUIA-PROFISSIONAL.md](../GUIA-PROFISSIONAL.md), seções 2, 3, 10 e 11):

7. Recepção: registra a chegada de Ana e de Bruno.
8. "Psicóloga Treino B", na unidade nova: no atendimento de Ana, escreve a evolução, "Assinar" e "Encerrar" com o
   desfecho "Alta". O atendimento de Bruno fica aberto, sem registro.
9. Recepção: "Lançar falta" para Elisa. Depois, "Remarcar" a falta para o D3 às 09:00, com o "Motivo da remarcação"
   "Pediu outro dia depois da falta" e o "Canal" "Telefone". Anote a hora da remarcação.
10. Recepção: acolhe sem agendamento Hugo (pessoa 8), Íris (pessoa 9) e João (pessoa 10).
11. Psicóloga: "Assumir" o atendimento de Hugo, escreve, "Assinar" e "Encerrar". "Assumir" o de João e cancela ("Mais"
    > "Cancelar atendimento", motivo "Aberto por engano"). O de Íris fica aguardando, sem profissional.
12. Ninguém fecha o dia da unidade nova antes do HOM-REL-22.

| Pessoa | Agendamento | Atendimento | Onde conta |
|---|---|---|---|
| Ana | D1 08:00, "Chegou" | encerrado, com registro assinado (realizado) | AG07 "Executados"; AG09 "Atendido" |
| Bruno | D1 08:20, "Chegou" | aberto, sem registro | AG09 "Não Atendido" |
| Carla | D1 08:40, "Confirmado" | nenhum | AG02 pendente |
| Elisa | D1 09:00, "Faltou"; D3 09:00, "Agendado" | nenhum | AG07 "Não Executados"; AG08; AG02 pendente no D3 |
| Fábio | D1 09:20, "Cancelado" | nenhum | AG05 e "Qtde Agendamentos" do AG07; fora do AG04 e do AG09 |
| Gabriela | D1 09:40, encaixe, "Agendado" | nenhum | AG02 pendente; fora das cotas do AG04 |
| Hugo | sem agendamento | encerrado, com registro assinado | AG09 "Total Sem Agenda" da psicóloga |
| Íris | sem agendamento | aguardando, sem profissional | AG09 "Profissional: Sem profissional" |
| João | sem agendamento | cancelado | em nenhum relatório |

Depois do HOM-REL-24, limpe o que ficou aberto, como pede [../TREINAMENTO.md](../TREINAMENTO.md) (seção 2.3, passo
8). A gestão, na unidade do caderno, abre "Gerar atendimentos" > "Fechar o dia", com o D1 em "Dia", e usa "Cancelar
(aberto por engano)" no atendimento de Íris. A recepção ("Recepção Treino A") cancela o agendamento de Elisa no D3
("Cancelar", com o "Motivo do cancelamento" e o "Canal"): a gestão só cancela agendamentos em lote. A unidade do
caderno pode ficar para a próxima rodada.

## Acesso e busca

### HOM-REL-01 — O menu e as abas de cada papel
- Função do legado: abas "Relatórios" e "Relatórios Personalizados" (docs/FASE-1.md, "Módulos do legado")
- Quem executa: recepção ("Recepção Treino A"), gestão ("Gestão Treino A"), profissional ("Médica Treino A") e
  acadêmico ("Acadêmico Treino A")
- Prioridade: essencial
- Preparar: as contas de treino. Nada mais.
- Passos:
  1. Entre com cada conta e procure "Relatórios" no menu.
  2. Com a recepção e com a gestão, abra "Relatórios" e veja as abas.
  3. Com cada uma das duas, abra a aba "Relatórios Personalizados".
  4. Com a médica, digite na barra do navegador o endereço da página, terminado em /relatorios.
- Resultado esperado: a recepção e a gestão veem "Relatórios" no menu, com as abas "Relatórios" e "Relatórios
  Personalizados". Na segunda aba, a gestão tem o botão "Novo relatório"; a recepção não tem. Sem modelo compartilhado,
  a recepção lê "Nenhum modelo compartilhado com você" e "Os modelos que a gestão compartilhar com a instituição
  aparecem aqui.". A médica e o acadêmico não veem "Relatórios" no menu. Pelo endereço, a médica lê "Seu papel não tem
  acesso aos relatórios.".
- Conferido: `apps/web/src/lib/nav.ts:98` (o item pede `relatorios.ler` ou `relatorios.personalizar`);
  `apps/web/src/app/(app)/relatorios/page.tsx:75` e `:141`; `apps/web/src/components/relatorios/modelos.tsx:303` e
  `:333-334`; teste da API `apps/api/test/relatorios-api.test.ts:171` e `:198` (rotas e matriz de papéis, 403 para os
  papéis sem acesso); conferência pontual do Cenário R (a recepção recebe 403 ao montar um relatório).

### HOM-REL-02 — Buscar um relatório pronto
- Função do legado: busca da aba "Relatórios" (docs/FASE-1.md, "Módulos do legado")
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: nada.
- Passos:
  1. Abra "Relatórios", aba "Relatórios". Veja a lista.
  2. Em "Buscar relatórios", digite, um de cada vez: "AG04", "cotas", "faltosos", "conferência", "reagendamento",
     "marcadas x realizadas" e "AG06".
- Resultado esperado: a lista tem os 7 relatórios da agenda: AG02 "Relatório de Agendamentos por Unidade - Analítico",
  AG03 "Relatório de Agendamentos por Data - Analítico", AG04 "Relatório de Cotas para Agendamentos - Analítico", AG05
  "Relatório de Agendamentos por Data e Hora", AG07 "Relatório de Agendas Marcadas x Realizadas - Analítico", AG08
  "Relatório de Reagendamento de Pacientes" e AG09 "Relatório de Conferência de Agendamentos e Atendimentos -
  Analítico". "AG04" e "cotas" deixam só o AG04; "faltosos", o AG07 e o AG09; "conferência", o AG09; "reagendamento",
  o AG08; "marcadas x realizadas", o AG07. "AG06" mostra "Nenhum relatório encontrado" e "Confira a grafia ou busque
  pelo código (como AG02).".
- Conferido: `packages/shared/src/relatorios-ag.ts:60`, `:139`, `:191`, `:245`, `:299`, `:357` e `:418` (os títulos);
  `apps/web/src/components/relatorios/fixos.tsx:86` e `:108`; teste da API `apps/api/test/relatorios-ag.test.ts:501-530`
  (a lista e a busca); teste da web `apps/web/test/relatorios-fixos.test.ts:147-159` (filtrarFixos).

## Relatórios prontos no Cenário R

### HOM-REL-03 — AG02 com o padrão: só os pendentes
- Função do legado: AG02 Agendamentos por Unidade
- Quem executa: recepção ("Recepção Treino A", na unidade do caderno)
- Prioridade: essencial
- Preparar: Cenário R até o passo 11.
- Passos:
  1. "Relatórios" > aba "Relatórios" > "Abrir" no AG02.
  2. Confira os padrões: "Dt. Agendamento" em "Hoje" e "Situação" com "Agendado" e "Confirmado".
  3. Em "Dt. Agendamento", clique em "Intervalo" e preencha "Data inicial" D1 e "Data final" D3.
  4. Clique em "Gerar relatório".
- Resultado esperado: acima do resultado, "Unidade: Unidade Homologação (fictícia) · Gerado em" com a data e a hora.
  Três linhas, nesta ordem: Carla às 08:40 do D1, Gabriela às 09:40 do D1 e Elisa às 09:00 do D3. As quebras são
  "Unidade Realizadora: 9990052-Unidade Homologação (fictícia)" > "Profissional: Psicóloga Treino B    Especialidade:
  251510-Psicólogo clínico" > "Agenda: [agenda]" > "Unid. Solicitante: 9990052-Unidade Homologação (fictícia)". As
  colunas são "Prontuário", "Horário", "Paciente", "Dt. Agendada", "Sexo", "Dt. Nasc.", "Telefone/Cel", "Município" e
  "Usuário", e o "Usuário" é "Recepção Treino A". Os rodapés: "Agendamentos por Profissional: 3" e "Total por Unidade
  Realizadora: 3". Ana e Bruno (com chegada), a falta de Elisa no D1 e Fábio (cancelado) não aparecem.
- Diferença para o legado: a regra dos pendentes (agendado e confirmado, sem chegada) fica à vista e se muda na
  "Situação", que sai no cabeçalho. O AG02 e o AG03 do legado pareciam seguir a mesma regra sem mostrá-la
  (docs/DECISOES-FASE-1.md, "Relatórios do legado" e "Entrega 4, relatórios fixos: o modelo e o motor";
  [../GUIA-GESTAO.md](../GUIA-GESTAO.md), "Relatórios prontos (AG02 a AG09)").
- Conferido: conferência pontual do Cenário R (as 3 linhas nessa ordem; os filtros descritos
  "Dt. Agendamento: ... a ..." e "Situação: Agendado ou Confirmado"; o texto dos grupos e dos rodapés no PDF); teste da
  API `apps/api/test/relatorios-ag.test.ts:625` (os pendentes); `packages/shared/src/relatorios-ag.ts:129` (a coluna
  "Usuário").

### HOM-REL-04 — AG02 com qualquer situação e com a "Dt. Digitação"
- Função do legado: AG02 Agendamentos por Unidade
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: o AG02 do HOM-REL-03 na tela.
- Passos:
  1. Em "Situação", clique em "Qualquer situação". Leia o aviso acima do resultado. Clique em "Gerar relatório".
  2. Em "Dt. Digitação", preencha "A partir de" com o D1. Clique em "Gerar relatório".
  3. Clique em "Voltar aos padrões".
- Resultado esperado: no passo 1, antes de gerar, aparece "Os filtros mudaram depois deste resultado. Gere de novo para
  atualizar.". Gerado, são 7 linhas: as 6 do D1 (08:00 Ana, 08:20 Bruno, 08:40 Carla, 09:00 Elisa, 09:20 Fábio e
  09:40 Gabriela) e a de Elisa no D3. Os dois rodapés passam a 7. No passo 2, fica só a linha de Elisa no D3: o
  agendamento novo foi digitado no D1, na remarcação; os outros, no D0. No passo 3, os filtros voltam a "Hoje" e aos
  pendentes.
- Conferido: conferência pontual do Cenário R (7 linhas com qualquer situação; com a digitação a partir do D1, só a
  linha "D3 09:00 Elisa Treino Prado"); `packages/shared/src/relatorios-ag.ts:99` ("Dt. Digitação" é a data em que o
  agendamento foi registrado); `apps/web/src/components/relatorios/resultado.tsx:293`;
  `apps/web/src/components/relatorios/fixos.tsx:309-318` e `:493-497` ("Voltar aos padrões").

### HOM-REL-05 — AG02 da gestão (rede) e da recepção de outra unidade
- Função do legado: AG02 Agendamentos por Unidade (o que cada papel vê)
- Quem executa: gestão ("Gestão Treino A") e recepção de outra unidade ("Recepção Treino B", só na unidade de treino)
- Prioridade: essencial
- Preparar: Cenário R até o passo 11.
- Passos:
  1. Com a gestão: AG02, "Intervalo" de D1 a D3, "Qualquer situação", "Gerar relatório".
  2. Com a "Recepção Treino B": o mesmo.
- Resultado esperado: a gestão lê "Rede (todas as unidades)" acima do resultado. No grupo "Unidade Realizadora:
  9990052-Unidade Homologação (fictícia)" estão as mesmas 7 linhas do HOM-REL-04, e o "Usuário" traz o CPF de quem
  marcou antes do nome (o CPF fictício da conta, um hífen e "Recepção Treino A"). Outras unidades da instituição de
  treino podem aparecer em grupos próprios, com os totais delas. A "Recepção Treino B" lê "Unidade: Ambulatório de
  Treino (fictício)" e não vê nenhuma linha da unidade do caderno. No resultado dela, o "Usuário" traz só o nome.
- Conferido: conferência pontual do Cenário R (a gestão: 7 linhas, escopo da rede, o CPF de quem marcou em todas; a
  recepção de outra unidade: nenhuma linha); `packages/shared/src/relatorios-ag.ts:129` (o CPF antes do nome); teste da
  API `apps/api/test/relatorios-ag.test.ts:559` e `:620` (a recepção sem o CPF) e
  `apps/api/test/relatorios-api.test.ts:256` (o escopo da unidade).

### HOM-REL-06 — AG03 por data
- Função do legado: AG03 Agendamentos por Data
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: Cenário R até o passo 11.
- Passos:
  1. "Abrir" no AG03. Confira o padrão do "Período" ("Este mês") e da "Situação" (os pendentes).
  2. "Período": "Intervalo" de D1 a D3. "Gerar relatório".
  3. Clique em "Qualquer situação" e em "Gerar relatório". Baixe o "PDF".
- Resultado esperado: no passo 2, "Data: D1" > "Profissional: Psicóloga Treino B" > a unidade do caderno, com Carla e
  Gabriela, "Total por Unidade: 2" e "Total por Data: 2". Depois, "Data: D3", com Elisa, "Total por Unidade: 1" e
  "Total por Data: 1". O D2 não aparece. No passo 3, o D1 passa a "Total por Unidade: 6" e "Total por Data: 6" (Ana,
  Bruno, Carla, Elisa, Fábio e Gabriela), e o D3 fica com 1. O PDF sai em paisagem, com os mesmos totais.
- Conferido: conferência pontual do Cenário R (os grupos do D1 com 2 e do D3 com 1 nos pendentes; no PDF com qualquer
  situação, "Total por Data: 6", "Total por Data: 1", "Total por Unidade: 6", "Total por Unidade: 1" e
  "Profissional: Psicóloga Treino B"); teste da API `apps/api/test/relatorios-ag.test.ts:701` (os arquivos).

### HOM-REL-07 — AG04 cotas por agenda e dia
- Função do legado: AG04 Cotas para Agendamentos
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: Cenário R até o passo 11.
- Passos:
  1. "Abrir" no AG04. "Período Solicitado": "Intervalo" de D1 a D3. "Gerar relatório".
  2. Mude para "Este mês" e gere de novo.
- Resultado esperado: o grupo "Unidade Realizadora 9990052 - Unidade Homologação (fictícia)" (no PDF, com dois espaços
  antes do CNES) tem uma linha por dia, com "Data", "Agenda" ([agenda]), "Profissional" ("Psicóloga Treino B"),
  "Cotas", "Utilizadas" e "Unidades Solicitantes" (vazia: não há reserva). D1: "Cotas" 6, "Utilizadas" 4 e "Total
  Diário Restante: 2". D2: 6, 0 e "Total Diário Restante: 6". D3: 6, 1 e "Total Diário Restante: 5". O rodapé da
  unidade: "Total Cotas: 18", "Total Cotas Utilizadas: 5" e "Total por Unidade Restante: 13". No D1, as 4 utilizadas
  são Ana, Bruno, Carla e a falta de Elisa: o cancelamento de Fábio liberou a vaga, e o encaixe de Gabriela não ocupa
  cota. No D3, a utilizada é o agendamento novo de Elisa. No passo 2, só aparecem os dias em que a agenda tem horário:
  de segunda a sexta, a partir do início da vigência.
- Diferença para o legado: o encaixe fica fora das "Utilizadas", e o restante pode ficar negativo
  ([../GUIA-GESTAO.md](../GUIA-GESTAO.md), "Relatórios prontos (AG02 a AG09)"). Se o legado conta o encaixe nas
  utilizadas: (a confirmar).
- Conferido: conferência pontual do Cenário R (as linhas 6/4/2, 6/0/6 e 6/1/5; o cabeçalho da unidade e os rodapés no
  PDF); teste da API `apps/api/test/relatorios-ag.test.ts:719` (os números), `:800` (só os dias com agenda) e `:779` (os
  arquivos).

### HOM-REL-08 — AG05 por data e hora
- Função do legado: AG05 Agendamentos por Data e Hora
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: Cenário R até o passo 11.
- Passos:
  1. "Abrir" no AG05. "Período Solicitado": "Intervalo" de D1 a D3. "Gerar relatório".
  2. Baixe o "PDF".
- Resultado esperado: "Data: D1" e "Unidade Realizadora: 9990052 Unidade Homologação (fictícia)" na mesma linha (no
  PDF, com "·" entre os dois) > "Unidade Solicitante: 9990052 Unidade Homologação (fictícia)", com 6 linhas, com a
  "Hora Inicial" e a "Hora Final": 08:00–08:20 Ana, 08:20–08:40 Bruno, 08:40–09:00 Carla, 09:00–09:20 Elisa,
  09:20–09:40 Fábio e 09:40–10:00 Gabriela. O cancelado (Fábio) conta, como no legado. Os rodapés: "Total por
  Solicitante: 6", "Total por Realizadora: 6" e "Total por Data: 6". Depois vem o D3, com Elisa das 09:00 às 09:20 e
  "Total por Data: 1". Elisa aparece nos dois dias porque a falta remarcada continua falta no D1: só o agendamento
  ainda ativo passa a "Remarcado". O PDF tem 2 páginas, uma por dia; o D2 não tem página.
- Conferido: conferência pontual do Cenário R (as linhas; o PDF de 2 páginas com os rodapés);
  `packages/shared/src/relatorios-ag.ts:246` (o cancelado conta, como no legado: docs/DECISOES-FASE-1.md, entrega 4);
  `apps/api/src/modules/agenda/agendamentos.service.ts:343` (o encaixe termina no fim da duração do horário) e `:687`
  (só o ativo passa a remarcado); teste da API `apps/api/test/relatorios-ag.test.ts:849` e `:882`.

### HOM-REL-09 — AG07 marcadas x realizadas
- Função do legado: AG07 Agendamentos Marcados / Realizados
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: Cenário R até o passo 11, com o atendimento de Bruno ainda aberto.
- Passos:
  1. "Abrir" no AG07. "Período": "Intervalo" de D1 a D3. "Gerar relatório". Baixe o "PDF".
- Resultado esperado: "Unidade Solicitante: 9990052 Unidade Homologação (fictícia)" > "Especialidade: 251510 Psicólogo
  clínico", com uma linha por dia. D1: "Qtde Agendamentos" 6, "Não Executados" 1, "Executados" 1. D3: 1, 0 e 0. O
  rodapé: "Total de Agendamentos por Especialidade: 7", "Total Não Executados: 1" e "Total Executados: 1". No fim,
  "Total geral", com "Total Geral por Especialidade" 7, "Total Geral não Executados" 1 e "Total Geral Executados" 1.
  No D1, os 6 incluem o cancelado (Fábio) e o encaixe (Gabriela). "Não Executados" é a falta de Elisa. "Executados" é
  só Ana. Bruno, com o atendimento aberto, ainda não é executado. Carla e Gabriela, sem falta lançada, também não
  contam em nenhuma das duas colunas.
- Diferença para o legado: "Executados" é o atendimento realizado (encerrado, com registro assinado e nada esperando o
  preceptor), não a chegada ([../GUIA-PROFISSIONAL.md](../GUIA-PROFISSIONAL.md), seção 12; docs/FASE-1.md, AG07). "Não
  Executados" é a falta lançada; no legado, ninguém lança a falta, e a coluna sai 0 em tudo (docs/DECISOES-FASE-1.md,
  "Relatórios do legado" e "Entrega 4, relatórios fixos: o modelo e o motor").
- Conferido: conferência pontual do Cenário R (as linhas 6/1/1 e 1/0/0, o total geral e o texto do PDF); teste da API
  `apps/api/test/relatorios-ag.test.ts:906` e `:945`.

### HOM-REL-10 — AG08 reagendamentos
- Função do legado: AG08 Reagendamento de Pacientes
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: Cenário R até o passo 11.
- Passos:
  1. "Abrir" no AG08. "Período": "Hoje" (o D1). "Gerar relatório". Baixe o "PDF".
  2. "Período": "Intervalo" de D2 a D3. "Gerar relatório".
- Resultado esperado: no passo 1, "Unidade Realizadora: 9990052-Unidade Homologação (fictícia)" > "Profissional:
  Psicóloga Treino B    Especialidade: Psicólogo clínico", com uma linha: "Data do reagendamento" D1 com a hora
  anotada no passo 9 do cenário, "Paciente" "Elisa Treino Prado", "Data e hora anteriores" D1 09:00, "Nova data e
  hora" D3 09:00, "Tipo" "Remarcação", "Motivo" "Pediu outro dia depois da falta", "Canal" "Telefone" e "Usuário"
  "Recepção Treino A". Os rodapés: "Reagendamentos por Profissional: 1" e "Total Geral: 1". O PDF sai em paisagem. No
  passo 2, "Nenhum registro encontrado": o "Período" do AG08 é a data em que a remarcação foi feita, não a da consulta.
- Diferença para o legado: o AG08 foi desenhado no OmniSaúde, porque o legado não gravava o motivo, o canal e o autor
  da remarcação (docs/FASE-1.md, AG08; [../GUIA-GESTAO.md](../GUIA-GESTAO.md)).
- Conferido: conferência pontual do Cenário R (a linha; no PDF, "Remarcação", "Telefone",
  "Pediu outro dia depois da falta", "Reagendamentos por Profissional: 1" e "Total Geral: 1"; o período D2 a D3 sem
  linha); teste da API `apps/api/test/relatorios-ag.test.ts:973` e `:1017`.

### HOM-REL-11 — AG09 conferência de agendamentos e atendimentos
- Função do legado: AG09 Conferência Agendamentos e Atendimentos
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: Cenário R até o passo 11, com o atendimento de Bruno ainda aberto.
- Passos:
  1. "Abrir" no AG09. "Período": "Intervalo" de D1 a D3. "Gerar relatório". Baixe o "PDF".
- Resultado esperado: "Unidade Realizadora: 9990052 Unidade Homologação (fictícia)" > "Profissional: Psicóloga Treino
  B" > "Data Agendamento: D1", com 5 pessoas. Cada uma tem "Paciente:" com o nome e uma linha com "Hora Agendamento:",
  "Código da Agenda:" ([agenda]), "Código do Atendimento:" e "Situação:". Ana (08:00) tem o nº do atendimento e
  "Situação: Atendido". Bruno (08:20) tem o nº e "Situação: Não Atendido". Carla (08:40), Elisa (09:00) e Gabriela
  (09:40) ficam com o "Código do Atendimento" e a "Situação" em branco. Cada rodapé traz "Total de Agendados", "Total
  Não Compareceram" e "Total Sem Agenda", nesta ordem. D1: 5, 4 e 1 (o Sem Agenda é Hugo). D2: 0, 0 e 0. D3: Elisa às
  09:00, em branco, e 1, 1 e 0. Depois, "Profissional: Sem profissional" > "Data Agendamento: D1", sem linhas, com 0,
  0 e 1 (Íris). Fábio (cancelado) e João (atendimento cancelado) não aparecem. O PDF tem 4 páginas, uma por
  profissional e dia.
- Diferença para o legado: o "Código do Atendimento" fica vazio onde o legado imprimia 0. O agendado de hoje ou de
  depois, ainda sem atendimento, já conta em "Não Compareceram" (docs/RELATORIOS.md, AG09); se o legado faz o mesmo:
  (a confirmar).
- Conferido: conferência pontual do Cenário R (os grupos e as linhas; no PDF de 4 páginas, o texto exato das linhas e
  dos rodapés e "Profissional: Sem profissional"); teste da API `apps/api/test/relatorios-ag.test.ts:1042`, `:1084` e
  `:1159`.

## Arquivos e cabeçalho

### HOM-REL-12 — O PDF: cabeçalho, filtros, páginas e quem gerou
- Função do legado: impressão dos relatórios AG02 a AG09 (o PDF)
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: Cenário R até o passo 11; o logotipo da instituição de treino não enviado (ou removido).
- Passos:
  1. No AG02 do HOM-REL-03, clique em "PDF", depois de "Baixar:", ao lado do título do resultado. Abra o arquivo.
  2. Abra o AG04 e ponha o "Período Solicitado" de D1 a D3. Sem gerar na tela, clique em "PDF", depois de "Baixar:",
     ao lado de "Gerar relatório".
- Resultado esperado: aparece "Arquivo PDF baixado.". O PDF do AG02 sai em paisagem. O cabeçalho de cada página traz
  "Treinamento UNIRG (dados fictícios)", "Relatório de Agendamentos por Unidade - Analítico", "Gerado em" com a data e
  a hora locais e "· Unidade: Unidade Homologação (fictícia)", e a linha dos filtros "Dt. Agendamento: D1 a D3 ·
  Situação: Agendado ou Confirmado". Há "Página 1 de 1" e o rodapé "Usuário: Recepção Treino A". As quebras e os
  rodapés são os da tela. O AG04 baixado direto sai em retrato, com os números do HOM-REL-07. O AG03 e o AG08 também
  saem em paisagem; o AG04, o AG05, o AG07 e o AG09, em retrato.
- Conferido: conferência pontual do Cenário R (o texto do PDF do AG02 e do AG04); teste da API
  `apps/api/test/relatorios-ag.test.ts:436-486` (conferirArquivos: a tela igual ao PDF, ao XLSX e ao CSV, o cabeçalho,
  "Página 1 de N" e "Usuário: <nome>"), `:663` e `:779`; `apps/web/src/components/relatorios/resultado.tsx:98` e `:152`;
  `apps/web/src/components/relatorios/fixos.tsx:492`.

### HOM-REL-13 — Excel dos sete relatórios e CSV
- Função do legado: exportação dos relatórios em Excel (docs/FASE-1.md: "Os 7 relatórios em tela, PDF e Excel")
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: o AG09 do HOM-REL-11 na tela.
- Passos:
  1. "Baixar:" > "Excel". Abra o arquivo no Excel.
  2. "Baixar:" > "CSV". Abra o arquivo com dois cliques, no Excel em português.
  3. Abra um por um o AG02, o AG03, o AG04, o AG05, o AG07 e o AG08, com o período de D1 a D3 e os outros filtros no
     padrão. Em cada um, "Gerar relatório" e "Baixar:" > "Excel". Abra o arquivo.
- Resultado esperado: aparecem "Arquivo Excel (XLSX) baixado." e "Arquivo CSV (Excel em português) baixado.". O XLSX
  tem as abas "Dados", "Totais" e "Filtros". Em "Dados", as 6 linhas dos agendamentos. Em "Totais", os totais de cada
  profissional e dia, com "Sem profissional" escrito na coluna do profissional e o código vazio. Em "Filtros", o
  período. Não há logotipo. O CSV abre com as colunas separadas, os acentos certos ("Psicóloga", "Íris") e as mesmas 6
  linhas. No passo 3, cada arquivo tem as mesmas três abas, e a aba "Totais" tem os números da tela, com os títulos
  "Agendamentos" (AG02, AG03 e AG05), "Cotas", "Utilizadas" e "Restante" (AG04), "Qtde Agendamentos", "Não
  Executados" e "Executados" (AG07) e "Reagendamentos" (AG08).
- Conferido: conferência pontual do Cenário R (no XLSX do AG09, "Sem profissional" na aba Totais; o CSV com 6 linhas);
  teste da API `apps/api/test/relatorios-api.test.ts:697` (CSV) e `:715` (XLSX);
  `apps/api/test/relatorios-ag.test.ts:436-486` (conferirArquivos: a tela igual ao PDF, ao XLSX e ao CSV, usada em cada
  AG); `apps/api/src/modules/relatorios/exportacao/xlsx.ts:135-136` e `:183` (as abas e os títulos dos totais);
  docs/RELATORIOS.md, AG09 (decisão 102).

### HOM-REL-14 — O logotipo da instituição no cabeçalho do PDF
- Função do legado: cabeçalho dos relatórios com o logotipo da instituição
- Quem executa: administração da instituição (papel com `parametros.gerir`; na instituição de treino, a conta
  "Condutor Treino", na gestão) e recepção
- Prioridade: importante
- Preparar: uma imagem PNG ou JPEG de teste. Na UNIRG, vale o logotipo oficial que a instituição entregar. Formatos e
  tamanho em [../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md), "Logotipo da instituição".
- Passos:
  1. "Administração" > aba "Instituição" > quadro "Logotipo dos relatórios". Em "Arquivo do logotipo", escolha a
     imagem. Clique em "Enviar logotipo".
  2. A recepção baixa o PDF e o Excel do AG09 do HOM-REL-11.
  3. A administração clica em "Remover" e confirma em "Remover o logotipo?". A recepção baixa o PDF de novo.
- Resultado esperado: no passo 1, "Logotipo salvo. Os próximos PDFs dos relatórios já saem com ele.", e o botão passa a
  "Trocar logotipo". No passo 2, o logotipo sai no canto esquerdo do cabeçalho das 4 páginas; o Excel não tem
  logotipo. No passo 3, "Logotipo removido.", o quadro diz "Sem logotipo: o cabeçalho do PDF sai só com o nome da
  instituição." e o PDF sai só com o nome da instituição.
- Diferença para o legado: o logotipo só sai no PDF; o Excel e o CSV não o levam
  ([../GUIA-GESTAO.md](../GUIA-GESTAO.md), "Gerar um relatório pronto"). Se o Excel do legado leva: (a confirmar).
- Conferido: `apps/web/src/components/admin/logotipo-admin.tsx:17`, `:76`, `:91`, `:101`, `:141` e `:160`; teste da API
  `apps/api/test/admin-logotipo.test.ts:300` (a recepção recebe 403), `:330`, `:346` (o logotipo em todas as páginas) e
  `:391` (a remoção); teste da web `apps/web/test/admin-logotipo.test.ts:60`, `:77` e `:97`;
  `apps/api/src/modules/admin/admin.controller.ts:163` (`parametros.gerir`).

## Formulário e histórico

### HOM-REL-15 — Período, validação e resultado vazio
- Função do legado: filtros dos relatórios AG02 a AG09
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: Cenário R até o passo 4.
- Passos:
  1. "Abrir" no AG04. Em "Período Solicitado", clique em "Intervalo" e apague a "Data final". "Gerar relatório".
  2. Preencha as duas datas e mude a "Data inicial" para um dia depois da "Data final". "Gerar relatório".
  3. Ponha um intervalo de 3 anos. "Gerar relatório".
  4. Em "Outros períodos…", escolha "Últimos 7 dias".
  5. Ponha um intervalo antes do início da vigência da agenda do caderno. "Gerar relatório".
- Resultado esperado: 1: "Informe a data inicial e a final.". 2: "A data final é anterior à inicial.". 3: "O período vai
  até 2 anos.". Nos três, aparece também "Corrija o campo marcado.", e nada é gerado. 4: as datas passam aos últimos 7
  dias. 5: "Nenhum registro encontrado", com "Nada corresponde ao período e aos filtros escolhidos. Amplie o período ou
  tire um filtro.".
- Conferido: `packages/shared/src/relatorios.ts:2646-2650` (as mensagens do formulário);
  `apps/web/src/components/relatorios/fixos.tsx:498` ("Corrija o campo marcado.");
  `apps/web/src/components/relatorios/resultado.tsx:310`; `apps/web/src/components/relatorios/controles.tsx` (os
  atalhos e "Outros períodos…"; na linha 144, a "Data final" não aceita, no calendário, dia antes da "Data
  inicial"); teste da web `apps/web/test/relatorios-fixos.test.ts:302-303` e
  `apps/web/test/relatorios-tela.test.ts:394` (as mensagens; rodados em 22/12/2026, passaram).

### HOM-REL-16 — Histórico de relatórios e "Repetir"
- Função do legado: aba "Relatórios" (rodar de novo um relatório já tirado; o histórico é do OmniSaúde)
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: HOM-REL-03 a HOM-REL-13 feitos com esta conta.
- Passos:
  1. "Relatórios" > "Histórico".
  2. Em "Buscar no histórico", digite "Cotas".
  3. Na execução do AG04 de D1 a D3, clique em "Repetir".
- Resultado esperado: o diálogo "Histórico de relatórios" lista só as execuções desta conta, com o que foi feito
  ("Gerado na tela", "Baixado em PDF", "Baixado em Excel (XLSX)" ou "Baixado em CSV (Excel em português)") e a
  quantidade de linhas. A busca deixa só o AG04. "Repetir" abre o AG04 com o período da execução e o aviso "O relatório
  abriu com os filtros da execução. Gere de novo para ver os dados de agora.".
- Conferido: `apps/api/src/modules/relatorios/relatorios.service.ts:582-589` (o histórico é o do usuário da sessão);
  `apps/web/src/components/relatorios/relatorios-regras.ts:423-439` (o que foi feito e as linhas);
  `apps/web/src/components/relatorios/historico.tsx:87` e `:93`; `apps/web/src/app/(app)/relatorios/page.tsx:107` e
  `:121`; teste da API `apps/api/test/relatorios-api.test.ts:933` (o histórico).

## Relatórios personalizados

### HOM-REL-17 — Montar no construtor: faltas por profissional
- Função do legado: Relatórios Personalizados
- Quem executa: gestão ("Gestão Treino A")
- Prioridade: importante
- Preparar: Cenário R até o passo 11. Faça antes do HOM-REL-22, que lança outras faltas.
- Passos:
  1. "Relatórios" > aba "Relatórios Personalizados" > "Novo relatório".
  2. Em "Fonte de dados", escolha "Agendamentos". Em "Título do relatório", escreva "Faltas do período por
     profissional".
  3. "Período": "Intervalo" de D1 a D3. "Data usada no período": "Data agendada".
  4. Em "Tipo de relatório", escolha "Sintético (uma linha por grupo)".
  5. "Adicionar filtro": "Campo" "Situação", "Condição" "é", "Valores" "Faltou". "Adicionar filtro" de novo: "Campo"
     "Unidade realizadora", "Condição" "é", "Valores" "Unidade Homologação (fictícia)".
  6. "Adicionar nível de grupo": "Agrupar por" "Profissional". "Adicionar total": "Cálculo" "Quantidade", "Rótulo"
     "Faltas". Marque "Total geral no fim".
  7. "Gerar prévia".
- Resultado esperado: "Rede (todas as unidades)" acima do resultado. Uma linha: "Psicóloga Treino B", com 1 em "Faltas".
  O total geral é 1. Sem o filtro da unidade, entrariam as faltas da unidade de treino no mesmo período.
- Conferido: conferência pontual do Cenário R (a mesma especificação: escopo da rede, a linha "Psicóloga Treino B" com 1
  e o total geral 1); `packages/shared/src/relatorios.ts:221-234` (as condições) e `:715-748` (a fonte e os campos);
  `apps/web/src/components/relatorios/construtor.tsx:394`, `:446`, `:648`, `:734`, `:753`, `:801` e `:909`; teste da API
  `apps/api/test/relatorios-construtor.test.ts:251`.

### HOM-REL-18 — Salvar como modelo, duplicar e excluir
- Função do legado: Relatórios Personalizados
- Quem executa: gestão ("Gestão Treino A")
- Prioridade: importante
- Preparar: o relatório do HOM-REL-17 no construtor.
- Passos:
  1. "Salvar como modelo". No diálogo "Salvar como modelo", "Nome do modelo": "Faltas do período por profissional".
     Deixe "Compartilhar com a instituição" desmarcado. "Salvar".
  2. Clique em "Voltar aos modelos".
  3. Na linha do modelo, "Duplicar". No diálogo "Duplicar modelo", deixe o "Nome da cópia" sugerido e clique em
     "Duplicar".
  4. Na linha da cópia, "Excluir". No diálogo "Excluir modelo", clique em "Excluir".
  5. "Novo relatório": monte qualquer relatório e salve como modelo com o nome "Faltas do período por profissional".
- Resultado esperado: 1: "Modelo "Faltas do período por profissional" salvo.". 2: o modelo aparece na lista da aba,
  com "Agendamentos", "Sintético" e "Seu · alterado em", com a data e a hora. 3: o "Nome da cópia" sugerido é "Faltas
  do período por profissional (cópia)", e aparece "Cópia "Faltas do período por profissional (cópia)" criada.". 4:
  "Modelo "Faltas do período por profissional (cópia)" excluído.". 5: "Você já tem um modelo com este nome.", e nada é
  salvo.
- Conferido: `apps/web/src/components/relatorios/construtor.tsx:257` (o aviso de salvo);
  `apps/web/src/components/relatorios/modelos.tsx:362` ("Seu · alterado em"), `:387` (o botão "Duplicar"), `:105-171` (o
  diálogo "Duplicar modelo"), `:416` (o aviso da cópia) e `:246` (o da exclusão);
  `apps/web/src/components/relatorios/salvar-modelo.tsx:95-113`; `packages/shared/src/relatorios.ts:3080` (o nome
  repetido); teste da API `apps/api/test/relatorios-modelos.test.ts:81`, `:129`, `:197` e `:380`.

### HOM-REL-19 — Construtor: quantos agendamentos em cada situação
- Função do legado: Relatórios Personalizados
- Quem executa: gestão ("Gestão Treino A")
- Prioridade: importante
- Preparar: Cenário R até o passo 11, antes do HOM-REL-22.
- Passos:
  1. "Novo relatório". Repita os passos 2 a 4 do HOM-REL-17, com o título "Agendamentos por situação".
  2. "Adicionar filtro" só da "Unidade realizadora" (é "Unidade Homologação (fictícia)").
  3. "Adicionar nível de grupo": "Agrupar por" "Situação". "Adicionar total": "Cálculo" "Quantidade", "Rótulo"
     "Quantidade". Marque "Total geral no fim".
  4. "Gerar prévia".
- Resultado esperado: "Agendado" 2 (Gabriela e Elisa no D3), "Confirmado" 1 (Carla), "Chegou" 2 (Ana e Bruno),
  "Faltou" 1 (Elisa no D1) e "Cancelado" 1 (Fábio). O total geral é 7.
- Conferido: conferência pontual do Cenário R (com o filtro da unidade: agendado 2, confirmado 1, chegada 2, falta 1,
  cancelado 1, total 7); `packages/shared/src/relatorios.ts:736` (o campo "Situação" usa os nomes da agenda: "Chegou" é
  a chegada registrada).

### HOM-REL-20 — Compartilhar com a instituição: cada recepção roda com o próprio acesso
- Função do legado: Relatórios Personalizados
- Quem executa: gestão ("Gestão Treino A"), recepção da unidade ("Recepção Treino A") e recepção de outra unidade
  ("Recepção Treino B")
- Prioridade: importante
- Preparar: o modelo "Faltas do período por profissional" do HOM-REL-18, antes do HOM-REL-22.
- Passos:
  1. Gestão: na linha do modelo, "Compartilhar". No diálogo "Compartilhar com a instituição", leia o texto e clique em
     "Compartilhar".
  2. "Recepção Treino A": aba "Relatórios Personalizados" > "Abrir" no modelo > "Gerar relatório".
  3. "Recepção Treino B": o mesmo.
  4. Gestão: na linha do modelo, "Deixar de compartilhar", e confirme no botão de mesmo nome.
  5. "Recepção Treino A": abra a aba "Relatórios Personalizados" de novo.
- Resultado esperado: 1: o diálogo diz "Quem pode ver relatórios passa a ver e rodar "Faltas do período por
  profissional", cada um com o próprio acesso (a unidade e os campos do papel de cada um). Só você altera o modelo.";
  depois, "Modelo "Faltas do período por profissional" compartilhado com a instituição.". 2: a recepção vê o modelo sem
  "Editar" nem "Excluir"; o resultado diz "Unidade: Unidade Homologação (fictícia)", com "Psicóloga Treino B" 1 e o
  total geral 1. 3: "Nenhum registro encontrado". 4: "Modelo "Faltas do período por profissional" não está mais
  compartilhado.". 5: o modelo não aparece mais para a recepção.
- Conferido: conferência pontual do Cenário R (o modelo com a situação e a unidade, compartilhado: a recepção da unidade
  recebe o escopo da unidade e a linha com 1; a de outra unidade, nenhuma linha e o total 0);
  `apps/web/src/components/relatorios/modelos.tsx:270-277`, `:376-395` (os botões de cada modelo pelo papel) e `:625`;
  teste da API `apps/api/test/relatorios-modelos.test.ts:153`, `:313` (o escopo de quem executa), `:345` (a recepção só
  lê e roda) e `:380`.

## Depois do registro e do fechamento do dia

### HOM-REL-21 — O atendimento aberto vira realizado: o AG07 e o AG09 mudam, o AG04 não
- Função do legado: AG07 Agendamentos Marcados / Realizados e AG09 Conferência Agendamentos e Atendimentos
- Quem executa: profissional ("Psicóloga Treino B") e recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: HOM-REL-07, HOM-REL-09 e HOM-REL-11 feitos; o atendimento de Bruno aberto, sem registro.
- Passos:
  1. A psicóloga, no atendimento de Bruno, escreve a evolução, "Assinar" e "Encerrar"
     ([../GUIA-PROFISSIONAL.md](../GUIA-PROFISSIONAL.md), seções 3 e 10).
  2. A recepção gera de novo o AG07, o AG09 e o AG04, de D1 a D3.
- Resultado esperado: no AG07, a linha do D1 fica com 6, 1 e 2; o rodapé passa a "Total Executados: 2", e o total
  geral, a "Total Geral Executados" 2. No AG09, Bruno passa a "Situação: Atendido", e o rodapé do D1 passa a 5, 3 e 1
  ("Total de Agendados", "Total Não Compareceram" e "Total Sem Agenda"). O AG04 fica igual ao do HOM-REL-07 (6/4/2,
  6/0/6 e 6/1/5): a chegada já ocupava a cota.
- Conferido: conferência pontual do Cenário R, depois que a psicóloga assina e encerra o atendimento de Bruno (AG07
  6/1/2 e 1/0/0; AG09 com "Atendido" e 5/3/1 no D1; AG04 sem mudança);
  [../GUIA-PROFISSIONAL.md](../GUIA-PROFISSIONAL.md), seção 12.

### HOM-REL-22 — Fechar o dia lança as faltas: o AG07 e o AG02 mudam, o AG04 e o AG09 não
- Função do legado: AG07, AG02 e AG09, depois do fechamento em Gerar Atendimentos
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: HOM-REL-17 a HOM-REL-21 feitos. Íris continua aguardando.
- Passos:
  1. "Gerar atendimentos" > aba "Fechar o dia", na unidade do caderno ([../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md), seção
     10).
  2. Confira a "Prévia": "Faltas a lançar" 2 (Carla e Gabriela).
  3. Em "Atendimentos abertos", escolha "Deixar aberto" para Íris.
  4. Clique em "Lançar as 2 faltas e fechar o dia" e confirme.
  5. Gere de novo o AG07, o AG04, o AG09 e o AG02 (com o padrão), de D1 a D3.
- Resultado esperado: "Dia fechado: 2 faltas lançadas.". No AG07, o D1 fica com 6, 3 e 2, e o total geral com "Total
  Geral não Executados: 3". O AG04 não muda (4, 0 e 1 utilizadas): a confirmação e o encaixe viraram falta sem mudar a
  cota. O AG09 fica como no fim do HOM-REL-21 (5, 3 e 1 no D1). O AG02 com o padrão fica só com Elisa no D3.
- Conferido: `apps/api/src/modules/gerar-atendimentos/dia.service.ts:279-289` (as faltas a lançar são os agendados e
  confirmados da unidade com o horário passado, com o encaixe) e `:299-301` (o fechamento lança as faltas por
  `apps/api/src/modules/agenda/agendamentos.service.ts:730`, com o encaixe e a trilha "agenda.baixa_faltas");
  conferência pontual do Cenário R (com as duas faltas gravadas no banco: AG07 6/3/2, AG04 com 4, 0 e 1, AG09 com 5/3/1
  no D1 e o AG02 só com o D3).

### HOM-REL-23 — O atendimento do acadêmico só conta depois da validação
- Função do legado: AG07 Agendamentos Marcados / Realizados e AG09 Conferência Agendamentos e Atendimentos
- Quem executa: acadêmico de psicologia (CBO 251510), preceptor ("Psicóloga Treino A") e recepção ("Recepção Treino
  B")
- Prioridade: importante
- Preparar: use uma das contas "Acadêmico Treino A" a "F" do curso de psicologia. Quais são as de psicologia na carga
  de treinamento: (a confirmar). Na unidade de treino, um agendamento de hoje de "Kátia Treino Moura" (pessoa 11) na
  agenda da "Psicóloga Treino A", com a chegada registrada. O acadêmico tem a "Psicóloga Treino A" como preceptora
  padrão ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3, passo 1). A recepção anota o "Executados" de hoje do AG07
  da unidade de treino, na especialidade "251510 Psicólogo clínico".
- Passos:
  1. O acadêmico assume, escreve, "Enviar ao preceptor" e encerra
     ([../GUIA-ACADEMICO-PRECEPTOR.md](../GUIA-ACADEMICO-PRECEPTOR.md), 1.2 a 1.5).
  2. A recepção gera o AG09 e o AG07 de hoje.
  3. A preceptora clica em "Validar e assinar" (3.2 do mesmo guia).
  4. A recepção gera os dois de novo.
- Resultado esperado: no passo 2, a linha de Kátia no AG09 tem "Situação: Não Atendido", e o "Executados" do AG07 é o
  anotado. No passo 4, a linha passa a "Situação: Atendido", e o "Executados" sobe 1.
- Conferido: teste da API `apps/api/test/relatorios-ag.test.ts:1084` (no AG09, o atendimento do acadêmico validado é
  "Atendido"; o que espera o preceptor, "Não Atendido"); docs/RELATORIOS.md, AG09 (o "Não Atendido" inclui o do
  acadêmico sem a validação); [../GUIA-ACADEMICO-PRECEPTOR.md](../GUIA-ACADEMICO-PRECEPTOR.md), 3.3.

## Auditoria

### HOM-REL-24 — A trilha de cada consulta, exportação e modelo
- Função do legado: auditoria das exportações (docs/FASE-1.md, linha "Relatórios": "permissões e auditoria de cada
  exportação")
- Quem executa: gestão ("Gestão Treino A")
- Prioridade: essencial
- Preparar: logo depois do HOM-REL-22, com a hora anotada de um "Gerar relatório" e de um "PDF" da "Recepção Treino A"
  e do modelo salvo e compartilhado pela gestão (HOM-REL-18 e HOM-REL-20). A tela mostra só as 200 entradas mais
  recentes da instituição, sem busca: se uma entrada já saiu delas, peça a consulta à TI
  ([../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md), "Auditoria").
- Passos:
  1. Abra "Auditoria" ([../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md), "Auditoria").
  2. Leia o quadro do alto.
  3. Em "Entradas recentes", procure as entradas das horas anotadas.
- Resultado esperado: "Cadeia íntegra" e "N entradas conferidas, do início da trilha até a mais recente.". O quadro
  "Entradas recentes" diz "O conteúdo clínico não fica na trilha: só o hash dele." e tem as colunas "#", "Quando",
  "Quem", "Ação", "Entidade", "IP", "2FA" e "Hash / anterior". Cada "Gerar relatório" tem uma entrada
  "relatorio.executar", e cada arquivo baixado, uma "relatorio.exportar": em "Quem", "Recepção Treino A", com o código
  do papel embaixo; em "Entidade", "ReportRun". O modelo tem "relatorio.modelo.criar", "relatorio.modelo.duplicar",
  "relatorio.modelo.excluir" e duas "relatorio.modelo.compartilhar" (compartilhar e deixar de compartilhar), com a
  gestão em "Quem" e "ReportModel" em "Entidade".
- Conferido: `packages/shared/src/relatorios.ts:3480-3490` (as ações da trilha);
  `apps/api/src/modules/relatorios/relatorios.service.ts:516`; `apps/web/src/app/(app)/auditoria/page.tsx:51-101`;
  `apps/api/src/modules/relatorios/modelos.service.ts:282` (a entidade "ReportModel"; deixar de compartilhar também
  grava "relatorio.modelo.compartilhar");
  `apps/api/src/modules/auth/directory.controller.ts:35` (as 200 mais recentes); teste da API
  `apps/api/test/relatorios-api.test.ts:616` e `:659-668` (a trilha de cada execução e de cada exportação).

## Comparação com o legado, na UNIRG

Estes casos rodam na UNIRG depois da importação, nas datas de [../VIRADA.md](../VIRADA.md) (véspera, Dia D, D+7 e
D+15). Para cada um: o PDF do mesmo relatório do legado, do mesmo período e com os filtros visíveis (docs/FASE-1.md,
material do legado, item 4). Compare os números e anote só os números e a diferença no registro da virada: nada de
nome de pessoa. Antes, na importação, a gestão já comparou as tabelas da conferência com o AG04, o AG07 e o AG09 do
legado ([../ENSAIO-IMPORTACAO.md](../ENSAIO-IMPORTACAO.md), seção 8). Aqui se confere o relatório em si, na tela e no
PDF. Para explicar uma diferença, use as mesmas tabelas da conferência ("Migração do legado"), descritas em
[../../MIGRACAO.md](../../MIGRACAO.md).

### HOM-REL-25 — AG02 do Dia D e do dia seguinte igual ao do legado
- Função do legado: AG02 Agendamentos por Unidade
- Quem executa: gestão e recepção (a recepção traz a cópia do legado impressa na véspera)
- Prioridade: essencial
- Preparar: a importação aplicada; o AG02 do legado impresso para o Dia D e para o dia seguinte (critério 5 e seção
  3.5 de [../VIRADA.md](../VIRADA.md)).
- Passos:
  1. "Abrir" no AG02. "Dt. Agendamento": o dia do relatório do legado. "Situação": a mesma do legado (anote qual).
  2. "Gerar relatório" e baixe o "PDF".
  3. Agenda por agenda, compare o "Agendamentos por Profissional" e, no fim, o "Total por Unidade Realizadora".
  4. Repita para o dia seguinte.
- Resultado esperado: os mesmos números em cada profissional e no total da unidade. Diferença só com o motivo anotado
  (por exemplo, agendamento marcado ou cancelado no legado depois da exportação).
- Diferença para o legado: a "Situação" fica à vista e abre com os pendentes (como no HOM-REL-03); a pessoa cadastrada
  no OmniSaúde sai sem código.
- Conferido: o layout e as regras foram conferidos com os PDFs do legado na entrega 4 (docs/FASE-1.md, linha 4 da
  Fase 1; docs/RELATORIOS.md, AG02); teste da API `apps/api/test/relatorios-ag.test.ts:559` e `:663`. Os números da
  UNIRG só se conferem no dia (a confirmar).

### HOM-REL-26 — AG03 de um mês fechado igual ao do legado
- Função do legado: AG03 Agendamentos por Data
- Quem executa: gestão, com quem conhece o legado
- Prioridade: importante
- Preparar: a importação aplicada; o AG03 do legado de um mês fechado e importado.
- Passos:
  1. "Abrir" no AG03. "Período": o mesmo mês. "Situação": a mesma do legado.
  2. "Gerar relatório". Compare o "Total por Data" de cada dia e o "Total por Unidade" de 3 dias.
- Resultado esperado: os mesmos números. Diferença só com o motivo anotado. O AG03 não tira o remarcado (só o AG05 e
  o AG07 tiram): com a "Situação" "Remarcado", ou com todas, a origem de uma remarcação aparece no dia antigo, e o
  agendamento novo, no dia novo. Como o AG03 do legado mostra a origem da remarcação: (a confirmar).
- Diferença para o legado: a "Situação" fica à vista e abre com os pendentes (como no HOM-REL-03): escolha a mesma do
  legado.
- Conferido: docs/RELATORIOS.md, AG03 (conferido com o PDF do legado na entrega 4);
  `packages/shared/src/relatorios-ag.ts:53` (o filtro que tira o remarcado, usado só no AG05 e no AG07, linhas 254 e
  309); teste da API `apps/api/test/relatorios-ag.test.ts:701`. Os números da UNIRG só no dia (a confirmar).

### HOM-REL-27 — AG04 de cada mês importado igual ao do legado
- Função do legado: AG04 Cotas para Agendamentos
- Quem executa: gestão, com quem conhece o legado
- Prioridade: essencial
- Preparar: a importação aplicada; o AG04 do legado de cada mês importado, tirado na véspera (critério 4 de
  [../VIRADA.md](../VIRADA.md)).
- Passos:
  1. "Abrir" no AG04. "Período Solicitado": o mês.
  2. "Gerar relatório". Em cada unidade, compare "Total Cotas", "Total Cotas Utilizadas" e "Total por Unidade Restante".
     Em 3 dias, compare o "Total Diário Restante" de cada agenda.
  3. Se houver diferença, abra a tabela "Cotas e utilizadas por mês (AG04)" da conferência da importação.
- Resultado esperado: os mesmos totais. A tabela da conferência traz, por mês, "Dias com linha", "Cotas",
  "Utilizadas", "Restante" e "Encaixes", e explica a diferença que houver.
- Diferença para o legado: o encaixe não entra nas "Utilizadas" (a confirmar como o legado conta). Sem a importação das
  cotas do dia, as cotas dos dias passados vêm da grade importada ([../../MIGRACAO.md](../../MIGRACAO.md)).
- Conferido: `apps/api/src/modules/migracao/conferencia-agenda.ts:285-293` (a tabela e as colunas); teste da API
  `apps/api/test/relatorios-ag.test.ts:719` e `:1241` (o AG04 com o volume da UNIRG). Os números só no dia
  (a confirmar).

### HOM-REL-28 — AG05 de alguns dias igual ao do legado
- Função do legado: AG05 Agendamentos por Data e Hora
- Quem executa: gestão, com quem conhece o legado
- Prioridade: importante
- Preparar: a importação aplicada; o AG05 do legado de 3 dias de um mês importado.
- Passos:
  1. "Abrir" no AG05. "Período Solicitado": os mesmos dias.
  2. "Gerar relatório". Compare o "Total por Data", o "Total por Realizadora" e o "Total por Solicitante".
- Resultado esperado: os mesmos números, com o cancelado contado, como no legado. Diferença só com o motivo anotado.
  O remarcado conta só na data nova (docs/RELATORIOS.md, decisão 59). Se o legado conta a origem da remarcação no dia
  antigo: (a confirmar).
- Conferido: docs/RELATORIOS.md, AG05; docs/DECISOES-FASE-1.md, "Entrega 4, relatórios fixos: o modelo e o motor"
  (AG05); `packages/shared/src/relatorios-ag.ts:254` (o AG05 tira o remarcado); teste da API
  `apps/api/test/relatorios-ag.test.ts:849` e `:882`. Os números só no dia (a confirmar).

### HOM-REL-29 — AG07 de cada mês importado igual ao do legado
- Função do legado: AG07 Agendamentos Marcados / Realizados
- Quem executa: gestão, com quem conhece o legado (em D+7 e D+15, também a recepção e a coordenação das agendas)
- Prioridade: essencial
- Preparar: a importação de agendamentos e de atendimentos aplicada; o AG07 do legado de cada mês importado, tirado na
  véspera (critério 4 de [../VIRADA.md](../VIRADA.md)).
- Passos:
  1. "Abrir" no AG07. "Período": o mês.
  2. "Gerar relatório". Compare o "Total geral" ("Total Geral por Especialidade", "Total Geral não Executados" e "Total
     Geral Executados") e o rodapé de cada especialidade.
  3. Se houver diferença, abra as colunas "Agendamentos (AG07)" de "Agendamentos por mês e situação" e "Executados
     (AG07)" de "Atendimentos por mês", na conferência da importação.
- Resultado esperado: os mesmos totais. Diferença só com o motivo anotado.
- Diferença para o legado: "Executados" é o atendimento realizado. O "Não Atendido" do legado entra encerrado sem
  registro e não conta como executado ([../../MIGRACAO.md](../../MIGRACAO.md), atendimentos). "Não Executados" é a
  falta lançada: no legado, ninguém lança a falta, e a coluna sai 0 em tudo (docs/DECISOES-FASE-1.md, "Relatórios do
  legado" e "Entrega 4, relatórios fixos: o modelo e o motor"). Se o OmniSaúde mostrar faltas num mês importado, a
  coluna "Faltou" de "Agendamentos por mês e situação" diz quantas vieram do legado. A especialidade com CBO fora das
  27 sugestões sai com o código no lugar do nome (problema registrado).
- Conferido: `apps/api/src/modules/migracao/conferencia-agenda.ts:213` (a dica da coluna "Faltou": "O legado não lança
  a falta: o AG07 mostra 0 em "Não executados"") e `:239` ("Com os cancelados, sem os remarcados (como o AG07)");
  `apps/api/src/modules/migracao/conferencia-atendimento.ts:67` ("Realizados ligados a um agendamento"); teste da API
  `apps/api/test/relatorios-ag.test.ts:906`. Os números só no dia (a confirmar).

### HOM-REL-30 — AG08 de um mês importado comparado ao do legado
- Função do legado: AG08 Reagendamento de Pacientes
- Quem executa: gestão, com quem conhece o legado (em D+7 e D+15, também a recepção e a coordenação das agendas)
- Prioridade: importante
- Preparar: a importação de agendamentos aplicada; o AG08 do legado de um mês importado.
- Passos:
  1. "Abrir" no AG08. "Período": o mês.
  2. "Gerar relatório". Compare o "Total Geral" e o "Reagendamentos por Profissional" de cada profissional.
- Resultado esperado: os mesmos totais, com a diferença explicada. Nas linhas importadas, o "Canal" é "Importação do
  sistema anterior", o "Motivo" é o do cancelamento no legado ("Remarcado no sistema anterior" quando o legado não o
  tem) e o "Usuário" é quem digitou o agendamento novo.
- Diferença para o legado: o "Período" do AG08 é a data da remarcação: na importação, a data do cancelamento no legado
  ou, sem ela, a digitação do novo. Numa reimportação, a remarcação ligada antes pode ficar com o motivo padrão ou sem
  a linha ([../../MIGRACAO.md](../../MIGRACAO.md), PENDENCIAS-94).
- Conferido: docs/MIGRACAO.md, "Agendamentos" (o evento da remarcação importada) e "Limites e pendências";
  `packages/shared/src/agenda.ts:51` ("Importação do sistema anterior"); teste da API
  `apps/api/test/relatorios-ag.test.ts:973`. Os números só no dia (a confirmar).

### HOM-REL-31 — AG09 de alguns dias igual ao do legado
- Função do legado: AG09 Conferência Agendamentos e Atendimentos
- Quem executa: gestão, com quem conhece o legado (em D+7 e D+15, também a recepção e a coordenação das agendas)
- Prioridade: importante
- Preparar: a importação de agendamentos e de atendimentos aplicada; o AG09 do legado de 3 dias passados.
- Passos:
  1. "Abrir" no AG09. "Período": os mesmos dias.
  2. "Gerar relatório". Para cada profissional e dia, compare "Total de Agendados", "Total Não Compareceram" e "Total
     Sem Agenda".
  3. Se houver diferença no "Sem Agenda", abra a coluna "Sem Agenda (AG09)" de "Atendimentos por mês e profissional",
     na conferência da importação.
- Resultado esperado: os mesmos números. Diferença só com o motivo anotado.
- Diferença para o legado: o "Código do Atendimento" vazio onde o legado imprimia 0; o atendimento sem profissional
  em "Profissional: Sem profissional"; o atendimento importado que não liga ao agendamento conta como "Sem Agenda"
  ([../../MIGRACAO.md](../../MIGRACAO.md), atendimentos).
- Conferido: `apps/api/src/modules/migracao/conferencia-atendimento.ts:68` ("Sem agendamento, fora os cancelados");
  docs/RELATORIOS.md, AG09; teste da API `apps/api/test/relatorios-ag.test.ts:1042` e `:1159`. Os números só no dia
  (a confirmar).

### HOM-REL-32 — Os relatórios personalizados que a UNIRG usa no legado
- Função do legado: Relatórios Personalizados
- Quem executa: gestão
- Prioridade: importante
- Preparar: a lista e os prints dos relatórios personalizados que a UNIRG usa no legado (docs/FASE-1.md, material do
  legado, item 4). Quais são: (a confirmar).
- Passos:
  1. Para cada um, monte no construtor a mesma fonte, as colunas, os filtros e os grupos (como no HOM-REL-17).
  2. "Salvar como modelo". Se outras pessoas usam, "Compartilhar com a instituição".
  3. Gere para um mês fechado e compare os totais com os do legado do mesmo mês.
- Resultado esperado: um modelo para cada relatório usado, com os mesmos totais do legado.
- Conferido: teste da API `apps/api/test/relatorios-construtor.test.ts:251`, `:466` e `:486` e
  `apps/api/test/relatorios-modelos.test.ts:81` e `:153`. A lista do legado: (a confirmar).

### HOM-REL-33 — Relatório grande na UNIRG: tela, PDF e Excel dentro do limite
- Função do legado: AG05 Agendamentos por Data e Hora (o mais longo)
- Quem executa: gestão
- Prioridade: importante
- Preparar: a importação aplicada. Fora do horário de mais movimento.
- Passos:
  1. "Abrir" no AG05. "Período Solicitado": "Este mês". "Gerar relatório". Anote o tempo.
  2. Baixe o "PDF". Anote o tempo.
  3. "Outros períodos…" > "Últimos 12 meses". "Gerar relatório". Baixe o "Excel".
- Resultado esperado: a tela chega em menos de 15 segundos; o PDF e o Excel, em menos de 1 minuto. Com mais de 10.000
  linhas, a tela avisa "A tela mostra só parte das linhas", e os totais são de todas as linhas; o Excel traz todas,
  até 100.000. Passado o limite, aparece "A consulta demorou demais. Use um período ou filtro menor.": tente de novo
  uma vez e anote a hora.
- Conferido: `packages/shared/src/relatorios.ts:168` (o limite de tempo da consulta: 15 s na tela e 60 s na
  exportação); teste da API `apps/api/test/relatorios-api.test.ts:772` (os tetos de cada formato), `:801` (o peso do
  PDF) e `:845` (um PDF por vez); `apps/api/test/relatorios-ag.test.ts:1241`;
  `apps/web/src/components/relatorios/resultado.tsx:300`; docs/RELATORIOS.md, "Pendências", linha "7 (pendências)" (o
  PDF no teto leva de 12 a 14 s). O tempo na UNIRG: (a confirmar).

## Funções sem caso

- AG06: não existe no legado nem no OmniSaúde ([../GUIA-GESTAO.md](../GUIA-GESTAO.md): "Não existe AG06").
