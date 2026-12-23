# Guia rápido da recepção

## Para quem é

Para quem trabalha na recepção do Ambulatório de Saúde Comunitária. No sistema, o papel se chama "Recepção /
Acolhimento" (é o nome que aparece em "Administração", aba "Profissionais"). Leia antes o
[PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md).

O seu menu: "Início", "Recepção", "Agendamentos", "Manutenção da agenda", "Gerar atendimentos", "Pessoas",
"Encaminhamentos", "Relatórios", "Validar documento" e "Minha conta".

## O que você vai fazer aqui

- Buscar a pessoa e, se ela não tiver cadastro, cadastrar.
- Marcar, remarcar, cancelar, encaixar e lançar faltas; cuidar da lista de espera.
- Registrar a chegada de quem veio (é a chegada que abre o atendimento) e fechar o dia.
- Imprimir comprovantes, reimprimir guias e anotar o que a regulação do município informou.
- Tirar os relatórios da agenda (AG02 a AG09).

Dica sobre os avisos: o aviso de erro fica na tela até você fechar (no "×" ou com a tecla Esc). O aviso de sucesso
some sozinho em 5 segundos. Mais no [PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md), seção 7.

## 1. Buscar uma pessoa

Menu "Pessoas" (ou a busca do alto da tela, Ctrl K).

1. Em "Buscar pessoas", digite o nome (sem acento, em qualquer ordem), o CPF, o CNS, a data de nascimento
   (dd/mm/aaaa), o telefone ou o código do sistema anterior.
2. A lista mostra os "Ativos". Se não achar, use "Inativos", "Falecidos" ou "Todos".
3. Clique no nome para abrir a ficha.

Antes de cadastrar, faça pelo menos duas buscas: pelo nome e por um documento. "Nenhuma pessoa encontrada" na busca
pelo nome não basta: o nome pode estar escrito de outro jeito.

## 2. Cadastrar uma pessoa

Menu "Pessoas" > "Nova pessoa", ou "Recepção" > aba "Novo cadastro".

[captura: "Nova pessoa", seção "Identificação" preenchida com dados fictícios]

1. Em "Identificação", preencha os obrigatórios: "Nome completo (civil)", "Data de nascimento" e "Sexo". Preencha
   também "CPF" e "CNS (Cartão SUS)" sempre que a pessoa tiver.
2. Preencha "Contato" e "Endereço". O "CEP" completa a rua; se aparecer "CEP não encontrado: preencha o endereço",
   digite o endereço.
3. Menor de 18 anos: a seção "Responsável legal" avisa "Pessoa menor de 18 anos: informe o responsável legal.".
   Preencha "Nome do responsável", "CPF do responsável" e "Vínculo com a pessoa" (por exemplo "Mãe" ou "Avó ou avô").
4. Clique em "Cadastrar pessoa". Aparece, por exemplo, "Rosa Treino Aceite: cadastro criado.".

Possível duplicado. Enquanto você digita, a tela avisa:

- "Já existe cadastro com o mesmo nome e data de nascimento": confira o cadastro da lista. Se for a mesma pessoa,
  clique em "Usar este cadastro".
- "Este documento já está em outro cadastro": o CPF ou o CNS já está em outro cadastro. Se for a mesma pessoa,
  clique em "Usar este cadastro".

Ao clicar em "Cadastrar pessoa" assim mesmo:

- Mesmo nome e nascimento: o diálogo "Possível duplicidade" pede "Confirme que é outra pessoa.". Só clique em "É
  outra pessoa: cadastrar" se tiver certeza (gêmeos, por exemplo).
- Mesmo CPF ou CNS: o diálogo "Cadastro já existente" diz "Use o cadastro existente em vez de criar outro.". Não
  dá para cadastrar de novo: use o cadastro que existe.

