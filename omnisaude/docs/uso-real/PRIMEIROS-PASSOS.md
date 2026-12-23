# Primeiros passos no OmniSaúde

O OmniSaúde substitui o módulo "Gestão da Saúde" do Assessor Público no Ambulatório de Saúde Comunitária da
Fundação UNIRG. Este texto vale para todos os papéis. Leia antes do guia do seu papel.

## Para quem é

Para quem vai entrar no OmniSaúde pela primeira vez: recepção, profissionais, acadêmicos, preceptores e gestão.
Depois deste texto, siga o guia do seu papel: [GUIA-RECEPCAO.md](GUIA-RECEPCAO.md),
[GUIA-PROFISSIONAL.md](GUIA-PROFISSIONAL.md), [GUIA-ACADEMICO-PRECEPTOR.md](GUIA-ACADEMICO-PRECEPTOR.md),
[GUIA-GESTAO.md](GUIA-GESTAO.md) ou [GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md).

## O que você vai fazer aqui

- Entrar no sistema e trocar a senha provisória.
- Conhecer a tela: o menu, a unidade e o papel, os avisos e o botão de sair.
- Saber o que fazer quando a sessão expira ou quando aparece uma mensagem de erro.
- Usar o sistema no tablet.

## 1. O que você recebe antes de entrar

A gestão da UNIRG cadastra você no sistema e passa três informações:

1. O endereço: **https://mm.api.br/omnisaude**.
2. O código da instituição da UNIRG, que você digita no campo "Instituição". O código é definido quando a UNIRG é
   criada no sistema (veja o PUBLICACAO.md, seção "Nova instituição e recuperação do acesso do gestor"). Qual é o
   código: (a confirmar com a gestão).
3. Uma senha provisória: 12 letras e números em três grupos de quatro, separados por traço. Ela serve só para o
   primeiro acesso.

Você entra com o seu CPF. A senha é pessoal: não empreste e não anote perto do computador. Tudo o que você faz no
sistema fica registrado com o seu nome.

## 2. Entrar

[captura: tela de entrada com "Instituição", "CPF" e "Senha" preenchidos com dados fictícios]

1. Abra o navegador e digite o endereço **https://mm.api.br/omnisaude**.
2. Em "Instituição", digite o código da UNIRG. A dica da tela fala em "Código da prefeitura ou consórcio (ex.: demo)":
   não use "demo", que é a instituição de demonstração. O campo pode já vir com o último código usado no computador.
3. Em "CPF", digite o seu CPF. O campo mostra o modelo "000.000.000-00".
4. Em "Senha", digite a sua senha.
5. Clique em "Entrar".
6. Se a tela pedir "Código de verificação", abra o aplicativo autenticador do celular, digite o código de 6 dígitos
   e clique em "Verificar". Isso só acontece para quem ativou a verificação em duas etapas (seção 4).
7. Se você atua em mais de uma unidade ou papel, a tela pergunta "Onde você está trabalhando agora?". Clique no
   cartão certo: ele mostra a unidade, o papel e o CBO. Com uma lotação só, você vai direto para o "Início".

O botão "Sou cidadão: acessar minha saúde" é a entrada do cidadão. Não é para a equipe.

Erros comuns na entrada:

