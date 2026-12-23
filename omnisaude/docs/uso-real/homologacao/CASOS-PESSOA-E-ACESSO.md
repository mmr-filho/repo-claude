# Casos de homologação: pessoa e acesso

Este caderno confere, com a entrega 7, a função "Pessoa" do módulo "Gestão da Saúde" do Assessor Público e o acesso
ao sistema. Em Pessoa: o cadastro, a busca por nome, nome social, nome da mãe, CPF e CNS, os documentos validados e
únicos, o aviso de duplicidade e a unificação, o endereço pelo CEP, a situação do cadastro, o óbito e o que a recepção
vê e não vê. No acesso: entrar, a primeira senha e a troca, a lotação (unidade e papel), o menu de cada papel da
UNIRG, a sessão que expira, sair e o que cada papel não deve ver. Fecha com a conferência das pessoas importadas do
legado. Executam a recepção, a médica, a enfermeira, a psicóloga, o acadêmico, a preceptora e a gestão (que na UNIRG
também é a administração da instituição), cada um com a própria conta. Leva cerca de 3 horas, mais o tempo do ensaio
de importação, que tem roteiro próprio (a confirmar no primeiro ensaio). Roda na instituição de treino, nunca na
UNIRG ([../TREINAMENTO.md](../TREINAMENTO.md), seções 1.2 e 1.4). As contas, a unidade e as agendas vêm prontas da
preparação do treino (mesmo guia, seções 2.2 e 2.3). As pessoas fictícias deste caderno, todas com "Treino Aceite" no
nome, são criadas na hora, pelos próprios casos, na ordem do caderno. A IA dos relatórios (`iaRelatoriosEnabled`) e a
regulação própria (`regulacaoEnabled`) estão desligadas na UNIRG e na instituição de treino: não são testadas aqui. Os
casos do menu só conferem que "Regulação" não aparece.

## Antes de começar

- Os passos de cada tela estão nos guias: [../PRIMEIROS-PASSOS.md](../PRIMEIROS-PASSOS.md) (entrar, senha, lotação,
  sessão, sair), [../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md) (busca e cadastro),
  [../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md) (profissionais, senha, desativar) e
  [../GUIA-GESTAO.md](../GUIA-GESTAO.md) (unificação). Os casos dizem só o que conferir.
- Quem conduz, com a conta "Condutor Treino", gera pelo botão "Senha" uma senha provisória nova para cada conta da
  tabela de contas, menos a própria ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.2): os HOM-PES-04 e HOM-PES-05
  usam a senha de sempre do condutor. A senha é entregue em mãos e não é anotada no caderno. Cada conta troca a
  provisória no primeiro acesso, como no HOM-PES-01, menos as dos HOM-PES-02 e HOM-PES-06, que começam com ela.
- Separe dois navegadores (ou um navegador comum e uma janela anônima), para o HOM-PES-07, e um celular com
  aplicativo autenticador, para o HOM-PES-10.
- Use um computador, com a janela larga: no celular, a lista de "Pessoas" não mostra o "Nome civil" nem o "Código
  anterior" (HOM-PES-26 e HOM-PES-32).
- O HOM-PES-38 roda por último: as pessoas do ensaio de importação ficam nas buscas da instituição.
- Os CPF e CNS das pessoas são fictícios, gerados como os testes do projeto geram: válidos no formato, criados só
  para o caderno, sem vir de cadastro nenhum. O telefone fica em branco, como manda o treino
  ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.5).
- Não use "Consultar CADSUS" nem a leitura de documento: não estão configurados na UNIRG
  ([../PRIMEIROS-PASSOS.md](../PRIMEIROS-PASSOS.md), seção 10) e o treino proíbe (seção 2.5 do guia de treino).
- Os avisos de sucesso somem em 5 segundos. Os de erro ficam até fechar no "×" ou com Esc: anote o texto.
- Caso que não passa: anote o passo, o texto exato da tela e a hora. Não refaça com a conta de outro papel.
- Para repetir o caderno, use uma instituição de treino limpa: os documentos abaixo só podem existir uma vez.

| Pessoa fictícia | Nascimento | Sexo | CPF | CNS | Criada em |
|---|---|---|---|---|---|
| "Rosa Treino Aceite" (mãe "Teresa Treino Aceite") | 14/05/1987 | Feminino | 850.000.901-28 | 285 0000 0901 0000 | HOM-PES-16 |
| "Milena Treino Aceite" (nome social "Dušan Treino Ćorić"; mãe "Agnieszka Treino Wiśniewska") | 14/02/1985 | Feminino | 850.000.902-09 | em branco | HOM-PES-26 |
| "Caio Treino Aceite" (responsável "Rosa Treino Aceite", mãe) | 02/08/2019 | Masculino | 850.000.903-90 | em branco | HOM-PES-20 |
| "Joaquim Treino Aceite" | 10/10/1950 | Masculino | 850.000.904-70 | em branco | HOM-PES-21 |
| "Joaquim Treino Aceite" (o segundo cadastro) | 10/10/1950 | Masculino | em branco | 285 0000 0904 0007 | HOM-PES-22 |
| "Sebastiana Treino Aceite" | 20/01/1940 | Feminino | 850.000.905-51 | em branco | HOM-PES-31 |
| "Leopoldina Treino Aceite" (código anterior "HOM-0001") | 05/06/1962 | Feminino | 850.000.906-32 | em branco | HOM-PES-32 |
| "Iara Treino Aceite" (raça/cor "Indígena") | 19/04/2001 | Feminino | 850.000.907-13 | em branco | HOM-PES-19 |
| "Michał Treino Aceite" (nacionalidade estrangeira) | 03/03/1990 | Masculino | em branco | em branco | HOM-PES-19 |

Documentos inválidos, para os casos de erro: CPF 850.000.901-29 e CNS 285 0000 0901 0001.

| Conta ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.2) | Papel | Casos |
|---|---|---|
| "Recepção Treino A" | "Recepção / Acolhimento" | 01, 03, 08, 09, 11, 16 a 33, 36 |
| "Recepção Treino B", "C" e "D" | "Recepção / Acolhimento" | 02 (B), 06 (C), 07 (D) |
| "Condutor Treino" | gestão e recepção (duas lotações) | 04, 05 |
| "Médica Treino A" (preceptora) | "Corpo Clínico / Médico" | 12, 14, 34 |
| "Enfermeira Treino B" | "Enfermagem / Triagem" | 12 |
| "Psicóloga Treino B" | "Equipe Multiprofissional" | 12 |
| "Acadêmico Treino A" | "Acadêmico (estágio supervisionado)" | 13, 35 |
| "Gestão Treino A" | "Gestor Executivo / Diretor Técnico" | 06, 07, 10, 15, 23, 37, 38 |
| "Gestão Treino C" | "Gestor Executivo / Diretor Técnico" | 10 |
| "Nutricionista Treino A" (uma lotação, sem autenticador) | "Equipe Multiprofissional" | 10 |

## Entrar, senha, lotação e sair

### HOM-PES-01 — Primeiro acesso: só "Minha conta" até trocar a senha provisória
- Função do legado: acesso ao sistema (usuário e senha)
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a gestão acabou de gerar a senha provisória da conta (botão "Senha" em "Administração" > "Profissionais").
- Passos:
  1. Na tela de entrada, preencha "Instituição" (a sigla da instituição de treino), "CPF" e a senha provisória.
     Clique em "Entrar".
  2. Olhe o menu e o alto da tela.
  3. Troque o fim do endereço por `/pessoas` e tecle Enter.
  4. Em "Minha conta", no cartão "Senha", preencha "Senha atual" (a provisória), "Nova senha" e "Confirme a nova
     senha" com uma senha de 10 caracteres ou mais, com letras e números. Clique em "Alterar senha".
  5. Clique em "Sair" e entre com a senha nova. Saia e tente entrar com a provisória.
- Resultado esperado: depois de "Entrar", abre "Minha conta" com o alerta "Senha provisória". O menu tem só "Minha
  conta" e a busca do alto ("Buscar pessoas e telas") não aparece. O endereço `/pessoas` volta a "Minha conta". A troca
  mostra "Senha alterada" e o menu completo da recepção aparece (HOM-PES-11). A senha nova entra. A provisória recebe
  "CPF ou senha incorretos".
