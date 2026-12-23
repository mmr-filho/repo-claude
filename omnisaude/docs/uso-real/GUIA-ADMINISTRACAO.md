# Guia da administração da instituição

Na UNIRG, a administração da instituição e a gestão do ambulatório são o mesmo papel no sistema: "Gestor Executivo /
Diretor Técnico". Este guia traz a configuração e as contas: profissionais, lotações, preceptoria, unidades,
especialidades, destinos dos encaminhamentos, logotipo, segurança, migração do legado e auditoria. As tarefas de
rotina (agenda, fechamento do dia, encaminhamentos e relatórios) estão no [GUIA-GESTAO.md](GUIA-GESTAO.md).

## Para quem é

Para quem administra o OmniSaúde no Ambulatório de Saúde Comunitária da Fundação UNIRG, com o papel "Gestor Executivo
/ Diretor Técnico". O primeiro gestor é criado pela operação da plataforma, junto com a instituição. Os outros
profissionais são cadastrados por você, neste guia.

Antes deste guia, leia o [PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md): entrar, primeira senha, trocar a senha, o menu,
a lotação (unidade e papel), os avisos e sair.

Onde ficam as tarefas deste guia:

| Item do menu | Abas ou partes usadas aqui |
|---|---|
| "Administração" | "Profissionais", "Unidades", "Preceptoria", "Importar do CNES", "Segurança", "Instituição", "CID-10", "Migração do legado" |
| "Encaminhamentos" | "Destinos" |
| "Auditoria" | "Trilha de auditoria" |

A aba "Integrações" (a RNDS) também aparece, mas o envio à RNDS é ligado pela plataforma depois do credenciamento e
não faz parte do uso da UNIRG nesta fase (a confirmar).

## O que você vai fazer aqui

1. Conferir a unidade e o CNES dela.
2. Cadastrar os profissionais, com os papéis, as lotações e o CBO de cada um.
3. Entregar a senha provisória, desbloquear contas e desativar quem saiu.
4. Habilitar os preceptores e escolher o preceptor padrão de cada acadêmico.
5. Manter o catálogo de destinos dos encaminhamentos.
6. Enviar o logotipo da UNIRG para os PDFs dos relatórios.
7. Escolher os papéis que usam a verificação em duas etapas.
8. Carregar a tabela CID-10.
9. Acompanhar a migração do legado, quando ela for liberada.
10. Consultar a trilha de auditoria.
11. Saber o que só a operação da plataforma liga.

Ordem sugerida antes do primeiro dia de uso real:

1. Unidade e CNES.
2. Profissionais e lotações (com o CBO certo).
3. Preceptoria.
4. Destinos dos encaminhamentos internos e dos serviços.
5. Logotipo.
6. Tabela CID-10.
7. Verificação em duas etapas por papel.
8. Agendas e feriados ([GUIA-GESTAO.md](GUIA-GESTAO.md)).

## Profissionais (contas de acesso)

Menu: "Administração", aba "Profissionais".

A lista mostra cada profissional com as lotações, o "Último acesso" (ou "Nunca acessou") e os selos "Ativo",
"Desativado", "Senha provisória", "Bloqueado" e "2FA". Use "Buscar" (nome ou CPF), "Unidade", "Papel" e
"Mostrar desativados".

[captura: Administração, aba Profissionais com a lista e os selos]

### Papéis usados na UNIRG

O papel define o que a pessoa vê e faz. A lotação é o par unidade e papel, com o CBO.

| Quem é | Papel no sistema |
|---|---|
| Recepção | "Recepção / Acolhimento" |
| Médico | "Corpo Clínico / Médico" |
| Enfermagem | "Enfermagem / Triagem" |
| Outras profissões de saúde (psicologia, nutrição, fisioterapia e outras) | "Equipe Multiprofissional" |
| Acadêmico em estágio | "Acadêmico (estágio supervisionado)" |
| Gestão e administração | "Gestor Executivo / Diretor Técnico" |

O preceptor não é um papel: é um médico, uma enfermeira ou um profissional da equipe multiprofissional habilitado na
aba "Preceptoria".

A lista "Papel" mostra também papéis de outros serviços da rede (vigilância, endemias, farmácia, faturamento e
outros). Na UNIRG, use só os da tabela acima. Se precisar de outro, fale antes com a TI.