| Mensagem na tela | O que fazer |
| --- | --- |
| "Informe o nome completo (ao menos 3 letras)" | Digite o nome civil completo. |
| "CPF inválido: confira os 11 dígitos" / "CNS inválido: confira os 15 dígitos" | Confira o documento com a pessoa. Se não tiver certeza, deixe em branco. |
| "Telefone inválido: informe o DDD e o número (10 ou 11 dígitos)" | Digite o DDD e o número. |
| "Informe o nome do responsável legal" / "Informe o vínculo do responsável com a pessoa" | Preencha a seção "Responsável legal". |
| "Confira o campo destacado" | Corrija o campo marcado em vermelho e clique de novo. |

Na UNIRG, nesta fase, a leitura por foto ("Webcam", "Enviar foto") e o "Consultar CADSUS" não funcionam: digite os
dados. As mensagens automáticas por WhatsApp estão desligadas. Deixe como vem, desmarcado, o quadro "Aceita receber
confirmações de consulta e lembretes de medicação pelo WhatsApp (no celular)", até a decisão do encarregado de dados.
A pergunta está nas minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público).

Para corrigir um cadastro: na ficha, "Editar cadastro" > "Salvar" ("Cadastro atualizado"). Se aparecer "O CPF ou o
CNS já pertence a outro cadastro", a tela sugere unificar em "Pessoas" > "Possíveis duplicidades". A recepção e a
gestão podem unificar; o passo a passo está no
[GUIA-GESTAO.md](GUIA-GESTAO.md#cadastros-duplicados-de-pessoas). Quem unifica na UNIRG: (a confirmar com a gestão).

Na ficha ficam também "Inativar cadastro" (ou "Reativar cadastro") e "Registrar óbito". O óbito cancela os
agendamentos a partir da data e tira a pessoa da lista de espera; ela deixa de receber agendamento, lembretes e
ofertas de vaga. "Desfazer registro de óbito" não traz de volta os agendamentos cancelados. Registre só com a
informação confirmada: "Data do óbito", "Fonte da informação" e, na "Observação", o número da declaração de óbito.
Quem registra o óbito na UNIRG: (a confirmar com a gestão).

## 3. Ver a agenda do dia

Menu "Agendamentos", visão "Dia".

[captura: visão "Dia" de uma agenda fictícia, com horários livres e ocupados]

1. Em "Agenda", escolha a agenda do profissional.
2. Use "Hoje", "Dia anterior" e "Dia seguinte" (Alt+Shift+H, Alt+Shift+← e Alt+Shift+→).
3. "Oferecidas", "Ocupadas", "Restantes" e "Encaixes" resumem o dia. Cada agendado tem o botão "Ações".

Outras visões: "Semana", "Lista" (busca por "Nome, CNS, CPF ou número do agendamento."), "Lista de espera" e
"Absenteísmo". Os agendados de hoje também estão em "Recepção" > aba "Agendados hoje".

## 4. Marcar

1. "Agendamentos" > "Novo agendamento" (Alt+Shift+N).
2. Em "Pessoa", busque e escolha a pessoa.
3. Escolha o "Tipo de vaga" e a "Unidade solicitante".
4. Em "Agenda", escolha uma agenda ou "Todas de" (a especialidade), para o primeiro horário livre entre elas.
5. Escolha o horário em "Próximos livres", ou use "Escolher o dia" e "Ver mais horários".
6. Em "Canal", diga por onde a pessoa pediu ("Recepção", "Telefone" ou "WhatsApp"). Use "Observação" se precisar.
7. Confira os avisos e clique em "Marcar" (Ctrl+Enter).
8. Em "Agendamento marcado", clique em "Imprimir comprovante" (ou "Baixar PDF") e em "Fechar".

Também dá para marcar na visão "Dia": clique num horário livre (por exemplo "07:20, vaga livre") ou em "Próximo
horário livre do dia".

Confira os avisos antes de marcar: "Cadastro inativo: confira os dados da pessoa antes de marcar (a marcação não é
impedida).", o número de faltas nos últimos 12 meses e os agendamentos que a pessoa já tem na unidade.

