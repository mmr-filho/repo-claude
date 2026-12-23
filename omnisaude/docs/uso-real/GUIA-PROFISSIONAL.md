# Guia rápido do profissional

## Para quem é

Para os profissionais que atendem no Ambulatório de Saúde Comunitária. No sistema (em "Administração", aba
"Profissionais"), o papel de cada um é:

- "Corpo Clínico / Médico": medicina.
- "Enfermagem / Triagem": enfermagem.
- "Equipe Multiprofissional": as demais profissões (psicologia, fisioterapia, nutrição, odontologia e outras). O que
  separa uma profissão da outra é o CBO da lotação.

Existe também o papel "Serviço Social", mas ele registra e não encerra nem encaminha. Para assistentes sociais, o
papel a usar na UNIRG está (a confirmar com a gestão). Quem é acadêmico ou preceptor lê também o
[GUIA-ACADEMICO-PRECEPTOR.md](GUIA-ACADEMICO-PRECEPTOR.md). Antes de tudo, leia o
[PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md).

O menu do médico e da equipe multiprofissional: "Início", "Agendamentos", "Manutenção da agenda", "Atendimentos",
"Pessoas", "Encaminhamentos", "Validar documento" e "Minha conta". O da enfermagem não tem "Agendamentos" nem
"Manutenção da agenda". Na agenda, o profissional só consulta: quem marca a consulta é a recepção. O profissional
marca só o encaminhamento interno (seção 8).

| O que | Médico | Multiprofissional | Enfermagem |
| --- | --- | --- | --- |
| Registro (SOAP), pedido de exames e encaminhamento | sim | sim | sim |
| Receita (aba "Prescrição") | sim | não | não |
| Atestado | sim | sim | não |
| Encerrar | qualquer atendimento da unidade | qualquer atendimento da unidade | só o que assumiu |
| Desfechos internação, transferência e óbito; "CID principal" | sim | sim | não |
| Ser preceptor (aba "Validação") | se habilitado | se habilitado | se habilitado |

## O que você vai fazer aqui

- Ver a lista do dia e assumir o atendimento de quem chegou.
- Registrar (SOAP com CID-10), lançar procedimentos, pedir exames, receitar, dar atestado e comprovante.
- Encaminhar para dentro da UNIRG (marca direto) ou para fora (guia para a regulação do município).
- Encerrar o atendimento, ou cancelar o que foi aberto por engano.
- Registrar depois o atendimento que não foi registrado no dia.

Dica sobre os avisos: o aviso de erro fica na tela até você fechar (no "×" ou com a tecla Esc). O aviso de sucesso
some sozinho em 5 segundos. Com um diálogo aberto, o Esc fecha primeiro os avisos que apareceram depois que ele
abriu e só depois o diálogo. Clicar no "×" do aviso não fecha o diálogo nem apaga o que você digitou
([PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md), seção 7).

## 1. A lista do dia

Menu "Atendimentos", aba "Atendimentos". O atendimento abre quando a recepção registra a chegada.

[captura: lista "Atendimentos" com três pessoas fictícias em situações diferentes]

1. Em "Dia", fica hoje. Use "Buscar" ("Nome, CNS, CPF ou número do atendimento") para achar alguém.
2. Marque "Meus" para ver só os seus. "Abertos de dias anteriores" mostra o que ficou aberto.
3. Os filtros "Aguardando", "Em atendimento", "Aguardando o preceptor", "Realizados", "Encerrados sem registro",
   "Cancelados" e "Evasão" separam a lista. A lista se atualiza sozinha; "Atualizar" força.
4. Marcas na linha: "Registrado depois" (registrado com data passada) e "Aberto desde" (ficou aberto de outro dia).

## 2. Assumir e conduzir o atendimento

1. Na linha da pessoa, clique em "Assumir": o atendimento abre já assumido. Se você entrou por "Abrir", clique em
   "Assumir" dentro dele; aparece "Atendimento assumido".
2. O cabeçalho mostra "Atendimento nº", o tipo, a unidade, a data e o responsável.
3. As abas: "Evolução (SOAP)", "Prescrição" (todos veem; só o médico receita), "Exames" e "Encaminhamentos" (Alt+1 a
   Alt+4).