### Cadastrar um profissional

Antes de cadastrar quem vai usar o sistema, confira se a pessoa assinou o termo de confidencialidade. Sem o termo,
não crie a conta. O modelo do termo está nas minutas da LGPD, que vão ao encarregado de dados à parte (não ficam
neste repositório público). Quem já saiu e só é cadastrado por causa das agendas do legado entra e é logo desativado
([VIRADA.md](VIRADA.md), etapa D-15).

1. Na aba "Profissionais", clique em "Novo profissional".
2. Preencha "CPF" e "Nome completo". "Cartão SUS (CNS)", "Nome social", "E-mail" e "Telefone" são opcionais.
3. Em "Lotações", já vem uma linha com a unidade em que você está. Confira a unidade e escolha o papel ("Papel…").
4. Só clique em "Adicionar" para uma segunda lotação (outra unidade ou outro papel). Uma linha a mais sem unidade,
   papel e CBO deixa o botão "Cadastrar e gerar senha" apagado: tire a linha sobrando pelo ícone da lixeira, no fim
   da linha ("Remover lotação").
5. Preencha o "CBO" com 6 dígitos (ex.: 225125 médico clínico, 223505 enfermeiro). O papel define as permissões; o
   CBO vai para o faturamento e diz a especialidade da agenda.
6. Para médicos e outros profissionais com conselho, preencha o "Conselho" (no formato "CRM-TO 1234").
7. Clique em "Cadastrar e gerar senha".
8. A janela "Profissional cadastrado" mostra a senha provisória uma única vez. Clique no ícone de copiar, ao lado
   da senha ("Copiar senha"), ou anote. Aparece "Senha copiada".
9. Entregue ao profissional, em mãos: a instituição, o CPF dele e a senha. Ele troca a senha no primeiro acesso.
   Na preparação da virada, as contas são criadas antes (D-15 a D-8) e as senhas são entregues em D-3: não guarde a
   senha da criação; na entrega, gere outra com o botão "Senha" ([VIRADA.md](VIRADA.md), etapa D-3).

[captura: Administração, diálogo Novo profissional com uma lotação preenchida]

O que conferir:

- O botão "Cadastrar e gerar senha" só funciona com o nome (5 caracteres ou mais), o CPF (11 dígitos) e cada lotação
  com unidade, papel e CBO de 6 dígitos.
- Entregue a senha em mãos ou por um canal seguro. Não deixe a senha escrita no computador da recepção.
- Se o profissional atende em mais de uma unidade ou com mais de um papel, adicione uma lotação para cada par. Ele
  escolhe em "Trocar unidade ou papel" ([PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md)).
