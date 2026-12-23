# Caderno de homologação da UNIRG

Este caderno é o roteiro com que o Ambulatório de Saúde Comunitária da Fundação UNIRG confere, com a própria equipe,
que o OmniSaúde faz o que o módulo "Gestão da Saúde" do Assessor Público fazia nas funções desta fase. São 143 casos
em quatro arquivos, um por área. Cada caso diz a função do legado, quem executa (pelo papel), a prioridade, o que
preparar, os passos, o resultado esperado e, quando há, a diferença para o legado. O resultado de cada caso vai para o
[REGISTRO-DE-RESULTADOS.md](REGISTRO-DE-RESULTADOS.md), e a rodada fecha com o [TERMO-DE-ACEITE.md](TERMO-DE-ACEITE.md).

O caderno não muda o sistema: confere a versão publicada e aponta o que falta. Ele só fala de papéis. Os casos usam
contas e pessoas fictícias, com "Treino" no nome. Nenhum nome, CPF, CNS ou contato de pessoa real entra no caderno, no
registro ou no termo.

## Para que serve

- Conferir, função por função, o que a UNIRG usa nesta fase: o acesso ao sistema, "Pessoa", "Gerar Agenda",
  "Manutenção da Agenda", "Agendamentos", "Gerar Atendimentos", "Atendimento", "Encaminhamentos" e "Relatórios" (os
  AG02 a AG09 na tela, em PDF e em Excel, os personalizados e o construtor).
- Separar o que impede a virada (os casos essenciais) do que pode esperar, com data (os importantes).
- Dar à gestão o registro e o termo que ela leva à decisão de "Ir ou não ir" ([../VIRADA.md](../VIRADA.md), seção 4,
  critério 15).

