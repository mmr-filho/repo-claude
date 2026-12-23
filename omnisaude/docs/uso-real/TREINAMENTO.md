# Treinamento da equipe da UNIRG

Plano para treinar a equipe do Ambulatório de Saúde Comunitária da Fundação UNIRG antes de trocar o módulo "Gestão da
Saúde" do Assessor Público pelo OmniSaúde. Este documento diz onde treinar, como preparar o ambiente, o que cada turma
faz, quem são os multiplicadores e como fazer o ensaio geral.

As datas contam a partir do Dia D, o primeiro dia de uso real, em dias de funcionamento do ambulatório: D-7 é sete
dias de funcionamento antes do Dia D, e D+7, sete depois. Elas seguem a linha do tempo do [VIRADA.md](VIRADA.md).

O passo a passo de cada tela fica nas guias, listadas no [README.md](README.md):
[PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md), [GUIA-RECEPCAO.md](GUIA-RECEPCAO.md),
[GUIA-PROFISSIONAL.md](GUIA-PROFISSIONAL.md), [GUIA-ACADEMICO-PRECEPTOR.md](GUIA-ACADEMICO-PRECEPTOR.md),
[GUIA-GESTAO.md](GUIA-GESTAO.md) e [GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md).

> **Regra de ouro: no treinamento não entra nenhum dado real.** Nem de paciente, nem da equipe. Use só as contas de
> treino e as pessoas fictícias da seção 3. Se alguém digitar um dado real por engano, pare o exercício e avise o
> condutor do treinamento (seção 2.5).

Os nomes de telas, abas, botões, campos e mensagens estão entre aspas, como aparecem na tela da entrega 7. Se a tela
mostrar outro texto, vale o que a tela mostra.

## 1. Onde treinar

### 1.1 A escolha

| | Instituição de treino (recomendada) | Demonstração pública (só para olhar) |
|---|---|---|
| Para que serve | Os exercícios de todas as turmas e o ensaio geral | Uma primeira olhada nas telas, numa reunião |
| Menu e telas | Iguais aos da UNIRG: os módulos da Fase 1 e as mesmas chaves desligadas | Com módulos e telas que a UNIRG não terá |
| Dados | Só fictícios, criados pelos próprios exercícios | Compartilhados com qualquer visitante |
| Acesso | Uma conta de treino por pessoa, com senha própria | Senha aberta, que qualquer pessoa conhece |
| Quem prepara | A operação da plataforma cria; o condutor do treinamento prepara | Ninguém: já existe |
| Principal risco | Alguém digitar dado real por engano | Outro visitante mudar o exercício no meio |

### 1.2 Recomendado: uma instituição de treino

É uma instituição separada dentro do OmniSaúde, criada pela operação da plataforma só para o treinamento. Tem o mesmo
sistema e a mesma versão da UNIRG, os mesmos módulos (Pessoas, Recepção, Agenda, Atendimento, Encaminhamentos,
Relatórios e Administração), o fuso de Tocantins e as mesmas chaves desligadas: a regulação própria e a IA dos
relatórios. Ela começa vazia. Os exercícios criam os dados.

Prós:

- O menu e as telas são os mesmos que a equipe vai usar na UNIRG.
- Os dados de treino ficam num banco separado e nunca se misturam com os da UNIRG.
- Dá para errar à vontade: nada ali é registro de paciente.
- A administração treina de verdade: cria contas, lotações, preceptores e agendas.
- Serve para o ensaio geral e para treinar quem chegar depois, como os acadêmicos de cada semestre.

Contras:

- Alguém precisa preparar o ambiente antes da primeira turma (contas, agendas e cadastros): cerca de meio dia de
  trabalho do condutor do treinamento (a confirmar).
- É mais uma instituição na publicação, com o seu próprio banco: custo e cuidado a mais para a operação da plataforma
  (a confirmar o custo).
- Cada pessoa entra com uma conta de treino, de CPF fictício, e não com o próprio CPF. O primeiro acesso com o
  próprio CPF acontece na UNIRG, perto do Dia D (VIRADA.md, etapa D-3).
- Há o risco de alguém digitar um dado real por engano (cuidados na seção 2.5).

Quando o período de treino acabar, a gestão decide se a instituição de treino continua (para os acadêmicos novos de
cada semestre) ou se a operação da plataforma a suspende. A suspensão segue o mesmo caminho usado para a demonstração
no [PUBLICACAO.md](../PUBLICACAO.md), seção "Sair do modo demonstração".

### 1.3 Só para uma primeira olhada: a demonstração pública

A demonstração já existe e serve para mostrar as telas numa reunião, antes das turmas. Não use a demonstração para os
exercícios:

- a senha dela é pública e os dados são compartilhados com qualquer visitante: nada do que se digita lá é privado, e
  outra pessoa pode mudar ou desfazer o exercício no meio;
- ela mostra módulos e telas que a UNIRG não terá e funciona com integrações simuladas;
- nunca se cadastra pessoa real na demonstração ([PENDENCIAS.md](../PENDENCIAS.md), seção Publicação).

### 1.4 Onde não treinar

Não treine na UNIRG em produção. Lá, tudo vale como registro de verdade: o cadastro, o agendamento e o atendimento de
treino apareceriam nos relatórios e ficariam na trilha de auditoria.

## 2. Preparar a instituição de treino

A operação da plataforma cria a instituição. O condutor do treinamento prepara o resto. O condutor é alguém da gestão
ou da administração da instituição, escolhido pela gestão em D-30. A preparação vai de D-30 a D-22.

### 2.1 Criar a instituição

1. Em D-30, a gestão pede à operação da plataforma a instituição de treino.
2. A operação da plataforma cria a instituição seguindo a seção "Nova instituição e recuperação do acesso do gestor"
   do [PUBLICACAO.md](../PUBLICACAO.md), com os mesmos módulos, o mesmo fuso (America/Araguaina) e o mesmo tipo de
   unidade da UNIRG: o tipo decide se o atendimento mostra os procedimentos. Depois, desliga a regulação própria com a
   mesma chamada usada na UNIRG, porque a instituição nova nasce com ela ligada ([PENDENCIAS.md](../PENDENCIAS.md),
   entrega 3: "Desligar na publicação a regulação própria"). A IA dos relatórios já nasce desligada.
3. Todos os dados da criação são fictícios: o nome, o CNPJ, a unidade e o primeiro gestor. Sugestões:
   - nome da instituição: "Treinamento UNIRG (dados fictícios)";
   - primeiro gestor: "Condutor Treino", com um CPF fictício (seção 2.2), e não o CPF do condutor;
   - sigla com a palavra "treino", para ninguém confundir com a sigla da UNIRG na tela de entrada. A sigla tem de 3 a
     40 caracteres, só letras minúsculas sem acento, números e hífen, e começa por letra ou número. Ela não muda
     depois da criação;
   - nome da unidade: "Ambulatório de Treino (fictício)". O nome da unidade aparece no alto de todas as telas, no
     botão que abre a janela "Trocar unidade ou papel", e lembra a todo momento que aquilo é treino.
4. A operação da plataforma entrega a senha provisória do primeiro gestor ao condutor, em mãos.
5. O condutor entra com essa conta e define a senha dele em "Minha conta".

### 2.2 Contas de treino

O condutor cria as contas em "Administração" > "Profissionais" > "Novo profissional", uma por lugar na sala. Cada
conta tem um nome de papel (não de pessoa), um CPF fictício e uma lotação: a unidade de treino, o papel e o CBO.

Os CPF das contas não ficam neste documento, que é público. A operação da plataforma gera a lista do mesmo jeito que
os testes do projeto geram (números válidos no formato, inventados) e entrega ao condutor, fora do repositório.

| Contas | Papel na lotação | CBO | Observação |
|---|---|---|---|
| "Recepção Treino A" a "Recepção Treino F" | "Recepção / Acolhimento" | 422105 (Recepcionista) | Uma por participante da turma de recepção |
| "Médica Treino A" e "Médica Treino B" | "Corpo Clínico / Médico" | 225125 (Médico clínico) | As duas são preceptoras; a "Médica Treino A" é a padrão dos acadêmicos |
| "Enfermeira Treino A" e "Enfermeira Treino B" | "Enfermagem / Triagem" | 223505 (Enfermeiro) | A "Enfermeira Treino A" é preceptora; a B é habilitada no exercício D5 |
| "Psicóloga Treino A" e "Psicóloga Treino B" | "Equipe Multiprofissional" | 251510 (Psicólogo clínico) | As duas são preceptoras; a "Psicóloga Treino A" é a padrão dos acadêmicos |
| "Acadêmico Treino A" a "Acadêmico Treino F" | "Acadêmico (estágio supervisionado)" | O da profissão do curso: 225125, 223505 ou 251510 | Dois de cada curso |
| "Gestão Treino A" a "Gestão Treino C" | "Gestor Executivo / Diretor Técnico" | 131205 (Gerente de serviços de saúde) | Para as turmas de gestão e de administração |
| "Nutricionista Treino A" | "Equipe Multiprofissional" | 223710 (Nutricionista) | Ninguém entra com ela: é a profissional sem agenda do exercício G2 |

Se uma turma for maior, crie mais contas com o mesmo padrão de nome.