| Mensagem na tela | O que fazer |
| --- | --- |
| "CPF ou senha incorretos" | Confira o CPF e a senha. Letras maiúsculas e minúsculas fazem diferença. |
| "Conta bloqueada por tentativas inválidas até …" | Depois de 5 erros seguidos, a conta fica bloqueada por 15 minutos. O horário da mensagem vem no padrão internacional (UTC): 3 horas à frente do horário de Gurupi. Espere ou peça à gestão uma senha nova, que também desbloqueia. |
| "O OmniSaúde está iniciando. Tente de novo em instantes." | O sistema estava parado e está subindo. Espere um ou dois minutos e clique em "Entrar" de novo. |
| "Sem conexão com o servidor. Verifique a rede e tente de novo." | Confira a internet do computador. Se continuar, chame a TI. |
| "O servidor demorou a responder. Tente de novo em instantes." | Espere um pouco e tente de novo. Se repetir, avise a gestão. |
| "Código de verificação inválido" | Digite o código que o aplicativo mostra naquele momento. |
| "Verificação em duas etapas obrigatória" | O papel escolhido exige o aplicativo autenticador. Configure ali mesmo: leia o QR code com o aplicativo (ou digite a chave), digite o "Código gerado pelo aplicativo" e clique em "Confirmar". Se não puder agora, clique em "Escolher outro papel". |
| "Este papel exige verificação em duas etapas: configure o autenticador para continuar" | Aparece na tela de entrada para quem tem uma lotação só e ainda não ativou o aplicativo. Essa tela não oferece a configuração: fale com a gestão, que libera a entrada para você ativar o aplicativo em "Minha conta" ([GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md#verificação-em-duas-etapas-por-papel)). |

## 3. A senha provisória e a troca obrigatória

[captura: "Minha conta" com o alerta "Senha provisória"]

No primeiro acesso, e sempre que a gestão gerar uma senha nova para você, o sistema abre só a tela "Minha conta",
com o alerta "Senha provisória": "Você entrou com uma senha provisória. Defina a sua senha abaixo para liberar o
sistema." O menu completo só aparece depois da troca.

1. No quadro "Senha" (ao lado de "Verificação em duas etapas", ou embaixo, na tela estreita), digite a senha
   provisória em "Senha atual".
2. Em "Nova senha", digite a sua senha nova. A regra está na tela: "Mínimo de 10 caracteres, com letras e números."
3. Repita a senha nova em "Confirme a nova senha".
4. Clique em "Alterar senha". O botão fica ativo quando a nova senha tem 10 caracteres ou mais. Se a senha repetida
   em "Confirme a nova senha" for diferente, o campo mostra "As senhas não conferem" e o botão fica desligado.
5. Aparece o aviso "Senha alterada" e o menu completo volta.

| Mensagem na tela | O que fazer |
| --- | --- |
| "A senha deve ter letras e números" | Misture letras e números. |
| "As senhas não conferem" | Digite a mesma senha nova nos dois campos. |
| "Senha atual incorreta" | Digite de novo a senha provisória, exatamente como a gestão passou. |
| "A nova senha precisa ser diferente da atual" | Escolha outra senha. |

Esqueceu a senha? A tela de entrada não tem "esqueci a senha". Peça à gestão: em "Administração", aba
"Profissionais", o botão "Senha" gera uma senha provisória nova e desbloqueia a conta (veja o
[GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md)). Depois, faça a troca acima.

## 4. Minha conta

Menu "Minha conta", o último item do menu. A tela tem estes quadros, nesta ordem (na tela larga, em duas colunas):

- "Verificação em duas etapas": mostra "Ativa" ou "Inativa". Para ativar:
  1. Clique em "Ativar verificação em duas etapas".
  2. Leia o QR code com o aplicativo autenticador do celular, ou digite a chave que aparece na tela.
  3. Digite o "Código gerado pelo aplicativo" e clique em "Confirmar".
  4. A mensagem "Verificação em duas etapas ativada. Ela será pedida no próximo login." confirma.
  Se a UNIRG vai exigir a verificação para algum papel: (a confirmar com a gestão).
- "Senha": para trocar a senha quando quiser, com os mesmos passos da seção 3.
- "Certificado digital (A1)": para quem tem e-CPF ICP-Brasil e quer assinar documentos em PDF com ele. Não aparece
  para o acadêmico. O uso do certificado na UNIRG: (a confirmar).
- "Lotações": "Unidades e papéis em que você atua." Se faltar uma unidade ou um papel, fale com a gestão.

No "Início", a marca "Sessão sem verificação em duas etapas" só informa que você entrou sem o código do aplicativo.

## 5. A tela e o menu

[captura: "Início" de um profissional, com o menu à esquerda]

- O "Início" mostra "Olá" com o seu nome, o seu papel e a unidade, e um cartão para cada item do seu menu. Alguns
  cartões citam recursos que a UNIRG não usa nesta fase (WhatsApp, CADSUS, leitura de documentos, fila por
  gravidade): ignore essa parte.
- O menu fica à esquerda em telas largas. Em telas menores (tablet, celular, janela estreita), ele abre no botão
  "Abrir menu", no alto, e fecha em "Fechar menu".
- Cada papel vê um menu diferente. O guia do seu papel diz o que aparece no seu.
- "Validar documento", em todos os menus, confere a assinatura digital de um PDF (padrão ICP-Brasil): escolha o
  arquivo em "PDF assinado" e clique em "Validar". O uso na UNIRG depende da decisão sobre o certificado digital, na
  pauta do encarregado, uma das minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório
  público): (a confirmar).
- No alto, à direita, ficam a busca "Buscar pessoas e telas" (atalho Ctrl K), dois ícones de Libras e o "Sair".
- Os ícones de Libras são uma câmera de vídeo ("Intérprete de Libras", ao passar o mouse) e uma mão ("Tradução para
  Libras (VLibras)"). Eles não fazem parte desta fase: não clique neles até a decisão sobre eles na pauta do
  encarregado, uma das minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório
  público). Como atender as pessoas surdas: (a confirmar com a coordenação do Ambulatório).
- Para quem usa teclado ou leitor de tela: a primeira tecla Tab mostra "Pular para o conteúdo".

## 6. Trocar a unidade ou o papel

[captura: diálogo "Trocar unidade ou papel" com duas lotações fictícias]

1. Clique no quadro do alto da tela que mostra a unidade e o papel (a dica é "Trocar unidade ou papel").
2. O diálogo "Trocar unidade ou papel" lista as suas lotações. A de agora tem a marca "atual".
3. Clique na lotação que você quer. Como diz a tela, "As permissões passam a valer para o novo contexto.": o menu
   muda para o do novo papel, e o sistema abre o "Início".

Salve o que estiver fazendo antes de trocar: a troca sai da tela em que você estava. Na troca, os avisos abertos se
fecham.

## 7. Os avisos

[captura: aviso de erro aberto no canto da tela, com o "×"]

Depois de cada ação, aparece um aviso no canto de baixo, à direita, da tela. Os erros de preenchimento, e alguns
outros, aparecem na própria tela, junto do campo ou do quadro, sem o "×".

- Aviso de sucesso ou de informação: some sozinho em 5 segundos. Com o ponteiro do mouse em cima dele, ou com o foco
  do teclado dentro dele, o tempo para.
- Aviso de erro: fica na tela até você fechar. Leia, faça o que ele pede e feche no "×" (o botão "Fechar o aviso")
  ou com a tecla Esc.
- No máximo três avisos de erro ficam à vista. Quando chega o quarto, o mais antigo sai.
- Com um formulário aberto, cada Esc fecha primeiro os avisos que apareceram depois que o formulário abriu, do mais
  novo para o mais antigo. Quando não sobra nenhum, o Esc fecha o formulário. Clicar no "×" de um aviso não fecha o
  formulário nem apaga o que você digitou.
- O leitor de tela lê cada aviso uma vez, começando por "Erro:", "Concluído:" ou "Aviso:". A conferência com os
  leitores de tela NVDA e TalkBack ainda está pendente no projeto (a confirmar).
- Ao sair, quando a sessão expira e ao trocar de lotação, os avisos se fecham.

## 8. A sessão que expira

- A sessão dura até 12 horas. Usar o sistema não estica o prazo. O tempo configurado na publicação: (a confirmar).
- O pedido do "Código de verificação", na entrada, e a tela "Onde você está trabalhando agora?" valem por 10
  minutos. Se ficar parado neles mais do que isso, entre de novo.
- A sessão vale só na aba do navegador em que você entrou. Numa aba nova, você entra de novo. Para encerrar, use
  sempre "Sair" (seção 9): fechar a aba não substitui o "Sair".
- Quando a sessão acaba, a próxima ação leva de volta à tela de entrada. O que não foi salvo se perde. No
  atendimento, use "Salvar rascunho" de vez em quando.
- Se aparecer "Sessão encerrada: entre de novo", entre de novo. Se repetir, avise a gestão.

## 9. Sair

Clique em "Sair", o ícone no canto de cima, à direita. Saia sempre que deixar o computador, mesmo por pouco tempo:
outra pessoa pode usar o seu acesso sem você saber.

## 10. O que a UNIRG não usa nesta fase

A UNIRG usa nesta fase: Recepção, Pessoas, Agendamentos, Gerar agenda, Manutenção da agenda, Gerar atendimentos,
Atendimentos, Encaminhamentos, Relatórios, Auditoria e Administração. O restante fica de fora:

- A IA dos relatórios e a regulação própria estão desligadas: não aparecem no menu nem nas telas.
- As telas de classificação de risco e de POPs não estão no menu. O acolhimento da recepção ainda mostra a opção
  "Demanda espontânea / urgência (classificação de risco)": não use (veja o [GUIA-RECEPCAO.md](GUIA-RECEPCAO.md)).
- Leitura de documento por foto e consulta ao CADSUS não estão configuradas. Os botões aparecem no cadastro, mas
  respondem com mensagem, como "O CADSUS não está configurado para esta instituição" ou "Os recursos de IA estão
  desativados para esta instituição". Digite os dados.
- Mensagens automáticas por WhatsApp e ditado por voz estão desligados.

## 11. No tablet

- O sistema abre no navegador do tablet, no mesmo endereço, com o mesmo CPF e a mesma senha.
- O menu fica no botão "Abrir menu".
- Em telas estreitas, as tabelas viram cartões, a barra de ações fica presa embaixo e os formulários ocupam a tela.
- Os atalhos de teclado (Ctrl+Enter, Esc, Alt+…) só funcionam com teclado físico.
- Comprovantes e documentos abrem em PDF em outra aba. Se o navegador não abrir a aba, o PDF é baixado e aparece
  "O navegador não abriu outra aba: o PDF foi baixado.".
- Os testes automáticos do projeto abrem as principais telas desta fase no tamanho do tablet, em pé e deitado, num
  navegador de computador. Isso não substitui o aparelho: antes de usar o tablet com pacientes, faça o ensaio do
  [TREINAMENTO.md](TREINAMENTO.md) no aparelho que vai ser usado.

## Atalhos que valem em quase todas as telas

- Ctrl+Enter: salva ou confirma o formulário aberto.
- Esc: fecha o aviso mais novo. Com um formulário aberto, fecha primeiro os avisos que apareceram nele e, depois,
  o formulário.
- Ctrl K: abre a busca de pessoas e telas.

## Dúvidas frequentes

- **Entrei e o menu só tem "Minha conta".** Você está com senha provisória. Troque a senha (seção 3).
- **O menu não tem a tela de que eu preciso.** Confira a unidade e o papel no alto da tela e troque se for o caso
  (seção 6). Se a lotação certa não existir, fale com a gestão.
- **O aviso de erro não some.** É assim mesmo: o erro fica até você ler e fechar no "×" ou com Esc.
- **Fechei a aba sem querer.** Entre de novo. O que foi salvo continua lá; o que não foi salvo se perdeu.
- **Por que o sistema pede motivo para cancelar, remarcar ou desfazer?** O motivo fica no histórico, com quem fez e
  quando.

## Quando pedir ajuda

- Senha, conta bloqueada, lotação, unidade ou papel errado: gestão (no sistema, papel "Gestor Executivo / Diretor
  Técnico").
- Computador, internet, impressora, navegador ou tablet: TI da UNIRG.
- Sistema fora do ar, ou a mesma mensagem de erro para várias pessoas: avise a gestão, que leva à TI. A TI chama a
  operação da plataforma quando o problema é do sistema.
- Dúvida sobre dados pessoais de pacientes: encarregado de dados da UNIRG.