- Conferido: `apps/web/src/components/shell/app-shell.tsx:57-61` (volta a /configuracoes) e `:149` (sem a busca);
  `apps/web/src/lib/nav.ts:125-133`; `apps/web/src/app/(app)/configuracoes/page.tsx:15-17`;
  `apps/web/src/components/account/account-forms.tsx:28-40`; `apps/api/src/core/auth.guard.ts:53-54`
  (SENHA_PROVISORIA); conferência pontual de 22/12/2026, com testes temporários que não ficam no repositório: 403
  "Troque a senha provisória antes de continuar" até trocar, e depois a provisória dá 401; com senha provisória, o
  menu é só "Minha conta".

### HOM-PES-02 — Regras da senha nova
- Função do legado: acesso ao sistema (usuário e senha)
- Quem executa: recepção ("Recepção Treino B")
- Prioridade: essencial
- Preparar: a conta com senha provisória nova, já na tela "Minha conta" (passos 1 e 2 do HOM-PES-01).
- Passos: no cartão "Senha", tente "Alterar senha" com cada linha abaixo e anote o aviso.
  1. "Senha atual" errada e uma "Nova senha" boa.
  2. "Nova senha" com 9 caracteres: o botão fica desligado. Complete 10 caracteres só com letras.
  3. "Nova senha" com 10 caracteres só com números.
  4. "Nova senha" igual à provisória (ela tem 14 caracteres, com letras e números).
  5. "Confirme a nova senha" diferente da "Nova senha".
  6. Uma senha boa, igual nos dois campos.
- Resultado esperado: (1) "Senha atual incorreta". (2) Com menos de 10 caracteres, "Alterar senha" não clica; só letras
  dá "A senha deve ter letras e números". (3) Só números dá "A senha deve ter letras e números". (4) "A nova senha
  precisa ser diferente da atual". (5) O campo mostra "As senhas não conferem" e o botão fica desligado. (6) "Senha
  alterada". Na tela não dá para mandar senha curta; a API, se receber, responde "A senha deve ter pelo menos 10
  caracteres" (e as duas mensagens juntas, separadas por "; ", se faltar tudo).
- Conferido: `apps/api/src/modules/auth/auth.service.ts:203-215` (a ordem das conferências);
  `apps/web/src/components/account/account-forms.tsx:25`, `:46-55` (rótulos, "As senhas não conferem" e o botão);
  conferência pontual de 22/12/2026 (as quatro mensagens), com um teste temporário que não fica no repositório.

### HOM-PES-03 — Entrar com uma lotação só
- Função do legado: acesso ao sistema (usuário e senha)
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a conta já trocou a senha (HOM-PES-01) e tem uma lotação só.
- Passos:
  1. Entre com "Instituição", "CPF" e a senha.
  2. Olhe o título da tela, o alto da tela e os selos abaixo do título.
- Resultado esperado: a tela "Onde você está trabalhando agora?" não aparece: abre "Início" direto, com "Olá,
  Recepção" e "Recepção / Acolhimento em <unidade de treino>". No alto, o nome da unidade e o papel, com a dica
  "Trocar unidade ou papel". O selo "Sessão sem verificação em duas etapas" aparece (a conta não usa autenticador).
- Conferido: `apps/web/src/app/login/page.tsx:40-45`; `apps/web/src/app/(app)/inicio/page.tsx:60-65`;
  `apps/web/src/components/shell/app-shell.tsx:141-145`; teste `apps/api/test/auth.test.ts`, "faz login, escolhe
  contexto e respeita a matriz de papéis" (rodado em 22/12/2026, passou).

### HOM-PES-04 — Entrar com duas lotações e escolher onde trabalhar
- Função do legado: acesso ao sistema (permissões do usuário)
- Quem executa: gestão ("Condutor Treino", com a lotação de gestão e a de recepção)
- Prioridade: essencial
- Preparar: a conta "Condutor Treino" com as duas lotações na unidade de treino
  ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.2).
- Passos:
  1. Entre com "Instituição", "CPF" e a senha.
  2. Na tela de escolha, leia os cartões e clique no de "Recepção / Acolhimento".
- Resultado esperado: aparece "Onde você está trabalhando agora?" com dois cartões da mesma unidade: "Gestor Executivo
  / Diretor Técnico · CBO 131205" e "Recepção / Acolhimento · CBO 422105". Depois da escolha, abre "Início" com
  "Recepção / Acolhimento em <unidade de treino>" e o menu da recepção (HOM-PES-11).
- Conferido: `apps/web/src/app/contexto/page.tsx` (título, cartões "papel · CBO");
  `apps/web/src/app/login/page.tsx:40-43`; conferência pontual de 22/12/2026 (a recepção com duas lotações), com um
  teste temporário que não fica no repositório.

### HOM-PES-05 — Trocar unidade ou papel sem sair
- Função do legado: acesso ao sistema (permissões do usuário)
- Quem executa: gestão ("Condutor Treino")
- Prioridade: essencial
- Preparar: o "Condutor Treino" entrou como recepção (HOM-PES-04).
- Passos:
  1. Clique no nome da unidade e do papel, no alto da tela.
  2. Na janela, escolha a lotação de gestão.
  3. Olhe o menu e o "Início". Volte para a recepção do mesmo jeito.
- Resultado esperado: a janela "Trocar unidade ou papel" diz "As permissões passam a valer para o novo contexto." e
  marca a lotação de agora como "atual". Depois da troca, o alto da tela mostra "Gestor Executivo / Diretor Técnico", o
  "Início" diz "Gestor Executivo / Diretor Técnico em <unidade de treino>" e o menu passa aos 13 itens da gestão
  (HOM-PES-15). A volta devolve os 10 itens da recepção.
- Conferido: `apps/web/src/components/shell/app-shell.tsx:179-207`; `apps/api/src/modules/auth/auth.service.ts:110-111`
  (403 "Você não tem este papel nesta unidade" para a lotação que a pessoa não tem); teste
  `apps/api/test/auth.test.ts`, "não permite assumir papel que o usuário não tem" (rodado em 22/12/2026).

### HOM-PES-06 — Senha errada cinco vezes bloqueia; a "Senha" da administração desbloqueia
- Função do legado: acesso ao sistema (usuário e senha)
- Quem executa: recepção ("Recepção Treino C") e gestão ("Gestão Treino A")
- Prioridade: essencial
- Preparar: a conta "Recepção Treino C" com a senha provisória de "Antes de começar" (o botão "Senha" zera a
  contagem de erros).
- Passos:
  1. Recepção: tente entrar 5 vezes com uma senha errada. Na 6ª, use a senha certa.
  2. Gestão: em "Administração" > "Profissionais", procure a linha da "Recepção Treino C".
  3. Gestão: clique em "Senha" na linha, depois em "Confirmar" na janela "Redefinir senha". Entregue a senha nova.
  4. Recepção: entre com a senha nova.
- Resultado esperado: as 5 tentativas erradas mostram "CPF ou senha incorretos". A 6ª, mesmo certa, mostra "Conta
  bloqueada por tentativas inválidas até <data e hora>": a hora vem no padrão internacional, em UTC (3 horas à frente
  de Gurupi), com um "Z" no fim. A linha da conta mostra os selos "Senha provisória" e "Bloqueado".
  O botão "Senha" tem a dica "Gera uma senha provisória e desbloqueia a conta". Depois de "Confirmar", aparece "Senha
  provisória gerada" e o selo "Bloqueado" sai. A recepção entra e cai em "Minha conta" para trocar a senha
  (HOM-PES-01). Sem a gestão, o bloqueio acaba sozinho 15 minutos depois do 5º erro.
- Conferido: `apps/api/src/modules/auth/auth.service.ts:37-57`; `apps/api/src/modules/admin/admin.service.ts:266-277`
  (zera o bloqueio e pede a troca); `apps/web/src/components/admin/users-admin.tsx:217-244`, `:379-413`; teste
  `apps/api/test/auth.test.ts`, "bloqueia a conta após 5 senhas erradas" (rodado em 22/12/2026); conferência pontual
  de 22/12/2026 (5 erros, a 6ª certa dá 429; "Senha" desbloqueia), com um teste temporário que não fica no
  repositório.

### HOM-PES-07 — Conta desativada perde o acesso na hora
- Função do legado: acesso ao sistema (usuário e senha)
- Quem executa: gestão ("Gestão Treino A") e recepção ("Recepção Treino D")
- Prioridade: essencial
- Preparar: a "Recepção Treino D" já trocou a senha provisória, entrou em outro navegador e está em "Pessoas".
- Passos:
  1. Gestão: em "Administração" > "Profissionais", clique em "Desativar" na linha da "Recepção Treino D" e em
     "Confirmar".
  2. Recepção: clique em "Encaminhamentos", no menu. Depois tente entrar de novo.
  3. Gestão: marque "Mostrar desativados" e clique em "Reativar" na linha.
  4. Recepção: entre de novo.
  5. Gestão: procure a própria linha na lista.
