# Guia da gestão do ambulatório

Na UNIRG, a gestão do ambulatório e a administração da instituição são o mesmo papel no sistema: "Gestor Executivo /
Diretor Técnico". Este guia traz as tarefas de rotina: a agenda, o dia dos atendimentos, os encaminhamentos e os
relatórios. A configuração e as contas (profissionais, unidades, preceptoria, destinos dos encaminhamentos, logotipo,
migração do legado e auditoria) estão no [GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md).

## Para quem é

Para quem responde pela gestão do Ambulatório de Saúde Comunitária da Fundação UNIRG e entra no OmniSaúde com o papel
"Gestor Executivo / Diretor Técnico".

Antes deste guia, leia o [PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md): entrar, primeira senha, trocar a senha, o menu,
a lotação (unidade e papel), os avisos e sair.

O que o seu papel vê no menu, na UNIRG:

| Item do menu | Para que serve | Onde está explicado |
|---|---|---|
| "Início" | A página inicial | [PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md) |
| "Recepção" | A tela da recepção | [GUIA-RECEPCAO.md](GUIA-RECEPCAO.md) |
| "Agendamentos" | Ver os agendamentos, a lista de espera e o absenteísmo | Neste guia |
| "Gerar agenda" | Criar e mudar as agendas | Neste guia |
| "Manutenção da agenda" | Bloqueios, ausências, feriados, agendados afetados e encaixe | Neste guia |
| "Gerar atendimentos" | As chegadas do dia e o fechamento do dia | Neste guia |
| "Pessoas" | Buscar e cadastrar pessoas e unificar cadastros duplicados | [GUIA-RECEPCAO.md](GUIA-RECEPCAO.md); a unificação, neste guia |
| "Encaminhamentos" | Acompanhar os encaminhamentos e manter os destinos | Neste guia e no da administração |
| "Relatórios" | AG02 a AG09, os personalizados e o histórico | Neste guia |
| "Auditoria" | A trilha de auditoria | [GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md) |
| "Administração" | Contas, unidades, preceptoria, logotipo e migração | [GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md) |
| "Validar documento" | Conferir a assinatura digital de um PDF | [PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md), seção 5 |
| "Minha conta" | A sua senha e os seus dados de acesso | [PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md) |

O que o seu papel não faz, de propósito:

- Não marca agendamento. Quem marca é a recepção ([GUIA-RECEPCAO.md](GUIA-RECEPCAO.md)). O profissional marca só o
  encaminhamento interno: ao encaminhar ou depois, em "Agendar" ([GUIA-PROFISSIONAL.md](GUIA-PROFISSIONAL.md),
  seção 8). A gestão faz o encaixe, remaneja e cancela em lote os agendados afetados.
- Não abre prontuário nem registra atendimento. O item "Atendimentos" não aparece para a gestão
  ([GUIA-PROFISSIONAL.md](GUIA-PROFISSIONAL.md)).
- Não emite encaminhamento. Quem encaminha é o profissional. A gestão acompanha e mantém os destinos.
- Não troca o preceptor de um atendimento. A troca fica dentro do atendimento ("Mais" > "Trocar preceptor"), que a
  gestão não abre. Quem troca é o acadêmico ([GUIA-ACADEMICO-PRECEPTOR.md](GUIA-ACADEMICO-PRECEPTOR.md)).