A conta "Condutor Treino" nasce com a lotação de gestão. A gestão não marca agendamentos nem lança faltas em lote,
que são da recepção. Por isso, o condutor acrescenta à própria conta uma segunda lotação na unidade de treino:
"Recepção / Acolhimento", com o CBO 422105. Para mudar de papel, clica no nome da unidade e do papel, no alto da
tela, e escolhe a lotação na janela "Trocar unidade ou papel".

A senha provisória aparece uma única vez, quando a conta é criada. Para reaproveitar uma conta na turma seguinte, o
condutor usa o botão "Senha" na linha da conta: ele gera uma senha provisória nova, e a troca volta a ser pedida no
primeiro acesso. Cada participante recebe um cartão com a sigla da instituição de treino e o CPF da conta. A senha
provisória é entregue em mãos, no começo da sessão.

### 2.3 Cadastros e agendas de treino

Com uma conta de gestão, o condutor prepara (passo a passo em GUIA-GESTAO.md e GUIA-ADMINISTRACAO.md):

1. "Administração" > "Preceptoria": marca "Preceptor habilitado" nas contas "Médica Treino A", "Médica Treino B",
   "Enfermeira Treino A", "Psicóloga Treino A" e "Psicóloga Treino B" e escolhe o "Preceptor padrão" de cada
   acadêmico, da mesma profissão (a conta "Treino A"). A "Enfermeira Treino B" é habilitada pela turma de
   administração (exercício D5); se a D5 não acontecer, o condutor a habilita antes da turma 4.3. Cada profissão
   precisa de duas preceptoras habilitadas para o exercício A5 (trocar o preceptor).
2. "Administração" > "CID-10": carrega o arquivo CID10CSV.ZIP do DATASUS com "Carregar a tabela". É uma tabela
   pública, sem dado de pessoa. Sem ela, a busca do CID pelo nome não acha nada.
3. "Gerar agenda" > "Agendas" > "Nova agenda": cria uma agenda para cada médica, enfermeira e psicóloga de treino, de
   segunda a sexta, de manhã e de tarde, com os tipos de vaga "Primeira consulta" e "Retorno", valendo da primeira
   turma até depois do ensaio geral (pelo menos 40 dias). Os turnos ficam no "Modo" "Hora marcada", com uma vaga por
   horário, como a tela já traz: o exercício R5 depende disso. A duração das consultas segue a da UNIRG (a
   confirmar).
4. "Encaminhamentos" > "Destinos": a lista já vem com 13 especialidades externas, como "Cardiologia". Cadastra um
   destino interno de treino, "Psicologia", ligado às agendas de psicologia (CBO 251510).

Com o papel de recepção da conta "Condutor Treino":

5. Cadastra as pessoas 13 a 21 da seção 3. As pessoas 13 a 15 servem para as faltas; as 16 a 21, para o acolhimento
   sem agendamento.
6. Na véspera de cada turma de recepção, marca para o dia da turma um agendamento para cada uma das pessoas 13, 14 e
   15, nos primeiros horários do dia, antes da hora de começo da turma. Eles viram as faltas do exercício R10.
7. Na véspera da turma de profissionais e da turma de acadêmicos e preceptores, marca para o dia da turma dois
   agendamentos por participante, nas agendas da profissão dele, cada um para uma pessoa diferente que ainda não tenha
   agendamento naquele dia. No dia, logo antes da sessão, registra a chegada de todos, para que os atendimentos já
   estejam abertos.

De volta ao papel de gestão:

8. Antes de a turma sair, cada participante assina ou descarta o rascunho que começou: o rascunho de outra pessoa
   impede encerrar, cancelar e marcar a evasão, e o atendimento fica aberto ([PENDENCIAS.md](../PENDENCIAS.md),
   entrega 3: "Decidir o que fazer com o rascunho esquecido de quem não volta"). Depois, o condutor abre "Gerar
   atendimentos" > "Fechar o dia" e decide cada atendimento aberto: "Encerrar" só vale com registro assinado ou
   enviado ao preceptor; sem registro, usa "Cancelar (aberto por engano)". Por fim, fecha o dia. A turma seguinte
   começa limpa: quem tem atendimento aberto na unidade não pode ser acolhido de novo.

### 2.4 Antes de cada turma

- [ ] Contas da turma com senha provisória nova (botão "Senha").
- [ ] Cartões impressos com a sigla e o CPF da conta (sem senha).
- [ ] Agendas com horários livres hoje e nos próximos dias.
- [ ] Agendamentos e chegadas preparados, quando a turma pede (seção 2.3, passos 6 e 7).
- [ ] Dia da turma anterior fechado, sem atendimentos abertos (seção 2.3, passo 8).
- [ ] Computadores com o navegador atualizado e a impressora ligada.
- [ ] Guia da turma impressa ou aberta, e a lista de conferência da turma impressa para cada participante.

### 2.5 Cuidados com os dados de treino

- Use só as pessoas da seção 3, ou invente outras com a palavra "Treino" no sobrenome. A exceção são as pessoas do
  arquivo fictício do exercício D9, gerado pela equipe do OmniSaúde sem "Treino" no nome
  ([ENSAIO-IMPORTACAO.md](ENSAIO-IMPORTACAO.md), seção 12.2). Elas também são inventadas. Depois do D9, aparecem nas
  buscas e nos relatórios da instituição de treino.
- Nada de foto de documento de verdade, CPF de parente ou telefone real. Deixe o telefone em branco.
- Não use "Consultar CADSUS" nem a "Leitura de documento" no treino: elas trabalham com documentos de pessoas de
  verdade.
- Se um dado real entrar por engano: pare o exercício e chame o condutor. O condutor anota o que aconteceu (sem
  copiar o dado) e avisa o encarregado de dados, que decide o que fazer. O assunto está na pauta do encarregado, uma
  das minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público).

## 3. Pessoas fictícias para os exercícios

Todas são inventadas. O sobrenome "Treino" ajuda a reconhecer o dado de treino em qualquer tela ou relatório. Os CPF
e os CNS foram gerados como os testes do projeto geram: os primeiros dígitos são inventados e os dígitos
verificadores são calculados. Eles passam na conferência do sistema, mas foram criados só para o treino. Use-os só na
instituição de treino.

| Nº | Nome | Nascimento | Sexo | Nome da mãe | CPF | CNS |
|---|---|---|---|---|---|---|
| 1 | Ana Treino Rocha | 12/03/1985 | Feminino | Lúcia Treino Rocha | 850.000.101-16 | 285 0000 0101 0001 |
| 2 | Bruno Treino Matos | 05/07/1992 | Masculino | Sandra Treino Matos | 850.000.102-05 | 285 0000 0102 0007 |
| 3 | Carla Treino Nunes | 20/11/1958 | Feminino | Rita Treino Nunes | 850.000.103-88 | 285 0000 0103 0002 |
| 4 | Davi Treino Lopes (menor) | 30/01/2016 | Masculino | Paula Treino Lopes | 850.000.104-69 | 285 0000 0104 0008 |
| 5 | Elisa Treino Prado | 14/09/1979 | Feminino | Marta Treino Prado | 850.000.105-40 | 285 0000 0105 0003 |
| 6 | Fábio Treino Reis | 02/02/1966 | Masculino | Neide Treino Reis | 850.000.106-20 | 285 0000 0106 0009 |
| 7 | Gabriela Treino Souto | 25/06/2001 | Feminino | Vera Treino Souto | 850.000.107-01 | 285 0000 0107 0004 |
| 8 | Hugo Treino Barros | 17/10/1974 | Masculino | Célia Treino Barros | 850.000.108-92 | 285 0000 0108 0018 |
| 9 | Íris Treino Campos | 08/04/1990 | Feminino | Joana Treino Campos | 850.000.109-73 | 285 0000 0109 0005 |
| 10 | João Treino Dantas | 29/12/1949 | Masculino | Alzira Treino Dantas | 850.000.110-07 | 285 0000 0110 0000 |
| 11 | Kátia Treino Moura | 03/08/1983 | Feminino | Inês Treino Moura | 850.000.111-98 | 285 0000 0111 0006 |
| 12 | Lucas Treino Pires (menor) | 11/05/2010 | Masculino | Rosa Treino Pires | 850.000.112-79 | 285 0000 0112 0001 |
| 13 | Marcos Treino Freitas | 21/02/1970 | Masculino | Dirce Treino Freitas | 850.000.113-50 | 285 0000 0113 0007 |
| 14 | Nair Treino Queiroz | 09/09/1945 | Feminino | Olga Treino Queiroz | 850.000.114-30 | 285 0000 0114 0002 |
| 15 | Otávio Treino Brandão | 16/12/1998 | Masculino | Sônia Treino Brandão | 850.000.115-11 | 285 0000 0115 0008 |
| 16 | Paulo Treino Seixas | 10/10/1980 | Masculino | Regina Treino Seixas | 850.000.116-00 | 285 0000 0116 0003 |
| 17 | Quitéria Treino Alves | 22/05/1963 | Feminino | Zélia Treino Alves | 850.000.117-83 | 285 0000 0117 0009 |
| 18 | Renato Treino Gomes | 07/03/1995 | Masculino | Ester Treino Gomes | 850.000.118-64 | 285 0000 0118 0004 |
| 19 | Sara Treino Bastos | 19/01/1988 | Feminino | Laura Treino Bastos | 850.000.119-45 | 285 0000 0119 0018 |
| 20 | Tiago Treino Lima | 28/08/1977 | Masculino | Clara Treino Lima | 850.000.120-89 | 285 0000 0120 0005 |
| 21 | Úrsula Treino Viana | 13/11/1952 | Feminino | Hilda Treino Viana | 850.000.121-60 | 285 0000 0121 0000 |