- Resultado esperado: aparece "Profissional desativado" e a linha some da lista. Com "Mostrar desativados" marcado,
  ela volta com o selo "Desativado" e o botão "Reativar". O navegador da recepção volta à tela de entrada no clique, e
  a entrada responde "CPF ou senha incorretos". Depois de "Reativar", aparece "Profissional reativado", a linha volta
  a "Ativo" e a recepção entra. Na própria linha, a gestão só tem "Editar": não há "Senha", "2FA" nem "Desativar" (a
  API também recusa a própria desativação).
- Conferido: `apps/api/src/core/auth.guard.ts:51` (401 "Conta desativada" a cada pedido);
  `apps/web/src/lib/session.tsx:80-89` (o 401 volta à entrada); `apps/web/src/components/admin/users-admin.tsx:47-48`,
  `:170` (sem "Mostrar desativados", só os ativos), `:224-246` (botões da linha; nenhum na própria);
  `apps/api/src/modules/admin/admin.service.ts:169` (a lista sem os desativados), `:218-231` (AUTO_DESATIVACAO);
  conferência pontual de 22/12/2026 (a sessão aberta recebe 401; a entrada dá "CPF ou senha incorretos"), com um
  teste temporário que não fica no repositório.

### HOM-PES-08 — A sessão vale só na aba e expira
- Função do legado: acesso ao sistema (usuário e senha)
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a recepção entrou e está em "Pessoas".
- Passos:
  1. Copie o endereço da barra. Abra uma aba nova do mesmo navegador (Ctrl T), cole o endereço e tecle Enter.
  2. Feche todas as abas do sistema, sem fechar o navegador. Abra uma aba nova, cole o endereço e tecle Enter.
  3. (Opcional, no fim do dia) Entre, anote a hora e deixe a aba aberta sem sair. Depois de 12 horas, clique em
     "Encaminhamentos", no menu.
- Resultado esperado: a aba nova pede a entrada. Com as abas fechadas, o endereço também pede a entrada. Depois de 12
  horas, o clique volta à tela de entrada. Siga os passos 1 e 2 como estão (Ctrl T e o endereço colado).
- Conferido: `apps/web/src/lib/storage.ts:1-14`; `apps/api/src/core/tokens.ts:43`; `apps/web/src/lib/session.tsx:80-89`;
  [../PRIMEIROS-PASSOS.md](../PRIMEIROS-PASSOS.md), seção 8; conferência pontual de 22/12/2026, com um teste
  temporário que não fica no repositório. O tempo da sessão configurado na publicação: (a confirmar).

### HOM-PES-09 — Sair
- Função do legado: acesso ao sistema (usuário e senha)
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a recepção entrou e abriu a ficha da "Rosa Treino Aceite" (depois do HOM-PES-16).
- Passos:
  1. Clique no ícone "Sair" (a dica diz "Sair"), no canto direito do alto da tela.
  2. Use o "Voltar" do navegador.
- Resultado esperado: abre a tela de entrada. O "Voltar" não mostra a ficha: volta à tela de entrada.
- Conferido: `apps/web/src/components/shell/app-shell.tsx:35-37` e `:158-169`; `apps/web/src/lib/session.tsx:125-131`.

### HOM-PES-10 — Verificação em duas etapas: por escolha e exigida pelo papel
- Função do legado: acesso ao sistema (usuário e senha)
- Quem executa: gestão ("Gestão Treino C" e "Gestão Treino A") e profissional ("Nutricionista Treino A", no passo 5)
- Prioridade: essencial (a UNIRG decide na etapa D-15, até D-8, quais papéis exigem a verificação e só marca em D-3,
  depois que cada pessoa desses papéis ativou o aplicativo em "Minha conta": [../VIRADA.md](../VIRADA.md))
- Preparar: um celular com aplicativo autenticador. A "Gestão Treino C" já trocou a senha provisória. A "Nutricionista
  Treino A" tem uma lotação só, nenhum autenticador e a senha provisória de "Antes de começar". No treino ninguém
  entra com ela ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.2); aqui a entrada só confere a barreira. Faça os
  passos 4 a 6 no fim do dia, quando ninguém mais estiver usando a instituição de treino.
- Passos:
  1. "Gestão Treino C": em "Minha conta", clique em "Ativar verificação em duas etapas", leia o código com o celular,
     digite em "Código gerado pelo aplicativo" e clique em "Confirmar".
  2. Saia e entre de novo.
  3. "Gestão Treino A": em "Administração" > "Profissionais", na linha da "Gestão Treino C", clique em "2FA" (dica
     "Remove o autenticador (aparelho perdido)") e, na janela "Remover autenticador", em "Confirmar".
  4. "Gestão Treino A": em "Administração" > "Segurança", quadro "Verificação em duas etapas por papel", marque só
     "Equipe Multiprofissional" e clique em "Salvar".
  5. Entre com a "Nutricionista Treino A".
  6. "Gestão Treino A": desmarque o papel e salve.
- Resultado esperado: (1) "Verificação em duas etapas ativada. Ela será pedida no próximo login.". (2) Depois do CPF
  e da senha, aparece "Código de verificação" ("Abra o aplicativo autenticador e digite o código de 6 dígitos") e o
  botão "Verificar". Com o código certo, o "Início" não mostra mais "Sessão sem verificação em duas etapas". (3)
  "Autenticador removido: o profissional configura outro no próximo acesso". (4) "Regra de 2FA atualizada". (5) A tela
  de entrada mostra "Este papel exige verificação em duas etapas: configure o autenticador para continuar". Se
  acontecer na UNIRG, siga o "Cuidado" de [../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md) ("Verificação em duas
  etapas por papel").
- Conferido: `apps/web/src/components/account/account-forms.tsx:77-84`, `:142-164`;
  `apps/web/src/app/login/page.tsx:26-45` (com uma lotação, o erro fica na tela de entrada), `:77`, `:87`;
  `apps/web/src/app/contexto/page.tsx:18-40`; `apps/web/src/lib/session.tsx:11-12`, `:96-105`;
  `apps/api/src/modules/auth/auth.service.ts:112-120`; `apps/web/src/components/admin/users-admin.tsx:232-235`;
  [../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md), "Verificação em duas etapas por papel"; teste
  `apps/api/test/auth.test.ts`, "ativa 2FA e exige o código no login seguinte" (rodado em 22/12/2026, passou).

## O menu de cada papel

### HOM-PES-11 — Menu da recepção
- Função do legado: acesso ao sistema (o que cada usuário vê)
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a conta com a senha já trocada.
- Passos:
  1. Entre e leia o menu de cima para baixo.
  2. Troque o fim do endereço por `/pacientes`.
- Resultado esperado: 10 itens, nesta ordem: "Início", "Recepção", "Agendamentos", "Manutenção da agenda", "Gerar
  atendimentos", "Pessoas", "Encaminhamentos", "Relatórios", "Validar documento", "Minha conta". Não há "Gerar
  agenda", "Atendimentos", "Auditoria", "Administração" nem "Regulação". O endereço antigo `/pacientes` mostra
  "Abrindo Pessoas…" e abre "Pessoas".
- Conferido: `apps/web/src/lib/nav.ts:56-133`; `packages/shared/src/roles.ts:204-230`;
  `apps/web/src/app/(app)/pacientes/page.tsx`; teste `apps/web/test/nav-modulos.test.ts` (rodado em 22/12/2026);
  conferência pontual de 22/12/2026 (o menu exato de cada papel com os módulos da UNIRG), com um teste temporário que
  não fica no repositório.

### HOM-PES-12 — Menu dos profissionais: médico, equipe multiprofissional e enfermagem
- Função do legado: acesso ao sistema (o que cada usuário vê)
- Quem executa: profissional ("Médica Treino A", "Psicóloga Treino B" e "Enfermeira Treino B")
- Prioridade: essencial
- Preparar: as três contas com a senha já trocada.
- Passos: cada uma entra e lê o menu.
- Resultado esperado: a médica e a psicóloga têm 8 itens: "Início", "Agendamentos", "Manutenção da agenda",
  "Atendimentos", "Pessoas", "Encaminhamentos", "Validar documento", "Minha conta". A enfermeira tem 6: "Início",
  "Atendimentos", "Pessoas", "Encaminhamentos", "Validar documento", "Minha conta". Nenhuma tem "Recepção", "Gerar
  atendimentos", "Relatórios", "Administração" nem "Regulação".
- Conferido: `packages/shared/src/roles.ts:231-319`; `apps/web/src/lib/nav.ts:56-133`; conferência pontual de
  22/12/2026 (o menu de cada uma), com um teste temporário que não fica no repositório.

### HOM-PES-13 — Menu do acadêmico
- Função do legado: acesso ao sistema (o que cada usuário vê)
- Quem executa: acadêmico ("Acadêmico Treino A")
- Prioridade: essencial
- Preparar: a conta com a senha já trocada.
- Passos:
  1. Entre e leia o menu.
  2. Clique em "Buscar pessoas e telas" e digite "rosa".
- Resultado esperado: 4 itens: "Início", "Atendimentos", "Validar documento", "Minha conta". A busca do alto pede
  "Nome da tela" e não traz pessoas.
- Conferido: `packages/shared/src/roles.ts:485`; `apps/web/src/components/shell/busca-global.tsx:110-126`, `:236`;
  conferência pontual de 22/12/2026 (o menu), com um teste temporário que não fica no repositório.

### HOM-PES-14 — O preceptor: o menu da profissão e a aba "Validação"
- Função do legado: acesso ao sistema (o que cada usuário vê) e Atendimento
- Quem executa: preceptor ("Médica Treino A")
- Prioridade: essencial
- Preparar: a "Médica Treino A" é preceptora ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3, passo 1).
- Passos:
  1. Médica: abra "Atendimentos" e a aba "Validação".