Na UNIRG, a regulação própria está desligada: o item "Regulação" não aparece. Os encaminhamentos externos saem com a
guia de referência para a regulação do município. A IA dos relatórios também está desligada (veja a seção
[IA dos relatórios](#ia-dos-relatórios)).

## O que você vai fazer aqui

1. Gerar as agendas: a grade de cada profissional, a vigência e as versões.
2. Manter as agendas: bloqueios, ausências, feriados, encaixes e os agendados que ficaram fora.
3. Usar "Gerar atendimentos" para registrar as chegadas em lote e fechar o dia.
4. Acompanhar a lista de espera, a vaga oferecida e o absenteísmo.
5. Unificar os cadastros duplicados de pessoas.
6. Acompanhar os encaminhamentos externos: a marcação fora, a realização e a contrarreferência.
7. Gerar os relatórios prontos AG02 a AG09, em tela, PDF, Excel ou CSV.
8. Montar, salvar e compartilhar relatórios personalizados.
9. Repetir um relatório pelo histórico.

Dica sobre os avisos: o aviso de erro fica na tela até você fechar (no "×" ou com a tecla Esc). O aviso de sucesso
some sozinho em 5 segundos.

## Gerar agenda

Menu: "Gerar agenda". A tela tem três abas: "Agendas", "Tipos de vaga" e "Unidades solicitantes".

Como a agenda funciona:

- Cada agenda é de um profissional, numa unidade, com uma ocupação (CBO). A especialidade da agenda é esse CBO.
- O CBO vem da lotação do profissional na unidade. Se ele estiver errado ou faltar, corrija a lotação em
  "Administração" > "Profissionais" (veja o [GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md)).
- A grade tem vigência: vale de uma data ("A partir de") até outra ("Até") ou sem fim.
- Mudar a grade cria uma versão nova. O passado da agenda não muda: a versão nova começa hoje ou depois.
- Cada turno tem um modo: "Hora marcada" (horários com duração) ou "Ordem de chegada (fichas)".

### Criar uma agenda nova

1. Abra "Gerar agenda", aba "Agendas".
2. Clique em "Nova agenda" (atalho: Alt+Shift+N).
3. No quadro "Agenda", escolha o "Profissional" e a "Ocupação (CBO)".
4. Preencha o "Nome da agenda" se quiser. Em branco, o nome fica a ocupação e o nome do profissional.
5. Confira o "Horizonte (dias)": até quantos dias à frente a recepção pode marcar.
6. Em "Encaixes por dia", deixe vazio para não ter limite ou ponha 0 para não aceitar encaixe.
7. Em "Orientações ao paciente", escreva o que sai no comprovante do agendamento (preparo, documentos).
8. No quadro "Vigência", preencha "A partir de" e, se a grade tiver fim, "Até".
9. No quadro "Turnos", clique em "Adicionar turno" e preencha "Dia", "Início", "Fim" e "Modo".
10. Na hora marcada, preencha a duração de cada horário (em minutos) e as vagas por horário. Na ordem de chegada,
    preencha as fichas. Em tela larga, esses campos ficam na coluna "Duração e vagas por horário, ou fichas". Em
    tela menor, cada turno vira um bloco, com os nomes "Duração (min)", "Vagas por horário" e "Fichas".
11. Em "Tipos de vaga e cota do turno N", marque os tipos aceitos (por exemplo, "Primeira consulta" e "Retorno") e
    a cota de cada um.
12. Se outra unidade tiver vagas reservadas, use "Reservas do turno N por unidade solicitante".
13. Para copiar um turno para outros dias da semana, use o botão de repetir na linha do turno (a dica diz
    "Repetir nos dias").
14. Confira a "Prévia das vagas".
15. Clique em "Criar a agenda".

[captura: Gerar agenda, editor da agenda nova com um turno preenchido e a prévia das vagas]

O que conferir:

- A prévia mostra os dias e os horários que a recepção vai ver.
- O plantão que passa da meia-noite são dois turnos (até 24:00 e desde 00:00).
- O quadro "Avisos (não impedem gravar)" mostra pontos para revisar, mas deixa gravar.

### Mudar a grade (versão nova)

1. Na lista de agendas, clique em "Nova versão" na linha da agenda.
2. Mude os turnos, as cotas ou a vigência.
3. Preencha "Motivo da versão nova" (por exemplo, troca de turno do profissional). Ele fica no histórico.
4. Leia o quadro "O que muda nas versões ao gravar". Ele diz, por exemplo, "A versão 2 passa a terminar em ..." ou que
   uma versão que ainda não começou será descartada.
5. Clique em "Gravar a versão nova".
6. Se aparecer que agendados ficaram fora da grade nova, clique em "Ver os agendados afetados" e resolva cada um
   (veja [Agendados afetados](#agendados-afetados-remanejar-ou-cancelar-e-avisar)).

Para ver as versões, clique em "Versões" na linha da agenda. Cada versão aparece como "Em vigor", "Futura",
"Encerrada" ou "Descartada". No mesmo painel ficam "Ver agendamentos", "Parâmetros", "Encerrar" (ou "Reabrir"),
"Copiar" e "Nova versão da grade".

### Parâmetros, cópia e encerramento

- "Parâmetros": muda o nome, o horizonte, os encaixes por dia e as orientações sem criar versão nova. Ao salvar,
  aparece "Parâmetros da agenda salvos.".
- "Copiar": cria uma agenda nova com a grade desta, para outro profissional ou outra ocupação. Preencha
  "Profissional", "Ocupação (CBO)", "Grade a partir de" e, se quiser, "Até".
- "Encerrar": preencha "Encerrar a partir de" e o "Motivo". Hoje: a agenda não marca mais. Data futura: oferece
  vagas até a véspera. Os agendados a partir da data ficam afetados, para remanejar ou cancelar na
  "Manutenção da agenda".
- "Reabrir": a lista abre só com as agendas ativas. Para achar a encerrada, mude a "Situação" da lista para
  "Encerradas" (ou "Todas"). Em "Versões", clique em "Reabrir" e escreva o "Motivo". A agenda volta a ativa, mas sem
  grade: clique em "Gravar a versão nova da grade", confira os turnos e clique em "Gravar a versão nova". Só então
  as vagas voltam.

### Tipos de vaga e unidades solicitantes

- Aba "Tipos de vaga": "Novo tipo" cria um tipo (por exemplo, "Pré-natal"). "Primeira consulta" e "Retorno" são do
  sistema e não se desativam.
- Aba "Unidades solicitantes": "Nova unidade externa" cadastra uma unidade de fora que manda pacientes. Sem o CNES,
  ela fica com um CNES provisório (a letra X e 6 dígitos).

### Erros comuns

| Mensagem | O que fazer |
|---|---|
| "A vigência começa hoje ou depois: o passado da agenda não muda" | Use hoje ou uma data futura em "A partir de". |
| "O fim da vigência é antes do início" | Corrija "Até" ou deixe vazio. |
| "Inclua pelo menos um turno" | Clique em "Adicionar turno". |
| "O fim do turno é antes do início" | Corrija "Início" e "Fim". Passou da meia-noite: faça dois turnos. |
| "A duração do horário é maior que o turno" | Diminua a duração do horário ou aumente o turno. |
| "Escolha pelo menos um tipo de vaga" | Marque um tipo em "Tipos de vaga e cota do turno". |
| "O profissional precisa estar ativo e lotado na unidade" | Confira a conta e a lotação na Administração. |
| "Agenda encerrada: não aceita marcação nem grade nova" | Reabra a agenda e grave a versão nova da grade (veja "Reabrir", acima). |
| "Primeira consulta e retorno não se desativam" | São do sistema: tire só a cota deles na grade. |
| "Tipo de vaga usado por grade em vigor ou futura" | Tire o tipo das grades antes de desativar. |
| "CNES já cadastrado em outra unidade" | A unidade já existe: procure na lista. |

Na "Ocupação (CBO)", a dica "Sem CBO na lotação desta unidade" quer dizer que a lotação do profissional está sem CBO:
corrija na Administração antes de criar a agenda.

## Manutenção da agenda

Menu: "Manutenção da agenda". A tela tem três abas: "Bloqueios e ausências", "Feriados" e "Agendados afetados". No
alto fica o botão "Encaixe" (atalho: Alt+Shift+E).

Regra que vale para tudo nesta tela: o sistema não cancela sozinho quem já estava marcado. Quando um bloqueio, uma
ausência, um feriado, uma grade nova ou um encerramento fecha um horário com gente marcada, essas pessoas vão para a
aba "Agendados afetados". A recepção e a gestão têm essa aba e podem remanejar ou cancelar e avisar. Combine na
UNIRG quem faz (a confirmar com a gestão).

### Bloqueios e ausências

1. Abra a aba "Bloqueios e ausências".
2. Clique em "Novo" (atalho: Alt+Shift+N). Abre a janela "Novo bloqueio ou ausência".
3. Em "O que fecha", escolha "Agenda" (uma agenda), "Profissional (ausência)" (todas as agendas dele na unidade) ou
   "Unidade inteira".
4. Na ausência, escolha o "Tipo da ausência": "Férias", "Licença", "Folga", "Capacitação" ou "Outra ausência".
5. Deixe marcado "Dias inteiros" ou desmarque para informar "Hora do começo (no primeiro dia)" e
   "Hora do fim (no último dia)".
6. Preencha "Primeiro dia", "Último dia" e o "Motivo". O motivo aparece no dia fechado e no aviso às pessoas.
7. Clique em "Salvar". Aparece "Bloqueio registrado." ou "Ausência registrada.".
8. Se aparecer que agendados ficaram fora, clique em "Remanejar ou cancelar e avisar".

[captura: Manutenção da agenda, diálogo Novo bloqueio ou ausência com Profissional (ausência) e Férias]

Para mudar um bloqueio ou uma ausência, clique em "Alterar" na linha. Depois que ele começou, o começo não muda e o
fim não vai para antes de hoje.

Para desfazer, clique em "Desfazer" na linha e escreva o motivo. As vagas voltam a ser oferecidas de hoje em diante;
os dias que já passaram ficam como estavam, e tudo fica no histórico (botão "Histórico" da linha).

| Mensagem | O que fazer |
|---|---|
| "O que já passou do bloqueio não muda: o começo fica, e o fim não vai para antes de hoje" | Mude só o fim (hoje ou depois) e o motivo. |
| "Bloqueio já desfeito" | Atualize a tela: outra pessoa já desfez. |

### Feriados

1. Abra a aba "Feriados".
2. Confira o quadro "Nacionais": os feriados nacionais são calculados pelo sistema (fixos e móveis) e sempre fecham a
   agenda. Você não precisa cadastrar.
3. Para um feriado estadual, municipal ou da instituição, clique em "Novo feriado".
4. Preencha "Data", "Abrangência" ("Estadual", "Municipal" ou "Da instituição") e "Nome".
5. Em "Tipo", escolha "Feriado" ou "Ponto facultativo".
6. No ponto facultativo, aparece "Fecha a agenda neste dia". Sem marcar, ele fica só como lembrete e as vagas
   continuam. O feriado sempre fecha a agenda (essa caixa não aparece).
7. "Só em" uma unidade: sem marcar, vale para todas as unidades.
8. "Repete todo ano na mesma data": para o feriado de data fixa (o aniversário da cidade, o padroeiro).
9. Clique em "Salvar". Aparece "Feriado cadastrado." (ou "Ponto facultativo cadastrado."). Se havia agendados no
   dia, eles aparecem nos afetados.

O quadro "Pontos facultativos nacionais" mostra os do ano. Eles não fecham a agenda sozinhos: use "Cadastrar" no que
a UNIRG decidir fechar.

Antes da primeira marcação real, cadastre os feriados do Tocantins e de Gurupi e decida quais pontos facultativos
fecham o ambulatório.

| Mensagem | O que fazer |
|---|---|
| "Já existe feriado neste dia para esta unidade" | Abra o que já existe e altere, em vez de cadastrar outro. |

### Agendados afetados: remanejar ou cancelar e avisar

1. Abra a aba "Agendados afetados". Ela mostra, de hoje em diante, quem caiu num feriado, bloqueio ou ausência, ficou
   fora da grade nova ou numa agenda encerrada.
2. Use os filtros "Agenda", "Profissional", "De" e "Até". Sem período, vai de hoje até o fim do horizonte de cada
   agenda.
3. Selecione as pessoas (até 200 por vez).
4. Para mudar de horário, clique em "Remanejar". Escolha a "Agenda destino" (a mesma, em outra data, ou outra), o
   "A partir de" (em branco: de agora em diante), o "Canal" ("Recepção", "Telefone" ou "WhatsApp") e o "Motivo".
5. Para desmarcar, clique em "Cancelar e avisar" e preencha "Canal" e "Motivo".
6. Confirme no botão "Remanejar N" (ou "Cancelar N"), em que N é o número de pessoas. O remanejamento usa as
   primeiras vagas livres da agenda destino, na ordem dos horários.
7. No resultado ("Remanejamento feito" ou "Cancelamento feito"), avise cada pessoa: "Copiar a mensagem", "WhatsApp",
   "Copiar todos" ou "Imprimir a lista" (com a coluna "Avisado" para marcar à mão). O botão "WhatsApp" envia da conta
   aberta no aparelho, que pode ser pessoal: até a decisão do encarregado de dados sobre esse botão, avise por
   telefone ou pela lista impressa. A pergunta está nas minutas da LGPD, que vão ao encarregado de dados à parte
   (não ficam neste repositório público).

[captura: Manutenção da agenda, resultado do remanejamento com a lista de quem avisar]

O que conferir:

- Quem não coube aparece em "Não remanejados" e continua nos afetados: tente outra agenda ou data, ou cancele e avise.
- O cancelamento em lote não oferece a vaga à lista de espera (o dia costuma estar fechado).
- O motivo vai no histórico de cada agendamento e na mensagem às pessoas. Escreva um motivo administrativo (por
  exemplo, "agenda suspensa"), sem dado de saúde.

| Mensagem | O que fazer |
|---|---|
| "Até 200 agendamentos por lote" | Selecione menos pessoas e faça em mais de uma vez. |

### Encaixe

O encaixe é uma vaga extra, fora das cotas. Quem marca o encaixe é quem autoriza.

1. Na "Manutenção da agenda", clique em "Encaixe".
2. Preencha "Pessoa", "Agenda", "Data", "Tipo de vaga", "Canal" e "Motivo do encaixe".
3. A "Hora" é opcional. Em branco, vale o início do turno que ainda não acabou.
4. Se a pessoa veio de outra unidade, escolha a "Unidade solicitante".
5. Clique em "Marcar o encaixe". Aparece "Encaixe de (nome) marcado.".

| Mensagem | O que fazer |
|---|---|
| "A agenda já tem os encaixes permitidos neste dia" | Escolha outro dia ou aumente "Encaixes por dia" em "Parâmetros". |
| "O turno do encaixe já acabou" | Escolha outro turno ou outro dia. |

## Gerar atendimentos

Menu: "Gerar atendimentos". É a tela da chegada dos agendados do dia e do fechamento do dia. Cada chegada registrada
abre um atendimento para o profissional. O fechamento lança as faltas de quem não veio.

Quando usar:

- No dia a dia, a recepção registra as chegadas ([GUIA-RECEPCAO.md](GUIA-RECEPCAO.md)).
- A gestão usa esta tela para conferir o dia, registrar chegadas em lote quando precisar e, no fim do dia, resolver
  os atendimentos abertos e fechar o dia.
- O dia passado pode ser consultado e fechado até 7 dias para trás. A chegada só se registra no próprio dia.

### Registrar chegadas em lote

1. Abra "Gerar atendimentos", aba "Chegadas". Confira "Dia", "Profissional" e "Agenda".
2. Use os filtros do dia: "Todos", "A chegar", "Presentes", "Concluídos", "Faltas" e "Cancelados".
3. Marque as pessoas que chegaram ou clique em "Selecionar os a chegar".
4. Clique em "Registrar chegada (N)". Com 10 pessoas ou mais, o sistema pergunta antes.
5. Confira o resumo (por exemplo, "3 chegadas registradas, 1 já tinha chegado e 2 não registradas.").

Para uma pessoa só, use o botão "Chegada" na linha dela.

Para desfazer uma chegada registrada por engano, use "Desfazer chegada" na linha da pessoa e escreva o motivo.
Desfazer é um a um e vale até 7 dias depois. Se algo clínico já aconteceu (por exemplo, registro assinado, prescrição,
exame coletado ou encaminhamento ativo), a tela recusa e diz o motivo: aí o atendimento se encerra no "Fechar o dia".

### Fechar o dia

1. Abra a aba "Fechar o dia".
2. Leia a "Prévia" do dia: "Faltas a lançar", "Ainda no horário", "Abertos do dia" e "Pendentes de antes".
3. No quadro "Atendimentos abertos", decida cada um: "Encerrar", "Cancelar (aberto por engano)",
   "Evasão (saiu sem terminar)" ou "Deixar aberto".
4. Clique no botão de fechar ("Fechar o dia" ou "Lançar as N faltas e fechar o dia") e confirme.
5. Aparece "Dia fechado: N faltas lançadas." e o "Resumo do fechamento".

[captura: Gerar atendimentos, aba Fechar o dia com a prévia e os atendimentos abertos]

O que conferir:

- O fechamento não muda os atendimentos abertos: eles entram no resumo. Resolva antes de fechar.
- Encerrar pela gestão não mexe no registro clínico. Sem registro assinado, o atendimento conta como encerrado sem
  registro.
- Fechar de novo só lança as faltas que faltarem (de quem ainda estava no horário).
- Quem chegar depois do fechamento, no mesmo dia, entra pela "Chegada tardia" (na linha da falta), com o motivo. A
  falta é desfeita e o atendimento é aberto.
- O "Comprovante" de comparecimento sai pela recepção. O papel da gestão não imprime o comprovante.

| Mensagem | O que fazer |
|---|---|
| "Até 200 chegadas por vez" | Selecione menos pessoas e registre em mais de uma vez. |
| "A pessoa já tem atendimento aberto nesta unidade: encerre, cancele ou marque a evasão antes" | Resolva o atendimento em "Fechar o dia", quadro "Atendimentos abertos" (busque pelo nome), e registre a chegada de novo. |
| "Este agendamento já tem atendimento, foi remarcado ou cancelado" | Atualize a tela: a chegada já foi registrada ou o agendamento mudou. |
| "O dia ainda não chegou" | Escolha hoje ou um dia que já passou. |
| "Só os últimos 7 dias" (no campo "Dia") | Escolha hoje ou um dos 7 dias anteriores. Um dia mais antigo não fecha mais. |
| "O dia só se fecha até 7 dias depois" | Feche cada dia dentro de 7 dias. Um dia mais antigo não fecha mais. |
| "A chegada tardia vale só no dia e para a falta sem atendimento nem remarcação" | Em outro dia, a pessoa precisa de um agendamento novo ou de um encaixe. |

## Lista de espera e vaga oferecida

Menu: "Agendamentos", visão "Lista de espera".

1. Abra "Agendamentos" e escolha a visão "Lista de espera".
2. Use o filtro "Situação": "Aguardando e com vaga oferecida", "Aguardando", "Vaga oferecida", "Agendado" ou
   "Desistiu".
3. No item em "Vaga oferecida", leia a linha "Vaga oferecida:". Ela diz o dia, a hora (ou o turno, na ordem de
   chegada) e a agenda.

Como a vaga é oferecida: quando um agendamento é cancelado num horário que ainda não passou, a vaga vai para o
primeiro da lista daquela especialidade (a maior prioridade, depois o mais antigo). O item passa a "Vaga oferecida",
e a recepção liga para a pessoa. O cancelamento em lote dos agendados afetados não oferece a vaga.

A gestão só acompanha a lista. Incluir, agendar e tirar da lista são da recepção: para a gestão, os botões
"Incluir na lista", "Agendar" e "Tirar da lista" não aparecem.

[captura: Agendamentos, Lista de espera com um item em Vaga oferecida]

## Absenteísmo

Menu: "Agendamentos", visão "Absenteísmo". As visões "Dia", "Semana" e "Lista" são as mesmas da recepção
([GUIA-RECEPCAO.md](GUIA-RECEPCAO.md)).

1. Abra "Agendamentos" e escolha a visão "Absenteísmo".
2. Escolha o período em "De" e "Até" (abre com os últimos 30 dias; vai até um ano).
3. Leia, por agenda, as colunas "Agendados", "Faltas", "Taxa de faltas", "Chegaram" e "Sem baixa", e a linha
   "Total".

O que conferir:

- "Agendados" não conta o cancelado nem o remarcado. A "Taxa de faltas" é a parte das faltas lançadas nos agendados.
- "Sem baixa" são os agendados de dias que já passaram sem chegada e sem falta lançada. Eles deixam a taxa menor do
  que é. Quando existem, aparece o aviso "N agendados de dias que passaram estão sem a falta lançada: use a baixa de
  faltas do dia.".
- A gestão resolve pelo "Gerar atendimentos", aba "Fechar o dia" (até 7 dias para trás): o fechamento lança as
  faltas. Para um dia mais antigo, a recepção lança as faltas pela "Baixa de faltas", em "Agendamentos".

## Cadastros duplicados de pessoas

Menu: "Pessoas", aba "Possíveis duplicidades". A aba lista as pessoas com o mesmo nome e a mesma data de nascimento
em mais de um cadastro. A recepção e a gestão podem unificar. Combine na UNIRG quem faz (a recepção aguarda essa
definição).

1. Abra "Pessoas", aba "Possíveis duplicidades".
2. Clique em "Comparar e unificar" no grupo.
3. Na janela "Unificar: (nome)", compare os cadastros: CPF, CNS, mãe, telefone, endereço e a quantidade de registros.
4. Só continue se for a mesma pessoa. Marque o cadastro que fica (ele aparece como "Fica"; os outros, como
   "Será unificado").
5. Clique em "Unificar no selecionado". Aparece "Cadastros unificados; o histórico foi reunido no que ficou".

O que conferir:

- Os campos vazios do cadastro que fica são completados com os dos outros. Nada é apagado: o cadastro unificado passa
  a levar ao que ficou.
- A tela não desfaz a unificação. Na dúvida (gêmeos, homônimos), não unifique: confira os documentos com a pessoa.

## Acompanhar os encaminhamentos

Menu: "Encaminhamentos". As abas são "Enviados", "Recebidos" e "Destinos". A aba "Destinos" (o catálogo) está no
[GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md).

Dois caminhos:

- O encaminhamento interno marca direto nas agendas da instituição. Ele é acompanhado pela agenda e pelo atendimento.
- O encaminhamento externo sai com a guia de referência para a regulação do município. A gestão registra o que a
  regulação e o serviço de destino informarem.

### Achar um encaminhamento

1. Abra "Encaminhamentos", aba "Enviados".
2. Em "Buscar", digite o protocolo (como ENC-2026-000123 ou só o número), o nome ou o CNS da pessoa.
3. Use "Período" ("Últimos 30 dias" ou "Escolher as datas"), "Via" ("Todas", "Interno", "Externo"), "Destino" e
   "Prioridade".
4. Clique no encaminhamento. O painel mostra "Pessoa", "Destino", "Emitido em", "Marcação" (no interno,
   "Agendamento"), "Realizado em", o "Motivo", a "Contrarreferência" e o "Histórico".

As situações são: "Aguardando vaga", "Guia emitida", "Agendado", "Realizado", "Contrarreferência recebida" e
"Cancelado". O interno agendado segue o agendamento: quando a pessoa falta, aparece "Não compareceu"; quando o
agendamento é cancelado, "Agendamento cancelado". Nesses dois casos e no "Aguardando vaga", a recepção ou o
profissional marca em "Agendar"; a gestão não tem esse botão.

### Registrar o acompanhamento do externo

1. No painel do encaminhamento, clique em "Registrar acompanhamento".
2. Em "O que aconteceu", escolha uma opção:
   - "Marcado na regulação do município": preencha "Data e hora marcadas". "Local (o serviço de destino)" e
     "Código na regulação do município" são opcionais.
   - "Desmarcado pela regulação": preencha "Por que foi desmarcado".
   - "Realizado": "Quando foi realizado" é opcional.
   - "Contrarreferência recebida": preencha "O que o serviço de destino devolveu".
   - "Observação": escreva a observação.
3. Clique em "Registrar". Aparece, por exemplo, "Realizado: registrado no encaminhamento ENC-2026-000123.".

[captura: Encaminhamentos, diálogo Registrar o acompanhamento com Marcado na regulação do município]

O que conferir:

- A situação muda: marcado leva a "Agendado"; desmarcado volta a "Guia emitida"; realizado leva a "Realizado"; a
  contrarreferência leva a "Contrarreferência recebida".
- "Imprimir a guia" imprime a guia de novo, se a pessoa perdeu a dela.
- "Cancelar" encerra um encaminhamento aberto: preencha o "Motivo do cancelamento" e clique em
  "Cancelar o encaminhamento". No interno já agendado, o agendamento é desmarcado junto.
- A gestão não agenda o encaminhamento interno: quem marca é a recepção ou o profissional.

| Mensagem | O que fazer |
|---|---|
| "Informe a data e a hora marcadas" | Preencha a data e a hora que a regulação informou. |
| "A realização não pode ser no futuro" | Use a data em que foi realizado, hoje ou antes. |
| "A data marcada não pode ser antes da emissão do encaminhamento (dd/mm/aaaa)" | Confira a data com a regulação. |
| "A realização não pode ser antes da emissão do encaminhamento (dd/mm/aaaa)" | Confira a data com o serviço de destino. |
| A mesma frase com "antes do início do atendimento de origem" | Use a data da mensagem ou depois. O atendimento de origem começou antes da emissão, e a regra conta desse dia. |
| "Escreva o texto" | Preencha o campo de texto da opção escolhida. |
| "Escreva ao menos 3 caracteres" | Escreva um texto mais completo. |
| "Até 40 caracteres" | Encurte o "Código na regulação do município". |

## Relatórios prontos (AG02 a AG09)

Menu: "Relatórios", aba "Relatórios". São os relatórios do "Gestão da Saúde" do sistema anterior, com os mesmos
rótulos. Não existe AG06. O AG08 é a exceção: o sistema anterior não tinha dados dele, e ele foi montado no
OmniSaúde. Se a coordenação quiser outro formato, avise a TI.

Na coluna "Totais", os nomes são os que aparecem no fim de cada grupo do relatório.

| Código | Para que serve | Filtros | Totais |
|---|---|---|---|
| AG02 | Agendamentos por unidade, profissional, agenda e solicitante, com prontuário, telefone e quem marcou | "Dt. Agendamento" (hoje), "Dt. Digitação", "Situação" | "Total por Unidade Realizadora", "Agendamentos por Profissional" |
| AG03 | Agendamentos de cada dia por profissional e unidade | "Período" (este mês), "Situação" | "Total por Data", "Total por Unidade" |
| AG04 | Cotas de cada agenda por dia: oferecidas, utilizadas e restante | "Período Solicitado" (este mês) | "Total Cotas", "Total Cotas Utilizadas", "Total por Unidade Restante", "Total Diário Restante" |
| AG05 | Todos os agendamentos de cada dia, com a hora inicial e a final (um dia por página no PDF) | "Período Solicitado" (este mês) | "Total por Data", "Total por Realizadora", "Total por Solicitante" |
| AG07 | Marcadas x realizadas, por solicitante e especialidade: uma linha por dia, com "Qtde Agendamentos", "Não Executados" e "Executados" | "Período" (este mês) | "Total de Agendamentos por Especialidade", "Total Não Executados", "Total Executados" e o "Total geral" |
| AG08 | Remarcações e remanejamentos feitos no período | "Período" (este mês), "Unidade Realizadora", "Profissional", "Especialidade" | "Reagendamentos por Profissional" e o "Total geral" |
| AG09 | Conferência dos agendados de cada profissional e dos atendimentos sem agenda | "Período" (este mês) | "Total de Agendados", "Total Não Compareceram", "Total Sem Agenda" |

Regras de contagem que mais geram dúvida:

- O AG02 e o AG03 abrem só com os pendentes (agendado e confirmado, sem chegada). Para ver os outros, mude a
  "Situação" ou use o atalho "Qualquer situação".
- O AG05 e a "Qtde Agendamentos" do AG07 contam o cancelado, como o sistema anterior. O remarcado conta só na data
  nova.
- No AG04, o encaixe não ocupa cota e o restante pode ficar negativo.
- No AG07, "Não Executados" é a falta lançada e "Executados" é o atendimento realizado.
- No AG08, o "Período" é a data em que o reagendamento foi feito.
- No AG09, o atendimento sem profissional aparece em "Profissional: Sem profissional".

### Gerar um relatório pronto

1. Abra "Relatórios", aba "Relatórios".
2. Em "Buscar relatórios", digite o código (como AG04) ou uma palavra ("cotas", "faltosos", "conferência").
3. Clique em "Abrir" no relatório.
4. Escolha o período: os atalhos ("Hoje", "Esta semana", "Este mês", "Mês passado"), "Intervalo" ("Data inicial" e
   "Data final") ou "Outros períodos…".
5. Preencha os outros filtros. "Voltar aos padrões" desfaz as mudanças.
6. Clique em "Gerar relatório". O resultado aparece na tela, com os totais de cada grupo. O AG07 e o AG08 têm
   também o "Total geral", no fim.
7. Para baixar, use os botões depois de "Baixar:", no alto do resultado, ao lado do título: "PDF", "Excel" ou
   "CSV". Os mesmos botões aparecem ao lado de "Gerar relatório": eles baixam o arquivo com os filtros, sem gerar
   na tela.

[captura: Relatórios, AG04 gerado na tela com os totais e os botões de baixar]

O que conferir:

- O PDF tem o logotipo da UNIRG no canto esquerdo do cabeçalho de todas as páginas, a instituição, o título, os
  filtros, a emissão e "Página X de Y". O rodapé traz quem gerou.
- Sem logotipo enviado, o cabeçalho do PDF sai só com o nome da instituição. O logotipo é enviado na Administração
  ([GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md)). O Excel e o CSV não levam logotipo.
- Se você mudar um filtro depois de gerar, aparece "Os filtros mudaram depois deste resultado. Gere de novo para
  atualizar.".
- A gestão vê a rede inteira nos relatórios. A recepção vê só a unidade dela.

### Limites e avisos

| Onde | Até quantas linhas |
|---|---|
| Tela | 10.000 |
| PDF | 30.000 (menos, se o relatório tiver muitas colunas ou grupos) |
| Excel (XLSX) | 100.000 |
| CSV | 200.000 |

- Com mais de 10.000 linhas, aparece "A tela mostra só parte das linhas". Os totais são de todas as linhas: baixe o
  arquivo para ver todas.
- Quando o PDF ficaria grande demais, o sistema recusa e diz, por exemplo, "O relatório tem 45.000 linhas e o PDF vai
  até 30.000. Baixe em Excel (XLSX) ou CSV (Excel em português), ou use um período ou filtro menor.". Com muitas
  colunas ou grupos, a frase diz "com estas colunas e grupos". Com um grupo por página, a mensagem é "O PDF teria
  páginas demais (um grupo por página). Baixe em Excel (XLSX) ou CSV, ou use um período menor.".
- O servidor gera um PDF por vez. Se outra pessoa estiver gerando um PDF grande, o seu espera a vez. A espera conta no
  limite de 1 minuto da exportação.

| Mensagem | O que fazer |
|---|---|
| "A consulta demorou demais. Use um período ou filtro menor." | Diminua o período. Se era um PDF, tente de novo em seguida ou baixe em Excel. |
| "O relatório passa do limite de linhas do formato. Use um período ou filtro menor." | Use outro formato ou um período menor. |
| "Não foi possível gerar o relatório. Tente de novo; se continuar, avise o suporte." | Tente de novo. Se repetir, peça ajuda. |
| "Seu papel não tem permissão para esta ação nos relatórios." | Confira o papel ativo em "Trocar unidade ou papel". |
| "Nenhum registro encontrado" | Confira o período e os filtros. |

## Relatórios personalizados

Menu: "Relatórios", aba "Relatórios Personalizados". Aqui ficam os "Modelos de relatório": os seus e os
compartilhados com a instituição.

### Montar um relatório no construtor

1. Abra a aba "Relatórios Personalizados" e clique em "Novo relatório".
2. Em "Fonte de dados", escolha de onde vêm os dados: "Pessoas", "Agendamentos", "Remarcações", "Vagas e cotas",
   "Atendimentos", "Encaminhamentos" ou "Conferência da agenda".
3. Em "Título do relatório", dê um nome que diga o que é.
4. Em "Período", escolha o período e, em "Data usada no período", qual data conta.
5. Em "Tipo e colunas", escolha o "Tipo de relatório": "Analítico (uma linha por registro)" ou
   "Sintético (uma linha por grupo)". Depois escolha as colunas.
6. Em "Filtros", limite o que entra. Todos os filtros valem juntos; num mesmo filtro, os valores valem um ou outro.
7. Em "Grupos e totais", agrupe (até 4 níveis) e escolha os totais.
8. Em "Ordem e limite", escolha a ordem e o "Limite de linhas", se quiser.
9. Confira "Como vai sair" e clique em "Gerar prévia".
10. Se o rodapé mostrar "N itens a corrigir", corrija os campos marcados antes.

[captura: Relatórios Personalizados, construtor com a fonte Agendamentos e a prévia]

O relatório só mostra o que a tela equivalente mostraria ao seu papel. Na UNIRG, a fonte "Solicitações à regulação"
não está disponível, porque a regulação própria está desligada.

Se aparecer um aviso sobre as colunas no PDF (por exemplo, "No PDF, as 14 colunas não cabem na página."), tire
colunas, encurte os títulos ou baixe em Excel ou CSV.

### Salvar, compartilhar e rodar de novo

1. No construtor, clique em "Salvar como modelo".
2. Preencha "Nome do modelo" e, se quiser, a "Descrição" (para que serve, quem usa).
3. Marque "Compartilhar com a instituição" se outras pessoas devem rodar o modelo.
4. Clique em "Salvar". Aparece "Modelo "(nome)" salvo.".

O modelo guarda a fonte, as colunas, os filtros, os grupos e os totais. Um período como "Mês passado" vale a cada vez
que o modelo roda.

Na lista dos modelos:

- "Abrir" roda o modelo. Você pode mudar o período só nesta execução e clicar em "Gerar relatório".
- "Editar" muda o modelo. "Duplicar" cria uma cópia com outro nome ("Nome da cópia").
- "Compartilhar" põe o modelo para a instituição. Quem pode ver relatórios passa a ver e rodar, cada um com o próprio
  acesso (a unidade e os campos do papel de cada um). Só quem criou altera o modelo.
- "Deixar de compartilhar" tira o modelo da instituição.
- "Excluir" apaga o modelo. A exclusão não se desfaz; o histórico das execuções continua.
- A gestão pode também "Deixar de compartilhar" ou "Excluir" o modelo compartilhado de outra pessoa (por exemplo, um
  modelo errado ou que expõe dados demais). Na exclusão, o aviso diz que o modelo "sai da lista de todos, inclusive
  de quem o criou". Combine com quem criou antes.
- Use os filtros "Todos", "Meus" e "Compartilhados" e a busca "Buscar modelos".

| Mensagem | O que fazer |
|---|---|
| "Você já tem um modelo com este nome." | Escolha outro nome. |
| "Só quem criou o modelo pode alterá-lo." | Use "Duplicar" e altere a sua cópia. |

## Histórico de relatórios

1. Em "Relatórios", clique em "Histórico".
2. A gaveta "Histórico de relatórios" mostra o que você gerou e baixou, do mais novo para o mais antigo.
3. Use "Buscar no histórico" (pelo título do relatório).
4. Cada item mostra a data, a ação ("Gerado na tela" ou "Baixado em" um formato), o período, a origem ("Relatório
   pronto", "Modelo" ou "Construtor") e a fonte.
5. Clique em "Repetir" para abrir o relatório com os mesmos filtros daquela vez.
6. No relatório pronto, aparece "O relatório abriu com os filtros da execução. Gere de novo para ver os dados de
   agora.". Clique em "Gerar relatório". No que foi feito no construtor, aparece "O relatório abriu no construtor
   com o que foi usado. Gere a prévia para ver os dados de agora.". Clique em "Gerar prévia". O modelo abre direto,
   pronto para gerar.

O que conferir: o relatório repetido traz os dados de agora, não os da época. Use "Carregar mais" para ver itens
mais antigos.

## IA dos relatórios

Na UNIRG, a IA dos relatórios está desligada: para ligar, a instituição decide quem contrata o provedor, o encarregado
de dados dá o aval, a avaliação é feita e a operação da plataforma liga. A pergunta sobre a IA está nas minutas da
LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público).

## Dúvidas frequentes

**Por que não consigo marcar um paciente?** O papel da gestão não marca. A recepção marca; o profissional marca só o
encaminhamento interno. A gestão faz o encaixe, remaneja e cancela os afetados.

**Fechei um dia por engano numa agenda. Os agendados foram cancelados?** Não. Bloqueio, ausência, feriado, grade nova
e encerramento não cancelam ninguém. Os agendados vão para "Agendados afetados". Se foi engano, desfaça o bloqueio
(ou reabra a agenda e grave a versão nova da grade) e confira os afetados.

**Por que o profissional não aparece em "Nova agenda"?** Ele precisa estar ativo e lotado na unidade, com CBO na
lotação. Confira na Administração.

**O ponto facultativo fecha a agenda?** Só se você cadastrar com "Fecha a agenda neste dia" marcado. Os feriados
fecham sempre: os nacionais e os que você cadastra (estadual, municipal ou da instituição).

**Por que o AG02 veio com poucos agendamentos?** Ele abre só com os pendentes do dia. Mude a "Dt. Agendamento" e a
"Situação".

**Por que o PDF foi recusado e o Excel não?** O PDF tem limite menor de linhas e de peso. Baixe em Excel ou CSV, ou
use um período menor.

**Por que o logotipo não saiu no PDF?** O logotipo ainda não foi enviado, ou o PDF foi baixado antes do envio. Os PDFs
já baixados não mudam.

**Posso ver a regulação ou a IA?** Não na UNIRG. As duas estão desligadas pela operação da plataforma.

## Quando pedir ajuda

- A tela mostra "Não foi possível gerar o relatório" várias vezes seguidas: avise a TI.
- Um número do AG não bate com o que você conferiu à mão: anote o relatório, os filtros e o número esperado e avise a
  TI. Nas primeiras semanas, confira os AG com o sistema anterior.
- Um profissional, uma unidade ou uma lotação está errada e você não consegue corrigir: veja o
  [GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md) ou avise a TI.
- Você precisa ligar a regulação própria ou a IA dos relatórios: fale com a operação da plataforma, depois da decisão
  da instituição e do encarregado de dados.
- Dúvida sobre dado pessoal (quem pode ver, o que sai num relatório): fale com o encarregado de dados.
- Para treinar a equipe, use o [TREINAMENTO.md](TREINAMENTO.md). Para o dia da troca do sistema, use o
  [VIRADA.md](VIRADA.md).