| Mensagem na tela | O que fazer |
| --- | --- |
| "Horário sem vaga: escolha outro" | Alguém ocupou o horário antes. Escolha outro. |
| "Cota deste tipo de vaga esgotada neste turno" / "Este turno não aceita este tipo de vaga" | Escolha outro turno ou dia. |
| "Sem vaga para esta unidade solicitante neste turno (reservadas a outras unidades)" | Escolha outro turno ou dia. |
| "O paciente já tem horário nesta agenda neste dia" | Confira o agendamento que já existe. |
| "Horário fechado (feriado, ausência ou bloqueio)" / "Este horário já passou" | Escolha outro horário. |
| "Data além do horizonte de marcação da agenda" | A agenda ainda não abriu esse dia. Use a lista de espera. |
| "Agenda encerrada: não aceita marcação nem grade nova" | Avise a gestão. |
| "Pessoa com óbito registrado" | Não marque. Se o óbito foi registrado por engano, avise a gestão. |

## 5. Confirmar, remarcar e cancelar

Tudo pelo botão "Ações" do agendamento.

- "Confirmar presença": em "Canal", diga por onde a pessoa foi avisada. Aparece "Presença de (nome) confirmada.".
- "Remarcar": escolha o novo horário, escreva o "Motivo da remarcação" e clique em "Remarcar". Aparece "Remarcado
  para" e o novo horário. O agendamento antigo fica "Remarcado". A falta também pode ser remarcada.
- "Cancelar": no diálogo "Cancelar o agendamento" ("A vaga fica livre para outra pessoa."), escreva o "Motivo do
  cancelamento", escolha o "Canal" e clique em "Cancelar o agendamento".

O motivo é obrigatório e precisa de pelo menos 3 letras: em branco, aparece "Informe o motivo"; curto demais,
"Motivo com pelo menos 3 letras". Se aparecer "Este agendamento já foi remarcado: use o agendamento novo", abra o
novo. "A situação do agendamento não permite esta ação": confira a situação na lista.

## 6. Encaixe

"Agendamentos" > "Encaixe" (Alt+Shift+E). A tela avisa: "Vaga extra, fora das cotas: quem marca é quem autoriza.".
Quem autoriza o encaixe na UNIRG: (a confirmar com a gestão).

1. Preencha "Pessoa", "Agenda" e "Data". "Hora" pode ficar em branco: vale o início do turno que ainda não acabou.
2. Escolha "Tipo de vaga", "Unidade solicitante" e "Canal".
3. Escreva o "Motivo do encaixe" (obrigatório).
4. Confira a marca de uso (por exemplo "2 de 3 encaixes neste dia") e os "Turnos do dia".
5. Clique em "Marcar o encaixe". Aparece "Encaixe de (nome) marcado.".

| Mensagem na tela | O que fazer |
| --- | --- |
| "A agenda já tem os encaixes permitidos neste dia" | Fale com a gestão ou use a lista de espera. |
| "O turno do encaixe já acabou" / "O encaixe tem de ser dentro de um turno da agenda neste dia" | Mude a data ou a hora. |

## 7. Faltas

- Uma pessoa: "Ações" > "Lançar falta". O diálogo "Lançar a falta" avisa: "A pessoa não veio. A falta se desfaz até
  7 dias depois, se não houver atendimento.". Clique em "Lançar a falta".
- Várias: "Agendamentos" > "Baixa de faltas". Escolha o "Dia" e a "Agenda" (ou "Todas as agendas da unidade") e
  clique no botão "Lançar", que mostra quantas faltas vão ser lançadas (por exemplo "Lançar 4 faltas").
- Desfazer: "Ações" > "Desfazer falta", até 7 dias depois e sem atendimento. No diálogo "Desfazer a falta", escreva
  o "Motivo" e clique em "Desfazer a falta".
- O fechamento do dia também lança as faltas (seção 10).

"A falta só se lança depois do horário (na ficha, depois do fim do turno)": espere o horário passar.

## 8. Lista de espera e vaga oferecida

"Agendamentos" > visão "Lista de espera".