- Resultado esperado: o preceptor não tem menu próprio: a médica vê o menu do médico (HOM-PES-12). A aba aparece como
  "Validação (n)", com os registros dos acadêmicos que esperam por ela. O alerta de quem não é preceptor ("Sem
  habilitação de preceptor") fica no HOM-ATD-26, passo 2, e a validação em si no caderno de atendimento (HOM-ATD-22 a
  HOM-ATD-25). Na instituição de treino, a "Enfermeira Treino B" já é preceptora desde o exercício D5 da turma de
  administração ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.2): não serve para ver o alerta.
- Conferido: `apps/web/src/components/atendimento/lista.tsx:22-26`;
  `apps/web/src/app/(app)/atendimentos/validacao/page.tsx:165`; `packages/shared/src/roles.ts:253`, `:283`, `:311`
  (prontuario.validar).

### HOM-PES-15 — Menu da gestão e da administração da instituição
- Função do legado: acesso ao sistema (o que cada usuário vê)
- Quem executa: gestão ("Gestão Treino A")
- Prioridade: essencial
- Preparar: a conta com a senha já trocada.
- Passos:
  1. Entre e leia o menu.
  2. Abra "Administração" e leia as abas.
- Resultado esperado: 13 itens: "Início", "Recepção", "Agendamentos", "Gerar agenda", "Manutenção da agenda", "Gerar
  atendimentos", "Pessoas", "Encaminhamentos", "Relatórios", "Auditoria", "Administração", "Validar documento", "Minha
  conta". Não há "Atendimentos" nem "Regulação". Em "Administração", 9 abas, nesta ordem: "Profissionais",
  "Unidades", "Preceptoria", "Importar do CNES", "Segurança", "Instituição", "Integrações", "CID-10" e "Migração do
  legado". A "Integrações" (a RNDS) aparece, mas fica fora do uso da UNIRG nesta fase
  ([../GUIA-ADMINISTRACAO.md](../GUIA-ADMINISTRACAO.md), "Para quem é").
- Conferido: `packages/shared/src/roles.ts:379-437`; `apps/web/src/app/(app)/administracao/page.tsx:24-34`;
  conferência pontual de 22/12/2026 (o menu), com um teste temporário que não fica no repositório;
  [../VIRADA.md](../VIRADA.md), D-30 (os 13 itens, sem "Regulação").

## Cadastro da pessoa

### HOM-PES-16 — Cadastrar uma pessoa adulta
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: nenhuma "Treino Aceite" cadastrada.
- Passos:
  1. Em "Pessoas", clique em "Nova pessoa".
  2. Em "Identificação": "Nome completo (civil)" "Rosa Treino Aceite", "Data de nascimento" 14/05/1987, "Sexo"
     feminino, "Raça/cor" "Parda", "CPF" 850.000.901-28, "CNS (Cartão SUS)" 285 0000 0901 0000, "Nome da mãe" "Teresa
     Treino Aceite". Deixe o telefone e o endereço em branco.
  3. Clique em "Cadastrar pessoa".
- Resultado esperado: aparece "Rosa Treino Aceite: cadastro criado." e abre a ficha: "14/05/1987 · 39 anos ·
  feminino · CNS 285 0000 0901 0000 · CPF 850.000.901-28" (39 anos até 13/05/2027), "Mãe: Teresa Treino Aceite" e o
  selo "Não conferido no CADSUS". A pessoa ativa não tem selo de situação. Em "Documentos e vínculos":
  "Nacionalidade: brasileira · raça/cor: Parda" e "Responsável legal: não informado".
- Conferido: `apps/web/src/components/reception/patient-form.tsx:305-356`, `:548`, `:649-664`;
  `apps/web/src/app/(app)/paciente/page.tsx:130-145` (sem selo para a pessoa ativa: `PersonStatusBadges`, em
  `apps/web/src/components/patients/patient-search.tsx:21-33`), `:317-345`; teste
  `apps/api/test/pessoas-cadastro.test.ts`, "cadastra com os campos novos e devolve na ficha…" (rodado em
  22/12/2026, passou).

### HOM-PES-17 — Endereço pelo CEP
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a "Rosa Treino Aceite" sem endereço (HOM-PES-16). A equipe escolhe um CEP de rua de Gurupi que conheça.
- Passos:
  1. Na ficha, clique em "Editar cadastro". Em "Endereço", digite o CEP de Gurupi.
  2. Apague o CEP e digite 99999-999.
  3. Volte ao CEP de Gurupi, complete "Número" e clique em "Salvar".
- Resultado esperado: com o CEP completo aparece "Buscando endereço…" e, em seguida, "Endereço de Gurupi/TO
  preenchido", com "Logradouro", "Bairro", "Município", "UF" e "Código IBGE do município" preenchidos. O CEP que não
  existe mostra "CEP não encontrado: preencha o endereço" (a confirmar: depende da resposta do serviço de CEP). Sem o
  serviço, a mensagem é "Sem consulta de CEP agora: preencha o endereço" e o endereço é digitado. Ao salvar,
  "Cadastro atualizado"; o cartão "Contato" da ficha mostra o endereço.
- Conferido: `apps/web/src/components/reception/patient-form.tsx:278-298`, `:473-512`;
  `apps/api/src/modules/patients/patients.service.ts:181-194` (404 quando o serviço não acha; 502 quando não
  responde). Não consegui consultar o serviço de CEP desta máquina (rede fechada).

### HOM-PES-18 — Erro no campo: obrigatórios e documentos inválidos
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: nada.
- Passos:
  1. Em "Nova pessoa", sem preencher nada, digite "850.000.901-29" em "CPF", "285 0000 0901 0001" em "CNS (Cartão
     SUS)", "9999-0001" em "Telefone celular" e "123" em "NIS / PIS". Clique em "Cadastrar pessoa".
  2. Preencha "Data de nascimento" com 01/01/2030.
  3. Apague o telefone e o NIS e saia da tela sem salvar.
- Resultado esperado: nada é salvo. O resumo no alto diz "Confira os 7 campos destacados" e o foco vai ao nome. Cada
  campo mostra a própria mensagem: "Informe o nome completo (ao menos 3 letras)", "Informe a data de nascimento",
  "Informe o sexo", "CPF inválido: confira os 11 dígitos", "CNS inválido: confira os 15 dígitos", "Telefone inválido:
  informe o DDD e o número (10 ou 11 dígitos)" e "O NIS tem 11 dígitos". A data futura dá "A data de nascimento não
  pode ser depois de hoje". Depois do passo 3, o resumo diz "Confira os 5 campos destacados" (o de um campo só,
  "Confira o campo destacado", aparece no HOM-PES-21).
- Conferido: `packages/shared/src/pessoa.ts:50-73` (MSG_PESSOA);
  `apps/web/src/components/patients/pessoa-regras.ts:120-206`;
  `apps/web/src/components/reception/patient-form.tsx:186-199`, `:220-224`; teste
  `apps/web/test/pessoa-cadastro.test.ts` (rodado em 22/12/2026, passou); conferência pontual de 22/12/2026 (os 7
  campos nesta ordem e a data futura), com um teste temporário que não fica no repositório.