A IA dos relatórios (`iaRelatoriosEnabled`) e a regulação própria (`regulacaoEnabled`) ficam desligadas na UNIRG e
não são homologadas. Os casos só conferem que elas não aparecem: os menus de cada papel (HOM-PES-11 a HOM-PES-15), a
aba do atendimento (HOM-ATD-35) e o critério 11 do [../VIRADA.md](../VIRADA.md) ("Regulação" fora do menu e "Montar
com a IA" fora do "Novo relatório").

O caderno não substitui:

- a nomeação do encarregado de dados e o aval dele, por escrito, para os dados dos pacientes (critério 1 da seção 4
  do [../VIRADA.md](../VIRADA.md));
- a conferência dos totais da importação (seção 3.5 do mesmo documento e critérios 2 a 4);
- o treinamento e o ensaio geral ([../TREINAMENTO.md](../TREINAMENTO.md), seções 4 e 6).

## Os arquivos

| Arquivo | Funções do legado | Casos | Essenciais | Importantes |
|---|---|---|---|---|
| [CASOS-PESSOA-E-ACESSO.md](CASOS-PESSOA-E-ACESSO.md) | Acesso ao sistema e "Pessoa" | 38 | 35 | 3 |
| [CASOS-AGENDA.md](CASOS-AGENDA.md) | "Gerar Agenda", "Manutenção da Agenda" e "Agendamentos" | 37 | 18 | 19 |
| [CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md](CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md) | "Gerar Atendimentos", "Atendimento" e "Encaminhamentos" | 35 | 21 | 14 |
| [CASOS-RELATORIOS.md](CASOS-RELATORIOS.md) | "Relatórios" | 33 | 11 | 22 |
| Total | | 143 | 85 | 58 |
| [REGISTRO-DE-RESULTADOS.md](REGISTRO-DE-RESULTADOS.md) e [REGISTRO-DE-RESULTADOS.csv](REGISTRO-DE-RESULTADOS.csv) | A tabela para anotar o resultado de cada caso | | | |
| [TERMO-DE-ACEITE.md](TERMO-DE-ACEITE.md) | A minuta do termo que a gestão assina no fim | | | |

Cada função do legado tem casos. Um caso pode conferir mais de uma função:

| Função do legado | Casos | Essenciais |
|---|---|---|
| Acesso ao sistema (usuário, senha e o que cada papel vê) | HOM-PES-01 a 15 e 36 | 16 de 16 |
| "Pessoa" | HOM-PES-16 a 35, 37 e 38 | 19 de 22 |
| "Gerar Agenda" | HOM-AGE-01 a 09, 36 e 37 | 4 de 11 |
| "Manutenção da Agenda" | HOM-AGE-09 a 17 e 36 | 6 de 10 |
| "Agendamentos" | HOM-AGE-18 a 36 | 11 de 19 |
| "Gerar Atendimentos" | HOM-AGE-32, HOM-ATD-01 a 10, 13 e 35 | 7 de 13 |
| "Atendimento" | HOM-PES-14, HOM-ATD-11 a 26 e 35 | 13 de 18 |
| "Encaminhamentos" | HOM-ATD-27 a 35 | 5 de 9 |
| "Relatórios" (AG02 a AG09, personalizados e construtor) | HOM-REL-01 a 33 | 11 de 33 |

Ficam sem caso, com o motivo no arquivo da área:

- "Consultar CADSUS" e a leitura de documento: não estão configurados na UNIRG, e o treino proíbe
  ([CASOS-PESSOA-E-ACESSO.md](CASOS-PESSOA-E-ACESSO.md), "Antes de começar").
- A marcação pela regulação, e a confirmação, a remarcação e o cancelamento pelo WhatsApp ou pelo aplicativo do
  cidadão: fora da virada da UNIRG ([CASOS-AGENDA.md](CASOS-AGENDA.md), "Fora deste caderno").
- A importação das agendas, dos agendamentos, dos atendimentos e dos encaminhamentos: fica na conferência dos totais
  ([../VIRADA.md](../VIRADA.md), seções 3.4 e 3.5) e no [../ENSAIO-IMPORTACAO.md](../ENSAIO-IMPORTACAO.md). Os
  relatórios da parte B comparam o resultado com o legado.
- O AG06: não existe no legado nem no OmniSaúde ([CASOS-RELATORIOS.md](CASOS-RELATORIOS.md), "Funções sem caso").

## Quem participa

Cada pessoa usa a própria conta. Na parte A, as contas de treino; na parte B, as contas reais da UNIRG. Ninguém faz o
passo de outro papel com a própria conta: o caso que pede duas contas diz quais.

| Papel | No sistema (o papel da lotação) | No caderno |
|---|---|---|
| Gestão | "Gestor Executivo / Diretor Técnico" | Coordena a rodada, executa os casos da gestão, decide as pendências e assina o termo |
| Administração da instituição | O mesmo papel da gestão, na UNIRG | Contas, senhas, verificação em duas etapas e logotipo (HOM-PES-06, 07 e 10; HOM-REL-14) |
| Recepção | "Recepção / Acolhimento" | A maior parte dos casos de pessoa, agenda, chegada, fechamento do dia e relatórios. O HOM-AGE-21 pede duas pessoas, em dois computadores |
| Profissional | "Corpo Clínico / Médico", "Enfermagem / Triagem" ou "Equipe Multiprofissional" | O atendimento, o registro, os documentos, os encaminhamentos e o menu de cada profissão |
| Preceptor | Um profissional com "Preceptor habilitado" | Devolve e valida o registro do acadêmico (HOM-PES-14, HOM-ATD-23 a 25, HOM-REL-23) |
| Acadêmico | "Acadêmico (estágio supervisionado)" | O menu e o que não vê (HOM-PES-13 e 35) e o atendimento com o preceptor (HOM-ATD-20 a 26, HOM-REL-23). O caderno de atendimento usa três contas: duas de medicina e uma de psicologia |
| Condutor do treinamento | A conta "Condutor Treino", com a gestão e a recepção | Prepara a instituição de treino, gera as senhas provisórias, executa os HOM-PES-04 e 05 e o D0 do Cenário R dos relatórios |
| Quem conhece o legado | Sem conta no caderno | Tira do legado os relatórios da parte B e compara com a gestão (HOM-REL-26 a 31) |
| TI | Sem conta no caderno | Os postos e as impressoras; o HOM-PES-38, com a gestão, no ensaio de importação |
| Encarregado de dados | Sem conta no caderno | Não executa casos. Lê o termo e diz onde guardar os arquivos com dados de pacientes da parte B |
| Equipe do OmniSaúde | Sem conta no caderno | Acompanha o HOM-PES-38 no ensaio de importação. Recebe as falhas, corrige e diz quais casos repetir |
| Operação da plataforma | Sem conta no caderno | Não executa casos. Cria a instituição de treino, a do ensaio de importação e, se a gestão decidir, a só para a homologação |

## Onde executar

O caderno tem duas partes. A parte A (HOM-PES-01 a 38, HOM-AGE-01 a 37, HOM-ATD-01 a 35 e HOM-REL-01 a 24) cria dados
fictícios. A parte B (HOM-REL-25 a 33) só lê os dados importados da UNIRG e compara com o legado.

### Instituição de treino: onde a parte A foi escrita

É a instituição do [../TREINAMENTO.md](../TREINAMENTO.md), seção 1.2: o mesmo sistema e a mesma versão da UNIRG, os
mesmos módulos, o fuso de Tocantins e as mesmas chaves desligadas. Os dados são fictícios e nascem dos próprios casos.
Ela permite toda a parte A, com estes cuidados:

- Não rode caso no dia de uma turma: a turma troca a senha das contas, marca agendamentos e fecha o dia da unidade.
- As pessoas 1 a 12 da seção 3 do [../TREINAMENTO.md](../TREINAMENTO.md) só existem depois das turmas de recepção (D-14
  e D-13). Cadastrá-las antes atrapalha o exercício de cadastro dessas turmas. Os cadernos de agenda, de atendimento e
  de relatórios usam essas pessoas: rode-os depois de D-13.
- Cada arquivo diz, no "Antes de começar", o que pede da instituição. O de agenda pede dois dias de funcionamento
  seguidos e nenhum agendamento nas outras agendas da unidade de treino do D-1 ao D+5 do caderno. O de atendimento
  pede o dia anterior sem ninguém fechar. O de relatórios pede o D1 de segunda a quarta-feira, numa unidade só dele.
- Rode cada caderno em dias só dele. A única folga: o D0 do caderno de relatórios (40 minutos, na unidade dele) pode
  ficar na tarde do segundo dia do caderno de agenda, depois do "Ao terminar".
- O ensaio de importação deixa milhares de pessoas fictícias nas buscas. Por isso o [../VIRADA.md](../VIRADA.md)
  (etapa D-15) o põe numa instituição só para o ensaio (a confirmar com a operação da plataforma), e é lá que roda o
  HOM-PES-38. Se o ensaio for na instituição de treino, ele e o HOM-PES-38 ficam para depois de toda a parte A e do
  treinamento (HOM-PES-38, "Preparar"; [../ENSAIO-IMPORTACAO.md](../ENSAIO-IMPORTACAO.md), seção 12.2).
- Para repetir um arquivo inteiro, use uma instituição limpa: os documentos das pessoas fictícias só podem existir uma
  vez ([CASOS-PESSOA-E-ACESSO.md](CASOS-PESSOA-E-ACESSO.md), "Antes de começar").

### Instituição só para a homologação (alternativa, a confirmar)

Uma instituição preparada como a de treino ([../TREINAMENTO.md](../TREINAMENTO.md), seções 2.1 a 2.3), com as pessoas
1 a 21 da seção 3 cadastradas antes pela recepção, sem telefone. Permite o mesmo que a de treino, sem disputar os dias
com as turmas, e deixa a rodada acontecer mais cedo. Custa mais uma instituição na publicação (mesmo guia, seção 1.2,
"Contras"). A decisão é da gestão, com a operação da plataforma.

### UNIRG antes da carga real: só olhar

Lá, tudo vale como registro de verdade e fica na trilha de auditoria; nada se apaga
([../TREINAMENTO.md](../TREINAMENTO.md), seção 1.4). O [../VIRADA.md](../VIRADA.md) proíbe dado fictício na UNIRG
(etapa D-15). Antes da carga, a UNIRG permite só conferir sem gravar nada:

- as chaves desligadas (critério 11), com uma conta de gestão: sem "Regulação" no menu e sem o painel "Montar com a
  IA" no "Novo relatório";
- o logotipo num AG02 em PDF, que o [../VIRADA.md](../VIRADA.md) já pede na etapa D-7 (desejável): confirma na UNIRG o
  que o HOM-REL-14 confere no treino. Gerar um relatório não cria dado; a execução fica no histórico de relatórios;
- no primeiro acesso (etapa D-3), cada pessoa da escala lê o menu do seu papel, como nos HOM-PES-11 a 15, e sai sem
  registrar nada. Isso confirma a lotação de cada conta real. O resultado que vale para o registro é o da parte A.

Não permite cadastrar pessoa, criar agenda, marcar, registrar chegada ou atendimento, encaminhar, bloquear ou
desativar a conta de outra pessoa, nem marcar papel com verificação em duas etapas antes da etapa D-3.

### UNIRG depois da carga real: a parte B

Os HOM-REL-25 a 33 rodam na UNIRG, depois do aval do encarregado de dados e da importação (critérios 1 a 3 da seção 4
do [../VIRADA.md](../VIRADA.md)). Só se lê e compara: nada é criado. Anote só números e diferenças. Nada de nome, CPF
ou CNS de paciente no registro, nem cópia de tela com dado de paciente.

### Demonstração pública: só uma primeira olhada

Serve para mostrar as telas numa reunião, antes das turmas ([../TREINAMENTO.md](../TREINAMENTO.md), seção 1.3;
[../../PUBLICACAO.md](../../PUBLICACAO.md)). Não serve para a rodada: a senha dela é pública (não está neste caderno),
qualquer visitante pode mudar os dados no meio de um caso, as integrações são simuladas, e ela tem módulos e telas que
a UNIRG não terá, como a IA dos relatórios, que nasce ligada nela. Os menus e os textos esperados não batem. Nunca
cadastre pessoa real lá. Resultado tirado na demonstração não vale para o registro.

## Quando executar

A parte A é uma rodada completa, com tempo para corrigir e repetir antes da decisão das 6h15 do Dia D. A parte B
acompanha a virada. Os dias contam como no [../VIRADA.md](../VIRADA.md): dias de funcionamento do ambulatório. No
caderno de agenda, D é o dia do próprio caderno, não o Dia D da virada.

| Quando | O quê | Onde |
|---|---|---|
| Etapa D-30 (até D-16) | A gestão responde os "(a confirmar)" dos casos e marca os dias da rodada com o condutor | |
| De D-19 a D-15, num dia sem turma | HOM-PES-01 a 37 (cerca de 3 horas) | Instituição de treino |
| Etapa D-15 (até D-8), no ensaio de importação | HOM-PES-38 | A instituição só para o ensaio (a confirmar) |
| Depois de D-13, nos dias sem turma | Cadernos de agenda, de atendimento e de relatórios (HOM-REL-01 a 24) | Instituição de treino ou a só para a homologação |
| Até a véspera (D-1) | Repetir os casos que falharam, depois da correção | O mesmo lugar da primeira vez |
| Etapa D-3 (D-3 e D-2) | Os menus com as contas reais, só olhando (opcional) | UNIRG |
| Depois da importação e antes das 6h15 do Dia D | HOM-REL-25, 27 e 29 (essenciais) | UNIRG |
| 6h15 do Dia D | A gestão confere o registro e completa e assina o termo, antes de decidir | |
| D+7 e D+15 | HOM-REL-26, 28 e 30 a 33 (importantes). O HOM-REL-29 de novo, com a recepção e a coordenação das agendas, como pede o [../VIRADA.md](../VIRADA.md) (anote em "Retestes") | UNIRG |

No calendário do [../TREINAMENTO.md](../TREINAMENTO.md) (seção 7), entre D-13 e a véspera ficam sem turma só D-10,
D-6, D-5, D-4 e D-2. D-9 tem a repescagem, e D-3, se preciso, o segundo ensaio curto ou a repescagem final
([../VIRADA.md](../VIRADA.md), etapa D-3). Os cadernos de agenda e de atendimento pedem, cada um, dois dias seguidos, e
não cabem nesses dias sem usar também D-3. Por isso, ou a gestão combina D-3 com o condutor, ou a rodada vai para a
instituição só para a homologação. Um exemplo com D-3, a confirmar com a gestão e o condutor:

| Dia | Caderno | Horário |
|---|---|---|
| D-16 | HOM-PES-01 a 37; os passos 4 a 6 do HOM-PES-10 no fim do dia | Cerca de 3 horas |
| D-6 | Agenda: a véspera do caderno | 07:30 às 10:00 |
| D-5 | Agenda: o dia D do caderno e o "Ao terminar", que desfaz a ausência da "Médica Treino B" (sem isso, a agenda de treino dela fica fechada em D-2, o dia do atendimento). À tarde, o D0 do Cenário R dos relatórios | 08:00 às 11:00; 40 minutos |
| D-4 | Relatórios: o D1 (HOM-REL-01 a 24) e a limpeza do fim | A partir das 10:00, cerca de 4 horas |
| D-3 | Atendimento: a preparação no dia anterior. Se houver segundo ensaio ou repescagem nesse dia, eles não fecham o dia da unidade de treino (o HOM-ATD-09 fecha) e não marcam nada para D-2 | 15 minutos |
| D-2 | Atendimento (HOM-ATD-01 a 35) e a limpeza do fim do dia | Cerca de 4 horas e meia |

Com o Dia D numa segunda-feira ([../VIRADA.md](../VIRADA.md), seção 3.1), o D1 dos relatórios (D-4) cai numa
terça-feira, como o caderno pede. Com o Dia D em outro dia da semana, confira se o D1 fica de segunda a quarta-feira e
troque os dias se precisar. Esse exemplo deixa só a véspera para corrigir e repetir uma falha do atendimento. Para ter
mais tempo de reteste, a instituição só para a homologação deixa a rodada antes do ensaio geral, sem disputar dias com
as turmas.

Os HOM-REL-27 e 29 pedem cada mês importado, com cerca de 1 hora por relatório e mês. Com o Dia D numa segunda-feira e
o legado congelado na sexta ([../VIRADA.md](../VIRADA.md), seção 3.1), o fim de semana dá tempo. Com a carga
antecipada (seção 3.4), faça os meses fechados em D-3 e D-2 e, na véspera, só o mês corrente. Sem folga, comece pelos
meses mais recentes e leve à decisão das 6h15 o que não coube (a confirmar com a gestão).

## Ordem sugerida

1. Antes de tudo: responder os "(a confirmar)" dos casos (procure essa expressão em cada arquivo), reservar os dias e
   preparar a instituição ([../TREINAMENTO.md](../TREINAMENTO.md), seções 2.1 a 2.3).
2. [CASOS-PESSOA-E-ACESSO.md](CASOS-PESSOA-E-ACESSO.md), HOM-PES-01 a 37: primeiro o acesso (contas, senhas e menus),
   depois a pessoa. É a base dos outros arquivos.
3. HOM-PES-38: no dia do ensaio de importação (etapa D-15), na instituição do ensaio. Pode cair antes ou depois dos
   itens 4 a 6.
4. [CASOS-AGENDA.md](CASOS-AGENDA.md): dois dias seguidos, na ordem da seção "Ordem de execução".
5. [CASOS-RELATORIOS.md](CASOS-RELATORIOS.md), HOM-REL-01 a 24: o D0 e o D1 do Cenário R.
6. [CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md](CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md): a preparação no dia anterior e o
   caderno no dia seguinte.
7. Os retestes dos casos que falharam.
8. A parte B: HOM-REL-25, 27 e 29 antes das 6h15 do Dia D; HOM-REL-26, 28 e 30 a 33 em D+7 e D+15.
9. O termo de aceite.

A ordem entre agenda, relatórios e atendimento pode mudar para caber nos dias livres. Dentro de cada arquivo, siga a
ordem dos casos: cada um usa o que os anteriores deixaram.

## Como registrar

- Use o [REGISTRO-DE-RESULTADOS.md](REGISTRO-DE-RESULTADOS.md) impresso ou o
  [REGISTRO-DE-RESULTADOS.csv](REGISTRO-DE-RESULTADOS.csv) numa planilha (o Excel em português abre com as colunas
  separadas e os acentos certos). Há uma linha por caso, na ordem dos arquivos.
- "Data": dd/mm/aaaa. "Quem executou": o papel, e a conta de treino se ajudar. Nunca o nome da pessoa.
- "Resultado": "passou", "falhou" ou "não se aplica". O caso que não rodou fica em branco: em branco não é "não se
  aplica".
- "Observação": no "falhou", o passo, o texto exato da tela e a hora; no "não se aplica", o motivo; a resposta de cada
  "(a confirmar)" do caso. Anote também o número do atendimento ou o protocolo do encaminhamento, quando o caso pede.
- Na parte B, só números e diferenças. Os arquivos da conferência da importação têm dados de pacientes: ficam onde o
  encarregado de dados combinou ([../VIRADA.md](../VIRADA.md), seção 3.5).
- A tela não mostra a versão do sistema: peça à equipe do OmniSaúde a data da publicação em uso e anote no alto do
  registro. Se sair uma publicação nova no meio da rodada, anote a data; a equipe diz quais casos repetir.
- A gestão guarda o registro preenchido na instituição, fora deste repositório.

## Quando um caso falha

- Anote o passo, o texto exato da tela e a hora. Não refaça com a conta de outro papel.
- Se a falha foi da preparação (um agendamento que sobrou de turma, uma pessoa que faltou cadastrar), acerte a
  preparação, repita o caso e conte na "Observação".
- Se a tela mostra outro texto, mas faz o que o caso pede, anote o texto. A gestão decide se passou.
- Se o sistema faz diferente do esperado, o caso falhou. A gestão manda à equipe do OmniSaúde o caso, o passo, o
  texto e a hora, sem dado real. Os casos seguintes do mesmo arquivo que dependem do que falhou ficam para o reteste.
- Um caso essencial que falhou impede a virada até ser corrigido e repetido com "passou", ou até a gestão aceitar a
  reprovação por escrito, com o plano de correção: o que falhou, o contorno, o responsável (pelo papel) e a data. É o
  critério 15 da seção 4 do [../VIRADA.md](../VIRADA.md): um essencial com "falhou" ou sem resultado, e sem esse
  aceite, é "não vai".
- Um caso importante que falhou não impede a virada, se a gestão o aceitar como pendência no termo, com o motivo, o
  contorno, o responsável (pelo papel) e a data.

Alguns casos descrevem, no resultado esperado ou na diferença para o legado, um comportamento já conhecido que ainda vai
ser corrigido ou decidido: HOM-PES-06 (a hora do bloqueio em UTC), HOM-PES-10 (passo 5), HOM-PES-36 (o código do papel
na mensagem), HOM-AGE-28 (quem recusa a vaga oferecida não volta a "Aguardando", e a vaga não passa ao próximo da fila),
HOM-ATD-25 (a gestão não troca o preceptor pela tela) e HOM-REL-29 (o CBO fora das 27 sugestões sai com o código). O
caso passa se a tela estiver como ele descreve. O ponto vai para o termo como pendência conhecida.