Quem usa cada pessoa:

- turma A de recepção: o participante do lugar 1 cadastra a pessoa 1, o do lugar 2 cadastra a pessoa 2, e assim até
  a pessoa 6;
- turma B de recepção: os lugares 1 a 6 cadastram as pessoas 7 a 12;
- pessoas 13, 14 e 15: cadastradas pelo condutor, para as faltas preparadas (seção 2.3);
- pessoas 16 a 21: cadastradas pelo condutor, para o acolhimento sem agendamento (exercício R9: lugar 1, pessoa 16;
  lugar 2, pessoa 17; e assim até o lugar 6, pessoa 21);
- turmas seguintes e ensaio geral: usam as pessoas que as turmas anteriores cadastraram.

As pessoas 4 e 12 são menores de idade: o responsável legal é a mãe.

## 4. Turmas por papel

Cada turma tem a sua duração, os pré-requisitos, os objetivos, o roteiro em blocos de tempo, os exercícios, uma lista
de conferência para o fim da sessão e as dúvidas mais comuns. Os multiplicadores, treinados em D-18, ajudam o
condutor nas turmas de recepção, de profissionais e de acadêmicos e preceptores (seção 5).

Em todas as turmas:

- o primeiro bloco repete a regra de ouro e mostra o menu do papel;
- o condutor lê com a turma o termo de confidencialidade. O modelo do termo está nas minutas da LGPD, que vão ao
  encarregado de dados à parte (não ficam neste repositório público). Quem ainda não assinou assina antes de receber
  a conta da UNIRG;
- o condutor mostra os dois ícones de Libras no alto da tela ([PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md), seção 5) e
  diz para não clicar neles até a decisão sobre eles na pauta do encarregado, uma das minutas da LGPD, que vão ao
  encarregado de dados à parte (não ficam neste repositório público);
- os avisos de sucesso somem sozinhos em 5 segundos; os avisos de erro ficam na tela até a pessoa fechar, no "×"
  ("Fechar o aviso") ou com a tecla Esc. Leia, anote o texto e, se não entender, chame o multiplicador;
- toda ação fica registrada no nome de quem entrou. Ninguém usa a conta de outra pessoa.

### 4.1 Recepção

**Para quem:** a recepção e quem marca agenda. **Tamanho:** até 6 pessoas por turma, uma conta para cada uma. Duas
turmas (A e B), em turnos diferentes. **Duração:** 3 horas. **Quando:** D-14 e D-13.

**O que a recepção vê no menu da UNIRG:** "Início", "Recepção", "Agendamentos", "Manutenção da agenda", "Gerar
atendimentos", "Pessoas", "Encaminhamentos", "Relatórios", "Validar documento" e "Minha conta".

**Pré-requisitos**

- Contas "Recepção Treino A" a "Recepção Treino F", com senha provisória nova.
- Agendas de treino com horários livres hoje e amanhã, de hora marcada e com uma vaga por horário (seção 2.3).
- Pessoas 13 a 21 cadastradas; as 13, 14 e 15 marcadas nos primeiros horários do dia da turma (seção 2.3).
- Dia anterior fechado, sem atendimentos abertos (seção 2.3, passo 8).
- Impressora ligada, para o comprovante e o relatório.
- Cartões dos participantes e a GUIA-RECEPCAO.md.

**Objetivos.** Ao fim da sessão, cada pessoa consegue:

1. entrar, trocar a senha provisória e sair;
2. achar uma pessoa e cadastrar uma nova sem criar duplicidade, inclusive um menor de idade com o responsável;
3. marcar, confirmar, remarcar e cancelar agendamentos, marcar um encaixe e imprimir o comprovante;
4. registrar a chegada, uma a uma e em lote, e acolher quem chega sem agendamento;
5. lançar faltas, desfazer uma falta e registrar uma chegada tardia;
6. tirar a agenda de amanhã em PDF, a cópia em papel para o caso de o sistema cair (VIRADA.md, seção 5);
7. ler um aviso de erro e saber a quem avisar.

**Roteiro**

| Tempo | Bloco | Exercícios |
|---|---|---|
| 0:00 a 0:15 | Abertura: a regra de ouro, o que muda em relação ao legado, o menu da recepção | |
| 0:15 a 0:30 | Entrar, trocar a senha, sair | R1 |
| 0:30 a 1:00 | Pessoas: buscar, cadastrar, duplicidade, menor de idade | R2, R3, R4 |
| 1:00 a 1:45 | Agendamentos: marcar (em duplas, com o aviso de erro), confirmar, remarcar, cancelar, encaixe, comprovante | R5, R6, R7 |
| 1:45 a 2:00 | Intervalo | |
| 2:00 a 2:30 | Chegadas: uma a uma, em lote e sem agendamento | R8, R9 |
| 2:30 a 2:45 | Faltas, chegada tardia e o fechamento do dia (o instrutor mostra) | R10 |
| 2:45 a 2:55 | A agenda de amanhã em PDF | R11 |
| 2:55 a 3:00 | Lista de conferência | |

**Exercícios**

R1. Primeiro acesso

- Enunciado: na tela de entrada, preencha "Instituição" com a sigla do cartão, "CPF" com o CPF do cartão e "Senha"
  com a senha provisória, e clique em "Entrar". Em "Minha conta", preencha "Senha atual", "Nova senha" e "Confirme a
  nova senha" e clique em "Alterar senha". Depois, clique em "Sair" e entre de novo com a senha nova.
- Resultado esperado: antes da troca, o menu só tem "Minha conta", com o aviso "Senha provisória". Depois da troca,
  aparece "Senha alterada" e o menu completo da recepção. A senha nova tem pelo menos 10 caracteres, com letras e
  números.

R2. Cadastro novo

- Enunciado: em "Recepção", aba "Novo cadastro", cadastre a pessoa do seu lugar (seção 3). Preencha pelo menos "Nome
  completo (civil)", "Data de nascimento", "Sexo", "Nome da mãe", "CPF" e "CNS (Cartão SUS)" e clique em "Cadastrar
  pessoa".
- Resultado esperado: o cadastro é salvo. Em "Pessoas", a busca pelo CPF acha a pessoa.

R3. Duplicidade

- Enunciado: comece um cadastro novo com o nome da pessoa do lugar ao lado, escrito sem acento, e a mesma data de
  nascimento.
- Resultado esperado: enquanto você digita, aparece o aviso "Já existe cadastro com o mesmo nome e data de
  nascimento", com o cadastro do colega. Não crie outro: clique em "Usar este cadastro". Se o CPF digitado for de
  outro cadastro, o aviso é "Este documento já está em outro cadastro".

R4. Menor de idade

- Enunciado: quem tem a pessoa 4 (turma A) ou a pessoa 12 (turma B) mostra no projetor o cadastro do menor; os
  outros acompanham.
- Resultado esperado: com a data de nascimento preenchida, aparece "Pessoa menor de 18 anos: informe o responsável
  legal.". Preencha "Nome do responsável" com o nome da mãe e "Vínculo com a pessoa" antes de salvar.

R5. Novo agendamento e o aviso de erro

O exercício é em duplas, e cada dupla usa uma agenda: lugares 1 e 2, a da "Médica Treino A"; lugares 3 e 4, a da
"Psicóloga Treino A"; lugares 5 e 6, a da "Médica Treino B". Se a turma tiver número ímpar, o último lugar entra na
dupla de antes, que vira um trio.

- Enunciado: em "Agendamentos", clique em "Novo agendamento". Em "Pessoa", escolha a pessoa do seu lugar; em "Tipo
  de vaga", "Primeira consulta"; em "Agenda", a da sua dupla. Em "Horário", clique em "Escolher o dia", deixe a data
  de hoje em "Dia" e escolha o último horário livre. Quem está na mesma dupla escolhe o mesmo horário. Em "Canal",
  deixe "Recepção". Primeiro, o lugar de número menor clica em "Marcar". Quando o aviso de sucesso aparecer na tela
  dele, quem falta clica em "Marcar".
- Resultado esperado: quem marcou primeiro vê, no canto de baixo, à direita, o aviso de sucesso "Agendamento de
  <nome> marcado: ...", que some sozinho em 5 segundos. Quem clicou depois vê, no mesmo canto, o aviso de erro
  "Horário sem vaga: escolha outro"; o mesmo texto aparece em vermelho no fim do campo "Horário". O aviso de erro
  não some sozinho: anote o texto e feche o aviso no "×" ou com a tecla Esc. Aperte o Esc uma vez só: a segunda vez
  fecha a janela "Novo agendamento". A lista de horários volta sem o horário que o colega marcou. Escolha o novo
  último horário livre e clique em "Marcar" de novo. Se o aviso voltar, outro colega marcou aquele horário antes:
  feche o aviso e escolha outro. No fim, cada um tem o seu agendamento na aba "Dia", com a situação "Agendado". Se
  quem clicou depois conseguir marcar logo na primeira vez, a dupla não estava com o mesmo horário escolhido: chame
  o instrutor.

R6. Confirmar, remarcar e cancelar