### HOM-PES-19 — Raça/cor, etnia e nacionalidade
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: nada.
- Passos:
  1. Em "Nova pessoa", preencha "Iara Treino Aceite", 19/04/2001, feminino, CPF 850.000.907-13 e "Raça/cor"
     "Indígena". Em "Etnia (código)", digite "12" e clique em "Cadastrar pessoa". Corrija para um código de 4 dígitos
     da tabela de etnias do SUS e cadastre.
  2. Em "Nova pessoa", preencha "Michał Treino Aceite", 03/03/1990, masculino. Em "Nacionalidade", escolha
     "Estrangeira" e deixe "Código da nacionalidade" em branco. Clique em "Cadastrar pessoa". Digite o código de 3
     dígitos do país (diferente de 010) e cadastre.
- Resultado esperado: o campo "Etnia (código)" só aparece com "Indígena". "12" dá "A etnia é o código de 4 dígitos da
  tabela do SUS". O "Código da nacionalidade" só aparece com "Estrangeira"; vazio, dá "A nacionalidade é um código de 3
  dígitos (010 é a brasileira)". As fichas mostram "raça/cor: Indígena (etnia <código>)" e "Nacionalidade:
  estrangeira (código <código>)".
- Diferença para o legado: as tabelas de etnias e de nacionalidades ainda não estão no sistema; só o formato é
  conferido. Elas esperam os prints da tela Pessoa do Assessor Público (`packages/shared/src/pessoa.ts:3-7`).
- Conferido: `apps/web/src/components/reception/patient-form.tsx:331-345`;
  `apps/web/src/app/(app)/paciente/page.tsx:320-323`;
  testes `apps/web/test/pessoa-cadastro.test.ts`, "etnia só com raça/cor indígena; nacionalidade estrangeira pede o
  código", e `apps/api/test/pessoas-cadastro.test.ts`, "cadastra com os campos novos…; a etnia só fica com raça/cor
  indígena" (rodados em 22/12/2026, passaram).

### HOM-PES-20 — Menor de idade e responsável legal
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a "Rosa Treino Aceite" cadastrada (HOM-PES-16).
- Passos:
  1. Em "Nova pessoa", preencha "Caio Treino Aceite", 02/08/2019, masculino, CPF 850.000.903-90.
  2. Em "Responsável legal", digite "Rosa Treino Aceite" em "Nome do responsável" e o CPF do próprio Caio
     (850.000.903-90) em "CPF do responsável". Clique em "Cadastrar pessoa".
  3. Troque o "CPF do responsável" por 850.000.901-29.
  4. Corrija o CPF para 850.000.901-28, escolha "Mãe" em "Vínculo com a pessoa" e cadastre.
- Resultado esperado: com a data de nascimento, a seção mostra "Pessoa menor de 18 anos: informe o responsável legal."
  (é um lembrete: sem responsável, o cadastro também é aceito). No passo 2: "O CPF do responsável é o da própria
  pessoa" e "Informe o vínculo do responsável com a pessoa". No passo 3: "CPF do responsável inválido: confira os 11
  dígitos". No passo 4, "Caio Treino Aceite: cadastro criado." e a ficha diz "Responsável legal: Rosa Treino Aceite
  (Mãe) · CPF 850.000.901-28".
- Conferido: `apps/web/src/components/reception/patient-form.tsx:384-402`;
  `apps/web/src/components/patients/pessoa-regras.ts:192-198`; `packages/shared/src/pessoa.ts:27-37`;
  `apps/web/src/app/(app)/paciente/page.tsx:333-339`; teste `apps/api/test/pessoas-cadastro.test.ts`, "responsável
  legal de menor…" (rodado em 22/12/2026); conferência pontual de 22/12/2026, com um teste temporário que não fica no
  repositório.

### HOM-PES-21 — CPF ou CNS de outro cadastro bloqueia o novo
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a "Rosa Treino Aceite" cadastrada (HOM-PES-16).
- Passos:
  1. Em "Nova pessoa", cadastre "Joaquim Treino Aceite", 10/10/1950, masculino, CPF 850.000.904-70.
  2. Em "Nova pessoa", preencha "Joaquim Aceite Treino", 11/11/1951, masculino, e o CPF 850.000.904-70. Saia do campo
     e clique em "Cadastrar pessoa".
  3. Troque o CPF pelo CNS 285 0000 0901 0000 (o da Rosa), com o CPF em branco. Clique em "Cadastrar pessoa".
  4. Clique em "Usar este cadastro".
- Resultado esperado: no passo 2, o campo mostra "CPF já cadastrado para Joaquim Treino Aceite", o quadro "Este
  documento já está em outro cadastro" lista o Joaquim com o botão "Usar este cadastro", e o resumo diz "Confira o
  campo destacado". Nada é salvo e o diálogo "Cadastro já existente" não aparece: o envio para no campo (o diálogo só
  vem se a conferência do documento não voltou a tempo). No passo 3, "CNS já cadastrado para Rosa Treino Aceite".
  "Usar este cadastro" abre a ficha da Rosa.
- Conferido: `apps/web/src/components/patients/pessoa-regras.ts:355-362`;
  `apps/web/src/components/reception/patient-form.tsx:186-199` (o envio para no campo), `:531-542`, `:890`;
  `apps/api/src/modules/patients/patients.service.ts` (findDuplicates); testes `apps/web/test/pessoa-cadastro.test.ts`,
  "o CPF ou CNS de outro cadastro aparece no próprio campo", e `apps/api/test/pessoas-cadastro.test.ts`,
  "duplicidade: 409…" (rodados em 22/12/2026, passaram).

### HOM-PES-22 — Mesmo nome e mesmo nascimento: aviso e confirmação
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: o "Joaquim Treino Aceite" de 10/10/1950 cadastrado (HOM-PES-21).
- Passos:
  1. Em "Nova pessoa", preencha "joaquim treino aceite" (minúsculas), 10/10/1950, masculino e o CNS 285 0000 0904
     0007. Clique em "Cadastrar pessoa".
  2. No diálogo, clique em "É outra pessoa: cadastrar".
- Resultado esperado: enquanto se digita, aparece "Já existe cadastro com o mesmo nome e data de nascimento", sem
  bloquear. Ao cadastrar, o diálogo "Possível duplicidade" diz "Há cadastro com o mesmo nome e data de nascimento.
  Confirme que é outra pessoa." e lista o primeiro Joaquim. Depois da confirmação, o segundo cadastro é criado com o
  nome "Joaquim Treino Aceite" (as iniciais em maiúscula).