[captura: "Lista de espera" com um item fictício em "Vaga oferecida"]

Para incluir: "Incluir na lista". Escolha a pessoa, a "Especialidade", a "Prioridade" ("De 0 a 10: a maior é chamada
primeiro.") e o "Motivo". Aparece "(nome) entrou na lista de espera.".

Quando alguém cancela um horário que ainda não passou, o sistema oferece a vaga ao primeiro da lista daquela
especialidade que está "Aguardando": a maior prioridade e, no empate, quem está há mais tempo. Quem cancelou vê o
aviso "A vaga foi oferecida a (nome), da lista de espera.". O item mostra "Vaga oferecida:" com o dia, a hora e a
agenda. O cancelamento em lote, em "Agendados afetados", não oferece vaga.

1. Em "Situação", escolha "Vaga oferecida" (ou "Aguardando e com vaga oferecida").
2. Ligue para a pessoa.
3. Se ela aceitar, clique em "Agendar". A marcação abre sem o horário oferecido: escolha à mão o horário escrito em
   "Vaga oferecida". Depois de marcar, o item passa para "Agendado".
4. Se ela não quiser mais esperar, clique em "Tirar da lista" e confirme no botão "Tirar da lista" do diálogo. O
   item fica com a situação "Desistiu".

A vaga não fica guardada para a pessoa: outra marcação pode ocupar o horário antes. Ligue logo. Se ela recusar o
horário, veja as "Dúvidas frequentes" no fim deste guia.

## 9. Registrar a chegada

A chegada abre o atendimento, que vai para a lista do profissional. Há três caminhos.

**Pela "Recepção", aba "Acolhimento"** (quem chega, com ou sem agendamento):

1. No quadro "Paciente", use "Buscar paciente".
2. Em "Tipo de atendimento", deixe "Ambulatorial" (já vem marcado). Para a agenda de odontologia, escolha
   "Odontológico". Não use "Demanda espontânea / urgência (classificação de risco)": a UNIRG não usa classificação
   de risco nesta fase (a confirmar com a gestão).
3. A "Senha" não precisa ser preenchida: a tela mostra "Selecione “Acolher” numa senha (opcional)". O uso de senhas
   e do painel da TV na UNIRG está (a confirmar).
4. Clique em "Acolher paciente".
5. Se a pessoa tem um agendamento hoje e o tipo combina com a agenda, a chegada entra nele sozinha: aparece "(nome)
   acolhido(a): chegada registrada no agendamento de hoje.". Se ela tem mais de um, ou o tipo não combina, a tela
   pergunta: clique em "Chegada:" com o horário e a agenda certos.
6. "Acolher sem o agendamento" é só para quem veio por outro motivo: o agendamento continua sem chegada e vira
   falta no fechamento do dia.

**Por "Gerar atendimentos", aba "Chegadas"** (os agendados do dia):

1. Filtre por "Profissional", "Agenda" ou "Buscar pelo nome".
2. Clique em "Chegada" na linha de quem chegou.
3. Para vários: marque a caixa de cada um e clique em "Registrar chegada (N)", com N o número de marcados
   (Ctrl+Enter). "Selecionar os a chegar"
   (Alt+A) marca todos os mostrados que ainda podem chegar: desmarque quem não veio antes de registrar. Com 10 ou
   mais marcados, a tela pede para confirmar ("Registrar as N chegadas").

**Por "Agendamentos"**: "Ações" > "Registrar chegada". Aparece "Chegada de (nome) registrada: o atendimento foi
aberto.".

| Mensagem na tela | O que fazer |
| --- | --- |
| "Este paciente já tem um atendimento aberto nesta unidade." (na "Recepção", no quadro "Paciente") ou "A pessoa já tem atendimento aberto nesta unidade: encerre, cancele ou marque a evasão antes" (em "Agendamentos" e "Gerar atendimentos") | Fale com o profissional: o atendimento anterior precisa ser encerrado ou cancelado. No resultado de "Gerar atendimentos", o botão "Resolver o atendimento nº N" leva a "Fechar o dia", com esse atendimento. |
| "A chegada só se registra no dia do agendamento" | Confira a data. |

Chegada registrada por engano: "Desfazer chegada" (em "Gerar atendimentos"), com o motivo. Só vale se nada foi
feito no atendimento.

## 10. Fechar o dia

"Gerar atendimentos" > aba "Fechar o dia". Só a recepção e a gestão fecham o dia.

1. Em "Dia", no alto da tela, escolha hoje ou um dia dos últimos 7 dias.
2. Confira os números: "Faltas a lançar", "Ainda no horário", "Abertos do dia" e "Pendentes de antes".
3. Para cada atendimento ainda aberto, clique em "Encerrar", "Cancelar (aberto por engano)", "Evasão (saiu sem
   terminar)" ou "Deixar aberto" (aparece a marca "Fica aberto"). Cada um, menos o último, abre um diálogo para
   confirmar. O botão que não vale fica apagado, com o motivo embaixo: por exemplo, "Encerrar" só vale com registro
   assinado (ou enviado ao preceptor) e sem rascunho. Na dúvida, fale com o profissional antes.