- No acadêmico, o CBO é o da profissão do curso. É ele que liga o acadêmico aos preceptores da mesma profissão (veja
  [Preceptoria](#preceptoria-preceptores-e-preceptor-padrão)).

### Mudar os dados ou as lotações

1. Clique em "Editar" na linha do profissional.
2. Mude o que precisar. O CPF não muda.
3. Para tirar uma lotação, clique no ícone da lixeira, no fim da linha dela ("Remover lotação"). O ícone fica
   apagado quando o profissional tem uma lotação só. A lotação removida fica inativa; o histórico é preservado.
4. Clique em "Salvar". Aparece "Profissional atualizado".

Atenção: o profissional sem lotação ativa na unidade da agenda tem o dia da agenda fechado. Os agendados dele vão
para os "Agendados afetados" da "Manutenção da agenda" ([GUIA-GESTAO.md](GUIA-GESTAO.md)).

### Senha esquecida e conta bloqueada

A conta fica bloqueada por 15 minutos depois de 5 tentativas de senha erradas. A lista mostra o selo "Bloqueado".

Na tela de entrada, a pessoa vê "Conta bloqueada por tentativas inválidas até" e uma hora num formato técnico, no
horário de Greenwich (por exemplo, "2026-12-22T17:35:12.345Z"). Em Gurupi, são 3 horas a menos: no exemplo, 14:35.

Para liberar antes ou para uma senha esquecida:

1. Na linha do profissional, clique em "Senha" (gera uma senha provisória e desbloqueia a conta).
2. Na janela "Redefinir senha", clique em "Confirmar".
3. A janela "Senha provisória gerada" mostra a nova senha uma única vez. Use o ícone de copiar ("Copiar senha") ou
   anote, e entregue ao profissional.

A sua própria senha você troca em "Minha conta", não aqui.

### Desativar e reativar

1. Clique em "Desativar" na linha do profissional.
2. Leia o aviso: ele perde o acesso imediatamente, inclusive nas sessões abertas. O histórico de atendimentos é
   preservado.
3. Clique em "Confirmar". Aparece "Profissional desativado".
4. Para devolver o acesso, marque "Mostrar desativados" e clique em "Reativar".

Cuidado ao reativar: se a conta foi desativada por suspeita de uso por outra pessoa ou de senha vazada, não reative
por conta própria. Siga o plano de resposta a incidentes, uma das minutas da LGPD, que vão ao encarregado de dados à
parte (não ficam neste repositório público). No dia em que alguém sai do serviço, use "Desativar", e não só tire a
lotação.

O sistema não tem um botão "Bloquear": para tirar o acesso de alguém, use "Desativar". As agendas do profissional
desativado ficam fechadas, e os agendados dele vão para os afetados: remaneje ou cancele e avise.

### Autenticador perdido (2FA)

Se o profissional perdeu o aparelho com o aplicativo autenticador:

1. Clique em "2FA" na linha dele (remove o autenticador).
2. Na janela "Remover autenticador", clique em "Confirmar".
3. Aparece "Autenticador removido: o profissional configura outro no próximo acesso".

Se o papel dele estiver marcado em "Verificação em duas etapas por papel" e ele tiver uma lotação só, ele não consegue
entrar para configurar: siga o "Cuidado" daquela seção.

### Erros comuns

| Mensagem | O que fazer |
|---|---|
| "CPF inválido" | Confira os 11 dígitos do CPF. |
| "Cartão SUS inválido" | Confira o CNS ou deixe em branco. |
| "Registro duplicado" | O CPF já tem conta. Marque "Mostrar desativados", busque pelo CPF e reative ou edite. |
| "Informe pelo menos uma lotação (unidade e papel)" | Adicione uma lotação. |
| "Mesma unidade e papel informados duas vezes" | Remova a lotação repetida. |
| "Unidade inexistente ou desativada" | Reative a unidade ou escolha outra. |
| "Unidade externa: só solicitante (sem agenda nem lotação)" | A unidade externa não recebe lotação. Escolha uma unidade da UNIRG. |
| "Você não pode desativar a própria conta" | Peça a outro gestor ou à operação da plataforma. |
| "Não é possível remover a lotação em uso nesta sessão" | Troque de lotação em "Trocar unidade ou papel" e tente de novo. |
| "Troque a própria senha em Minha conta" | Use "Minha conta". |
| "Não foi possível copiar; anote a senha" | Anote a senha à mão antes de fechar a janela. |

## Preceptoria: preceptores e preceptor padrão

Menu: "Administração", aba "Preceptoria". O acadêmico registra o atendimento e o preceptor confere e assina. Sem
preceptor habilitado, o registro do acadêmico fica aguardando e ninguém confere.

A aba mostra só as lotações de médico, enfermagem, equipe multiprofissional e acadêmico da unidade em que você está.
Se a UNIRG tiver mais de uma unidade, troque a unidade em "Trocar unidade ou papel" antes.

1. Use os filtros "Todas", "Preceptores" e "Acadêmicos" e a busca "Buscar pelo nome".
2. Para cada profissional que supervisiona (médico, enfermagem ou equipe multiprofissional), marque
   "Preceptor habilitado". Aparece "(nome) habilitado como preceptor.".
3. Para cada acadêmico, escolha o "Preceptor padrão". Ele é sugerido quando o acadêmico assume um atendimento.
4. Aparece "Preceptor padrão de (acadêmico): (preceptor).".

[captura: Administração, aba Preceptoria com um preceptor habilitado e o preceptor padrão de um acadêmico]

O que conferir:

- O preceptor padrão precisa ser da mesma profissão do acadêmico. A profissão sai dos 4 primeiros dígitos do CBO da
  lotação (ex.: 2251, 2252 e 2253 são medicina; 2235 é enfermagem).
- Se aparecer "Nenhum preceptor habilitado da mesma profissão nesta unidade", habilite um preceptor da profissão ou
  corrija o CBO do acadêmico em "Profissionais".
- Um preceptor que deixou de valer aparece com "(não elegível)". Escolha outro.
- A lotação inativa aparece com o selo "Lotação inativa" e não pode ser habilitada.
- O acadêmico pode escolher outro preceptor elegível no dia; o padrão é só a sugestão.

O dia a dia do acadêmico e do preceptor está no [GUIA-ACADEMICO-PRECEPTOR.md](GUIA-ACADEMICO-PRECEPTOR.md).

## Unidades e CNES

Menu: "Administração", aba "Unidades". São os estabelecimentos com o código CNES. Os profissionais são lotados nas
unidades.

### Conferir ou corrigir a unidade

1. Na aba "Unidades", clique em "Editar" na linha da unidade (ou em "Nova unidade" para uma nova).
2. Confira "Nome", "Tipo", "CNES" (7 dígitos), "Código IBGE do município" (6 ou 7 dígitos), "Telefone", "E-mail",
   "Horário de funcionamento" e "Endereço".
3. Clique em "Salvar". Aparece "Unidade atualizada" (ou "Unidade cadastrada").

O selo "Pendente" quer dizer que a unidade foi criada sem o número do CNES (o campo fica com 0000000). Informe os
7 dígitos aqui ou pela importação do CNES.

### Completar pela importação do CNES

1. Abra a aba "Importar do CNES", quadro "Estabelecimentos do CNES".
2. Em "Código IBGE do município", use o de Gurupi: 1709500.
3. Clique em "Buscar no CNES". O sistema busca no Cadastro Nacional (DATASUS) e compara com as unidades cadastradas.
4. Se houver unidade pendente, escolha qual estabelecimento é ela em "Estabelecimento do CNES da unidade (nome)".
5. Atenção: a lista já vem com todos os estabelecimentos públicos novos de Gurupi marcados (postos, hospital e
   outros). Cada um que ficar marcado vira uma unidade da UNIRG no sistema. Desmarque a caixa do alto da tabela
   ("Selecionar visíveis") para limpar tudo.
6. Marque só os estabelecimentos da UNIRG e confira o número no botão. Clique em "Aplicar N selecionada(s)". Nada é
   alterado antes de você aplicar.

[captura: Administração, Importar do CNES com a comparação dos estabelecimentos]

### Desativar uma unidade

Ao clicar em "Desativar", o sistema avisa: "A unidade deixa de aparecer nas lotações e nas agendas." Não desative a
unidade em que você está (aparece "Não é possível desativar a unidade da sessão atual"). O aviso também fala da
notificação negativa da vigilância: isso não se aplica à UNIRG.

Para trazer de volta uma unidade desativada, marque "Mostrar desativadas" e clique em "Reativar".

As unidades de fora que mandam pacientes (unidades solicitantes) são cadastradas em "Gerar agenda", aba "Unidades
solicitantes" ([GUIA-GESTAO.md](GUIA-GESTAO.md)).

| Mensagem | O que fazer |
|---|---|
| "Registro duplicado" | O CNES já está em outra unidade. Marque "Mostrar desativadas", ache a unidade e edite ou reative. |
| "Não é possível desativar a unidade da sessão atual" | Troque de unidade em "Trocar unidade ou papel" antes de desativar. |
| "Código IBGE do município deve ter 6 ou 7 dígitos" | Use o código de Gurupi: 1709500. |
| "Não foi possível consultar o CNES agora (DATASUS fora do ar ou sem rede). Tente de novo em instantes." | Tente de novo mais tarde. Se continuar, avise a TI. |
| "Escolha o tipo das unidades marcadas em laranja." | Na linha marcada em laranja, escolha o "Tipo no OmniSaúde", ou desmarque a linha se ela não é da UNIRG. |

## Especialidades

O OmniSaúde não tem um cadastro separado de especialidades. A especialidade é o CBO:

- A agenda tem a especialidade do CBO da lotação do profissional na unidade. Para mudar a especialidade de alguém,
  corrija o CBO da lotação em "Profissionais".
- O destino interno de encaminhamento tem um CBO: ele marca nas agendas com esse CBO.
- A lista de espera e os relatórios agrupam a especialidade pelo CBO das agendas.

Confira o CBO de cada lotação antes de gerar as agendas. Um CBO errado põe a agenda na especialidade errada e
quebra os encaminhamentos internos.

## Destinos dos encaminhamentos

Menu: "Encaminhamentos", aba "Destinos". É o catálogo para onde a equipe encaminha. A UNIRG já começa com as 13
especialidades com protocolo, como destinos externos. A gestão cadastra os destinos internos e os serviços.

- Interno: marca direto nas agendas da instituição com o CBO do destino.
- Externo: sai com a guia de referência para a regulação do município.

### Cadastrar um destino

1. Abra "Encaminhamentos", aba "Destinos", e clique em "Novo destino".
2. Preencha o "Nome", como aparece no Encaminhar e na guia (ex.: Cardiologia).
3. Confira o "Código", sugerido pelo nome (letras maiúsculas, números e _, até 30). Depois de salvo, ele não muda.
4. Em "Via", escolha "Interno" ou "Externo".
5. Em "Tipo", escolha "Especialidade" ou "Serviço".
6. Se houver, escolha o "Protocolo de encaminhamento" (os critérios e os exames que o Encaminhar mostra) ou
   "Sem protocolo".
7. No interno, preencha o "CBO" (6 dígitos) e escolha o "Tipo de vaga". Em "Unidade das agendas", deixe
   "A unidade de quem encaminha" ou escolha uma unidade.
8. Em "Ordem na lista" (opcional, de 0 a 9999), defina a posição. Vazio vai para o fim.
9. Em "Orientações" (opcional), escreva o que aparece no Encaminhar e na guia (ex.: levar os exames dos últimos
   6 meses).
10. Clique em "Cadastrar". Aparece "Destino (nome) cadastrado.".

[captura: Encaminhamentos, aba Destinos, diálogo Novo destino com Via Interno]

O que conferir:

- No destino interno, a linha mostra quantas agendas ativas têm o CBO dele. "Nenhuma agenda ativa: o encaminhamento
  fica aguardando vaga" quer dizer que falta agenda com esse CBO.
- Para tirar um destino do Encaminhar, clique em "Desativar" e confirme. Os encaminhamentos já feitos continuam, com o
  destino como estava na emissão. "Reativar" traz de volta.
- Use os filtros "Ativos", "Desativados" e "Todos", o filtro "Via" ("Todas", "Interno" ou "Externo") e a busca
  "Buscar destino" (nome, código, CBO ou ocupação).

| Mensagem | O que fazer |
|---|---|
| "Já existe destino com este código" | Use outro código ou edite o destino que já existe. |
| "O interno precisa do CBO das agendas em que marca" | Preencha o "CBO". |
| "Escolha o tipo de vaga em que o encaminhamento marca" | Escolha o "Tipo de vaga". |
| "CBO de 6 dígitos" | Confira o CBO. |
| "Código em maiúsculas, sem acento nem espaço (até 30)" | Corrija o código. |

## Logotipo da instituição

Menu: "Administração", aba "Instituição", quadro "Logotipo dos relatórios". O logotipo sai no canto esquerdo do
cabeçalho de todas as páginas dos PDFs dos relatórios (os prontos e os personalizados).

1. Prepare o arquivo: PNG ou JPEG, até 300 KB e até 600 pixels no lado maior. Prefira o PNG com fundo transparente,
   mais largo que alto.
2. Em "Arquivo do logotipo", escolha o arquivo.
3. Clique em "Enviar logotipo" (ou "Trocar logotipo", se já houver um).
4. Aparece "Logotipo salvo. Os próximos PDFs dos relatórios já saem com ele.".
5. Confira a prévia e a linha com o formato, o tamanho em pixels e em KB, quando e por quem foi enviado.
6. Gere um relatório em PDF para ver o resultado ([GUIA-GESTAO.md](GUIA-GESTAO.md)).

[captura: Administração, aba Instituição com a prévia do logotipo]

Para remover: clique em "Remover" e, no diálogo "Remover o logotipo?", clique em "Remover". Aparece "Logotipo
removido.". Os próximos PDFs saem só com o nome da instituição. Os PDFs já baixados não mudam.

As mensagens abaixo aparecem embaixo do campo "Arquivo do logotipo", e não no canto da tela. O formato e o tamanho
do arquivo são conferidos assim que você escolhe o arquivo; os pixels e a leitura da imagem, ao enviar. O sistema
reconhece o PNG e o JPEG pelo conteúdo do arquivo, e não pela terminação do nome.

| Mensagem | O que fazer |
|---|---|
| "Envie um arquivo PNG ou JPEG." | Salve a imagem como PNG ou JPEG. |
| "O arquivo tem N KB; o limite é 300 KB." | Reduza o arquivo e envie de novo. |
| "A imagem tem L × A pixels; o limite é 600 pixels no lado maior. Reduza a imagem e envie de novo." | Diminua a imagem. |
| "Não foi possível ler a imagem. Salve de novo como PNG ou JPEG e envie." | Abra num editor de imagem e salve de novo. |
| "Escolha o arquivo do logotipo." | Escolha o arquivo antes de enviar. |

## Verificação em duas etapas por papel

Menu: "Administração", aba "Segurança", quadro "Verificação em duas etapas por papel".

1. Antes de marcar, peça a cada pessoa do papel que ative a verificação em "Minha conta"
   ([PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md), seção 4). Confira o selo "2FA" na aba "Profissionais".
2. Marque os papéis que vão usar o aplicativo autenticador. Quem já ativou informa o código a cada login.
3. Clique em "Salvar". Aparece "Regra de 2FA atualizada".

Cuidado: quem tem uma lotação só num papel marcado e ainda não ativou o aplicativo não consegue entrar. A tela de
entrada mostra "Este papel exige verificação em duas etapas: configure o autenticador para continuar" e não oferece
a configuração. Só quem tem mais de uma lotação configura ali, na tela "Onde você está trabalhando agora?". Se alguém
ficar preso: desmarque o papel e salve, peça que a pessoa entre e ative em "Minha conta", e marque o papel de novo.

O sistema recomenda a verificação para gestão, faturamento, farmácia e corpo clínico. Na UNIRG, a decisão de quais
papéis marcar é da instituição. Antes de marcar, confira se as pessoas têm celular com o aplicativo.

## Tabela CID-10

Menu: "Administração", aba "CID-10". Carregue antes do primeiro atendimento.

1. Se aparecer "Tabela CID-10 não carregada", consiga o arquivo CID10CSV.ZIP do DATASUS (a TI pode ajudar).
2. Em "Carregar o arquivo do DATASUS", escolha o arquivo em "Arquivo CID10CSV.ZIP" (até 10 MB).
3. Clique em "Carregar a tabela". Aparece "Tabela CID-10 carregada".

Sem a tabela, os campos do CID aceitam só o código digitado, sem a busca por nome.

## Migração do legado

Menu: "Administração", aba "Migração do legado". Só a gestão vê esta aba.

As etapas são: "Entidade", "Modelo", "Arquivo", "Mapeamento", "Prévia", "Aplicação" e "Conferência". A ordem das
entidades é: "Pessoas", depois "Agendas", depois "Cotas do dia" e "Agendamentos", depois "Atendimentos" e, por fim,
"Encaminhamentos".

O quadro "Histórico" mostra as importações mais recentes, com quem enviou e aplicou. O arquivo é apagado depois de
aplicado; a conferência fica.

Importante: na UNIRG, não importe nada antes de o encarregado de dados ser definido e dar o aval. Também não importe
arquivos de ensaio na UNIRG: os dados fictícios ficariam misturados aos reais. O ensaio é feito fora da UNIRG (no
computador da equipe do OmniSaúde, numa instituição só para o ensaio e, na turma de administração, na instituição de
treino); o passo a passo está no [ENSAIO-IMPORTACAO.md](ENSAIO-IMPORTACAO.md), seção 12. O dia da troca do sistema
está no [VIRADA.md](VIRADA.md).

## Auditoria

Menu: "Auditoria". A tela "Trilha de auditoria" mostra o registro das ações feitas no sistema, encadeado por um
código de conferência (SHA-256).

1. Abra "Auditoria".
2. Veja o resultado da conferência: "Cadeia íntegra" (com quantas entradas foram conferidas) ou "Cadeia interrompida
   na entrada #N".
3. Clique em "Verificar de novo" para conferir outra vez.
4. No quadro "Entradas recentes", leia as colunas "#", "Quando", "Quem", "Ação", "Entidade", "IP", "2FA" e
   "Hash / anterior".

O que dá para consultar: quem fez cada ação, quando, em que tipo de registro, de qual endereço de rede e se a pessoa
usou a verificação em duas etapas. O conteúdo clínico não fica na trilha: só o hash dele.

Limite: a tela mostra só as entradas mais recentes (até 200), sem busca nem filtro. Para uma consulta mais antiga ou
de uma pessoa específica, peça à TI.

Se aparecer "Cadeia interrompida", não tente corrigir: avise a TI e a segurança da informação no mesmo dia.

## O que só a operação da plataforma liga

Algumas chaves não ficam na tela da instituição. Quem liga é a operação da plataforma, a pedido da instituição:

| O quê | Situação na UNIRG | O que é preciso |
|---|---|---|
| Regulação própria | Desligada: os externos saem com a guia para a regulação do município | Decisão da instituição |
| IA dos relatórios | Desligada | Decisão de quem contrata o provedor, aval do encarregado de dados e avaliação |
| Módulos do menu (ex.: Faturamento) | Só os da Fase 1 ligados | Decisão da instituição |
| Tabela SIGTAP (procedimentos) | A carga pela tela fica no Faturamento, desligado | A TI configura a carga automática, ou a plataforma liga o módulo |
| Envio à RNDS | Fora desta fase (a confirmar) | Credenciamento na RNDS |
| Acesso do primeiro gestor | Criado com a instituição | A operação da plataforma recupera, se todo gestor perder o acesso |

Para a IA dos relatórios, veja a seção "IA dos relatórios" do [PUBLICACAO.md](../PUBLICACAO.md). Para o acesso do
gestor, a operação da plataforma segue a seção "Nova instituição e recuperação do acesso do gestor" do mesmo
documento. A pergunta sobre a IA está nas minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste
repositório público).

## Dúvidas frequentes

**Esqueci a minha senha de gestor. O que faço?** Peça a outro gestor da UNIRG para gerar uma senha provisória em
"Senha". Se não houver outro gestor, peça à operação da plataforma.

**Dá para ter dois gestores?** Sim. Cadastre outro profissional com o papel "Gestor Executivo / Diretor Técnico".
Assim um recupera o acesso do outro.

**Um profissional saiu da UNIRG. Apago a conta?** Não há apagar: use "Desativar". O histórico fica preservado. Antes,
em "Gerar agenda", encerre as agendas dele. A agenda não muda de profissional: se outro assumir, use "Copiar" para
criar a agenda do substituto com a mesma grade. Os agendados dele viram "Agendados afetados": remaneje para a agenda
nova ou cancele e avise ([GUIA-GESTAO.md](GUIA-GESTAO.md)).

**Um profissional mudou de especialidade. O que muda?** Corrija o CBO da lotação em "Profissionais". As agendas
existentes continuam com o CBO de antes: confira em "Gerar agenda" se é preciso uma agenda nova.

**Dá para cadastrar muitos profissionais de uma vez?** A aba "Importar do CNES" tem "Profissionais por planilha".
Com "Criar acessos (senha provisória) para quem tem CPF" marcado, o sistema mostra as senhas uma única vez e oferece
"Baixar CSV" com nome, CPF e senha. Se usar, entregue as senhas e apague o arquivo baixado logo depois. Para poucas
pessoas, prefira o cadastro um a um.

**Por que o acadêmico não vê o preceptor que eu queria?** O preceptor precisa estar habilitado, ativo na mesma
unidade e ser da mesma profissão (o CBO). Confira as duas lotações.

**Posso mudar o código de um destino?** Não. Os encaminhamentos guardam o destino pelo código. Se precisar, desative o
destino e cadastre outro.

**O logotipo não aparece no Excel.** Está certo: o logotipo sai só no PDF.

## Quando pedir ajuda

- "Cadeia interrompida" na Auditoria: avise a TI e a segurança da informação no mesmo dia.
- Todos os gestores perderam o acesso: peça à operação da plataforma.
- Precisa ligar a regulação própria, a IA dos relatórios, outro módulo ou o envio à RNDS: a instituição decide e pede
  à operação da plataforma.
- A importação do CNES não responde ou traz dados estranhos: avise a TI.
- Antes de qualquer migração com dados reais: fale com o encarregado de dados e com a TI.
- Dúvida sobre quem pode ver um dado pessoal: fale com o encarregado de dados.
- Para treinar a equipe, use o [TREINAMENTO.md](TREINAMENTO.md).