- Conferido: `apps/web/src/components/reception/patient-form.tsx:531-542`, `:798-809`; teste
  `apps/api/test/pessoas-cadastro.test.ts`, "duplicidade: 409 com código próprio e conferência enquanto digita…"
  (rodado em 22/12/2026, passou); conferência pontual de 22/12/2026 (o nome em minúsculas gravado "Joaquim Treino
  Aceite", o 409 e a confirmação), com um teste temporário que não fica no repositório.

### HOM-PES-23 — Unificar dois cadastros da mesma pessoa
- Função do legado: Pessoa
- Quem executa: gestão ("Gestão Treino A"); a recepção também tem a aba (quem unifica na UNIRG: a confirmar)
- Prioridade: essencial
- Preparar: os dois "Joaquim Treino Aceite" (HOM-PES-21 e HOM-PES-22). Copie o endereço da ficha do segundo.
- Passos:
  1. Em "Pessoas", abra a aba "Possíveis duplicidades".
  2. No grupo do Joaquim, clique em "Comparar e unificar".
  3. Marque o cadastro com o CPF 850.000.904-70 como o que fica. Clique em "Unificar no selecionado".
  4. Abra o endereço copiado da ficha do segundo cadastro.
  5. Na lista de "Pessoas", busque 285 0000 0904 0007.
- Resultado esperado: o grupo mostra "Nascimento 10/10/1950 · 2 cadastros · …". A janela "Unificar: Joaquim Treino
  Aceite" diz "Marque o cadastro que fica. Os campos vazios dele são completados com os dos outros; nada é
  apagado." e marca "Fica" e "Será unificado". Aparece "Cadastros unificados; o histórico foi reunido no que
  ficou" e o grupo sai da aba. O endereço antigo abre a ficha que ficou, com "O cadastro consultado foi unificado
  neste. Atualize seus atalhos para este registro.". Ela tem o CPF e também o CNS que era do outro. A busca pelo CNS
  acha um Joaquim só.
- Conferido: `apps/web/src/components/patients/duplicates.tsx:54`, `:80-121`;
  `apps/api/src/modules/patients/patients.service.ts` (unificar: completa os vazios do cadastro que fica);
  `apps/web/src/app/(app)/paciente/page.tsx:131`; teste `apps/api/test/pessoas-cadastro.test.ts`, "unificação leva o
  código antigo, o responsável e o óbito do duplicado" (rodado em 22/12/2026); conferência pontual de 22/12/2026, com
  testes temporários que não ficam no repositório: a recepção e a gestão listam as duplicidades, e a médica recebe
  403; o grupo "Joaquim Treino Aceite" tem 2 cadastros, e depois da unificação a busca pelo CNS acha um só, com o CPF
  e o CNS.

## Busca

### HOM-PES-24 — Nome sem acento e em qualquer ordem
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a "Rosa Treino Aceite" e o "Joaquim Treino Aceite" cadastrados.
- Passos: em "Pessoas", no campo "Buscar pessoas", digite cada termo e anote quem aparece.
  1. "aceite rosa".
  2. "ROSA TREINO".
  3. "joaquim aceite".
  4. "teresa".
  5. Apague o campo "Buscar pessoas". Abra "Busca avançada" e digite "teresa" em "Nome da mãe". Depois clique em
     "Limpar filtros".
- Resultado esperado: (1) e (2) trazem a Rosa. (3) traz um Joaquim só (depois da unificação). (4) não traz a Rosa: a
  busca livre não procura o nome da mãe, que fica na "Busca avançada". Termo sem ninguém: "Nenhuma pessoa
  encontrada". (5) traz a Rosa. A busca livre e a avançada valem juntas: com "teresa" ainda no campo de cima, a
  avançada não acharia ninguém.
- Conferido: `apps/api/src/modules/patients/patients.service.ts:110-170` (ondeBusca; na lista, `:118-127` somam a
  busca livre e a da mãe); `apps/web/src/app/(app)/pessoas/page.tsx:66`, `:93-95`, `:103`, `:126`; teste
  `apps/api/test/pessoas-cadastro.test.ts`, "busca por nascimento, nome com nascimento, mãe, telefone, nome social e
  palavras fora de ordem" (rodado em 22/12/2026, passou).

### HOM-PES-25 — CPF, CNS, nascimento e código anterior
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a "Rosa Treino Aceite" e o "Caio Treino Aceite" cadastrados.
- Passos: no campo "Buscar pessoas", digite cada termo.
  1. "85000090128" (o CPF da Rosa sem pontos).
  2. "850.000.901-28".
  3. "285000009010000" (o CNS da Rosa).
  4. "02/08/2019".
  5. "rosa 14/05/1987".
- Resultado esperado: (1), (2), (3) e (5) trazem só a Rosa; (4) traz o Caio. A linha mostra o nome, a idade e o
  documento. O código anterior também é achado por aqui (HOM-PES-32).
- Conferido: `apps/api/src/modules/patients/patients.service.ts:141-170`; `packages/shared/src/pessoa.ts:213`
  (interpretarBusca); teste `apps/api/test/pessoas-cadastro.test.ts`, "busca por nascimento, nome com nascimento…"
  (rodado em 22/12/2026, passou).

### HOM-PES-26 — Nome social e mãe com letras de outras línguas (entrega 7)
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: nada.
- Passos:
  1. Cadastre "Milena Treino Aceite", 14/02/1985, feminino, CPF 850.000.902-09, "Nome social" "Dušan Treino Ćorić",
     "Nome da mãe" "Agnieszka Treino Wiśniewska".
  2. No campo "Buscar pessoas", digite "dusan" e depois "coric dusan".
  3. Em "Busca avançada", "Nome da mãe", digite "wisniewska".
  4. Clique em "Limpar filtros". No campo "Buscar pessoas", digite "michal treino" e depois "Michał treino".
- Resultado esperado: a ficha e a lista mostram "Dušan Treino Ćorić" e, abaixo, "Nome civil: Milena Treino Aceite".
  (2) e (3) acham a pessoa, sem precisar dos acentos. (4) "michal treino" não acha o "Michał Treino Aceite"
  (HOM-PES-19); "Michał treino" acha. As letras sem decomposição (ł, đ, ø, æ, œ) só são achadas com a mesma grafia,
  como no nome civil.
- Conferido: `docs/PESSOA.md:77-83` (migração 0043); `apps/web/src/app/(app)/pessoas/page.tsx:177`; teste
  `apps/api/test/pessoas-cadastro.test.ts`, "busca a mãe e o nome social com letras fora do português e do espanhol (ś,
  š, ć: a chave da migração 0043)" (rodado em 22/12/2026, passou); conferência pontual de 22/12/2026 (o passo 4, na
  lista e na busca do alto), com um teste temporário que não fica no repositório.

### HOM-PES-27 — Lista, situação do cadastro e busca avançada
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: as pessoas dos casos anteriores, todas ativas. Os atalhos com uma pessoa inativa e uma falecida são
  conferidos nos HOM-PES-30 e HOM-PES-31: o 30 reativa e o 31 desfaz o óbito no fim, e ninguém fica para este caso.
  Pergunte ao condutor se a turma de administração importou o arquivo pequeno de pessoas nesta instituição
  (exercício D9, [../TREINAMENTO.md](../TREINAMENTO.md), seção 4.5): esse arquivo traz algumas pessoas inativas e
  pode trazer falecidas.
- Passos:
  1. Em "Pessoas", com o campo vazio, troque "Ordem" entre "Nome (A a Z)" e "Cadastrados por último".
  2. Clique em "Ativos", "Inativos", "Falecidos" e "Todos".
  3. Abra "Busca avançada". Em "Data de nascimento", digite "14/05" e depois "31/02/1987". Em "Telefone", digite
     "6399".
  4. Corrija a data para 14/05/1987, apague o telefone e clique em "Limpar filtros".
- Resultado esperado: a ordem muda. Sem o arquivo do D9, "Ativos" e "Todos" trazem as mesmas pessoas, e "Inativos"
  e "Falecidos" mostram "Nenhuma pessoa encontrada", com "Confira a busca ou veja "Todos" (inclui inativos e
  falecidos).". Com o arquivo, "Inativos" e "Falecidos" não trazem nenhuma "Treino Aceite", só pessoas do arquivo
  (ou "Nenhuma pessoa encontrada"), e "Todos" tem mais pessoas que "Ativos". "14/05" dá "Complete a data:
  dd/mm/aaaa"; "31/02/1987" dá "Data inválida: use dd/mm/aaaa"; "6399" dá "Informe ao menos 8 dígitos do telefone".
  O botão mostra "Busca avançada (n)" com o número de filtros. A data certa traz a Rosa. "Limpar filtros" volta a
  "Ativos" e à lista cheia. A lista diz quantas pessoas há ("1 pessoa", "N pessoas").
- Conferido: `apps/web/src/app/(app)/pessoas/page.tsx:66-127`; `apps/web/src/components/patients/pessoas-lista.ts:8-37`,
  `:77-84`; `apps/api/src/modules/patients/patients.service.ts:132-134` (os atalhos); testes
  `apps/web/test/pessoa-telas.test.ts`, "os atalhos viram os filtros da API…", "nascimento e telefone da busca
  avançada com mensagem no campo" e "a faixa da página", e `apps/api/test/pessoas-cadastro.test.ts`, "lista paginada
  com total, ordem e atalhos de situação" (rodados em 22/12/2026, passaram); conferência pontual de 22/12/2026
  (depois de desfazer o óbito e de reativar, "Falecidos" e "Inativos" dão total 0), com um teste temporário que não
  fica no repositório.

### HOM-PES-28 — Busca pelo alto da tela e pelo teclado
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: a "Rosa Treino Aceite" cadastrada.
- Passos:
  1. Em qualquer tela, tecle Ctrl K (ou clique em "Buscar pessoas e telas"). Digite "rosa tre".
  2. Use as setas para chegar à Rosa e tecle Enter.
  3. Repita com "agenda" e escolha a tela.
- Resultado esperado: a caixa mostra até 6 pessoas e até 8 telas, e "Ver todas as pessoas com “rosa tre”". O Enter
  abre a ficha da Rosa. "agenda" lista as telas de agenda do menu da recepção.
- Conferido: `apps/web/src/components/shell/busca-global.tsx:110-152`, `:236`; testes
  `apps/web/test/pessoa-telas.test.ts`,
  "as telas do menu são achadas sem acento…" e "a seta e o Enter só valem para a lista do termo que está no campo…"
  (rodados em 22/12/2026, passaram).

## Manter o cadastro