- Enunciado: marque mais dois agendamentos para a mesma pessoa, amanhã, em agendas diferentes. No primeiro, use
  "Confirmar presença". No segundo, use "Remarcar" para depois de amanhã e, em seguida, "Cancelar". Abra o
  "Histórico" do segundo. No fim, o instrutor, no papel de recepção da conta "Condutor Treino", mostra a vaga
  oferecida: na visão "Lista de espera", usa "Incluir na lista" para uma pessoa da seção 3, na especialidade de uma
  agenda. Depois, marca nessa agenda, para amanhã, um agendamento de outra pessoa e o cancela.
- Resultado esperado: "Presença de <nome> confirmada." e a situação "Confirmado" no primeiro; "Remarcado para ..." e,
  depois, "Agendamento de <nome> cancelado." no segundo. O "Histórico" mostra cada passo, com quem fez e quando. Na
  demonstração, aparece também "A vaga foi oferecida a <nome>, da lista de espera." e o item mostra "Vaga oferecida:"
  com o dia, a hora e a agenda ([GUIA-RECEPCAO.md](GUIA-RECEPCAO.md), seção 8).

R7. Encaixe e comprovante

- Enunciado: clique em "Encaixe". Em "Pessoa", escolha a pessoa do seu lugar; em "Agenda", a da "Enfermeira Treino
  A"; em "Data", hoje. Deixe "Hora" em branco, escolha o "Tipo de vaga" e o "Canal" e escreva o "Motivo do encaixe"
  (por exemplo, "Treino: retorno com exame"). Depois, no agendamento do R5, use "Imprimir comprovante" (ou "Baixar
  comprovante (PDF)").
- Resultado esperado: aparece "Encaixe de <nome> marcado." e o comprovante sai com o agendamento do R5.

R8. Chegada uma a uma e em lote

- Enunciado: metade da turma acha o seu agendamento do R5 em "Agendamentos" e usa "Registrar chegada". A outra metade
  vai a "Gerar atendimentos", aba "Chegadas", filtra "A chegar", marca só a linha da sua pessoa e clica em
  "Registrar chegada (1)". No fim, o instrutor mostra, sem registrar, o botão "Selecionar os a chegar", que escolhe de
  uma vez todos os que podem chegar.
- Resultado esperado: "Chegada de <nome> registrada: o atendimento foi aberto." (uma a uma) ou a pessoa sai de "A
  chegar" e aparece em "Presentes" (em lote). Nos dois casos, um atendimento fica aberto para ela.

R9. Acolher sem agendamento

- Enunciado: em "Recepção", aba "Acolhimento", procure em "Buscar paciente" a pessoa do seu lugar para o R9 (seção
  3: lugar 1, pessoa 16; lugar 2, pessoa 17; e assim por diante). Em "Tipo de atendimento", escolha "Ambulatorial" e
  clique em "Acolher paciente". Depois, tente acolher a mesma pessoa de novo.
- Resultado esperado: na primeira vez, aparece "<nome> acolhido(a)." e um atendimento é aberto para a pessoa, sem
  agendamento. A pessoa sai do quadro: procure-a de novo. Na segunda vez, o quadro "Paciente" mostra o alerta "Este
  paciente já tem um atendimento aberto nesta unidade." Esse alerta fica no quadro, sem o "×", e sai quando você
  escolhe outra pessoa. Em "Agendamentos", a mesma recusa vem como aviso de erro no canto: "A pessoa já tem
  atendimento aberto nesta unidade: encerre, cancele ou marque a evasão antes". Quando a pessoa tem agendamento hoje,
  a tela pergunta "<nome> tem agendamento hoje nesta unidade. O acolhimento registra a chegada de qual?" e mostra o
  botão "Acolher sem o agendamento".

R10. Faltas e chegada tardia

- Enunciado: o instrutor, no papel de recepção da conta "Condutor Treino", abre "Baixa de faltas", em
  "Agendamentos", e lança as faltas das pessoas 13, 14 e 15, que estavam marcadas para os primeiros horários do dia.
  Um voluntário vai a "Gerar atendimentos", acha a pessoa 13 entre as faltas e usa "Chegada tardia". Outro acha a
  pessoa 14 em "Agendamentos" e usa "Desfazer falta". Por fim, o instrutor abre a aba "Fechar o dia" e mostra a
  prévia, sem fechar.
- Resultado esperado: "Chegada tardia de <nome> registrada: a falta foi desfeita e o atendimento, aberto." para a
  pessoa 13; "Falta de <nome> desfeita." para a pessoa 14, que volta a ficar sem falta; a pessoa 15 continua com
  falta. A prévia mostra "Faltas a lançar", "Ainda no horário", "Abertos do dia" e "Pendentes de antes". O botão diz
  "Fechar o dia" ou, quando há faltas a lançar, "Lançar a falta e fechar o dia" (ou "Lançar as N faltas e fechar o
  dia").

R11. A agenda de amanhã em PDF

- Enunciado: em "Relatórios", abra o AG02, "Relatório de Agendamentos por Unidade - Analítico". Em "Dt.
  Agendamento", escolha "Amanhã" em "Outros períodos…". Clique em "Gerar relatório" e, depois, em "Baixar:", clique
  em "PDF". Imprima.
- Resultado esperado: o PDF lista os agendamentos de amanhã por profissional e agenda, com o horário e o nome da
  pessoa, inclusive o agendamento confirmado no R6.

**Lista de conferência** (marque o que você já consegue fazer sozinho)

- [ ] Entrar, trocar a senha provisória e sair.
- [ ] Buscar uma pessoa pelo nome, pelo CPF ou pelo CNS.
- [ ] Cadastrar uma pessoa nova sem criar duplicidade, inclusive um menor com o responsável.
- [ ] Marcar, confirmar, remarcar e cancelar um agendamento.
- [ ] Marcar um encaixe e imprimir o comprovante.
- [ ] Registrar a chegada de uma pessoa e de várias de uma vez.
- [ ] Acolher quem chega sem agendamento.
- [ ] Lançar uma falta, desfazer uma falta e registrar uma chegada tardia.
- [ ] Tirar a agenda de amanhã em PDF.
- [ ] Fechar um aviso de erro e anotar o texto para avisar o multiplicador.

**Dúvidas frequentes**

- **Esqueci a senha. E agora?** Peça à administração uma senha provisória nova (botão "Senha" em "Administração" >
  "Profissionais"). Nunca use a conta de outra pessoa.
- **Errei a senha e a conta travou.** Depois de 5 tentativas erradas, a conta fica bloqueada por 15 minutos. Espere
  e tente de novo, ou peça à administração uma senha provisória nova: ela também destrava a conta.
- **A pessoa chegou atrasada e a falta já foi lançada.** Use "Chegada tardia" em "Gerar atendimentos". A falta pode
  ser desfeita até 7 dias depois, com "Desfazer falta".
- **Não acho a agenda do profissional.** Só a gestão cria e muda agendas, em "Gerar agenda". Avise a gestão.
- **A pessoa não tem CPF nem CNS.** O cadastro pede, no mínimo, "Nome completo (civil)", "Data de nascimento" e
  "Sexo". Complete os documentos quando a pessoa trouxer (a confirmar a regra da UNIRG).
- **Marquei na agenda errada.** Use "Remarcar" para levar ao horário certo, ou "Cancelar" e marque de novo.
- **Qual "Tipo de atendimento" escolho no acolhimento?** O que a gestão combinar. A primeira opção da lista fala em
  classificação de risco, mas a UNIRG não tem essa tela. A gestão ainda vai decidir se a urgência de quem tem
  agendamento hoje conta como a chegada dele ([PENDENCIAS.md](../PENDENCIAS.md), entrega 2) (a confirmar).
- **O sistema caiu.** Siga a contingência do VIRADA.md, seção 5: a agenda do dia impressa, a folha de contingência e
  o registro no sistema quando ele voltar.

### 4.2 Profissionais: médicos, enfermagem e equipe multiprofissional

**Para quem:** médicos, enfermeiros e profissionais da equipe multiprofissional. Os preceptores fazem também a turma
4.3. **Tamanho:** até 6 pessoas. **Duração:** 2 horas e 30 minutos. **Quando:** D-12.

**O que cada papel vê no menu da UNIRG:**

- médico e equipe multiprofissional: "Início", "Agendamentos", "Manutenção da agenda", "Atendimentos", "Pessoas",
  "Encaminhamentos", "Validar documento" e "Minha conta";
- enfermagem: "Início", "Atendimentos", "Pessoas", "Encaminhamentos", "Validar documento" e "Minha conta" (hoje a
  enfermagem não vê a agenda: decisão da gestão em aberto, [PENDENCIAS.md](../PENDENCIAS.md), entrega 2).

Dentro do atendimento, o profissional tem as abas "Evolução (SOAP)", "Prescrição", "Exames" e "Encaminhamentos".

**Pré-requisitos**

- Contas de médica, enfermeira e psicóloga de treino, com senha provisória nova.
- Tabela CID-10 carregada e o destino interno "Psicologia" cadastrado (seção 2.3).
- Dois atendimentos abertos por participante, nas agendas da profissão dele (seção 2.3, passo 7).
- A GUIA-PROFISSIONAL.md.

**Objetivos.** Ao fim da sessão, cada pessoa consegue:

1. entrar, trocar a senha provisória e achar os atendimentos do dia;
2. assumir um atendimento, registrar a evolução com o CID, assinar e encerrar com o desfecho certo;
3. encaminhar para um destino interno (com horário) e para um externo (com a guia);
4. registrar um atendimento de outro dia, como na contingência;
5. consultar o histórico da pessoa e, para médicos e equipe multiprofissional, a própria agenda.

**Roteiro**

| Tempo | Bloco | Exercícios |
|---|---|---|
| 0:00 a 0:15 | Abertura: a regra de ouro, o menu, o caminho do paciente (chegada, atendimento, encerramento) | |
| 0:15 a 0:25 | Entrar e trocar a senha | P1 |
| 0:25 a 1:05 | Atendimento completo: assumir, evolução, CID, assinar, encerrar | P2 |
| 1:05 a 1:30 | Encaminhar: interno e externo | P3 |
| 1:30 a 1:40 | Intervalo | |
| 1:40 a 2:05 | Atendimento de outro dia (contingência) | P4 |
| 2:05 a 2:20 | Histórico da pessoa e agenda | P5 |
| 2:20 a 2:30 | Lista de conferência | |

**Exercícios**

P1. Primeiro acesso: igual ao R1 da recepção. Resultado esperado: o menu do seu papel, como na lista acima.

P2. Atendimento completo

- Enunciado: em "Atendimentos", abra o primeiro atendimento aberto na sua agenda (por exemplo, "Fábio Treino Reis") e
  clique em "Assumir". Na aba "Evolução (SOAP)", registre um caso inventado (por exemplo: dor lombar há 3 dias, sem
  trauma) e procure o CID pelo nome ("dor lombar"). Clique em "Assinar". Depois, clique em "Encerrar" e escolha o
  desfecho "Alta".
- Resultado esperado: o registro fica assinado e o atendimento, encerrado. A enfermagem vê no "Encerrar" só os
  desfechos dela (alta, encaminhamento e evasão).

P3. Encaminhar

- Enunciado: no segundo atendimento (por exemplo, "Elisa Treino Prado"), abra a aba "Encaminhamentos" e clique em
  "Encaminhar". Primeiro, escolha o "Destino" "Cardiologia" (externo), preencha "Motivo do encaminhamento" e salve;
  imprima a "Guia de referência". Depois, faça outro encaminhamento para "Psicologia" (interno) e escolha um horário
  da lista. Por fim, clique em "Encerrar" e escolha o desfecho "Encaminhamento".
- Resultado esperado: o encaminhamento externo gera a guia para imprimir. O interno fica marcado na agenda de
  psicologia e aparece em "Agendamentos". Os dois aparecem em "Encaminhamentos", aba "Enviados".

P4. Atendimento de outro dia

- Enunciado: em "Atendimentos", clique em "Registrar atendimento de outro dia". Em "Buscar a pessoa atendida",
  escolha a pessoa que o instrutor indicar (uma diferente para cada participante, por exemplo "Hugo Treino Barros");
  em "Data do atendimento", ontem; em "Tipo", "Ambulatorial"; escolha "Sem agendamento"; em "Horário do atendimento",
  "09:00"; em "Motivo do registro depois", "Treino: sistema fora do ar". Clique em "Registrar e abrir", registre a
  evolução, assine e encerre com "Alta". Depois, tente de novo com a data de hoje e com uma data de 8 dias atrás.
- Resultado esperado: "Atendimento nº <código> registrado com a data de <data de ontem>." e a marca "Registrado
  depois" no atendimento. Com a data de hoje, a tela diz "Para hoje, registre o atendimento normalmente"; com 8 dias
  atrás, "Só até 7 dias atrás".

P5. Histórico e agenda

- Enunciado: em "Pessoas", procure "Fábio Treino Reis" e abra a ficha. Médicos e equipe multiprofissional: em
  "Agendamentos", vejam a própria agenda de amanhã.
- Resultado esperado: a ficha mostra o atendimento do P2. A agenda mostra os agendamentos marcados pela recepção.

**Lista de conferência**

- [ ] Entrar, trocar a senha provisória e achar os atendimentos do dia.
- [ ] Assumir um atendimento, registrar a evolução e achar o CID pelo nome.
- [ ] Assinar e encerrar com o desfecho certo.
- [ ] Encaminhar para um destino externo e imprimir a guia.
- [ ] Encaminhar para um destino interno, com horário.
- [ ] Registrar um atendimento de outro dia, com o motivo.
- [ ] Consultar o histórico de uma pessoa.

**Dúvidas frequentes**

- **O paciente não aparece na minha lista.** A lista mostra os atendimentos abertos pela chegada. Confira com a
  recepção se a chegada foi registrada e se o campo "Dia" está em hoje.
- **Não acho o CID pelo nome.** A tabela CID-10 precisa estar carregada ("Administração" > "CID-10"). Avise a
  administração.
- **Aparece "A tabela SIGTAP não foi carregada nesta instituição".** Os procedimentos não podem ser escolhidos, mas o
  registro pode ser assinado. Na UNIRG, a carga da tabela é uma decisão pendente (VIRADA.md, seção 1, item 18).
- **Atendi ontem e esqueci de registrar.** Use "Registrar atendimento de outro dia" (até 7 dias atrás, com o
  motivo). O atendimento fica marcado como "Registrado depois", em seu nome.
- **Assinei com um erro.** Avise o multiplicador. O registro assinado não muda. Com o atendimento ainda aberto, faça
  um novo registro que explique a correção. O jeito de fazer isso na UNIRG ainda vai ser combinado com a coordenação
  clínica (a confirmar).
- **O destino que eu quero não aparece no "Encaminhar".** O catálogo é da gestão ("Encaminhamentos" > "Destinos").
  Peça a inclusão.
- **Tenho dois papéis (por exemplo, médico e gestão).** Clique no nome da unidade e do papel, no alto da tela, e
  escolha a lotação na janela "Trocar unidade ou papel". As permissões passam a valer para o novo contexto.
- **O que é a "Linha de cuidado", na aba "Exames"?** Ela sugere exames a partir do CID. Os protocolos ainda vão ser
  revisados pela coordenação clínica antes do uso real (VIRADA.md, seção 1). Até lá, use com cuidado.

### 4.3 Acadêmicos e preceptores

**Para quem:** os acadêmicos que vão atender no ambulatório e os preceptores. **Tamanho:** até 6 acadêmicos e 3
preceptores. **Duração:** 2 horas. **Quando:** D-11. A cada semestre, repita a turma para os acadêmicos novos.

**O que cada papel vê:**

- acadêmico: "Início", "Atendimentos", "Validar documento" e "Minha conta". O acadêmico não tem "Pessoas": vê só os
  atendimentos que conduz e os da profissão dele que aguardam alguém assumir. No atendimento, tem só a aba "Evolução
  (SOAP)";
- preceptor: o menu do papel dele (turma 4.2) e, em "Atendimentos", a aba "Validação".

**Pré-requisitos**

- Contas "Acadêmico Treino A" a "Acadêmico Treino F" com o CBO da profissão do curso e o "Preceptor padrão" escolhido.
- Duas preceptoras com "Preceptor habilitado" em cada profissão (seção 2.3, passo 1).
- Dois atendimentos abertos por acadêmico, nas agendas da profissão dele (seção 2.3, passo 7).
- A GUIA-ACADEMICO-PRECEPTOR.md.

**Objetivos.** Ao fim da sessão:

1. o acadêmico assume um atendimento, registra a evolução, envia ao preceptor e corrige o que voltar;
2. o preceptor confere, devolve com um comentário e valida com "Validar e assinar";
3. o acadêmico sabe trocar o preceptor enquanto o registro não foi validado, e o preceptor sabe que a troca não é
   dele;
4. os dois sabem que o atendimento do acadêmico só conta como realizado depois da validação.

**Roteiro**

| Tempo | Bloco | Exercícios |
|---|---|---|
| 0:00 a 0:15 | Abertura: como a preceptoria funciona no OmniSaúde | |
| 0:15 a 0:25 | Entrar e trocar a senha | A1 |
| 0:25 a 0:55 | Acadêmico: assumir, registrar, enviar ao preceptor | A2 |
| 0:55 a 1:25 | Preceptor: devolver e validar | A3, A4 |
| 1:25 a 1:35 | Intervalo | |
| 1:35 a 1:50 | Trocar o preceptor | A5 |
| 1:50 a 2:00 | Lista de conferência | |

**Exercícios**

A1. Primeiro acesso: igual ao R1 da recepção. Resultado esperado: o menu do acadêmico tem só "Início",
"Atendimentos", "Validar documento" e "Minha conta".

A2. Assumir e enviar

- Enunciado: o acadêmico abre "Atendimentos", acha um atendimento aberto da sua profissão (por exemplo, "Gabriela
  Treino Souto") e clica em "Assumir como acadêmico". Na janela, confere o preceptor sugerido e clica em "Assumir o
  atendimento". Na aba "Evolução (SOAP)", registra um caso inventado e clica em "Enviar ao preceptor". Depois, clica em
  "Encerrar" e escolhe "Alta".
- Resultado esperado: a janela "Assumir como acadêmico" avisa que o atendimento só conta como realizado depois que o
  preceptor confere e assina. Ao encerrar, aparece "Atendimento encerrado: aguarda o preceptor validar o registro". O
  registro aparece na aba "Validação" do preceptor e, na lista, o atendimento encerrado fica como "Aguardando o
  preceptor".

A3. Devolver

- Enunciado: o preceptor abre "Atendimentos" > "Validação", abre o registro do A2 e clica em "Devolver". Na janela
  "Devolver ao acadêmico", preenche "O que corrigir" (por exemplo, "Completar o exame físico"). O acadêmico corrige e
  envia de novo.
- Resultado esperado: aparece "Registro devolvido a <nome>.". O registro volta para o acadêmico com o comentário,
  mesmo com o atendimento encerrado, e, depois da correção, volta para a "Validação".

A4. Validar

- Enunciado: o preceptor abre de novo o registro e clica em "Validar e assinar".
- Resultado esperado: aparece "Registro de <nome> validado e assinado.". O registro sai da "Validação" e o
  atendimento passa a contar como realizado.

A5. Trocar o preceptor

- Enunciado: o acadêmico assume o segundo atendimento, começa a evolução, clica em "Salvar rascunho" (sem enviar) e
  usa "Mais" > "Trocar preceptor" para escolher a outra preceptora habilitada da mesma profissão (seção 2.3, passo
  1), com o motivo. Sem um registro salvo, "Trocar preceptor" não aparece em "Mais".
- Resultado esperado: aparece "Preceptor trocado: <nome>." e o cabeçalho do atendimento mostra a marca "Preceptor
  trocado". Se a profissão tiver uma preceptora habilitada só, a janela não tem para quem trocar. Quem não está
  habilitado na unidade vê, na aba "Validação", "Você não está habilitado como preceptor nesta unidade. A gestão
  habilita em Administração > Preceptoria.".

**Lista de conferência**

- [ ] (acadêmico) Assumir um atendimento como acadêmico e enviar ao preceptor.
- [ ] (acadêmico) Corrigir um registro devolvido e enviar de novo.
- [ ] (acadêmico) Trocar o preceptor enquanto o registro não foi validado.
- [ ] (preceptor) Achar os atendimentos na aba "Validação".
- [ ] (preceptor) Devolver com um comentário.
- [ ] (preceptor) Validar e assinar.

**Dúvidas frequentes**

- **Por que não consigo procurar o paciente?** O acadêmico não tem "Pessoas" no menu. Ele vê só os atendimentos
  que conduz e os da sua profissão que aguardam alguém assumir.
- **O meu preceptor faltou hoje.** Enquanto o registro não foi validado (em rascunho, enviado ou devolvido), o
  acadêmico que conduz usa "Mais" > "Trocar preceptor" e escolhe outro preceptor habilitado da mesma profissão. O
  preceptor e a gestão não fazem a troca pela tela.
- **Quando o atendimento conta como realizado?** Só depois que o preceptor usa "Validar e assinar".
- **Posso registrar um atendimento de outro dia?** Não: o acadêmico não tem esse botão. Na contingência, a ficha em
  papel do acadêmico é registrada depois pelo preceptor, em nome do preceptor (a confirmar com a coordenação dos
  estágios).
- **Por que não vejo "Prescrição", "Exames" nem "Encaminhamentos"?** O acadêmico só tem a aba "Evolução (SOAP)". O
  preceptor faz o resto.

### 4.4 Gestão

**Para quem:** a gestão do ambulatório e quem coordena as agendas. **Tamanho:** até 3 pessoas. **Duração:** 3 horas.
**Quando:** D-20 (antes de configurar a UNIRG, que começa em D-15).

**O que a gestão vê no menu da UNIRG:** "Início", "Recepção", "Agendamentos", "Gerar agenda", "Manutenção da
agenda", "Gerar atendimentos", "Pessoas", "Encaminhamentos", "Relatórios", "Auditoria", "Administração", "Validar
documento" e "Minha conta". A parte de "Administração" fica na turma 4.5.

O que a gestão não faz: marcar agendamento novo e lançar falta em lote (é da recepção) e registrar atendimento (é do
profissional). A gestão encaixa, remaneja os afetados e fecha o dia. A IA dos relatórios está desligada na UNIRG: os
relatórios novos são montados no construtor.

**Pré-requisitos**

- Contas "Gestão Treino A" a "Gestão Treino C", com senha provisória nova.
- Agendamentos de treino para o dia da turma e os dias seguintes, marcados pelo condutor no papel de recepção com as
  pessoas 13 a 21 (as turmas de recepção só acontecem depois), inclusive na agenda da "Médica Treino B" nos dois dias
  de funcionamento seguintes, para o G5. Eles dão os afetados, as chegadas e as faltas dos exercícios.
- A GUIA-GESTAO.md.

**Objetivos.** Ao fim da sessão, cada pessoa consegue:

1. criar uma agenda, ver a prévia das vagas e fazer uma versão nova da grade;
2. cadastrar feriados, pontos facultativos, bloqueios e ausências, e cuidar dos agendados afetados;
3. acompanhar o dia em "Gerar atendimentos" e fechar o dia;
4. manter o catálogo de destinos dos encaminhamentos;
5. tirar os relatórios AG02 a AG09 e montar um relatório personalizado;
6. consultar a trilha de auditoria.

**Roteiro**

| Tempo | Bloco | Exercícios |
|---|---|---|
| 0:00 a 0:15 | Abertura: o papel da gestão, o menu e o que fica com outros papéis | |
| 0:15 a 0:25 | Entrar e trocar a senha | G1 |
| 0:25 a 1:05 | "Gerar agenda": agenda nova, prévia, versão nova da grade | G2, G3 |
| 1:05 a 1:30 | "Manutenção da agenda": feriados, ausências, agendados afetados | G4, G5 |
| 1:30 a 1:40 | Intervalo | |
| 1:40 a 2:00 | "Gerar atendimentos": acompanhar e fechar o dia | G6 |
| 2:00 a 2:15 | "Encaminhamentos" > "Destinos" | G7 |
| 2:15 a 2:45 | "Relatórios": AG02 a AG09 e o construtor | G8, G9 |
| 2:45 a 2:55 | "Auditoria" | G10 |
| 2:55 a 3:00 | Lista de conferência | |

**Exercícios**

G1. Primeiro acesso: igual ao R1 da recepção. Resultado esperado: o menu da gestão, como na lista acima.

G2. Agenda nova

- Enunciado: em "Gerar agenda", aba "Agendas", clique em "Nova agenda" e crie uma agenda para a "Nutricionista
  Treino A" (CBO 223710), às terças e quintas, de manhã, com os tipos de vaga "Primeira consulta" e "Retorno". Veja a
  "Prévia das vagas" antes de salvar.
- Resultado esperado: a agenda aparece na lista e as vagas aparecem em "Agendamentos" nos dias da grade. Logo depois,
  o condutor, no papel de recepção, marca dois agendamentos em cada agenda criada, numa quinta-feira de manhã da
  semana que vem, para o G3.

G3. Versão nova da grade

- Enunciado: na mesma agenda, use "Nova versão" e passe a quinta-feira para a tarde, a partir da semana que vem.
- Resultado esperado: antes de salvar, a prévia mostra os dois em "Agendados que ficam fora com a grade nova".
  Depois de salvar, aparece "2 agendados ficaram fora da grade nova", e eles aparecem em "Manutenção da agenda", aba
  "Agendados afetados".

G4. Feriado e ponto facultativo

- Enunciado: em "Manutenção da agenda", aba "Feriados", clique em "Novo feriado". Na janela "Novo feriado ou ponto
  facultativo", escolha um dia depois do fim do treino, dê um nome fictício, marque o "Tipo" "Ponto facultativo" e
  deixe marcado "Fecha a agenda neste dia". Salve.
- Resultado esperado: aparece "Ponto facultativo cadastrado." e o dia fica sem vagas. Sem "Fecha a agenda neste
  dia", o ponto facultativo não fecha a agenda. Se alguém estava marcado nesse dia, aparece em "Agendados afetados".

G5. Ausência e agendados afetados

- Enunciado: na aba "Bloqueios e ausências", clique em "Novo". Em "O que fecha", escolha "Profissional (ausência)";
  depois, o "Profissional" "Médica Treino B", um "Tipo da ausência" (por exemplo, "Folga"), o "Primeiro dia" e o
  "Último dia" (os dois dias de funcionamento seguintes) e o "Motivo". Salve. Clique de novo em "Novo", escolha
  "Agenda" em "O que fecha" e bloqueie uma manhã de outra agenda. Por fim, na aba "Agendados afetados", remaneje um
  dos afetados.
- Resultado esperado: "Ausência registrada." e "Bloqueio registrado."; os agendados desses dias aparecem como
  afetados; o remanejado sai da lista.

G6. Acompanhar e fechar o dia

- Enunciado: em "Gerar atendimentos", veja os filtros do dia ("A chegar", "Presentes", "Faltas"). Na aba "Fechar o
  dia", leia a prévia e feche o dia de treino.
- Resultado esperado: a aba passa a "Fechar o dia (fechado)" e o resumo mostra "Agendados", "Chegadas", "Faltas do
  dia", "Realizados", "Aguardando o preceptor" e "Encerrados sem registro". Estes números servem para a reunião diária
  das primeiras semanas (VIRADA.md, seção 6).

G7. Destinos

- Enunciado: em "Encaminhamentos", aba "Destinos", desative um destino externo que a UNIRG não usaria e reative em
  seguida. Abra o destino interno "Psicologia" e veja as agendas ligadas.
- Resultado esperado: ao desativar, aparece "<nome> desativado: saiu do Encaminhar."; ao reativar, "<nome> reativado:
  volta ao Encaminhar.". O destino interno mostra quantas agendas ativas tem.

G8. Relatórios do legado (AG)

- Enunciado: em "Relatórios", tire o AG02 de hoje, o AG07 ("Relatório de Agendas Marcadas x Realizadas - Analítico")
  desta semana e o AG09 ("Relatório de Conferência de Agendamentos e Atendimentos - Analítico") de hoje. Baixe um
  deles em PDF, outro em Excel e outro em CSV.
- Resultado esperado: os três abrem na tela com "Gerar relatório" e baixam pelos botões depois de "Baixar:" ("PDF",
  "Excel" e "CSV"). O AG09 separa os agendados que não compareceram e os atendimentos sem agenda.

G9. Relatório personalizado

- Enunciado: em "Relatórios", aba "Relatórios Personalizados", clique em "Novo relatório" e monte uma lista dos
  agendamentos da semana por profissional. Gere, salve como modelo e abra o modelo de novo (passo a passo em
  GUIA-GESTAO.md).
- Resultado esperado: o modelo salvo aparece na lista e roda de novo com o período escolhido.

G10. Auditoria

- Enunciado: em "Auditoria", procure na "Trilha de auditoria" as ações dos exercícios G2 a G7.
- Resultado esperado: cada ação aparece com quem fez e quando. O conteúdo clínico não fica na trilha, só o hash dele.

**Lista de conferência**

- [ ] Criar uma agenda e ver a prévia das vagas.
- [ ] Fazer uma versão nova da grade e achar os agendados afetados.
- [ ] Cadastrar feriado, ponto facultativo, bloqueio e ausência.
- [ ] Fechar o dia e ler o resumo.
- [ ] Desativar e reativar um destino.
- [ ] Tirar os AG02 a AG09 e baixar em PDF, Excel e CSV.
- [ ] Montar e salvar um relatório personalizado.
- [ ] Consultar a trilha de auditoria.

**Dúvidas frequentes**

- **Por que não consigo marcar um agendamento?** Hoje a gestão não marca: só a recepção. A gestão encaixa, remaneja e
  cancela em lote os afetados. A gestão ainda vai decidir se isso muda ([PENDENCIAS.md](../PENDENCIAS.md), entrega 2).
- **O feriado fecha a agenda sozinho?** Os feriados nacionais, sim: o sistema calcula. Os de Tocantins, os de Gurupi e
  os pontos facultativos só fecham a agenda se forem cadastrados em "Feriados".
- **Mudei a grade e sumiram horários marcados.** A versão nova da grade vale dali em diante. Quem ficou fora aparece
  em "Agendados afetados", para remarcar.
- **Onde está a IA dos relatórios?** Está desligada na UNIRG. Monte o relatório pelo "Novo relatório", em "Relatórios
  Personalizados".
- **O PDF demora.** O PDF de um período grande pode levar alguns segundos. Prefira períodos menores.

### 4.5 Administração

**Para quem:** quem vai cuidar das contas e dos cadastros da instituição (com o papel de gestão). **Tamanho:** até 3
pessoas. **Duração:** 2 horas e 30 minutos. **Quando:** D-21, a primeira turma, porque a administração começa a
cadastrar a UNIRG logo depois.

**O que a administração vê:** o menu da gestão (turma 4.4) e, em "Administração", as abas "Profissionais",
"Unidades", "Preceptoria", "Importar do CNES", "Segurança", "Instituição", "Integrações", "CID-10" e "Migração do
legado". A aba "Integrações" não faz parte do uso da UNIRG nesta fase (a confirmar).

**Pré-requisitos**

- Contas "Gestão Treino A" a "Gestão Treino C", com senha provisória nova.
- Um cartão de exercício com dois CPF fictícios a mais, gerados pela operação da plataforma (fora do repositório).
- Um arquivo de imagem fictício para o logotipo (PNG ou JPEG de até 300 KB, com até 600 pixels no lado maior).
- O arquivo CID10CSV.ZIP do DATASUS.
- Os arquivos fictícios do ensaio da importação (ENSAIO-IMPORTACAO.md).
- A GUIA-ADMINISTRACAO.md.

**Objetivos.** Ao fim da sessão, cada pessoa consegue:

1. criar uma conta com lotação (unidade, papel e CBO) e entregar a senha provisória;
2. gerar uma senha provisória nova, desativar e reativar uma conta, e ler os selos da lista;
3. habilitar um preceptor e escolher o preceptor padrão de um acadêmico;
4. completar os dados de uma unidade, marcar os papéis com verificação em duas etapas e enviar o logotipo;
5. carregar a CID-10;
6. percorrer as sete etapas da "Migração do legado" com um arquivo fictício.

**Roteiro**

| Tempo | Bloco | Exercícios |
|---|---|---|
| 0:00 a 0:10 | Abertura: a regra de ouro; o cuidado com senhas e dados da equipe | |
| 0:10 a 0:20 | Entrar e trocar a senha | D1 |
| 0:20 a 1:00 | "Profissionais": criar, entregar a senha, redefinir, desativar | D2, D3, D4 |
| 1:00 a 1:15 | "Preceptoria" | D5 |
| 1:15 a 1:25 | Intervalo | |
| 1:25 a 1:45 | "Unidades", "Segurança" e "Instituição" | D6, D7 |
| 1:45 a 1:55 | "CID-10" | D8 |
| 1:55 a 2:20 | "Migração do legado" com arquivo fictício | D9 |
| 2:20 a 2:30 | Lista de conferência | |

**Exercícios**

D1. Primeiro acesso: igual ao R1 da recepção.

D2. Conta nova

- Enunciado: em "Administração" > "Profissionais", clique em "Novo profissional". Preencha "CPF" com o primeiro CPF
  do cartão de exercício e "Nome completo" com "Recepção Treino G". Em "Lotações", na linha que já aparece, confira a
  unidade de treino e escolha o papel "Recepção / Acolhimento" e o CBO 422105 ("Adicionar" serve só para uma segunda
  lotação). Salve.
- Resultado esperado: a janela "Profissional cadastrado" mostra a senha provisória uma única vez. Na lista, a conta
  aparece com os selos "Senha provisória" e "Nunca acessou".

D3. Entregar e primeiro acesso

- Enunciado: entregue a senha provisória ao colega do lado, que entra com a conta nova e troca a senha.
- Resultado esperado: depois do primeiro acesso, a conta mostra "Último acesso" com a data e a hora, e o selo "Senha
  provisória" some.

D4. Senha, desativar e reativar

- Enunciado: na linha da conta nova, use "Senha" e leia a confirmação. Depois, use "Desativar" e, em seguida,
  "Reativar".
- Resultado esperado: "Senha" avisa que a senha atual deixa de valer, que a conta é desbloqueada e que a troca será
  pedida no próximo acesso. "Desativar" avisa que a pessoa perde o acesso na hora, inclusive nas sessões abertas, e
  que o histórico é preservado. A conta mostra "Desativado" até ser reativada.

D5. Preceptoria

- Enunciado: em "Preceptoria", marque "Preceptor habilitado" na "Enfermeira Treino B". No filtro "Acadêmicos",
  escolha em "Preceptor padrão" a "Enfermeira Treino B" para um acadêmico de enfermagem.
- Resultado esperado: aparecem os avisos "<nome> habilitado como preceptor." e "Preceptor padrão de <nome>: ...". Se
  a profissão não tiver preceptor habilitado, o campo diz "Nenhum preceptor habilitado da mesma profissão nesta
  unidade".

D6. Unidades e segurança

- Enunciado: em "Unidades", abra a unidade de treino com "Editar" e veja o campo "CNES" (na UNIRG, ele recebe o
  número oficial). Em "Segurança", no card "Verificação em duas etapas por papel", marque um papel que ninguém da
  sala usa (por exemplo, "Equipe Multiprofissional") e clique em "Salvar". Depois, desmarque e salve de novo. Não
  marque o papel de gestão: as contas da sala que ainda não ativaram o autenticador deixariam de entrar.
- Resultado esperado: a unidade criada sem CNES mostra "Pendente (0000000): informe os 7 dígitos quando o número
  chegar". Ao salvar, aparece "Regra de 2FA atualizada". O card explica que quem assume um papel marcado precisa
  configurar o aplicativo autenticador na primeira entrada e informar o código a cada login. O condutor explica o
  cuidado: quem tem uma lotação só não consegue configurar na entrada; por isso, cada pessoa ativa antes em "Minha
  conta" ([GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md#verificação-em-duas-etapas-por-papel)).

D7. Logotipo

- Enunciado: em "Instituição", escolha o arquivo do logotipo fictício e clique em "Enviar logotipo". Tire o AG02 em
  PDF. Depois, clique em "Remover" e, no diálogo "Remover o logotipo?", clique em "Remover".
- Resultado esperado: "Logotipo salvo. Os próximos PDFs dos relatórios já saem com ele." e o PDF sai com a imagem no
  cabeçalho. Ao remover, aparece "Logotipo removido." e os próximos PDFs saem só com o nome da instituição.

D8. CID-10

- Enunciado: em "CID-10", escolha o arquivo CID10CSV.ZIP e clique em "Carregar a tabela".
- Resultado esperado: "Tabela CID-10 carregada" e a aba passa a mostrar "Tabela carregada".

D9. Migração do legado (arquivo fictício)

- Enunciado: em "Migração do legado", siga as etapas "Entidade", "Modelo", "Arquivo", "Mapeamento", "Prévia",
  "Aplicação" e "Conferência" com o arquivo fictício de pessoas do ENSAIO-IMPORTACAO.md ("Enviar e ler o arquivo",
  "Gerar a prévia", "Aplicar"). As pessoas do arquivo são inventadas, mas não têm "Treino" no nome (seção 2.5).
- Resultado esperado: a prévia mostra quantas linhas entram, quantas são recusadas e por quê. Depois de aplicar, a
  "Conferência" mostra "Confere: a diferença está toda explicada" ou "Não confere: N sem explicação". Aplicar o mesmo
  arquivo de novo não cria nada repetido. O sistema faz uma importação por vez na instituição: os participantes
  aplicam um de cada vez, e os outros acompanham.

**Lista de conferência**

- [ ] Criar uma conta com a lotação certa e entregar a senha provisória.
- [ ] Gerar uma senha provisória nova e explicar por que ela destrava a conta.
- [ ] Desativar e reativar uma conta.
- [ ] Habilitar um preceptor e escolher o preceptor padrão de um acadêmico.
- [ ] Achar o campo do CNES da unidade.
- [ ] Marcar e desmarcar um papel na verificação em duas etapas.
- [ ] Enviar e remover o logotipo.
- [ ] Carregar a CID-10.
- [ ] Passar pelas sete etapas da migração com um arquivo fictício.

**Dúvidas frequentes**

- **Perdi a senha provisória que apareceu na tela.** Ela aparece uma vez só. Use "Senha" na linha da conta para
  gerar outra.
- **A pessoa saiu da equipe.** Use "Desativar". Não apague nem reaproveite a conta: o histórico continua no nome
  dela.
- **O único gestor perdeu a senha.** Só a operação da plataforma recupera o acesso do gestor (PUBLICACAO.md, seção
  "Nova instituição e recuperação do acesso do gestor"). Por isso, tenha sempre duas pessoas com o papel de gestão.
- **O logotipo foi recusado.** Use PNG ou JPEG de até 300 KB e até 600 pixels no lado maior. Prefira PNG de fundo
  transparente, mais largo que alto.
- **Alguém perdeu o celular do autenticador.** Use "2FA" na linha da conta para remover o autenticador; a pessoa
  configura de novo no próximo acesso.
- **Posso importar o legado de verdade na instituição de treino?** Não. Dado real só entra na UNIRG, depois do aval
  do encarregado de dados (VIRADA.md, seção 1).

## 5. Multiplicadores

Multiplicador é uma pessoa de referência de cada setor, treinada antes das turmas, que ajuda os colegas no treino e
fica ao lado deles na primeira semana de uso real.

**Quantos:** um por setor e por turno: recepção (manhã e tarde), enfermagem, médicos, equipe multiprofissional,
preceptoria (um preceptor de cada profissão com acadêmicos) e gestão. Cerca de 6 a 8 pessoas (a confirmar com a
escala da UNIRG).

**Perfil:** conhece bem a rotina do setor, tem paciência para ensinar e vai estar no ambulatório nas duas semanas
depois do Dia D (sem férias nem folga longa).

**Treino dos multiplicadores (D-18, 4 horas, na instituição de treino):**

1. Todos os exercícios da turma do próprio setor (seção 4), mais rápido.
2. Uma volta pelos outros papéis, para entender o caminho inteiro do paciente: recepção, atendimento, validação e
   relatórios.
3. A contingência e a volta ao legado (VIRADA.md, seção 5).
4. Como anotar uma dúvida ou um aviso de erro no registro de dúvidas, sem dado de paciente: data, hora, papel, tela,
   texto do aviso e o que foi feito.
5. A quem levar o que não souberem: gestão; depois, TI e operação da plataforma.

**O que fazem:**

- nas turmas (D-14 a D-11): ajudam o condutor, sentam ao lado de quem tem mais dificuldade;
- no ensaio geral (D-7): observam o próprio setor e anotam o que travou;
- no Dia D: ficam no posto do setor na primeira hora (VIRADA.md, seção 3);
- de D+1 a D+5: ficam disponíveis em todos os turnos, respondem no canal de dúvidas e participam da reunião diária;
- depois: continuam como referência do setor e ajudam a treinar quem chegar.

**O que não fazem:** não usam a conta de outra pessoa, não criam contas (é da administração) e não mudam agendas (é
da gestão).

## 6. Ensaio geral

**O quê:** um dia de ambulatório simulado, com toda a equipe ao mesmo tempo, na instituição de treino. **Quando:** D-7,
numa manhã. **Duração:** 4 horas, mais 30 minutos de conversa no fim. **Onde:** nos computadores e impressoras de
verdade do ambulatório, para testar também a rede e as impressoras.

### 6.1 Preparação (D-8)

1. O condutor escreve o roteiro do dia simulado: 20 a 30 casos com as pessoas da seção 3 (e outras inventadas com o
   sobrenome "Treino"), distribuídos pelas agendas de treino.
2. Na véspera, a recepção marca os agendamentos do roteiro para o dia do ensaio (é o exercício "marcar para amanhã").
3. A recepção tira o AG02 de amanhã em PDF e imprime: é a agenda em papel para o teste de contingência.
4. Cada caso vira um cartão, entregue a quem faz o papel do paciente (colegas ou acadêmicos voluntários). Exemplos de
   casos:
   - chega na hora e é atendido;
   - chega atrasado, depois da falta lançada (chegada tardia);
   - não vem (falta);
   - chega sem agendamento (acolhimento);
   - pessoa nova, sem cadastro; criança com a mãe (responsável legal);
   - precisa de encaixe;
   - pede para remarcar; pede para cancelar;
   - é atendido por um acadêmico; o preceptor devolve uma vez e depois valida;
   - sai com encaminhamento externo (guia) ou interno (horário na psicologia).
5. Cada pessoa da equipe recebe a conta de treino do seu papel.

### 6.2 Roteiro do dia (horários sugeridos)

| Hora | O quê | Quem |
|---|---|---|
| 6h45 | Todos entram com as contas de treino; teste das impressoras | toda a equipe |
| 7h00 | Recepção começa as chegadas (uma a uma e em lote) e o acolhimento | recepção |
| 7h15 | Atendimentos começam; acadêmicos enviam aos preceptores | profissionais, acadêmicos, preceptores |
| 8h30 | Teste de contingência: o condutor anuncia "sistema fora do ar" por 15 minutos; todos passam para o papel | toda a equipe |
| 8h45 | "Sistema de volta": a recepção registra as chegadas anotadas no papel e os profissionais passam as fichas | toda a equipe |
| 9h30 | Encaixes, remarcações, cancelamentos e encaminhamentos dos cartões | recepção, profissionais |
| 10h30 | Recepção lança as faltas ("Baixa de faltas"); gestão fecha o dia | recepção, gestão |
| 10h45 | Gestão tira o AG02 de amanhã, o AG07 e o AG09 do dia e compara com a contagem dos cartões | gestão |
| 11h00 | Conversa de 30 minutos: o que travou, dúvidas, ajustes | todos |

No teste de contingência, a volta acontece no mesmo dia: os registros entram normalmente, sem a marca "Registrado
depois", que só vale para outro dia. O registro de outro dia já foi treinado na turma 4.2 (exercício P4).

### 6.3 O que medir

- Quantos casos terminaram no estado esperado (cada cartão tem o resultado esperado no verso).
- Tempo médio de uma chegada e de um cadastro novo na recepção.
- Avisos de erro: quantos e quais textos.
- Dúvidas por papel.
- Se as impressoras e a rede aguentaram.

### 6.4 Quando o ensaio passa

O ensaio passa quando todos os casos terminam no estado esperado, nenhum papel fica parado por mais de 10 minutos e o
teste de contingência termina com tudo passado do papel para o sistema. Se não passar, o condutor marca um segundo
ensaio curto em D-3, só com os casos que falharam.

## 7. Calendário

| Quando | O quê | Quem |
|---|---|---|
| D-30 | Pedir a instituição de treino; escolher o condutor e os multiplicadores | gestão |
| D-25 a D-22 | Instituição de treino criada e preparada (seção 2) | operação da plataforma, condutor |
| D-21 | Turma de administração (4.5) | condutor |
| D-20 | Turma de gestão (4.4) | condutor |
| D-18 | Treino dos multiplicadores (seção 5) | condutor |
| D-14 e D-13 | Turmas A e B de recepção (4.1) | condutor e multiplicadores |
| D-12 | Turma de profissionais (4.2) | condutor e multiplicadores |
| D-11 | Turma de acadêmicos e preceptores (4.3) | condutor e multiplicadores |
| D-9 | Repescagem para quem faltou | condutor |
| D-8 | Preparação do ensaio geral (6.1) | condutor e recepção |
| D-7 | Ensaio geral (seção 6) | toda a equipe |
| D-3 | Segundo ensaio curto, se o primeiro não passou; repescagem final | condutor |
| D | Primeira hora acompanhada (VIRADA.md, seção 3) | multiplicadores |
| D+1 a D+5 | Multiplicadores em todos os turnos | multiplicadores |
| D+7 | Turma de reforço de 1 hora, com as dúvidas mais comuns do registro de dúvidas | condutor |
| Início de cada semestre | Turma de acadêmicos e preceptores para os acadêmicos novos | condutor |

Este calendário segue as etapas do [VIRADA.md](VIRADA.md): as turmas de administração e de gestão acontecem antes de
D-15, quando a UNIRG começa a ser configurada; as turmas dos outros papéis, entre D-15 e D-8; o ensaio geral, em D-7;
o primeiro acesso de cada pessoa na UNIRG, em D-3.