4. No alto ficam "Atestado", "Imprimir", "Encerrar", "Evasão", "Histórico" e o menu "Mais".

## 3. O registro (SOAP) e o CID-10

Aba "Evolução (SOAP)".

[captura: SOAP preenchido com texto fictício e um CID-10 escolhido]

1. Preencha "S · Subjetivo", "O · Objetivo", "A · Avaliação" e "P · Plano".
2. Em "Problemas / diagnósticos (CID-10 ou CIAP-2)", escolha o "Sistema" e, em "Adicionar código", digite o código
   (como J18.9) ou palavras da descrição. Clique no código da lista (ou use as setas e Enter): ele entra no
   registro. O botão "Adicionar" serve para o código digitado inteiro.
3. Use "Salvar rascunho" para guardar sem assinar ("Rascunho salvo").
4. Confira e clique em "Assinar" (Ctrl+Enter). Aparece "Registro assinado" com o código de conferência (hash).

Depois de assinado, o registro não muda. Se um rascunho não serve, "Descartar rascunho" apaga: "Não dá para desfazer.".

| Mensagem na tela | O que fazer |
| --- | --- |
| "Preencha a avaliação" | Escreva a "A · Avaliação". |
| "Informe ao menos um código (CID-10 ou CIAP-2)" | Adicione pelo menos um código. |
| "Escolha um CID da lista (ou digite o código, como J18.9)" / "Código não encontrado na CID-10" | Escolha o código na lista. |
| "Tabela CID-10 não carregada: digite o código completo" | Digite o código completo e avise a gestão, que carrega a tabela. |

## 4. Procedimentos (SIGTAP)

O quadro "Procedimentos realizados" fica na aba "Evolução (SOAP)". Ele não aparece em unidade do tipo UBS; o tipo
da unidade da UNIRG está (a confirmar).

1. A linha "A consulta … entra sozinha na assinatura" mostra a consulta que entra sem você lançar.
2. Para outro procedimento: em "Adicionar procedimento (SIGTAP)", digite o nome (sem acento) ou o código e escolha.
3. Ajuste a "Quantidade" e, se pedir, o "CID do procedimento". As marcas "CBO incompatível" e "Exige CID" avisam
   o que corrigir.

Se aparecer "A tabela SIGTAP não foi carregada nesta instituição: os procedimentos não podem ser escolhidos agora.
Peça ao faturamento a carga da competência.", avise a gestão: na UNIRG não há faturamento no menu, e quem carrega a
tabela está (a confirmar com a gestão). Na assinatura, "Há procedimento com bloqueio na crítica: corrija antes." pede
para corrigir ou tirar o procedimento marcado.

## 5. Receita (médico)

Aba "Prescrição". Os outros papéis veem "Seu papel não emite prescrição.". Isso vale também para quem pode receitar
na sua profissão, como o cirurgião-dentista: no sistema, só o papel "Corpo Clínico / Médico" emite receita. Como
essas receitas serão feitas na UNIRG nesta fase: (a confirmar com a gestão).

1. Preencha "Medicamento", "Princípio ativo", "Dose", "Via", "A cada (horas)", "Por (dias)", "Quantidade" e
   "Orientações".
2. Clique em "Adicionar item" para cada medicamento.
3. O "Copiloto clínico" mostra alertas enquanto você prescreve (são regras fixas, não IA). Alerta crítico pede a
   "Justificativa clínica (obrigatória para alerta crítico)".
4. Clique em "Emitir prescrição ambulatorial" ("Prescrição emitida") e depois em "Imprimir receita".

Atenção: a base de regras do copiloto ainda não foi revisada pela Comissão de Farmácia e Terapêutica (pendência do
projeto). Não confie nela: a falta de alerta não quer dizer que a prescrição é segura. Confira interações, alergias,
dose e função renal como faria sem o sistema. Se a UNIRG vai usar o copiloto nesta fase: (a confirmar com a gestão).

## 6. Pedido de exames

Aba "Exames".

1. Em "Exame", digite o nome (sem acento) ou o código e escolha na lista.
2. Clique em "Solicitar" ("Exame solicitado").
3. Clique em "Imprimir pedido de exames".