4. Clique no botão do fechamento: "Fechar o dia" ou, se houver quem não chegou, o que diz quantas faltas vai lançar
   (por exemplo "Lançar as 3 faltas e fechar o dia"). Confirme no diálogo, no botão de mesmo nome. O fechamento não
   encerra os atendimentos abertos: eles entram no resumo e, nos dias seguintes, em "Pendentes de antes".
5. Aparece "Fechado" com a hora e o nome de quem fechou, e a aba passa a "Fechar o dia (fechado)". Dá para fechar
   de novo (o diálogo se chama "Fechar o dia de novo"): só lança as faltas que faltarem, por exemplo de quem ainda
   estava no horário.

Quem chegar depois do fechamento, no mesmo dia: aba "Chegadas", botão "Chegada tardia", com o "Motivo da chegada
tardia".

## 11. Comprovantes

- De agendamento: na confirmação da marcação, ou em "Ações" > "Imprimir comprovante" / "Baixar comprovante (PDF)".
- De comparecimento: "Recepção" > aba "Comprovantes" > "Buscar o atendimento de hoje" > "Comprovante". No diálogo
  "Documentos para imprimir", preencha "Acompanhante (opcional)" se o acompanhante também precisar e clique em
  "Imprimir". Em "Gerar atendimentos", a linha também tem "Comprovante".

## 12. Encaminhamentos

Menu "Encaminhamentos", abas "Enviados" e "Recebidos". Quem encaminha é o profissional, no atendimento.

- Interno "Aguardando vaga", "Não compareceu" (a pessoa faltou) ou "Agendamento cancelado": abra e clique em
  "Agendar" ("Agendar o encaminhamento").
- Externo: "Imprimir a guia" reimprime a guia. A UNIRG não tem regulação própria no sistema: a pessoa leva a guia à
  regulação do município.
- Quando a regulação ou o serviço de destino informar algo: "Registrar acompanhamento". Em "O que aconteceu",
  escolha "Marcado na regulação do município", "Desmarcado pela regulação", "Realizado", "Contrarreferência
  recebida" ou "Observação". Os campos mudam com a escolha:
  - "Marcado na regulação do município": "Data e hora marcadas" ("Data" e "Hora", obrigatórias), "Local (o serviço
    de destino)" e "Código na regulação do município" (opcionais).
  - "Realizado": "Quando foi realizado" ("Data" e "Hora", opcionais).
  - "Contrarreferência recebida": "Quando foi realizado" (opcional) e "O que o serviço de destino devolveu".
  - "Desmarcado pela regulação": "Por que foi desmarcado". "Observação": o texto da observação.
- Encaminhamento feito por engano ou que não é mais necessário: "Cancelar", com o "Motivo do cancelamento". Se for
  interno com horário marcado de hoje em diante, o agendamento é cancelado junto.