### HOM-PES-29 — Editar o cadastro
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a "Rosa Treino Aceite" e o "Caio Treino Aceite" cadastrados.
- Passos:
  1. Na ficha do Caio, clique em "Editar cadastro". Em "Nome social", digite "Caio T. Aceite" e clique em "Salvar".
  2. Edite de novo: em "CPF", digite o da Rosa (850.000.901-28) e clique em "Salvar".
  3. Clique em "Cancelar".
- Resultado esperado: (1) "Cadastro atualizado"; o título passa a "Caio T. Aceite", com "Nome civil: Caio Treino
  Aceite". (2) O campo mostra "CPF já cadastrado para Rosa Treino Aceite" antes de salvar. Se o salvar chegar à API,
  o alerta "O CPF ou o CNS já pertence a outro cadastro" diz "Se for a mesma pessoa, unifique os cadastros em Pessoas
  › Possíveis duplicidades.". (3) Nada muda.
- Conferido: `apps/web/src/components/reception/patient-form.tsx:848-883`; teste
  `apps/web/test/pessoa-cadastro.test.ts`,
  "CPF e CNS recusados (422) e o código anterior em uso (409) também vão ao campo" (rodado em 22/12/2026, passou).

### HOM-PES-30 — Inativar e reativar o cadastro
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: o "Joaquim Treino Aceite" que ficou na unificação (HOM-PES-23).
- Passos:
  1. Na ficha, clique em "Inativar cadastro". Escreva "ab" em "Motivo" e clique em "Inativar". Corrija para "Cadastro
     de teste" e clique em "Inativar" de novo.
  2. Busque "joaquim aceite" na lista, com "Ativos" e com "Inativos".
  3. Na ficha, clique em "Reativar cadastro", escreva um motivo e clique em "Reativar".
- Resultado esperado: a janela "Inativar cadastro: Joaquim Treino Aceite" diz "O cadastro continua nas buscas, marcado
  como inativo.". "ab" dá "Informe o motivo (ao menos 3 letras)". Depois, "Cadastro inativado." e o alerta "Cadastro
  inativo" na ficha, com o motivo, quem e quando. A pessoa some de "Ativos" e aparece em "Inativos" com o selo
  "Cadastro inativo". A janela "Reativar cadastro: Joaquim Treino Aceite" diz "O cadastro volta a aparecer como
  ativo." e o motivo é opcional. A reativação mostra "Cadastro reativado.".
- Diferença para o legado: o cadastro inativo não impede nada (agenda, atendimento) até virem as regras do legado
  (`docs/DECISOES-FASE-1.md`; `docs/PESSOA.md`).
- Conferido: `apps/web/src/components/patients/situacao-obito.tsx:122-160`;
  `apps/web/src/app/(app)/paciente/page.tsx:220-226`;
  teste `apps/api/test/pessoas-cadastro.test.ts`, "lista paginada com total, ordem e atalhos de situação" (rodado em
  22/12/2026, passou).

### HOM-PES-31 — Registrar e desfazer o óbito
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A"); quem registra o óbito na UNIRG: (a confirmar)
- Prioridade: essencial
- Preparar: cadastre "Sebastiana Treino Aceite", 20/01/1940, feminino, CPF 850.000.905-51. Marque para ela um
  agendamento num dia futuro, numa agenda de treino ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3).
- Passos:
  1. Na ficha, clique em "Registrar óbito". Na janela, apague a "Data do óbito" (ela vem com a data de hoje) e clique
     em "Registrar óbito".
  2. Preencha "Data do óbito" com a data de amanhã. Corrija para ontem. Em "Fonte da informação", escolha "Informação
     da família ou de conhecido". Clique em "Registrar óbito".
  3. Tente marcar um agendamento novo para ela.
  4. Em "Pessoas", busque "sebastiana" com "Falecidos" e com "Ativos".
  5. Na ficha, clique em "Desfazer registro de óbito", escreva "Registro por engano" em "Motivo" e clique em
     "Desfazer registro".
- Resultado esperado: a janela "Registrar óbito de Sebastiana Treino Aceite" avisa que os agendamentos a partir da
  data serão cancelados. Sem a data e sem a fonte: "Informe a data do óbito" e "Informe a fonte da informação do
  óbito". Amanhã: "A data do óbito não pode ser depois de hoje". Depois, o aviso começa com "Óbito registrado: 1
  agendamento(s) cancelado(s)". A ficha mostra o alerta "Óbito registrado em <ontem>", com a fonte e quem registrou, e
  "A pessoa não recebe novo agendamento, lembretes nem ofertas de vaga.". Na marcação, o campo da pessoa mostra
  "Pessoa com óbito registrado: não recebe agendamento". "Falecidos" traz a Sebastiana com o selo "Falecida em
  <ontem>"; "Ativos" não traz. A janela "Desfazer o registro de óbito: Sebastiana Treino Aceite" avisa que os
  agendamentos cancelados não voltam. Ao desfazer, "Registro de óbito desfeito."; o agendamento cancelado não volta.
- Conferido: `apps/web/src/components/patients/situacao-obito.tsx:29-41` (a data vem com hoje), `:50-86`, `:122-137`;
  `apps/web/src/app/(app)/paciente/page.tsx:204-219`; `packages/shared/src/pessoa.ts:16-23` (fontes);
  `apps/web/src/components/agenda/agendamentos-regras.ts:539`;
  `apps/web/src/components/patients/patient-search.tsx:21-33` (o selo); teste `apps/api/test/pessoas-cadastro.test.ts`,
  "óbito: rota própria, agenda recusa, mensagens e lista de espera saem, listas marcam; desfazer" (rodado em
  22/12/2026, passou).

### HOM-PES-32 — Código do sistema anterior: o mesmo código não fica em duas pessoas
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: importante
- Preparar: nada.
- Passos:
  1. Cadastre "Leopoldina Treino Aceite", 05/06/1962, feminino, CPF 850.000.906-32. Em "Sistema anterior", digite
     "HOM-0001" em "Código no sistema anterior", com "Sistema" "Assessor Público".
  2. Busque "HOM-0001" no campo "Buscar pessoas". Clique em "Limpar filtros" e busque o código de novo, agora em
     "Busca avançada" > "Código no sistema anterior".
  3. Edite a Rosa e digite o mesmo código "HOM-0001", com o mesmo sistema. Clique em "Salvar".
- Resultado esperado: a ficha da Leopoldina mostra o selo "Assessor Público: HOM-0001" e, em "Documentos e
  vínculos", "Sistema anterior: Assessor Público, código HOM-0001". As duas buscas trazem só ela, com "Código
  anterior: HOM-0001" na linha. No passo 3, o campo do código mostra "O código HOM-0001 (Assessor Público) já está no
  cadastro de Leopoldina Treino Aceite".
- Conferido: `apps/api/src/modules/patients/patients.service.ts:396`;
  `apps/web/src/components/patients/pessoa-regras.ts:319`;
  `apps/web/src/app/(app)/paciente/page.tsx:147-151`, `:341-345`; teste `apps/api/test/pessoas-cadastro.test.ts`,
  "código do sistema anterior: um por sistema, achado na busca e na lista" (rodado em 22/12/2026, passou).

## O que cada papel não vê

### HOM-PES-33 — O que a recepção vê e não vê na ficha
- Função do legado: Pessoa
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a "Rosa Treino Aceite" cadastrada (HOM-PES-16).
- Passos: a recepção abre a ficha da Rosa e anota os botões e os cartões.
- Resultado esperado: a recepção vê os botões "Editar cadastro", "Inativar cadastro", "Registrar óbito", "Código do
  app" e "Pulseira", e os cartões "Domicílio e família", "Contato", "Documentos e vínculos" e os agendamentos da
  pessoa. Em "Linha do tempo na rede": "Seu papel não tem acesso ao prontuário.".
- Conferido: `apps/web/src/app/(app)/paciente/page.tsx:103`, `:155-199`, `:350-353`;
  `apps/api/src/modules/patients/patients.controller.ts:111-112`; conferência pontual de 22/12/2026 (a linha do tempo
  dá 403 "O papel RECEPCAO não tem permissão para esta ação"), com um teste temporário que não fica no repositório.

### HOM-PES-34 — O profissional não cadastra, não edita e não unifica
- Função do legado: Pessoa
- Quem executa: profissional ("Médica Treino A")
- Prioridade: essencial
- Preparar: a recepção copiou o endereço da tela "Nova pessoa" (termina em `/pessoas/nova`).
- Passos:
  1. Abra "Pessoas" e busque "rosa".
  2. Abra o endereço copiado.
  3. Abra a ficha da Rosa.