"O código SIGTAP tem 10 dígitos (02.02.02.038-0)": escolha o exame na lista em vez de digitar o código. Sem a
tabela SIGTAP carregada, a dica diz "Tabela SIGTAP não carregada: digite o nome e o código": digite os dois.

## 7. Atestado e comprovante

**Atestado** (médico e equipe multiprofissional): botão "Atestado".

1. Em "Emitir atestado", preencha "Dias de afastamento" (até 365).
2. "CID-10 (opcional)": só com o quadro "O paciente autoriza expressamente a inclusão do CID no atestado" marcado.
3. "Texto (opcional)": em branco, vale o texto padrão.
4. Clique em "Emitir e imprimir".

O atestado sozinho não faz o atendimento contar como realizado (seção 12).

**Comprovante e outros documentos**: botão "Imprimir". O diálogo "Documentos para imprimir" lista o que já pode
sair (receita, pedido de exames, atestado, comprovante de comparecimento). Para o comprovante do acompanhante,
preencha "Acompanhante (opcional)". Clique em "Imprimir" no documento: o PDF abre em outra aba.

## 8. Encaminhar

Aba "Encaminhamentos" > "Encaminhar". O destino vem do catálogo que a gestão mantém.

[captura: diálogo "Encaminhar" com um destino interno e o próximo horário livre]

1. Em "Destino", escolha. Embaixo aparecem as orientações que a gestão escreveu para o destino ou, sem elas, o
   caminho:
   - "Interno: marca na agenda da instituição.";
   - "Externo: sai com a guia de referência para a regulação do município.".
2. Se o destino tem protocolo, aparece "Critérios do protocolo de …": marque os critérios que a pessoa tem. A
   "Prioridade" sugerida segue o mais grave ("Usar a sugerida").
3. Escreva o "Motivo do encaminhamento" (vai na guia) e, se quiser, o "CID-10 (opcional)".
4. Interno: escolha "O próximo horário livre", outro em "Ver mais horários", ou "Deixar aguardando vaga".
5. Use "Observação para quem recebe" se precisar.
6. Clique no botão final: "Encaminhar e marcar", "Encaminhar (aguardando vaga)" ou "Encaminhar e gerar a guia".
7. Externo: no diálogo "Guia de referência", clique em "Imprimir a guia" e entregue à pessoa. Ela leva a guia à
   regulação do município, que marca no serviço de destino. A UNIRG não tem regulação própria no sistema. Com um
   motivo longo ou muitos critérios, a guia sai em duas folhas: a assinatura e o rodapé ficam juntos na última.
   Assine nela e entregue todas as folhas.

| Mensagem na tela | O que fazer |
| --- | --- |
| "Escolha um horário da lista (ou o próximo livre)" | Escolha um horário ou "Deixar aguardando vaga". |
| "Esse horário acabou de ser ocupado" | Escolha outro horário. |
| "Sem agenda ativa" | O destino não tem agenda aberta: deixe aguardando vaga e avise a gestão. |
| "Encaminhe no atendimento aberto" | O encaminhamento sai de um atendimento aberto. |

O interno que ficou "Aguardando vaga", ou que passou a "Não compareceu" (a pessoa faltou) ou a "Agendamento
cancelado", pode ser marcado depois, por você ou pela recepção: no menu "Encaminhamentos" (ou na aba
"Encaminhamentos" do atendimento), abra o encaminhamento e clique em "Agendar". O resto do que acontece depois fica
no menu "Encaminhamentos" ([GUIA-RECEPCAO.md](GUIA-RECEPCAO.md), seção 12).

## 9. Registrar um atendimento de outro dia

Para o atendimento que aconteceu e não foi registrado no dia (sistema fora do ar, por exemplo).

1. Menu "Atendimentos" > "Registrar atendimento de outro dia".
2. Em "Pessoa", use "Buscar a pessoa atendida".
3. Em "Data do atendimento", escolha o dia: a dica mostra o período aceito ("De dd/mm/aaaa a dd/mm/aaaa", de 7 dias
   atrás até ontem).
4. Escolha o "Tipo". Em "Agendamento de" (o dia escolhido), marque o agendamento ou "Sem agendamento"; sem
   agendamento, informe o "Horário do atendimento".