"A realização não pode ser no futuro": confira a data com a pessoa ou com a regulação. A data marcada e a
realização também não podem ser antes do dia da emissão. A mensagem mostra, entre parênteses, a primeira data
aceita, como em "A data marcada não pode ser antes da emissão do encaminhamento (05/12/2026)" ou "A realização não
pode ser antes da emissão do encaminhamento (05/12/2026)". Se o atendimento que encaminhou começou num dia
anterior, a mensagem diz "antes do início do atendimento de origem", com o dia desse início entre parênteses.

## 13. Manutenção da agenda

Menu "Manutenção da agenda". Bloqueios, ausências e feriados são lançados pela gestão
([GUIA-GESTAO.md](GUIA-GESTAO.md)). A aba "Agendados afetados" mostra quem caiu num feriado, bloqueio ou ausência.
A recepção e a gestão podem cuidar dela; quem faz na UNIRG: (a confirmar com a gestão). O passo a passo está no
[GUIA-GESTAO.md](GUIA-GESTAO.md#agendados-afetados-remanejar-ou-cancelar-e-avisar).

- "Remanejar": leva o agendamento para outro horário.
- "Cancelar e avisar": cancela o agendamento.
- Nos dois casos, o resultado prepara o aviso de cada pessoa ("Copiar a mensagem" e "Imprimir a lista"). Quem tem
  celular ganha também o botão "WhatsApp": ele abre o WhatsApp do computador ou do celular com a mensagem pronta, e
  o envio sai da conta que estiver aberta ali, que pode ser pessoal. Até a decisão do encarregado de dados sobre esse
  botão, não use: avise por telefone ou pela lista impressa. A pergunta está nas minutas da LGPD, que vão ao
  encarregado de dados à parte (não ficam neste repositório público).
- O motivo vai na mensagem: escreva um motivo administrativo (por exemplo, "agenda suspensa"), sem dado de saúde.

## 14. Relatórios

Menu "Relatórios", aba "Relatórios": os relatórios prontos da agenda AG02, AG03, AG04, AG05, AG07, AG08 e AG09.

1. Clique em "Abrir" ao lado do relatório, preencha os filtros e clique em "Gerar relatório".
2. Em "Baixar:", escolha "PDF", "Excel" ou "CSV".
3. O botão "Histórico", no alto da tela, mostra os relatórios que você gerou e baixou.

A recepção vê só a sua unidade, sem dados clínicos. Na aba "Relatórios Personalizados" aparecem os modelos que a
gestão compartilhou. A IA dos relatórios está desligada na UNIRG.

## Dúvidas frequentes

- **Marquei a pessoa errada.** Cancele com o motivo e marque de novo. Nada se apaga: o "Histórico" guarda tudo.
- **A pessoa chegou atrasada e a falta já foi lançada.** No mesmo dia, use "Chegada tardia". Em outro dia, a falta
  fica; remarque.
- **O horário que a pessoa quer não aparece.** Use "Escolher o dia" e "Ver mais horários". Sem vaga: lista de espera
  ou encaixe autorizado.
- **A pessoa recusou a vaga oferecida, mas quer continuar esperando.** Não há botão para voltar a "Aguardando", e o
  item em "Vaga oferecida" não recebe outra oferta. Para ela entrar nas próximas ofertas, "Tirar da lista" e
  "Incluir na lista" de novo (ela perde a antiguidade). Combine o jeito com a gestão.

## Quando pedir ajuda

- Agenda sem horários, grade errada, feriado, bloqueio, tipo de vaga, cota ou limite de encaixe: gestão (papel
  "Gestor Executivo / Diretor Técnico").
- Cadastro duplicado, óbito registrado por engano, senha, menu errado: gestão.
- Impressora, computador, internet: TI da UNIRG.
- Erro que se repete ou sistema fora do ar: gestão, que leva à TI. A TI chama a operação da plataforma quando o
  problema é do sistema.
- Dúvida clínica (se cabe encaixe, qual especialidade): o profissional ou o preceptor do dia.