- Resultado esperado: a lista abre, sem o botão "Nova pessoa" e sem a aba "Possíveis duplicidades". O endereço mostra
  "Seu papel não cadastra pessoas.". A ficha não tem "Editar cadastro", "Inativar cadastro", "Registrar óbito",
  "Código do app" nem "Pulseira"; a "Linha do tempo na rede" aparece, porque a médica lê o prontuário.
- Conferido: `apps/web/src/app/(app)/pessoas/page.tsx:229-237`; `apps/web/src/app/(app)/pessoas/nova/page.tsx:21`;
  `apps/api/src/modules/patients/patients.controller.ts` (POST e PATCH com paciente.cadastrar); conferência pontual
  de 22/12/2026 (a médica lê a lista; criar, editar e ver duplicidades dá 403), com um teste temporário que não fica
  no repositório.

### HOM-PES-35 — O acadêmico não busca pessoas nem abre a ficha
- Função do legado: Pessoa
- Quem executa: acadêmico ("Acadêmico Treino A")
- Prioridade: essencial
- Preparar: a recepção copiou o endereço da lista de "Pessoas" e o da ficha da Rosa.
- Passos: o acadêmico abre os dois endereços.
- Resultado esperado: as duas telas mostram "O acadêmico só acessa o atendimento que conduz", sem nenhum dado de
  pessoa. A pessoa que o acadêmico atende aparece só dentro do atendimento (caderno de atendimento, HOM-ATD-20).
- Conferido: `apps/api/src/core/auth.guard.ts:73`; `apps/web/src/app/(app)/pessoas/page.tsx:119`;
  `apps/web/src/app/(app)/paciente/page.tsx:115`; conferência pontual de 22/12/2026 (busca, lista e ficha dão 403 ao
  acadêmico; a troca da própria senha continua aberta), com um teste temporário que não fica no repositório.

### HOM-PES-36 — A recepção não abre Administração nem Auditoria
- Função do legado: acesso ao sistema (permissões do usuário)
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: a gestão copiou os endereços de "Administração" e de "Auditoria".
- Passos: a recepção abre os dois endereços.
- Resultado esperado: nenhum dado aparece. "Administração" abre sem abas, com o quadro "Profissionais" (o botão "Novo
  profissional" e os filtros aparecem), o aviso "O papel RECEPCAO não tem permissão para esta ação" e "Nenhum
  profissional encontrado". "Auditoria" abre a "Trilha de auditoria" com o mesmo aviso duas vezes: no quadro da
  conferência e em "Entradas recentes". A mensagem traz o código do papel, não o nome "Recepção / Acolhimento".
- Conferido: `apps/api/src/core/auth.guard.ts:74-75`; `apps/web/src/app/(app)/administracao/page.tsx:24-36` (sem
  permissão, nenhuma aba, e o painel "Profissionais" fica); `apps/web/src/components/admin/users-admin.tsx:136-141`,
  `:173-178`; `apps/web/src/app/(app)/auditoria/page.tsx:59-60`, `:85-88`;
  `apps/api/src/modules/auth/directory.controller.ts` (auditoria.ler); conferência pontual de 22/12/2026, com testes
  temporários que não ficam no repositório: a recepção recebe 403 na lista de profissionais e nas duas rotas da
  auditoria.

### HOM-PES-37 — A gestão não abre o prontuário
- Função do legado: Pessoa
- Quem executa: gestão ("Gestão Treino A")
- Prioridade: essencial
- Preparar: a "Rosa Treino Aceite" cadastrada (HOM-PES-16).
- Passos: a gestão abre a ficha da Rosa.
- Resultado esperado: aparecem os botões "Editar cadastro", "Inativar cadastro", "Registrar óbito" e "Código do app"
  (a gestão cadastra e unifica), sem "Pulseira". A "Linha do tempo na rede" diz "Seu papel não tem acesso ao
  prontuário." e o menu não tem "Atendimentos".
- Conferido: `packages/shared/src/roles.ts:379-437` (sem prontuario.ler e sem pulseira.emitir);
  `apps/web/src/app/(app)/paciente/page.tsx:155-199` (os botões), `:350-353`; conferência pontual de 22/12/2026 (a
  gestão abre a ficha; a linha do tempo e a pulseira dão 403 "O papel GESTOR não tem permissão para esta ação"), com
  testes temporários que não ficam no repositório.

## Pessoas importadas do legado

### HOM-PES-38 — Conferência das pessoas importadas
- Função do legado: Pessoa (a base de pessoas do Assessor Público)
- Quem executa: gestão ("Gestão Treino A"), com a TI e a equipe do OmniSaúde
- Prioridade: essencial
- Preparar: rode este caso por último, depois dos outros e do treinamento, ou numa instituição de treino à parte: as
  pessoas do ensaio ficam nas buscas ([../ENSAIO-IMPORTACAO.md](../ENSAIO-IMPORTACAO.md), seção 12.2). A importação
  de pessoas é feita como manda o mesmo documento (seção 5, passos 1 a 12), com o `problemas/pessoas.csv` gerado na
  seção 12.2: ele traz recusas, linhas duplicadas e possíveis duplicidades (seções 2.2 e 10.1). Não use o
  `pessoas-grande.csv` (seção 2.3): os CPF dele incluem os 850.000.901 a 907 deste caderno. Anote antes quantas
  linhas o arquivo tem e quantas pessoas a instituição já tinha ("Pessoas", atalho "Todos"). Este caso só confere o
  resultado. Na virada, a mesma conferência é feita na UNIRG com o arquivo real, logo depois da importação da véspera
  (ou da carga antecipada, em D-3) e de novo às 5h30 do Dia D, com o total de pessoas que o legado informa
  ([../VIRADA.md](../VIRADA.md), seções 3.4 e 3.5; o relatório do legado que dá esse total: a confirmar).
- Passos:
  1. Na etapa "Conferência de totais" da importação (ou no "Histórico", botão "Abrir"), leia o quadro do alto, os
     totais e as abas das quebras.
  2. Unifique dois cadastros que o arquivo trouxe como possível duplicidade (como no HOM-PES-23). Volte à
     conferência e clique em "Refazer a conferência".
  3. Clique em "Conferência (CSV)" e em "Pendências (CSV)".
- Resultado esperado: o quadro diz "Confere: a diferença está toda explicada" e "N linha(s) no arquivo e M pessoa(s)
  no OmniSaúde ligadas a elas (sem os cadastros unificados)", com a diferença explicada por recusadas, duplicadas e
  unificadas depois. "Linhas no arquivo" é o número anotado. Os totais "Recusadas", "Duplicadas" e "Pessoas no
  OmniSaúde" fecham a conta, e as recusas têm motivo no CSV das pendências. As abas "Sexo", "Faixa etária",
  "Município", "Bairro", "CPF" e "CNS" batem com o arquivo. "Todas as pessoas no OmniSaúde" é, no passo 1, o número
  anotado mais o de pessoas que entraram. Depois de refazer, aparece "Conferência refeita com o cadastro de agora.",
  "Pessoas no OmniSaúde" mostra "1 unificada(s) depois" e o quadro continua "Confere". O CSV traz os mesmos números da
  tela. "Não confere: N sem explicação" reprova o caso; a decisão de seguir é a de "Ir ou não ir"
  ([../VIRADA.md](../VIRADA.md), seção 4).
- Diferença para o legado: CPF ou CNS repetidos só viram a mesma pessoa com o mesmo nome ou o mesmo nascimento; a
  primeira linha de cada pessoa vale; o óbito vindo do legado entra com a fonte "Outra fonte"
  (`docs/DECISOES-FASE-1.md`). Por isso o total do OmniSaúde pode ser menor que o de linhas do legado.
- Conferido: `docs/MIGRACAO.md:296-310`; `apps/web/src/components/migracao/etapas-resultado.tsx:983` (o aviso de
  refazer), `:1010-1041` (textos do quadro e dos totais), `:1092-1102` (os botões);
  `apps/web/src/components/migracao/assistente.tsx:142` ("Abrir"), `:266` ("Conferência de totais"); o gerador do
  ensaio, `apps/api/ensaio/gerar.ts`, da outra frente (CPF a partir de 860.100.000 em `problemas/` e de 850.000.000 no
  arquivo grande; as possíveis duplicidades postas de propósito estão só em `problemas/`); testes
  `apps/api/test/migracao-pessoas.test.ts`, "conferência origem × destino: totais e quebras com a diferença explicada
  pelos recusados e duplicados; CSV" e "conferência refeita depois da unificação: os cadastros unificados não contam
  como pessoas" (rodados em 22/12/2026, passaram: 19 de 19).