5. Escreva o "Motivo do registro depois" e clique em "Registrar e abrir" (Ctrl+Enter).
6. Aparece "Atendimento nº (número) registrado com a data de (dia).". O atendimento abre: registre e encerre como
   sempre. Ele fica com a marca "Registrado depois".

| Mensagem na tela | O que fazer |
| --- | --- |
| "Para hoje, registre o atendimento normalmente" | Atendimento de hoje não entra aqui: use a lista de "Atendimentos". |
| "Só até 7 dias atrás" / "Registro com data passada só até 7 dias atrás" | Passou do prazo: fale com a gestão. |
| 'Escolha o agendamento ou "Sem agendamento"' | Marque uma das opções em "Agendamento de". |

## 10. Encerrar

1. Clique em "Encerrar". Se o botão estiver apagado, a dica "Para encerrar:" diz o que falta.
2. Em "Encerrar atendimento", escolha o "Desfecho" ("Alta", "Encaminhamento", "Evasão" e, para médico e equipe
   multiprofissional, também "Internação", "Transferência" e "Óbito").
3. "CID principal (opcional)" aparece para o médico e para a equipe multiprofissional.
4. Clique em "Encerrar". Aparece "Atendimento encerrado".

A pessoa foi embora sem terminar: "Evasão" ("Registrar a evasão"). O atendimento fica encerrado e não conta como
realizado.

| Mensagem na tela | O que fazer |
| --- | --- |
| "Assine ou descarte os registros em rascunho antes de encerrar …" | Assine ou descarte o rascunho. |
| "Não há registro clínico assinado nem enviado ao preceptor neste atendimento" | Registre e assine antes, ou cancele se foi aberto por engano. |
| "Internação, transferência e óbito são desfechos do médico ou da equipe multiprofissional" | Escolha outro desfecho ou chame o médico. |

## 11. Cancelar o atendimento aberto por engano

Menu "Mais" > "Cancelar atendimento". O diálogo "Cancelar o atendimento" diz: "O atendimento foi aberto por engano e
nada foi feito nele.". Escreva o "Motivo do cancelamento" e confirme. O profissional só cancela o atendimento que
abriu ou de que é responsável.

A pessoa não chegou de fato (chegada registrada por engano): "Mais" > "Desfazer chegada", com o motivo.

O cancelamento é recusado quando algo já foi feito, por exemplo "Há registro clínico assinado ou enviado ao
preceptor: o atendimento aconteceu (encerre-o)", "Há prescrição neste atendimento" ou "Há encaminhamento neste
atendimento: cancele-o antes". Nesses casos, encerre.

## 12. O que conta como "realizado"

O atendimento conta como realizado quando:

1. está encerrado;
2. tem pelo menos um registro clínico assinado (o atestado sozinho não conta);
3. não tem registro de acadêmico esperando o preceptor.

Encerrado sem registro assinado vai para "Encerrados sem registro". Evasão e cancelado não contam.

## Dúvidas frequentes

- **A pessoa não aparece na minha lista.** A chegada ainda não foi registrada: fale com a recepção. Confira também o
  "Dia" e o filtro "Meus".
- **Assinei com erro.** O registro assinado não muda. Com o atendimento aberto, faça um novo registro explicando a
  correção (a confirmar o jeito combinado na UNIRG).
- **Fechei a aba no meio do registro.** Entre de novo e abra o atendimento: o que estava salvo em "Salvar rascunho"
  continua lá; o resto se perdeu.
- **Posso marcar o retorno?** O profissional não marca na agenda: peça à recepção. Para outra especialidade da
  UNIRG, use "Encaminhar" com destino interno.

## Quando pedir ajuda

- Pessoa que não chegou na lista, retorno, faltas: recepção.
- Agenda, destinos do catálogo, tabelas CID-10 e SIGTAP, lotação, CBO, senha: gestão (papel "Gestor Executivo /
  Diretor Técnico").
- Dúvida sobre preceptoria: [GUIA-ACADEMICO-PRECEPTOR.md](GUIA-ACADEMICO-PRECEPTOR.md) e a gestão.
- Impressora, computador, internet: TI da UNIRG.
- Erro que se repete ou sistema fora do ar: gestão, que leva à TI. A TI chama a operação da plataforma quando o
  problema é do sistema.
