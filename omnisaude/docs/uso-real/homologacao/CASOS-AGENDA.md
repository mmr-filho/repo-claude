# Casos de homologação: agenda

Este caderno confere, com a entrega 7, as três funções de agenda do módulo "Gestão da Saúde" do Assessor Público: "Gerar
Agenda" (a grade com turnos, tipos de vaga e cotas, várias vagas no mesmo horário, as versões, a cópia, o encerramento e
a prévia das vagas), "Manutenção da Agenda" (feriados e pontos facultativos, bloqueios, ausências, os agendados afetados
com o remanejamento e o aviso, e o encaixe) e "Agendamentos" (marcar, confirmar, cancelar com a vaga oferecida à lista
de espera, falta e baixa de faltas, chegada, remarcar, comprovante, o fechamento do dia que lança as faltas e o
absenteísmo). Executam a gestão, a recepção (duas contas), a médica, a enfermeira e o acadêmico, cada um com a própria
conta. Leva cerca de 5 horas e meia em dois dias úteis seguidos: 2 horas e meia na véspera (D-1), das 07:30 às 10:00, e
3 horas no dia D, das 08:00 às 11:00, na ordem da seção "Ordem de execução". Aqui, D é o dia do caderno, não o Dia D da
virada. Roda na instituição de treino, nunca na UNIRG ([../VIRADA.md](../VIRADA.md): dado fictício não entra lá). As
contas, a lotação da "Médica Treino B" e as pessoas fictícias vêm da carga de treinamento
([../TREINAMENTO.md](../TREINAMENTO.md), seções 2.2, 2.3 e 3); a pessoa da seção 3 que ainda não estiver cadastrada, a
recepção cadastra antes, sem telefone (seção 2.5 do mesmo guia). A agenda de homologação, a cópia dela, a unidade
externa, os agendamentos, os feriados e os bloqueios são criados na hora, como diz cada "Preparar". A regulação própria
(`regulacaoEnabled`) e a IA dos relatórios (`iaRelatoriosEnabled`) estão desligadas na UNIRG e na instituição de treino:
a marcação pela regulação não é testada aqui.

## Antes de começar

- Os passos de cada tela estão nos guias: [../GUIA-GESTAO.md](../GUIA-GESTAO.md) (Gerar agenda, Manutenção da agenda,
  lista de espera, absenteísmo) e [../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md) (marcar, confirmar, remarcar, cancelar,
  encaixe, faltas, lista de espera, chegada, fechar o dia, comprovantes). Os casos dizem só o que conferir. As regras
  estão em [../../AGENDA.md](../../AGENDA.md), seção 8.3.
- As datas: D é um dia útil sem feriado; D-1 (a véspera) é o dia útil anterior; D+1, D+2, D+3, D+4 e D+5 são os
  cinco dias úteis seguintes, nessa ordem (sem sábado, domingo nem feriado). Escreva as datas de verdade numa folha
  antes de começar.
- Não rode no mesmo dia do caderno [CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md](CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md)
  nem de uma turma do treinamento: o "Fechar o dia" (HOM-AGE-32) vale para a unidade inteira. De D-1 a D+5, nenhuma
  outra agenda da unidade de treino tem agendamento: o fechamento, o feriado e a ausência contam os agendados de todas.
- A unidade de treino começa limpa: sem atendimento aberto ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3, passo 8)
  e sem ninguém na lista de espera da especialidade "Médico clínico" (quem sobrou de turma sai com "Tirar da lista").
- O HOM-AGE-18 marca um horário da própria véspera: ele acontece antes das 10:00 de D-1. Ninguém fecha o dia D-1
  (o HOM-AGE-35 usa o agendado da véspera que ficou sem a falta lançada).
- Os avisos de sucesso somem em 5 segundos. Os avisos de erro ficam até fechar no "×" ou com Esc (entrega 7): anote o
  texto.
- Anote o código da agenda de homologação (N, no HOM-AGE-01) e o da cópia (M, no HOM-AGE-06).
- Caso que não passa: anote o passo, o texto exato da tela e a hora. Não refaça com a conta de outro papel.

A agenda de homologação (criada no HOM-AGE-01):

| Campo | Valor |
|---|---|
| "Profissional" e "Ocupação (CBO)" | "Médica Treino B", 225125 (Médico clínico) |
| "Nome da agenda" | "Homologação Médica B" |
| "Horizonte (dias)" | 30 (o HOM-AGE-03 muda para 20) |
| "Encaixes por dia" | 1 |
| "Orientações ao paciente" | "Chegue 15 minutos antes e traga o cartão do SUS." (o HOM-AGE-03 muda) |
| "A partir de" e "Até" | hoje (D-1); "Até" vazio |
| Turno 1, de segunda a sexta | 07:00–10:00, "Hora marcada", "Duração (min)" 20, "Vagas por horário" 1 (9 vagas); "Primeira consulta" com cota 2 e "Retorno" sem teto |
| Turno 2, de segunda a sexta | 10:00–10:30, "Ordem de chegada (fichas)", "Fichas" 5; "Primeira consulta" e "Retorno" sem teto |

Na véspera, logo depois do HOM-AGE-01, a recepção ("Recepção Treino A") marca na agenda "Homologação Médica B", com
"Unidade solicitante" na própria unidade e "Canal" "Recepção", sempre por "Escolher o dia" (nunca pelos "Próximos
livres", que pegariam outro dia), e inclui duas pessoas na lista de espera:

| Pessoa ([../TREINAMENTO.md](../TREINAMENTO.md), seção 3) | Dia e horário | "Tipo de vaga" | Casos |
|---|---|---|---|
| 13 "Marcos Treino Freitas" | D, 07:00 | "Retorno" | 20, 24, 29, 31, 33 |
| 14 "Nair Treino Queiroz" | D, 07:20 | "Retorno" | 25, 29, 32 |
| 15 "Otávio Treino Brandão" | D, 07:40 | "Primeira consulta" | 20, 29 |
| 16 "Paulo Treino Seixas" | D, 08:00 | "Primeira consulta" | 20, 29, 30, 32, 34 |
| 19 "Sara Treino Bastos" | D, 08:20 | "Retorno" | 27, 37 |
| 21 "Úrsula Treino Viana" | D, 09:20 | "Retorno" | 23, 24, 31, 33, 34 |
| 17 "Quitéria Treino Alves" | D, 09:40 | "Retorno" | 26, 37 |
| 1 "Ana Treino Rocha" | D, ficha do turno 10:00–10:30 (marque antes do Bruno: fica a ficha 1) | "Retorno" | 21, 22, 24, 32, 33 |
| 2 "Bruno Treino Matos" | D, ficha do turno 10:00–10:30 (ficha 2) | "Retorno" | 21, 28, 33 |
| 3 "Carla Treino Nunes" | D+2, 08:20 | "Retorno" | 12, 14, 17, 33 |
| 5 "Elisa Treino Prado" | D+3, 07:00 | "Retorno" | 13, 15, 17 |
| 6 "Fábio Treino Reis" | D+3, 07:20 | "Retorno" | 13, 16, 18, 20, 22, 35 |
| 7 "Gabriela Treino Souto" | D+4, 07:00 | "Retorno" | 10, 15 |
| 8 "Hugo Treino Barros" | D+5, 07:00 | "Retorno" | 07, 11, 15 |
| 18 "Renato Treino Gomes" | lista de espera, "Médico clínico", "Prioridade" 5 | — | 16, 26, 32 |
| 20 "Tiago Treino Lima" | lista de espera, "Médico clínico", "Prioridade" 0 | — | 16, 26, 27, 28 |

## Ordem de execução

Siga esta ordem: cada caso usa o que os anteriores deixaram. A gestão e a recepção trabalham ao mesmo tempo, cada uma
na sua coluna; "depois do NN" diz onde uma espera a outra.

| Quando | Gestão | Recepção |
|---|---|---|
| D-1, 07:30 | 01 | — |
| D-1, logo depois do 01 | 05, 06 (passos 1 e 2), 03, 04, 09, 02 | a marcação e a lista de espera da tabela acima; 18 (antes das 10:00); 06 (passos 3 e 4, depois que a gestão criar a cópia); 19; 20 (depois do 03); 21 (com a "Recepção Treino B"); 23 |
| D-1, depois da marcação da tabela | 07, 10, 12, 13, 15, 16, 11, 14 (depois do 06, passo 3), 17 | 22 (depois do 16) |
| D, 08:00 | 08 | 24, 25 |
| D, até as 09:15 | — | 26 (antes das 09:00), 27 (depois das 08:20), 28, 29 (entre 08:20 e 09:20), 30, 31 |
| D, das 09:15 às 10:00 | 36, com a médica, a enfermeira e o acadêmico | 37 (depois do 08), 33, 34, 36 (passos 1 e 2) |
| D, das 10:00 às 11:00 | 35 (passos 1 e 3, depois do 32) | 32 (passos 1 e 2 entre 10:00 e 10:30; passo 3 depois das 10:30); 35 (passo 2) |

Nos casos da gestão em que a recepção confere uma tela (03, 05, 06, 08, 11 e 12), a recepção faz esse passo na hora
em que a gestão pede.

## Gerar Agenda

### HOM-AGE-01 — Criar a agenda com dois turnos, cotas e a prévia das vagas
- Função do legado: Gerar Agenda
- Quem executa: gestão ("Gestão Treino A")
- Prioridade: essencial
- Preparar: véspera, 07:30. A "Médica Treino B" ativa e lotada na unidade de treino com o CBO 225125 (carga de
  treino). Nenhum feriado nos próximos 7 dias.
- Passos:
  1. "Gerar agenda" > aba "Agendas" > "Nova agenda". Preencha o quadro "Agenda" e o quadro "Vigência" como na tabela
     de "Antes de começar".
  2. No turno que já vem, ponha "Fim" 10:00 e "Vagas por horário" 1. Em "Tipos de vaga e cota do turno 1", ponha 2
     na cota de "Primeira consulta" e deixe a de "Retorno" vazia ("sem teto").
  3. Clique em "Adicionar turno". No turno 2, ponha o mesmo "Dia" do turno 1, "Início" 10:00, "Fim" 10:30, "Modo"
     "Ordem de chegada (fichas)" e "Fichas" 5; apague a cota de "Primeira consulta" que veio copiada.
  4. Em cada turno, clique em "Repetir nos dias" (em tela larga, é o botão com o ícone de cópia no fim da linha do
     turno), marque os outros dias de segunda a sexta e clique em "Repetir".
  5. Em "Prévia das vagas", ponha "De" hoje e "Até" 6 dias depois.
  6. Clique em "Criar a agenda".
- Resultado esperado: a tabela fica com 10 turnos, numerados de 1 a 10. A coluna "Vagas" (em tela estreita, o título
  "Turno N · … vagas") mostra 9 em cada turno das 07:00–10:00 e 5 em cada turno das 10:00–10:30; repetir avisa "Turno
  repetido em …". Não aparece o quadro "Avisos (não impedem gravar)". A prévia mostra "14 vagas" em cada dia de segunda
  a sexta e "Sem turno" no sábado e no domingo; os totais são "Vagas oferecidas" 70, "Dias com vagas" 5, "Fechadas" 0 e
  "Vagas da grade" 70. Ao criar: "Agenda N criada: Homologação Médica B." (anote o N). A agenda aparece na lista, ativa.
- Conferido: `packages/shared/src/agenda.ts:1026-1106` (validarGrade: a cota com tipo sem teto não gera aviso, linha
  1088); `apps/web/src/components/agenda/agenda-regras.ts:573-598` (montarPrevia e totaisDaPrevia, sem descontar o que
  passou); `apps/web/src/components/agenda/grade-editor.tsx:722-729` e `:758-759`; testes
  `apps/api/test/agenda-agendas.test.ts`, "agenda nova: a versão 1, as linhas dos dias até o horizonte e a trilha; erros
  da grade por campo", e `apps/web/test/agenda-gerar.test.ts`, "na ordem de chegada valem as fichas…", "a cota vazia é
  sem teto…" e "a prévia na tela: o nome de cada dia para o leitor de tela, os totais…" (rodados em 22/12/2026,
  passaram).

### HOM-AGE-02 — A grade recusa o que não fecha e só avisa o que sobra
- Função do legado: Gerar Agenda
- Quem executa: gestão
- Prioridade: importante
- Preparar: a agenda do HOM-AGE-01. Nada deste caso é gravado.
- Passos:
  1. Na linha da agenda, clique em "Nova versão". Preencha "Motivo da versão nova" com "Teste de homologação".
  2. Ponha "A partir de" ontem. Depois, "A partir de" amanhã e "Até" hoje. Apague o "Até".
  3. No turno das 07:00–10:00 de segunda-feira, ponha "Fim" 06:00; depois volte a 10:00.
  4. No mesmo turno, ponha "Duração (min)" 200; depois 25; depois volte a 20.
  5. Ponha a cota de "Primeira consulta" em 10; depois "Primeira consulta" 5 e "Retorno" 6.
  6. Clique em "Adicionar turno" e ponha o turno novo na segunda-feira, das 09:00 às 11:00.
  7. Veja o botão "Gravar a versão nova" e o rodapé. Clique em "Ir para o primeiro". Depois, em "Cancelar".
- Resultado esperado: cada mensagem aparece no próprio campo: "A vigência começa hoje ou depois: o passado da agenda não
  muda"; "O fim da vigência é antes do início"; "O fim do turno é antes do início. O plantão que passa da meia-noite são
  dois turnos: um até 24:00 e outro desde 00:00 do dia seguinte."; "A duração do horário é maior que o turno"; "A cota
  passa das 9 vagas do turno"; no "Início" do turno novo, "Sobrepõe o turno 07:00–10:00 de segunda-feira" (ou o das
  10:00–10:30), e no dos dois turnos de segunda-feira, "Sobrepõe o turno 09:00–11:00 de segunda-feira". Com 25 minutos e
  com as cotas 5 e 6, o quadro "Avisos (não impedem gravar)" mostra "Sobram 5 minutos no fim do turno" e "As cotas somam
  11 para 9 vagas: os tipos disputam as vagas". No passo 7, "Gravar a versão nova" fica desligado enquanto houver erro
  (o clique não faz nada), e o rodapé diz "3 campos a corrigir para gravar." (os três "Início" de segunda-feira); "Ir
  para o primeiro" leva o cursor ao primeiro campo com erro. Nada é gravado. Em "Versões", continua só a versão 1.
- Conferido: `packages/shared/src/agenda.ts:1026-1106` (as mensagens e os avisos);
  `apps/web/src/components/agenda/grade-editor.tsx:623`, `:689` e `:1130-1143` (o botão desligado com erro e o
  rodapé); `apps/web/src/components/agenda/agenda-regras.ts:304` (EXPLICACAO_PLANTAO); testes
  `apps/web/test/agenda-gerar.test.ts`, "o fim antes do início leva a explicação do plantão…", "turnos sobrepostos no
  mesmo dia: o erro vai no início de cada um", "a vigência no passado e a cota acima das vagas ficam no próprio campo" e
  "o primeiro erro na ordem do formulário…", e `apps/api/test/agenda-agendas.test.ts`, "agenda nova: …; erros da grade
  por campo" (rodados em 22/12/2026, passaram).

### HOM-AGE-03 — Parâmetros sem versão nova: horizonte e orientações
- Função do legado: Gerar Agenda
- Quem executa: gestão; a recepção confere
- Prioridade: importante
- Preparar: a agenda do HOM-AGE-01, com "Horizonte (dias)" 30.
- Passos:
  1. Gestão: na linha da agenda, "Versões" > "Parâmetros". Mude "Horizonte (dias)" para 20 e "Orientações ao paciente"
     para "Chegue 15 minutos antes, com o cartão do SUS e um documento com foto.". Clique em "Salvar".
  2. Recepção: "Agendamentos", visão "Dia", agenda "Homologação Médica B". Ponha em "Dia" a data de hoje mais 21 dias
     corridos. Depois, hoje mais 20 dias (se cair no fim de semana, o dia útil antes).
- Resultado esperado: o diálogo se chama "Parâmetros da agenda N" ("Mudam sem versão nova da grade.") e avisa
  "Parâmetros da agenda salvos.". Em "Versões", continua só a versão 1. No dia de hoje mais 21 aparece "Fora do
  horizonte de marcação: a agenda marca até <hoje mais 20>."; no outro, os horários livres aparecem como botões. As
  orientações novas saem no comprovante (HOM-AGE-22).
- Conferido: `packages/shared/src/agenda.ts:188-191` (dentroDoHorizonte);
  `apps/web/src/components/agenda/agendamentos-regras.ts:340-345` (motivoSemMarcacao);
  `apps/web/src/components/agenda/agendas-lista.tsx:214` e `:230-231`; testes
  `apps/web/test/agenda-agendamentos.test.ts`, "por que não se marca no dia: encerrada, sem vagas, passado, além do
  horizonte, fechado", e `apps/web/test/agenda-gerar.test.ts`, "os parâmetros da agenda nova e o motivo" (rodados em
  22/12/2026, passaram).

### HOM-AGE-04 — Tipos de vaga: novo, os do sistema e o que está em uso
- Função do legado: Gerar Agenda
- Quem executa: gestão
- Prioridade: importante
- Preparar: a agenda do HOM-AGE-01 usa "Primeira consulta" e "Retorno".
- Passos:
  1. "Gerar agenda" > aba "Tipos de vaga" > "Novo tipo". "Nome" "Pré-natal (homologação)"; deixe o "Código" em branco
     e leia a dica do campo. Salve.
  2. Na linha de "Primeira consulta", procure o botão "Desativar".
  3. Desative "Pré-natal (homologação)". Depois, "Reativar".
  4. Abra "Novo tipo" de novo, "Nome" "Outro pré-natal" e "Código" "PRE_NATAL_HOMOLOGACAO". Salve. Feche sem gravar.
- Resultado esperado: a dica diz "Em branco: PRE_NATAL_HOMOLOGACAO."; aparece "Tipo de vaga “Pré-natal (homologação)”
  cadastrado." e a linha mostra "PRE_NATAL_HOMOLOGACAO". "Primeira consulta" e "Retorno" têm o selo "do sistema" e não
  têm o botão "Desativar". O tipo novo, que nenhuma grade usa, fica "desativado" ("Pré-natal (homologação)
  desativado.") e volta ("… reativado."). O código repetido fica no campo: "Já existe tipo de vaga com este código". O
  tipo que uma grade em vigor ou futura usa não se desativa ("Tipo de vaga usado por grade em vigor ou futura"): está
  no teste, não neste caso.
- Conferido: `packages/shared/src/agenda.ts:1194-1204` (codigoTipoVaga); `packages/shared/src/agenda-api.ts:1062-1064`;
  `apps/web/src/components/agenda/tipos-vaga.tsx:42`, `:85`, `:110` e `:150-172`;
  `apps/web/src/components/agenda/agenda-regras.ts:927-937`; testes `apps/api/test/agenda-agendas.test.ts`, "copiar a
  grade para outro profissional; tipos de vaga do sistema e em uso", e `apps/web/test/agenda-gerar.test.ts`, "o código
  do tipo sai do rótulo e não se repete" (rodados em 22/12/2026, passaram).

### HOM-AGE-05 — Unidade solicitante externa com CNES provisório
- Função do legado: Gerar Agenda (unidade solicitante da cota)
- Quem executa: gestão; a recepção confere (a gestão não tem o "Novo agendamento", HOM-AGE-36)
- Prioridade: importante
- Preparar: nenhuma unidade chamada "UBS Treino Norte".
- Passos:
  1. Gestão: "Gerar agenda" > aba "Unidades solicitantes" > "Nova unidade externa". "Nome" "UBS Treino Norte", "CNES"
     em branco, um "Tipo" qualquer. Salve.
  2. Recepção: abra "Agendamentos" > "Novo agendamento" e veja as opções de "Unidade solicitante". Feche sem marcar.
- Resultado esperado: aparece "UBS Treino Norte cadastrada com o CNES provisório X…" (X e 6 dígitos). Na lista de
  "Unidades externas", ela tem o selo "CNES provisório". No "Novo agendamento", a opção é "UBS Treino Norte (externa)".
- Conferido: `apps/web/src/components/agenda/unidades-solicitantes.tsx:42`, `:89` e `:153`;
  `apps/web/src/components/agenda/marcar-dialog.tsx:276-287`; `packages/shared/src/roles.ts:379-437` (a gestão sem
  `agenda.marcar`); testes `apps/api/test/agenda-agendas.test.ts`, "unidade externa: CNES provisório, sem lotação e fora
  do diretório…", e `apps/web/test/agenda-gerar.test.ts`, "a unidade externa: o nome e o CNES opcional…" (rodados em
  22/12/2026, passaram).

### HOM-AGE-06 — Copiar a agenda, com vagas reservadas para a unidade externa
- Função do legado: Gerar Agenda (copiar agenda; cotas por unidade solicitante)
- Quem executa: gestão; a recepção confere a reserva
- Prioridade: importante
- Preparar: a "UBS Treino Norte" do HOM-AGE-05. A "Médica Treino A" lotada com o CBO 225125.
- Passos:
  1. Gestão: na linha de "Homologação Médica B", clique em "Copiar". No diálogo "Copiar a agenda N", clique direto em
     "Ajustar a grade antes de criar" (o que se digita no diálogo não passa para o editor).
  2. No editor "Nova agenda com a grade de outra", preencha "Profissional" "Médica Treino A", "Ocupação (CBO)" 225125
     e "Nome da agenda" "Homologação cópia"; "A partir de" já vem hoje. Em cada turno das 07:00–10:00 (de segunda a
     sexta), use "Reservar vagas para uma unidade": "UBS Treino Norte", 8 vagas. Clique em "Criar a agenda" (anote o
     código M).
  3. Recepção: "Novo agendamento" para "Íris Treino Campos", "Retorno", agenda "Homologação cópia", unidade
     solicitante própria, "Escolher o dia" D+1, 07:00. "Marcar".
  4. Recepção: "Novo agendamento" para "João Treino Dantas", "Retorno", agenda "Homologação cópia", "Escolher o dia"
     D+1. Veja as opções. Depois troque a "Unidade solicitante" para "UBS Treino Norte (externa)" e veja de novo.
     Feche sem marcar.
- Resultado esperado: o editor abre com "Grade copiada de N · Homologação Médica B", os mesmos turnos e cotas e o
  "Horizonte (dias)", os "Encaixes por dia" e as "Orientações ao paciente" da agenda N; "Profissional", "Ocupação
  (CBO)" e "Nome da agenda" vêm em branco, e "Criar a agenda" fica desligado ("2 campos a corrigir para gravar.") até
  escolher o profissional e a ocupação. Ao criar: "Agenda M criada: Homologação cópia.". A Íris é marcada. No passo
  4, com a unidade própria, as opções do turno 1 ficam desligadas com "Sem vaga para esta unidade solicitante neste
  turno (reservadas a outras unidades)"; com a "UBS Treino Norte", ficam livres. No dia D+1 da cópia, o turno 1 mostra
  "1 de 9 vagas ocupadas · abertas a qualquer solicitante: 1 de 1" e "UBS Treino Norte: 0 de 8 reservadas".
- Conferido: `apps/web/src/components/agenda/agendas-lista.tsx:98-129` (o "Ajustar a grade antes de criar" só leva a
  agenda de origem, linha 121); `apps/web/src/components/agenda/grade-editor.tsx:582-591` (a cópia leva a grade, o
  horizonte, os encaixes e as orientações), `:620` e `:795`; `apps/web/src/components/agenda/agenda-regras.ts:383-388`
  (validarParametros: profissional e ocupação na agenda nova);
  `apps/web/src/components/agenda/agendamentos-regras.ts:410-421` (recusaDoTurno) e `:333-335`;
  `apps/web/src/components/agenda/vagas-dia.tsx:40-60`; testes `apps/api/test/agenda-agendas.test.ts`, "copiar a grade
  para outro profissional…" e "vagas por horário e cotas por tipo e por unidade solicitante", e
  `apps/web/test/agenda-agendamentos.test.ts`, "o turno recusa o tipo que não aceita, a cota esgotada e a solicitante
  sem vaga aberta (a reservada passa)" (rodados em 22/12/2026, passaram).

### HOM-AGE-07 — Versão nova da grade: o passado não muda e o agendado que fica fora
- Função do legado: Gerar Agenda (editar e versionar a grade)
- Quem executa: gestão
- Prioridade: essencial
- Preparar: "Hugo Treino Barros" marcado em D+5, 07:00.
- Passos:
  1. Na linha de "Homologação Médica B", clique em "Nova versão". Ponha "A partir de" D+5 e o "Motivo da versão nova"
     "Médica B passa a começar às 08:00".
  2. No turno das 07:00–10:00 do dia da semana de D+5, mude "Início" para 08:00. Leia o quadro "O que muda nas versões
     ao gravar".
  3. Clique em "Gravar a versão nova". No resultado, clique em "Ver os agendados afetados".
  4. Abra "Versões" da agenda.
- Resultado esperado: o quadro diz "A versão 1 passa a terminar em <o dia antes de D+5>." (o dia do calendário, mesmo
  que seja domingo). Ao gravar: "Versão 2 da grade gravada."; o título "Versão 2 gravada, a partir de <D+5>"; "A versão
  1 passou a terminar em <o dia antes de D+5>."; o alerta "1 agendado ficou fora da grade nova", com "Remaneje ou
  cancele e avise as pessoas na Manutenção da agenda." O link abre a aba "Agendados afetados" com o Hugo e "Fora da
  grade nova". Em "Versões", a 1 aparece "Em vigor" e a 2, "Futura". Na visão "Dia" de "Agendamentos", o D+4 continua
  com "Oferecidas" 14 e o D+5 passa a 11 (o turno 1 desse dia começa às 08:00): a versão nova não muda os dias antes
  dela.
- Conferido: `apps/web/src/components/agenda/grade-editor.tsx:763-764` e `:836-884`;
  `apps/web/src/components/agenda/agenda-regras.ts:463-466`; `packages/shared/src/agenda.ts:109-114` (MOTIVOS_AFETADO);
  testes `apps/api/test/agenda-agendas.test.ts`, "versão nova: os afetados, a anterior encerrada, a continuação e a
  descartada; o passado da agenda não muda" e "o AG04 de ontem não muda com feriado, bloqueio ou versão nova", e
  `apps/web/test/agenda-gerar.test.ts`, "a que está em vigor termina na véspera…" e "a situação de cada versão na linha
  do tempo" (rodados em 22/12/2026, passaram).

### HOM-AGE-08 — Encerrar e reabrir a agenda
- Função do legado: Gerar Agenda (desativar a agenda)
- Quem executa: gestão; a recepção confere o passo 3
- Prioridade: importante
- Preparar: dia D. A cópia "Homologação cópia" (M) do HOM-AGE-06, com a Íris em D+1, 07:00.
- Passos:
  1. Na linha da cópia, "Versões" > "Encerrar". "Encerrar a partir de" D+2, "Motivo" "Médica A muda de unidade".
     "Encerrar".
  2. De novo "Encerrar", agora com "Encerrar a partir de" hoje e "Motivo" "Agenda de homologação encerrada".
  3. Recepção: "Agendamentos", visão "Dia", agenda "Homologação cópia", dia D+1.
  4. Gestão: mude a "Situação" da lista para "Encerradas", abra "Versões" da cópia e clique em "Reabrir" ("Motivo"
     "Reabrir para conferir"). Clique em "Gravar a versão nova da grade". No editor, "A partir de" já vem amanhã (D+1):
     preencha "Motivo da versão nova" com "Reabertura da homologação"; no turno das 07:00–10:00 do dia da semana de
     D+1, mude "Vagas por horário" para 2 (o HOM-AGE-37 usa). Clique em "Gravar a versão nova".
- Resultado esperado: no passo 1, "Agenda M encerra em <D+2>.", "A versão 1 termina em <o dia antes de D+2>." (o dia
  do calendário) e "Nenhum agendado ficou fora.". No passo 2, "Agenda M encerrada.", "A versão 1 termina em <ontem>."
  e o alerta "1 agendado ficou fora da agenda", com o link "Remanejar ou cancelar e avisar". A cópia some da lista das
  ativas. No passo 3, o dia diz "Agenda encerrada: só consulta." e a Íris continua lá, sem botões de marcar. No passo
  4, "Agenda M reaberta." e "A agenda voltou a ativa, sem grade: as vagas voltam com uma versão nova da grade."; o
  editor abre com os turnos e a reserva da versão 1; sem o motivo, "Gravar a versão nova" fica desligado e o rodapé diz
  "1 campo a corrigir para gravar."; a coluna "Vagas" do turno mudado passa de 9 a 18. Depois de gravar, "Versão 2 da
  grade gravada.", o título "Versão 2 gravada, a partir de <D+1>", "As outras versões não mudaram." (a 1 já terminou
  ontem) e "Nenhum agendado ficou fora da grade nova.".
- Conferido: `apps/web/src/components/agenda/agendas-lista.tsx:294-298`, `:320-325` e `:340-358`;
  `apps/web/src/components/agenda/grade-editor.tsx:86-89` e `:574-580` (a versão nova parte da última grade, a partir de
  amanhã), `:621` e `:1044` (o motivo da versão nova; `agenda-regras.ts:407-412`, validarMotivo) e `:836-884` (o
  resultado); `packages/shared/src/agenda.ts:349-355` (vagasDoTurno: 9 horários × 2) e
  `:393-412` (planejarNovaVersao: a versão que terminou antes não muda);
  `apps/api/src/modules/agenda/agendas.service.ts:378-401`; teste `apps/api/test/agenda-agendas.test.ts`, "encerrar no
  futuro e hoje; reabrir" (rodado em 22/12/2026, passou).

## Manutenção da Agenda: feriados

### HOM-AGE-09 — Os feriados nacionais e os pontos facultativos do ano
- Função do legado: Gerar Agenda e Manutenção da Agenda (feriados)
- Quem executa: gestão
- Prioridade: essencial
- Preparar: nenhum.
- Passos:
  1. "Manutenção da agenda" > aba "Feriados". Clique na seta "Ano seguinte" (ao lado do ano, no alto) até aparecer
     2027 (ou use Alt+Shift+→). Não há campo para digitar o ano.
  2. Leia os cartões "Nacionais" e "Pontos facultativos nacionais".
- Resultado esperado: "Nacionais" ("Calculados pelo sistema (fixos e móveis): sempre fecham a agenda.") lista, com o
  selo "Fecha a agenda": Confraternização Universal (01/01), Sexta-feira Santa (Paixão de Cristo) (26/03), Tiradentes
  (21/04), Dia do Trabalho (01/05), Independência do Brasil (07/09), Nossa Senhora Aparecida (12/10), Finados (02/11),
  Proclamação da República (15/11), Dia Nacional de Zumbi e da Consciência Negra (20/11) e Natal (25/12). "Pontos
  facultativos nacionais" ("Só sugestão: a agenda continua aberta, a não ser que a gestão cadastre o dia com
  “fecha”.") lista, com "Não fecha" e o botão "Cadastrar": Carnaval (segunda-feira) (08/02), Carnaval (terça-feira)
  (09/02), Quarta-feira de Cinzas (até as 14h) (10/02) e Corpus Christi (27/05).
- Diferença para o legado: os feriados estaduais e municipais e o que a UNIRG fecha não vêm prontos; a gestão
  cadastra (critério 12 de [../VIRADA.md](../VIRADA.md): feriados dos próximos 12 meses). Quais são: (a confirmar).
- Conferido: `packages/shared/src/agenda.ts:226-259` (FERIADOS_FIXOS, a Páscoa de 2027 em 28/03 e os pontos
  facultativos); `apps/web/src/components/agenda/feriados.tsx:349-377` (o ano só muda pelas setas, pelo "Ano atual" e
  pelos atalhos); testes `apps/api/test/agenda-agendas.test.ts`, "feriados: o nacional fixo e o móvel fecham, o ponto
  facultativo sugerido não fecha, o cadastrado fecha e se desfaz", e `apps/web/test/agenda-manutencao.test.ts`, "os
  nacionais só leitura, as sugestões com "Cadastrar" e os cadastrados com alterar e remover; o ano com os atalhos"
  (rodados em 22/12/2026, passaram).

### HOM-AGE-10 — Feriado municipal: fecha o dia, mostra o afetado e se remove
- Função do legado: Manutenção da Agenda (feriados)
- Quem executa: gestão
- Prioridade: essencial
- Preparar: véspera. "Gabriela Treino Souto" marcada em D+4, 07:00.
- Passos:
  1. "Manutenção da agenda" > "Feriados" > "Novo feriado". "Data" D+4, "Abrangência" "Municipal", "Nome" "Feriado
     municipal de homologação", "Tipo" "Feriado"; sem "Só em …" e sem "Repete todo ano". Salve.
  2. Abra a aba "Agendados afetados".
  3. Volte a "Feriados" e cadastre outro feriado na mesma data, "Nome" "Outro feriado".
  4. Na linha do feriado do passo 1, clique em "Remover", escreva o "Motivo" "Cadastrado só para a homologação" e
     confirme em "Remover". Abra de novo a aba "Agendados afetados".
- Resultado esperado: o diálogo mostra "A agenda fica fechada no dia: os agendados nele aparecem nos afetados.". Depois
  de salvar: "Feriado cadastrado.", o título "Feriado municipal de homologação, <dia da semana>, <D+4>: a agenda fica
  fechada no dia.", "N dias de agenda recalculados (de hoje em diante)." e o alerta "1 agendado ficou fora" com
  "<D+4>, 07:00 · Gabriela Treino Souto (Homologação Médica B): Feriado municipal de homologação". Nos afetados, a
  Gabriela aparece com essa descrição. O repetido é recusado no campo "Data": "Já existe feriado neste dia para esta
  unidade" (vale qualquer "Abrangência" na mesma data). Ao remover: "Feriado municipal de homologação removido.", "As
  vagas do dia voltaram (de hoje em diante)." e a Gabriela sai dos afetados.
- Conferido: `apps/web/src/components/agenda/feriados.tsx:130` e `:194`, `:248-269`;
  `apps/web/src/components/agenda/bloqueios.tsx:74-100`; `packages/shared/src/agenda-api.ts:1067`;
  `apps/api/src/modules/agenda/manutencao.service.ts:151-152` (o repetido é a mesma data na mesma unidade); teste
  `apps/api/test/agenda-agendas.test.ts`, "feriados: …, o cadastrado fecha e se desfaz" (o FERIADO_DUPLICADO e a
  descrição do dia fechado; rodado em 22/12/2026, passou).

### HOM-AGE-11 — Ponto facultativo: com e sem "Fecha a agenda neste dia"
- Função do legado: Manutenção da Agenda (pontos facultativos)
- Quem executa: gestão; a recepção confere
- Prioridade: importante
- Preparar: véspera, depois do HOM-AGE-15 (o Hugo saiu de D+5: o dia não tem agendado). O D+5 está na versão 2 da
  grade (HOM-AGE-07), com 11 vagas.
- Passos:
  1. "Novo feriado": "Data" D+5, "Abrangência" "Da instituição", "Nome" "Ponto facultativo de homologação", "Tipo"
     "Ponto facultativo", sem marcar "Fecha a agenda neste dia". Salve.
  2. Recepção: "Agendamentos", visão "Dia", agenda "Homologação Médica B", dia D+5.
  3. Gestão: "Alterar" o ponto facultativo, marque "Fecha a agenda neste dia" e salve. Recepção: recarregue o dia D+5.
  4. Gestão: "Remover" o ponto facultativo ("Motivo" "Só para a homologação"). Recepção: recarregue o dia D+5.
- Resultado esperado: sem "fecha", o diálogo diz "A agenda continua aberta no dia."; ao salvar, "Ponto facultativo
  cadastrado." e o título "Ponto facultativo de homologação, <dia da semana>, <D+5>: a agenda continua aberta no
  dia."; o dia D+5 mostra "Ponto facultativo de homologação (não fecha a agenda)." e as 11 vagas livres. Com "fecha",
  "Feriado alterado.", "…: a agenda fica fechada no dia." e "Nenhum agendado ficou fora."; o dia fica "Fechado: Ponto
  facultativo de homologação", sem botões de marcar. Ao remover, "As vagas do dia voltaram (de hoje em diante)." e o
  dia volta a ter as 11 vagas.
- Conferido: `apps/web/src/components/agenda/vagas-dia.tsx:192`; `apps/web/src/components/agenda/feriados.tsx:130` e
  `:194`; testes `apps/web/test/agenda-gerar.test.ts`, "o ponto facultativo nacional (Carnaval) não fecha e vira
  sugestão; o cadastrado com "fecha" fecha", e `apps/web/test/agenda-manutencao.test.ts`, "a sugestão vira ponto
  facultativo da instituição, que fecha se a gestão quiser" e "alterar leva nome, tipo, fecha e recorrente…" (rodados
  em 22/12/2026, passaram).

## Manutenção da Agenda: bloqueios e ausências

### HOM-AGE-12 — Bloqueio de parte do dia numa agenda
- Função do legado: Manutenção da Agenda (bloqueio com aviso dos agendados)
- Quem executa: gestão; a recepção confere o dia (passo 2)
- Prioridade: essencial
- Preparar: véspera. "Carla Treino Nunes" marcada em D+2, 08:20.
- Passos:
  1. "Manutenção da agenda" > "Bloqueios e ausências" > "Novo". Em "O que fecha", "Agenda"; "Agenda" "Homologação
     Médica B"; desmarque "Dias inteiros"; "Primeiro dia" e "Último dia" D+2; "Hora do começo (no primeiro dia)" 08:00;
     "Hora do fim (no último dia)" 09:00; "Motivo" "Reunião da equipe". Salve.
  2. Recepção: abra o dia D+2 da agenda.
- Resultado esperado: "Bloqueio registrado."; o título "Bloqueio salvo: <D+2>, 08:00–09:00."; "1 dia de agenda
  recalculado (de hoje em diante)."; o alerta "1 agendado ficou fora" com "<D+2>, 08:20 · Carla Treino Nunes
  (Homologação Médica B): Bloqueio: Reunião da equipe" e o botão "Remanejar ou cancelar e avisar". O dia D+2 tem 3
  horários fechados (08:00, 08:20 e 08:40) e 11 vagas oferecidas. A linha do bloqueio fica na lista, com "Alterar",
  "Desfazer" e "Histórico".
- Conferido: `apps/web/src/components/agenda/bloqueios.tsx:74-100` e `:207`;
  `apps/web/src/components/agenda/agenda-regras.ts:816-820`; `packages/shared/src/agenda.ts:471` (a descrição "Bloqueio:
  motivo"); testes `apps/api/test/agenda-agendas.test.ts`, "bloqueio e ausência: fecham as vagas, listam os afetados,
  guardam o histórico; desfazer reabre", e `apps/web/test/agenda-gerar.test.ts`, "a ausência do profissional fecha o
  dia; o bloqueio da unidade de 08:00 às 09:00 fecha 3 horários…" (rodados em 22/12/2026, passaram).

### HOM-AGE-13 — Ausência do profissional (férias) fecha todas as agendas dele
- Função do legado: Manutenção da Agenda (ausência e férias do profissional)
- Quem executa: gestão
- Prioridade: essencial
- Preparar: véspera. "Elisa Treino Prado" (07:00) e "Fábio Treino Reis" (07:20) marcados em D+3.
- Passos:
  1. "Novo". Em "O que fecha", "Profissional (ausência)"; "Profissional" "Médica Treino B"; "Tipo da ausência"
     "Férias"; "Dias inteiros" marcado; "Primeiro dia" e "Último dia" D+3; "Motivo" "Férias". Salve.
  2. Abra "Agendados afetados" e filtre por "Profissional" "Médica Treino B".
- Resultado esperado: "Ausência registrada."; "Ausência salva: <D+3> (dia inteiro)."; o alerta "2 agendados ficaram
  fora", com a Elisa e o Fábio e a descrição "Férias: Férias". O dia D+3 fica "Fechado: Férias: Férias" em todas as
  agendas da "Médica Treino B" na unidade (a de homologação e a da carga de treino); os agendados da agenda da carga
  nesse dia, se houver, também aparecem nos afetados.
- Conferido: `packages/shared/src/agenda.ts:87-90` e `:471`; `apps/api/src/modules/agenda/vagas.service.ts:865`;
  teste `apps/api/test/agenda-agendas.test.ts`, "bloqueio e ausência: …" (a ausência com a descrição "Férias: Férias";
  rodado em 22/12/2026, passou).

### HOM-AGE-14 — Alterar e desfazer o bloqueio; o que já começou; o histórico
- Função do legado: Manutenção da Agenda (listar, editar e desfazer bloqueios)
- Quem executa: gestão
- Prioridade: importante
- Preparar: véspera. O bloqueio do HOM-AGE-12 (Carla afetada). A cópia "Homologação cópia" do HOM-AGE-06, com a
  Íris em D+1, 07:00.
- Passos:
  1. No bloqueio do HOM-AGE-12, "Alterar": mude "Hora do fim (no último dia)" para 08:20. Salve.
  2. Clique em "Desfazer", escreva o "Motivo" "Reunião cancelada" e confirme em "Desfazer". Marque "Incluir os
     desfeitos", nos filtros da lista, e clique em "Histórico" na linha do bloqueio.
  3. "Novo": "Agenda" "Homologação cópia", "Dias inteiros", "Primeiro dia" hoje, "Último dia" D+1, "Motivo" "Teste do
     bloqueio em curso". Salve. Depois, "Alterar" esse bloqueio.
  4. No mesmo diálogo, mude o "Último dia" para hoje e salve. Depois, "Desfazer" ("Motivo" "Fim do teste").
- Resultado esperado: no passo 1, "Bloqueio alterado." e "Nenhum agendado ficou fora." (só o 08:00 fecha; a Carla, às
  08:20, sai dos afetados). No passo 2, o diálogo "Desfazer o bloqueio" avisa "As vagas voltam a ser oferecidas de hoje
  em diante; os dias que já passaram ficam como estavam. Fica no histórico."; depois, "Bloqueio desfeito: as vagas
  voltam de hoje em diante." e a linha some da lista (a lista abre sem os desfeitos). Com "Incluir os desfeitos", ela
  volta com a situação "Desfeito", sem "Alterar" nem "Desfazer". O "Histórico" mostra "Criado em … por Gestão Treino A",
  "Alterado em …" com "Hora do fim: 09:00 → 08:20" e "Desfeito em …" com "Motivo: Reunião cancelada". No passo 3,
  "Bloqueio registrado.", "Bloqueio salvo: <D-1> a <D+1> (dias inteiros)." e o alerta "1 agendado ficou fora" com
  "<D+1>, 07:00 · Íris Treino Campos (Homologação cópia): Bloqueio: Teste do bloqueio em curso"; na lista, o bloqueio
  aparece "Em curso", e o "Alterar" avisa "Este bloqueio já começou: o que passou não muda. Só o fim (não antes de hoje)
  e o motivo mudam."; os outros campos ficam fechados. No passo 4, "Bloqueio alterado.", "Bloqueio salvo: <D-1> (dia
  inteiro)." e "Nenhum agendado ficou fora." (a Íris sai dos afetados); depois, "Bloqueio desfeito: …".
- Conferido: `apps/web/src/components/agenda/agenda-regras.ts:740-744` (acoesDoBloqueio), `:751-773` (validarBloqueio:
  começa hoje ou depois) e `:836-850` (diferencasDoEvento); `apps/web/src/components/agenda/bloqueios.tsx:74-100`,
  `:167`, `:207`, `:224`, `:372-410`, `:419-460`, `:470` e `:601-604` ("Incluir os desfeitos", desmarcado ao abrir);
  `apps/api/src/modules/agenda/manutencao.service.ts:238` (sem a marca, os desfeitos não vêm); testes
  `apps/api/test/agenda-agendas.test.ts`, "bloqueio e ausência: …; desfazer reabre" (BLOQUEIO_DESFEITO), e
  `apps/web/test/agenda-manutencao.test.ts`, "o que já começou só muda o fim (não antes de hoje) e o motivo", "onde o
  bloqueio está no tempo e o que a lista oferece" e "o alvo, o período, a consulta da lista e as mudanças do histórico
  em frases" (rodados em 22/12/2026, passaram).

## Manutenção da Agenda: afetados e encaixe

### HOM-AGE-15 — Remanejar os afetados e preparar o aviso
- Função do legado: Manutenção da Agenda (remanejar os agendados afetados, com aviso ao paciente)
- Quem executa: gestão (a recepção também pode)
- Prioridade: essencial
- Preparar: a Elisa afetada pelas férias (HOM-AGE-13) e o Hugo pela grade nova (HOM-AGE-07). O feriado de D+4 já
  removido (HOM-AGE-10). A Gabriela em D+4, 07:00.
- Passos:
  1. "Agendados afetados", sem filtro de período. Marque a caixa da Elisa e a do Hugo. Clique em "Remanejar".
  2. Em "Remanejar 2 agendamentos": "Agenda destino" "Homologação Médica B", "A partir de" D+4, "Canal" "Telefone",
     "Motivo" "Férias da médica e mudança de horário". Clique em "Remanejar 2".
  3. Em "Quem avisar do remanejamento", clique em "Copiar a mensagem" de uma pessoa e em "Imprimir a lista".
- Resultado esperado: "Remanejamento feito" e "2 remanejados."; cada pessoa com o horário de antes e o novo, nos
  primeiros horários livres de D+4 com o mesmo tipo (07:20 e 07:40; o 07:00 é da Gabriela). A mensagem é "Sua consulta
  de <dd/mm> às 07:00 na <unidade de treino> foi remarcada para <dd/mm de D+4> às 07:20. Motivo: Férias da médica e
  mudança de horário." (sem o profissional nem a especialidade). Sem telefone cadastrado, aparece "Sem telefone: avise
  na recepção ou pelo agente comunitário" e não há botão "WhatsApp". "Copiar a mensagem" avisa "Mensagem copiada.". A
  lista impressa tem as colunas "Pessoa", "Telefones", "Mensagem" e "Avisado". Os dois saem dos afetados; o agendamento
  antigo fica "Remarcado".
- Diferença para o legado: o aviso não sai sozinho por mensagem; a equipe copia o texto ou imprime a lista. Se a UNIRG
  avisa por WhatsApp e de qual conta: (a confirmar; [../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md), seção 13).
- Conferido: `apps/api/src/modules/agenda/apresentacao-agendamentos.ts:186-200` (textoDoAviso);
  `apps/web/src/components/agenda/agenda-regras.ts:1068-1073` (resumoDoLote);
  `apps/web/src/components/agenda/lote-afetados.tsx:66-72`, `:104` e `:122-170`; testes
  `apps/api/test/agenda-agendamentos.test.ts`, "lotes: remanejar e cancelar com a lista de quem avisar e o comprovante
  novo; o histórico e a trilha", e `apps/web/test/agenda-manutencao.test.ts`, "o lote confere a escolha (1 a 200)…",
  "quem avisar: o celular recebe WhatsApp; o fixo só a ligação…" e "o resultado do lote: os feitos com o horário novo…"
  (rodados em 22/12/2026, passaram).

### HOM-AGE-16 — Cancelar e avisar em lote, sem oferecer a vaga
- Função do legado: Manutenção da Agenda (cancelar em lote os afetados, com aviso ao paciente)
- Quem executa: gestão
- Prioridade: importante
- Preparar: o Fábio afetado pelas férias (HOM-AGE-13). Renato e Tiago "Aguardando" na lista de espera de "Médico
  clínico".
- Passos:
  1. "Agendados afetados": marque o Fábio e clique em "Cancelar e avisar".
  2. "Canal" "Telefone", "Motivo" "Férias da médica". Clique em "Cancelar 1".
  3. "Agendamentos", visão "Lista de espera".
- Resultado esperado: "Cancelamento feito" e "1 cancelado."; a mensagem "Sua consulta de <dd/mm> às 07:20 na <unidade
  de treino> foi cancelada. Motivo: Férias da médica. Procure a unidade para marcar de novo.". O Fábio sai dos
  afetados. Na lista de espera, Renato e Tiago continuam "Aguardando": o cancelamento em lote não oferece a vaga.
- Conferido: `apps/api/src/modules/agenda/lotes.service.ts:142-146`;
  `apps/api/src/modules/agenda/apresentacao-agendamentos.ts:199`; `../../AGENDA.md`, seção 8.3 ("o cancelamento em lote
  não oferece"); conferência pontual de 22/12/2026 (o cancelamento em lote não oferece a vaga à lista de espera), com
  um teste temporário que não fica no repositório.

### HOM-AGE-17 — Encaixe: motivo, sem hora e o limite do dia
- Função do legado: Manutenção da Agenda (encaixe e vaga extra)
- Quem executa: gestão (quem marca o encaixe é quem autoriza; a recepção também tem o botão). Quem autoriza o encaixe
  na UNIRG: (a confirmar; item 9 de [../VIRADA.md](../VIRADA.md)).
- Prioridade: importante
- Preparar: "Encaixes por dia" 1 na agenda de homologação. Ninguém encaixado em D+1.
- Passos:
  1. "Agendamentos" > "Encaixe". "Pessoa" "Carla Treino Nunes", "Agenda" "Homologação Médica B", "Data" D+1, "Hora"
     em branco, "Tipo de vaga" "Retorno", "Canal" "Recepção", "Motivo do encaixe" em branco. Clique em "Marcar o
     encaixe".
  2. Escreva o "Motivo do encaixe" "Dor intensa, pedido da médica" e clique de novo.
  3. Abra outro "Encaixe": "Elisa Treino Prado", mesma agenda e data, com motivo. Clique em "Marcar o encaixe".
- Resultado esperado: o diálogo diz "Vaga extra, fora das cotas: quem marca é quem autoriza.", "0 de 1 encaixe neste
  dia" e "Turnos do dia: 07:00–10:00, 10:00–10:30.". Sem motivo, o campo pede "Informe o motivo". Com motivo: "Encaixe
  de Carla Treino Nunes marcado." e "Encaixe marcado"; o encaixe fica às 07:00 (o começo do turno que não acabou), em
  "Encaixes do turno", sem ocupar vaga (o dia continua com 14 oferecidas). No passo 3, aparece "1 de 1 encaixe neste
  dia: limite atingido" e, ao marcar, "A agenda já tem os encaixes permitidos neste dia" no campo "Data".
- Conferido: `packages/shared/src/agenda.ts:841-847` (RECUSAS_ENCAIXE);
  `apps/web/src/components/agenda/agenda-regras.ts:1095-1102` (usoDosEncaixes) e `:1122-1136`;
  `apps/web/src/components/agenda/encaixe-dialog.tsx:125` e `:244-247`; testes
  `apps/api/test/agenda-agendamentos.test.ts`, "encaixe: fora da cota só com a permissão, com motivo, sem ocupar a vaga
  e no limite do dia", e `apps/web/test/agenda-manutencao.test.ts`, "a hora dentro de um turno do dia…; em branco vale o
  início do turno" e "o uso do limite e os turnos do dia…" (rodados em 22/12/2026, passaram).

## Agendamentos: marcar

### HOM-AGE-18 — Marcar pelo próximo horário livre e pelo horário da grade
- Função do legado: Agendamentos (marcar; agendar com o "próximo horário livre")
- Quem executa: recepção ("Recepção Treino A")
- Prioridade: essencial
- Preparar: véspera, antes das 10:00, depois da marcação da tabela de "Antes de começar".
- Passos:
  1. "Agendamentos", visão "Dia", agenda "Homologação Médica B", "Dia" hoje (D-1). Clique em "Próximo horário livre do
     dia (HH:MM)".
  2. No "Novo agendamento": "Pessoa" "Fábio Treino Reis", "Tipo de vaga" "Retorno", "Canal" "Telefone". "Marcar".
     Feche.
  3. Mude o "Dia" para D+1 e clique no botão "07:00, vaga livre". Marque "Kátia Treino Moura", "Retorno", "Canal"
     "Recepção". Na tela "Agendamento marcado", clique em "Abrir o dia na agenda".
- Resultado esperado: o botão do passo 1 mostra o primeiro horário de hoje que ainda não passou e está livre. Ao
  marcar: "Agendamento de Fábio Treino Reis marcado: <dia da semana>, <D-1>, HH:MM · N · Homologação Médica B.". A tela
  "Agendamento marcado" tem "Abrir o dia na agenda", "Baixar PDF", "Imprimir comprovante" e "Fechar". Em D+1, a Kátia
  ocupa o horário das 07:00; os números do dia ficam "Oferecidas" 14, "Ocupadas" 1, "Restantes" 13; o turno 1 diz
  "1 de 9 vagas ocupadas" e "Primeira consulta: 0 de 2 (2 restantes)", "Retorno: 1 (sem limite)".
- Conferido: `apps/web/src/components/agenda/vagas-dia.tsx:40-60` e `:196-208`;
  `apps/web/src/components/agenda/agendamentos-regras.ts:276-303` e `:326-330`;
  `apps/web/src/components/agenda/marcar-dialog.tsx:145`; testes `apps/api/test/agenda-agendamentos.test.ts`, "marca na
  vaga com a unidade solicitante, o canal, a observação e quem marcou; as recusas não gravam nada" e "próximo horário
  livre por especialidade ou profissional, sem feriado, bloqueio nem ausência…", e
  `apps/web/test/agenda-agendamentos.test.ts`, "o próximo horário livre do dia pula o lotado, o fechado e o que passou…"
  e "os números do dia, as cotas e as reservas em frases…" (rodados em 22/12/2026, passaram).

### HOM-AGE-19 — Agendar pela ficha da pessoa, com os avisos
- Função do legado: Agendamentos (agendar a partir do paciente, com o "próximo horário livre")
- Quem executa: recepção
- Prioridade: importante
- Preparar: "João Treino Dantas" sem agendamento na unidade.
- Passos:
  1. Busque e abra a ficha do João. No cartão "Agendamentos", clique em "Agendar".
  2. "Tipo de vaga" "Retorno", "Agenda" "N · Homologação Médica B". Em "Horário", com "Próximos livres", leia a lista e
     clique em "Próximo horário livre". Não marque esse horário.
  3. Clique em "Escolher o dia", ponha "Dia" D+1 e escolha 07:20; "Canal" "Recepção". "Marcar" e "Fechar".
  4. Na ficha, clique de novo em "Agendar" e leia os avisos. Feche sem marcar.
- Resultado esperado: antes de marcar, o cartão diz "Nenhum agendamento marcado nesta unidade." e o "Novo agendamento"
  abre com o João em "Pessoa". No passo 2, a lista traz até 8 horários livres da agenda, em ordem de dia e hora, a
  partir do primeiro que ainda não começou (na ordem de chegada, a ficha do turno que não acabou), cada um como "<dia
  curto> · <horário> · Médica Treino B (N · Homologação Médica B)"; os horários ocupados não aparecem, e "Ver mais
  horários" traz outros. "Próximo horário livre" escolhe o primeiro da lista, e embaixo aparece "Horário escolhido:
  <dia da semana>, <data>, <horário> · N · Homologação Médica B". Depois de marcar o 07:20, o cartão mostra o
  agendamento em "Próximos agendamentos". No passo 4 aparece "Já tem 1 agendamento nesta unidade: <dia curto de D+1>
  07:20 (Homologação Médica B).".
- Conferido: `apps/web/src/components/agenda/agendamentos-lista.tsx:410-470`;
  `apps/web/src/components/agenda/vagas-picker.tsx:46`, `:146-182` e `:262-266` (os próximos livres, o botão e o
  horário escolhido); `apps/web/src/components/agenda/agendamentos-regras.ts:402-404` (rotuloDaVagaLivre) e
  `:989-1002` (avisosDaPessoa); `apps/api/src/modules/agenda/vagas.service.ts:614-670` (vagasLivres: de agora em
  diante, uma ficha por turno, sem o dia em que a pessoa já tem horário na agenda); testes
  `apps/api/test/agenda-agendamentos.test.ts`, "agendamentos da pessoa na unidade: os próximos, os anteriores e as
  faltas dos últimos 12 meses", e `apps/web/test/agenda-agendamentos.test.ts`, "a ficha da pessoa: o cartão com o
  resumo, os próximos e o "Agendar"…" e "marcar com a pessoa da ficha: os avisos…" (rodados em 22/12/2026, passaram).

### HOM-AGE-20 — As recusas da marcação: cota, pessoa no dia e horizonte
- Função do legado: Agendamentos (marcar dentro das cotas)
- Quem executa: recepção
- Prioridade: essencial
- Preparar: a tabela de "Antes de começar" marcada (Otávio e Paulo usam as 2 vagas de "Primeira consulta" do turno 1
  de D; Marcos tem D, 07:00). O HOM-AGE-03 feito (horizonte 20).
- Passos:
  1. "Novo agendamento": "Pessoa" "Fábio Treino Reis", "Tipo de vaga" "Primeira consulta", agenda "Homologação Médica
     B", "Escolher o dia" D. Veja as opções do turno 1 e a da ficha.
  2. Troque a pessoa para "Marcos Treino Freitas", o tipo para "Retorno" e escolha 08:40 de D. Clique em "Marcar".
  3. Feche. Na visão "Dia" de D, leia o turno 1.
- Resultado esperado: no passo 1, os horários do turno 1 ficam desligados com "Cota deste tipo de vaga esgotada neste
  turno"; a ficha do turno 2 fica livre ("Ficha 3 · turno 10:00–10:30, 3 fichas livres"). No passo 2, o campo "Horário"
  mostra "O paciente já tem horário nesta agenda neste dia" e nada é marcado. No passo 3, o turno 1 mostra "Primeira
  consulta: 2 de 2 (0 restantes)". O dia além do horizonte já foi conferido no HOM-AGE-03 ("Data além do horizonte de
  marcação da agenda" é a recusa da API).
- Conferido: `packages/shared/src/agenda.ts:743-752` (RECUSAS_MARCACAO);
  `apps/web/src/components/agenda/agendamentos-regras.ts:410-449` e `:536-550` (validarMarcacao); testes
  `apps/api/test/agenda-agendamentos.test.ts`, "marca na vaga…; as recusas não gravam nada" (PACIENTE_JA_MARCADO_NO_DIA,
  FORA_DO_HORIZONTE, DIA_PASSADO) e "encaixe: …" (COTA_ESGOTADA), e `apps/web/test/agenda-agendamentos.test.ts`, "as
  opções do dia: cada horário livre na hora marcada e uma ficha por turno, com o aviso do turno" e "a marcação confere a
  pessoa (a falecida não marca), o tipo, o horário, a pessoa no dia e o turno" (rodados em 22/12/2026, passaram).

### HOM-AGE-21 — Duas recepções no mesmo horário: só uma marca
- Função do legado: Agendamentos (trava contra dois agendamentos no mesmo horário)
- Quem executa: recepção ("Recepção Treino A" e "Recepção Treino B", em dois computadores)
- Prioridade: essencial
- Preparar: D+1, 07:40 livre na agenda de homologação.
- Passos:
  1. As duas abrem "Novo agendamento": a A para "Ana Treino Rocha", a B para "Bruno Treino Matos", ambos "Retorno",
     agenda "Homologação Médica B", "Escolher o dia" D+1, horário 07:40, "Canal" "Recepção".
  2. A clica em "Marcar". Depois, B clica em "Marcar".
  3. B escolhe 08:00 e marca.
- Resultado esperado: a A marca. A B recebe o aviso de erro "Horário sem vaga: escolha outro", que fica até ser fechado;
  o mesmo texto aparece no campo do horário, e a lista de horários é recarregada sem o 07:40. No passo 3, o Bruno é
  marcado às 08:00. Em D+1 não há duas pessoas no mesmo horário.
- Conferido: `apps/web/src/components/agenda/marcar-dialog.tsx:148-157`;
  `apps/web/src/components/agenda/agendamentos-regras.ts:484` e `:498-503` (RECUSAS_DE_CONFLITO); `../../AGENDA.md`,
  seção 8.3 ("Marcar"); testes `apps/api/test/agenda-agendamentos.test.ts`, "concorrência na marcação (conexões
  separadas): a mesma vaga, a última da cota, as fichas e cinco pedidos juntos", e
  `apps/web/test/agenda-agendamentos.test.ts`, "a recusa da API vai para o campo (409 de vaga recarrega)…" (rodados em
  22/12/2026, passaram).

### HOM-AGE-22 — Comprovante do agendamento: imprimir e PDF
- Função do legado: Agendamentos (comprovante)
- Quem executa: recepção
- Prioridade: essencial
- Preparar: a Kátia em D+1, 07:00 (HOM-AGE-18); a Ana na ficha 1 de D; as orientações do HOM-AGE-03; o Fábio de D+3
  cancelado no HOM-AGE-16.
- Passos:
  1. Visão "Dia", D+1: no agendamento da Kátia, "Ações" > "Imprimir comprovante". Depois, "Baixar comprovante (PDF)".
  2. Dia D: no agendamento da Ana, as mesmas duas ações.
  3. Visão "Lista", período até D+3, "Buscar" "Fábio": abra o "Ações" do agendamento cancelado de D+3.
- Resultado esperado: o impresso da Kátia traz no alto a instituição, a unidade e "CNES …"; depois, "Comprovante de
  agendamento nº <código>" e as linhas "Pessoa", "CNS", "Nascimento", "Prontuário" (só se a pessoa tiver), "Data" (o dia
  por extenso), "Horário" 07:00, "Atendimento" "Retorno · Hora marcada", "Profissional" ("Médica Treino B · Médico
  clínico", com o conselho, se cadastrado), "Agenda" "N · Homologação Médica B", as "Orientações" do HOM-AGE-03 e
  "Emitido em … por Recepção Treino A.". O PDF se chama "comprovante-<código>.pdf" e traz "COMPROVANTE DE AGENDAMENTO",
  "Agendamento nº <código>", "<dia da semana>, <D+1>", "Horário: 07:00 (hora marcada)", "Tipo: Retorno", "Agenda:
  Homologação Médica B" (sem o código), "Profissional: …", o bloco "Pessoa" ("Nome", "Nascimento", "CNS" e "Prontuário",
  se houver), as "Orientações", "Se não puder comparecer, avise a unidade para a vaga ir para outra pessoa." e "Emitido
  em <data> às HH:MM por Recepção Treino A.". Nenhum dos dois tem CPF nem telefone da pessoa. Na Ana, o impresso diz
  "Chegada" "A partir de 10:00 (ficha 1)" e "Atendimento" "Retorno · Ordem de chegada (fichas)"; o PDF, "Ficha 1 ·
  chegar a partir das 10:00 (ordem de chegada)". O cancelado não tem "Imprimir comprovante": o menu só tem "Histórico".
- Diferença para o legado: o comprovante sai sem o logotipo da instituição (o logotipo da entrega 7 é só dos PDFs dos
  relatórios: `../../RELATORIOS.md`, "O logotipo da instituição", decisão 104). Se o comprovante do legado tem o
  logotipo e se a UNIRG o quer no comprovante: (a confirmar).
- Conferido: `apps/web/src/components/agenda/comprovante.tsx:21-59` (o impresso; o prontuário na linha 45);
  `apps/web/src/components/agenda/agendamentos-regras.ts:949-954` e `:678-684` (acoesDoMenu);
  `apps/api/src/modules/agenda/apresentacao-agendamentos.ts:297-329` (o PDF);
  `apps/api/src/modules/agenda/agendamentos.controller.ts:151`; testes `apps/api/test/agenda-agendamentos.test.ts`,
  "comprovante: os dados e o PDF abrem com o necessário, sem CPF nem telefone da pessoa; cada emissão vai para a
  trilha", e `apps/web/test/agenda-agendamentos.test.ts`, "o horário do comprovante…" e "o comprovante impresso: a
  unidade, o número, o horário, o profissional e a pessoa, sem CPF nem telefone da pessoa" (rodados em 22/12/2026,
  passaram).

## Agendamentos: no dia

### HOM-AGE-23 — Confirmar presença
- Função do legado: Agendamentos (confirmar, com quem confirmou)
- Quem executa: recepção
- Prioridade: importante
- Preparar: véspera. A Úrsula em D, 09:20, "Agendado".
- Passos:
  1. Visão "Dia", D: no agendamento da Úrsula, "Ações" > "Confirmar presença".
  2. "Canal" "Telefone". Confirme.
  3. Abra "Ações" de novo.
- Resultado esperado: o diálogo pede o "Canal" ("Por onde a pessoa pediu ou foi avisada."). Aparece "Presença de
  Úrsula Treino Viana confirmada."; a situação vira "Confirmado". O menu não tem mais "Confirmar presença"; tem
  "Remarcar" e "Cancelar".
- Conferido: `packages/shared/src/agenda.ts:1179-1189` (acoesDoAgendamento: confirmar só o agendado);
  `apps/web/src/components/agenda/acoes-agendamento.tsx:343`; teste `apps/api/test/agenda-agendamentos.test.ts`,
  "confirmar e cancelar: o canal, quem fez, o motivo e a vaga oferecida à lista de espera…" (rodado em 22/12/2026,
  passou).

### HOM-AGE-24 — Lançar a falta: só depois do horário
- Função do legado: Agendamentos (falta, com quem lançou)
- Quem executa: recepção
- Prioridade: essencial
- Preparar: dia D, 08:00. O Marcos (07:00) sem chegada.
- Passos:
  1. Visão "Dia", D: abra o "Ações" da Úrsula (09:20) e o da Ana (ficha do turno 10:00–10:30).
  2. No agendamento do Marcos, "Ações" > "Lançar falta" e confirme em "Lançar a falta".
- Resultado esperado: a Úrsula e a Ana não têm "Lançar falta" (o horário não passou; na ficha, só depois do fim do
  turno). O diálogo do Marcos avisa "A pessoa não veio. A falta se desfaz até 7 dias depois, se não houver
  atendimento."; depois, "Falta de Marcos Treino Freitas lançada." e a situação "Faltou".
- Diferença para o legado: no OmniSaúde, a falta da hora marcada vale logo depois do horário marcado, sem tolerância
  (`../../AGENDA.md`, seção 8.3, "Ações"); o legado não lança a falta (`../../AGENDA.md`, seção 12). Se a UNIRG quer
  uma tolerância: (a confirmar).
- Conferido: `packages/shared/src/agenda.ts:1152-1155` (faltaPodeSerLancada) e `:1179-1189`;
  `packages/shared/src/agenda-api.ts:1059`; `apps/web/src/components/agenda/acoes-agendamento.tsx:446`; testes
  `apps/api/test/agenda-agendamentos.test.ts`, "falta só depois do horário (na ficha, depois do fim do turno); baixa do
  dia; desfazer em até 7 dias; absenteísmo", e `apps/web/test/agenda-agendamentos.test.ts`, "as ações que a API
  permite…" (rodados em 22/12/2026, passaram).

### HOM-AGE-25 — Registrar a chegada pela agenda
- Função do legado: Agendamentos (chegada)
- Quem executa: recepção
- Prioridade: essencial
- Preparar: dia D. A Nair (07:20) sem chegada e sem atendimento aberto.
- Passos:
  1. Visão "Dia", D: no agendamento da Nair, clique em "Registrar chegada".
  2. Mude o "Dia" para D+1 e abra o "Ações" da Kátia.
- Resultado esperado: "Chegada de Nair Treino Queiroz registrada: o atendimento foi aberto."; a situação vira "Chegou".
  A Kátia, de outro dia, não tem "Registrar chegada" (a chegada só se registra no dia do agendamento). A chegada pela
  tela "Gerar atendimentos" está no caderno de atendimento (HOM-ATD-01).
- Diferença para o legado: a chegada aparece como "Chegou" (o legado chama de atendido; `../../AGENDA.md`, seção 2.1).
- Conferido: `apps/web/src/components/agenda/acoes-agendamento.tsx:110-111`;
  `apps/api/src/modules/agenda/agendamentos.service.ts:532`; `packages/shared/src/agenda.ts:26-34`; teste
  `apps/api/test/agenda-agendamentos.test.ts`, "chegada: só no dia; duas ao mesmo tempo abrem um atendimento só, ligado
  ao agendamento" (rodado em 22/12/2026, passou).

### HOM-AGE-26 — Cancelar antes do horário oferece a vaga à lista de espera (entrega 7)
- Função do legado: Agendamentos (cancelar com oferta à lista de espera)
- Quem executa: recepção
- Prioridade: essencial
- Preparar: dia D, antes das 09:00. A Quitéria em 09:40. Renato ("Prioridade" 5) e Tiago (0) "Aguardando" em
  "Médico clínico".
- Passos:
  1. Visão "Dia", D: no agendamento da Quitéria, "Ações" > "Cancelar". "Motivo do cancelamento" "Viagem", "Canal"
     "Telefone". Clique em "Cancelar o agendamento".
  2. Visão "Lista de espera", "Situação" "Aguardando e com vaga oferecida".
  3. No item do Renato, clique em "Agendar". "Tipo de vaga" "Retorno" (a cota de "Primeira consulta" de D acabou),
     "Agenda" "N · Homologação Médica B", "Escolher o dia" D, 09:40, "Canal" "Telefone". "Marcar".
  4. Na lista de espera, "Situação" "Agendado".
- Resultado esperado: o diálogo diz "A vaga fica livre para outra pessoa."; depois, "Agendamento de Quitéria Treino
  Alves cancelado." e "A vaga foi oferecida a Renato Treino Gomes, da lista de espera." (a maior prioridade). O item do
  Renato fica "Vaga oferecida" com a linha "Vaga oferecida: <dia da semana>, <D>, 09:40 · N · Homologação Médica B";
  o do Tiago continua "Aguardando", sem a linha. O "Agendar" abre a marcação com o Renato em "Pessoa", a "Agenda" em
  "Todas de Médico clínico", sem o tipo e sem o horário: a recepção escolhe o tipo, a agenda e o 09:40. Depois de
  marcar, o Renato aparece em "Agendado" e às 09:40 da agenda.
- Diferença para o legado: o "Agendar" ainda não traz a vaga oferecida já escolhida (ficou para depois:
  `../../AGENDA.md`, decisão 41). A vaga não fica guardada: outra marcação pode ocupá-la antes.
- Conferido: `apps/api/src/modules/agenda/agendamentos.service.ts:414-436` (a oferta na linha 427) e `:259`;
  `apps/api/src/modules/agenda/lista-espera.service.ts:58-80`;
  `apps/web/src/components/agenda/acoes-agendamento.tsx:394-395`; `apps/web/src/components/agenda/lista-espera.tsx:185`;
  `apps/web/src/app/(app)/agenda/page.tsx:383` (o "Agendar" leva a pessoa e a especialidade, sem agenda nem tipo);
  `apps/web/src/components/agenda/marcar-dialog.tsx:125-127` (o tipo só vem sozinho quando há um só possível);
  `apps/web/src/components/agenda/agendamentos-regras.ts:1073-1079`; testes `apps/api/test/agenda-agendamentos.test.ts`,
  "confirmar e cancelar: … a vaga oferecida à lista de espera; incluir e desistir da lista", e
  `apps/web/test/agenda-agendamentos.test.ts`, "a vaga oferecida (PENDENCIAS-92): o dia, a hora e a agenda; na ordem de
  chegada só o turno; o encaixe dito" e "a lista de espera: agendar e tirar da lista só para quem aguarda ou tem a vaga
  oferecida, com agenda.marcar" (rodados em 22/12/2026, passaram).

### HOM-AGE-27 — Cancelar depois do início não oferece a vaga
- Função do legado: Agendamentos (cancelar)
- Quem executa: recepção
- Prioridade: importante
- Preparar: dia D, depois das 08:20. A Sara em 08:20, sem chegada. O Tiago "Aguardando".
- Passos:
  1. No agendamento da Sara, "Ações" > "Cancelar". "Motivo do cancelamento" "Avisou que não vem", "Canal" "Telefone".
     Confirme.
  2. Veja a lista de espera.
- Resultado esperado: "Agendamento de Sara Treino Bastos cancelado.", sem o aviso de vaga oferecida. O Tiago continua
  "Aguardando". O horário de hoje que já passou não se oferece: ninguém chegaria nele.
- Conferido: `apps/api/src/modules/agenda/agendamentos.service.ts:426-427`; `../../AGENDA.md`, seção 8.3 ("se o horário
  ainda não passou"); conferência pontual de 22/12/2026 (cancelar depois do início não oferece; o OFERTADO não recebe
  outra oferta; quem já tem horário recebe), com um teste temporário que não fica no repositório.

### HOM-AGE-28 — A vaga oferecida da ordem de chegada e tirar da lista (entrega 7)
- Função do legado: Agendamentos (lista de espera)
- Quem executa: recepção
- Prioridade: importante
- Preparar: dia D, antes das 10:30. O Bruno na ficha 2 de D. O Tiago "Aguardando".
- Passos:
  1. No agendamento do Bruno, "Ações" > "Cancelar" ("Motivo do cancelamento" "Consulta em outro lugar", "Canal"
     "Recepção").
  2. Na lista de espera, leia o item do Tiago. Clique em "Tirar da lista" e confirme no botão "Tirar da lista".
  3. Mude a "Situação" para "Desistiu".
- Resultado esperado: "A vaga foi oferecida a Tiago Treino Lima, da lista de espera."; o item mostra "Vaga oferecida:
  <dia da semana>, <D>, turno das 10:00 (ordem de chegada) · N · Homologação Médica B", sem o número da ficha. Ao tirar:
  "Tiago Treino Lima saiu da lista de espera."; ele aparece em "Desistiu", sem "Agendar" nem "Tirar da lista".
- Diferença para o legado: quem recusa a vaga oferecida não volta a "Aguardando" nem passa a vaga ao próximo da fila; o
  jeito é tirar e incluir de novo ([../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md), "Dúvidas frequentes"). Como o legado
  faz: (a confirmar).
- Conferido: `apps/web/src/components/agenda/agendamentos-regras.ts:1073-1079` (a ficha n começa n − 1 minutos depois
  do turno); `apps/api/src/modules/agenda/lista-espera.service.ts:41-47`; `../../AGENDA.md`, decisão 41; testes
  `apps/api/test/agenda-agendamentos.test.ts`, "vaga oferecida da ficha e do encaixe…" e "confirmar e cancelar: …
  incluir e desistir da lista", e `apps/web/test/agenda-agendamentos.test.ts`, "a vaga oferecida (PENDENCIAS-92)…"
  (rodados em 22/12/2026, passaram).

### HOM-AGE-29 — Baixa de faltas do dia
- Função do legado: Agendamentos (baixa de faltas)
- Quem executa: recepção
- Prioridade: essencial
- Preparar: dia D, entre 08:20 e 09:20, depois dos HOM-AGE-24 a 28. Otávio (07:40) e Paulo (08:00) sem chegada.
- Passos:
  1. "Agendamentos" > "Baixa de faltas". "Dia" hoje, "Agenda" "N · Homologação Médica B".
  2. Leia a pergunta e clique em "Lançar 2 faltas".
  3. Tente pôr amanhã em "Dia".
- Resultado esperado: o diálogo diz "Lança a falta de quem não chegou, depois do horário." e pergunta "Lançar a falta
  de 2 agendados de <dia da semana>, <D> na agenda N · Homologação Médica B que não chegaram?". Depois, "2 faltas
  lançadas."; Otávio e Paulo ficam "Faltou". O Marcos (já com falta), a Nair (chegou), os cancelados e os horários que
  não passaram não entram. O "Dia" não aceita amanhã ("A baixa é de hoje ou de um dia que passou").
- Conferido: `apps/web/src/components/agenda/agendamentos-regras.ts:838-856` (validarBaixa, perguntaDaBaixa,
  resultadoDaBaixa); `apps/web/src/components/agenda/baixa-faltas.tsx:101-130`; testes
  `apps/api/test/agenda-agendamentos.test.ts`, "falta só depois do horário…; baixa do dia…", e
  `apps/web/test/agenda-agendamentos.test.ts`, "a baixa conta os que a API deixa lançar, pergunta com o número e diz o
  resultado" (rodados em 22/12/2026, passaram).

### HOM-AGE-30 — Desfazer a falta lançada por engano
- Função do legado: Agendamentos (falta)
- Quem executa: recepção
- Prioridade: importante
- Preparar: a falta do Paulo, da baixa (HOM-AGE-29). Ele chega atrasado, antes do fechamento do dia.
- Passos:
  1. No agendamento do Paulo, "Ações" > "Desfazer falta". Clique em "Desfazer a falta" com o "Motivo" em branco.
  2. Escreva "Chegou atrasado" e confirme.
  3. Clique em "Registrar chegada".
- Resultado esperado: sem motivo, aparece "Informe o motivo". Depois, "Falta de Paulo Treino Seixas desfeita." e a
  situação volta a "Agendado". A chegada fica registrada ("…: o atendimento foi aberto.") e ele aparece "Chegou". A
  falta só se desfaz até 7 dias depois do dia e sem atendimento ("A falta só se desfaz até 7 dias depois e sem
  atendimento", da API). No dia a dia, a recepção faz o mesmo num passo só, com a "Chegada tardia" de "Gerar
  atendimentos" ([../GUIA-RECEPCAO.md](../GUIA-RECEPCAO.md), "Dúvidas frequentes"; caderno de atendimento,
  HOM-ATD-08); aqui o caminho é o da agenda. Se o prazo de 7 dias serve à UNIRG: (a confirmar; item 9 de
  [../VIRADA.md](../VIRADA.md)).
- Conferido: `packages/shared/src/agenda.ts:1179-1189` (desfazerFalta) e `:118`;
  `apps/api/src/modules/agenda/agendamentos.service.ts:461-470`;
  `apps/web/src/components/agenda/acoes-agendamento.tsx:494`; testes `apps/api/test/agenda-agendamentos.test.ts`, "falta
  só depois do horário…; desfazer em até 7 dias…" (desfaz no 7º dia, recusa no 8º), e
  `apps/web/test/agenda-agendamentos.test.ts`, "cancelar pede o motivo e o canal; desfazer a falta, o motivo" (rodados
  em 22/12/2026, passaram).

### HOM-AGE-31 — Remarcar o agendamento e a falta
- Função do legado: Agendamentos (remarcar, com motivo e canal)
- Quem executa: recepção
- Prioridade: essencial
- Preparar: dia D. A Úrsula (09:20, "Confirmado") e o Marcos (07:00, "Faltou").
- Passos:
  1. No agendamento da Úrsula, "Ações" > "Remarcar". Em "Novo horário", "Escolher o dia", "Dia" D+1 e 08:20; "Motivo
     da remarcação" "Pediu outro dia"; "Canal" "Telefone". "Remarcar".
  2. Abra o "Ações" do agendamento antigo da Úrsula.
  3. No agendamento do Marcos, "Ações" > "Remarcar": "Escolher o dia" D+1, 08:40, "Motivo da remarcação" "Faltou e
     pediu outro dia", "Canal" "Recepção". "Remarcar". Abra o "Ações" dele de novo.
- Resultado esperado: "Remarcado para <dia da semana>, <D+1>, 08:20."; a tela "Agendamento remarcado" mostra "Novo
  horário: …" e "Antes: <dia da semana>, <D>, 09:20 (agora remarcado).". O antigo fica "Remarcado", sem "Remarcar" nem
  "Cancelar". O do Marcos diz "(agora faltou)": a falta continua falta, e o menu dele perde "Desfazer falta" e
  "Remarcar". O novo herda o tipo "Retorno" e a unidade solicitante.
- Conferido: `apps/web/src/components/agenda/acoes-agendamento.tsx:573` e `:594-626`;
  `packages/shared/src/agenda.ts:1179-1189`; `apps/api/src/modules/agenda/agendamentos.service.ts:669-680`;
  `../../AGENDA.md`, seção 8.3 ("Remarcar"); testes `apps/api/test/agenda-agendamentos.test.ts`, "remarcar: motivo,
  canal e autor; o novo herda tipo, solicitante e observação; a falta remarcada continua falta", e
  `apps/web/test/agenda-agendamentos.test.ts`, "a remarcação pede um horário diferente, o motivo e o canal…" (rodados em
  22/12/2026, passaram).

### HOM-AGE-32 — Fechar o dia lança as faltas pela regra de cada modo
- Função do legado: Agendamentos (baixa de faltas) e Gerar Atendimentos (fechamento do dia)
- Quem executa: recepção (a gestão também fecha)
- Prioridade: essencial
- Preparar: dia D, entre 10:00 e 10:30. O Renato (09:40) sem chegada; a Ana na ficha do turno 10:00–10:30, sem
  chegada; os atendimentos da Nair e do Paulo abertos. Nenhum outro agendamento na unidade em D.
- Passos:
  1. "Gerar atendimentos" > aba "Fechar o dia" (o "Dia" é hoje). Leia os quatro números.
  2. Clique em "Lançar a falta e fechar o dia", leia a confirmação e confirme. Deixe os abertos como estão.
  3. Depois das 10:30, volte à aba e feche de novo.
  4. Em "Agendamentos", visão "Dia", D.
- Resultado esperado: no passo 1, "Faltas a lançar" 1 (o Renato), "Ainda no horário" 1 (a Ana: a ficha só vira falta
  depois do fim do turno), "Abertos do dia" 2 e "Pendentes de antes" 0. A confirmação diz "1 agendado sem chegada vira
  falta.", "1 agendado ainda no horário fica como está; fechar de novo depois lança o que faltar." e "2 atendimentos
  abertos ficam abertos e entram no resumo.". Depois, "Dia fechado: 1 falta lançada."; no resumo, "Agendados" 6,
  "Chegadas" 2 e "Faltas do dia" "3 (1 lançada agora)". No passo 3, o diálogo se chama "Fechar o dia de novo", lança a
  falta da Ana ("Dia fechado: 1 falta lançada.", "Faltas do dia" "4 (1 lançada agora)") e o alto da tela diz "Fechado
  às HH:MM por Recepção Treino A; fechado 2 vezes, a última às HH:MM por Recepção Treino A.". No passo 4, Renato e
  Ana aparecem "Faltou". O resto do fechamento está no caderno de atendimento (HOM-ATD-06 a 09).
- Diferença para o legado: o fechamento lança as faltas sozinho; o legado não lança a falta (`../../AGENDA.md`,
  seção 12). Se o legado fazia isso em outra tela: (a confirmar).
- Conferido: `apps/web/src/components/gerar-atendimentos/regras.ts:334-397`;
  `apps/web/src/components/gerar-atendimentos/dialogos.tsx:453`;
  `apps/api/src/modules/gerar-atendimentos/dia.service.ts:290` e `:340-342`; `packages/shared/src/agenda.ts:1152-1155`;
  testes `apps/api/test/gerar-atendimentos.test.ts`, "o fechamento do dia: a prévia, só as vencidas viram falta, o
  resumo, idempotente; refeito mais tarde lança as que venceram depois", e `apps/api/test/agenda-agendamentos.test.ts`,
  "falta do encaixe num turno de fichas: como a da ficha, só depois do fim do turno (na ação, na tela e na baixa)"
  (rodados em 22/12/2026, passaram).

## Consultas

### HOM-AGE-33 — Semana, lista e filtros
- Função do legado: Agendamentos (semana e filtros)
- Quem executa: recepção
- Prioridade: importante
- Preparar: dia D, depois do HOM-AGE-31. Em D+1: Kátia, João, Ana, Bruno, Úrsula e Marcos nos horários e o encaixe da
  Carla.
- Passos:
  1. Visão "Semana", agenda "Homologação Médica B", na semana de D+1 (avance a semana se preciso).
  2. Visão "Lista": "De" D, "Até" D+5, "Agenda" "Homologação Médica B", "Encaixe" "Só encaixes" (em tela estreita, os
     campos "Agenda" e "Encaixe" ficam no botão "Filtros").
  3. Na mesma lista, "Encaixe" "Todos", "Buscar" "Úrsula".
- Resultado esperado: a célula de D+1 mostra "8 livres de 14" e "1 encaixe"; a de D+3 (se cair noutra semana, avance
  a semana), "Fechado". A lista com "Só encaixes" traz só a Carla, em D+1, 07:00. A busca traz os dois agendamentos da
  Úrsula, com a situação "Todas": o de D, "Remarcado", e o de D+1, às 08:20. A lista não mostra CPF.
- Conferido: `apps/web/src/components/agenda/agendamentos-regras.ts:1131-1169` (celulasDaSemana, textoDaCelula,
  extrasDaCelula); `apps/web/src/components/agenda/agendamentos-lista.tsx:185` (a situação começa em "Todas"),
  `:211-216` (o botão "Filtros" em tela estreita) e `:270-276`; testes `apps/api/test/agenda-agendamentos.test.ts`,
  "lista do dia e da semana com os filtros, a ordem, a contagem por situação e a página (sem CPF)", e
  `apps/web/test/agenda-agendamentos.test.ts`, "as células da semana: livres de oferecidas, fechado, os agendados do
  filtro…" e "a consulta: um dia (data) ou o período (de e até), os filtros, a situação e a página" (rodados em
  22/12/2026, passaram).

### HOM-AGE-34 — Histórico do agendamento
- Função do legado: Agendamentos (quem confirmou, cancelou, lançou falta e remarcou)
- Quem executa: recepção
- Prioridade: importante
- Preparar: o agendamento antigo da Úrsula (D, 09:20), marcado, confirmado e remarcado.
- Passos:
  1. No agendamento antigo da Úrsula, "Ações" > "Histórico".
  2. Faça o mesmo no novo (D+1, 08:20) e no do Paulo (D, 08:00).
- Resultado esperado: "Agendamento e histórico" lista, em ordem, "Marcado", "Confirmado" ("Canal: Telefone") e
  "Remarcado" ("Motivo: Pediu outro dia" e o "De … para …"), cada um com quem fez, o papel e a unidade; e a linha
  "Remarcado: o horário novo está na agenda, ligado a este.". O novo diz "Este é o horário novo de uma remarcação.". O
  do Paulo mostra "Falta", "Falta desfeita" ("Motivo: Chegou atrasado") e "Chegada".
- Conferido: `packages/shared/src/agenda.ts:60-72` (EVENTOS_AGENDAMENTO);
  `apps/web/src/components/agenda/historico.tsx:98-99` e `:158`; teste `apps/web/test/agenda-agendamentos.test.ts`,
  "cada evento em frases: quem, o papel, a unidade, o canal, o motivo e o de e para" (rodado em 22/12/2026, passou).

### HOM-AGE-35 — Absenteísmo e a falta sem baixa
- Função do legado: Agendamentos (faltas e absenteísmo)
- Quem executa: gestão; a recepção lança a baixa
- Prioridade: importante
- Preparar: dia D, depois do HOM-AGE-32. O Fábio marcado na véspera (HOM-AGE-18), sem chegada e sem falta; ninguém
  fechou D-1.
- Passos:
  1. Gestão: "Agendamentos", visão "Absenteísmo" (abre com os últimos 30 dias). Leia a linha "Homologação Médica B".
  2. Recepção: "Baixa de faltas", "Dia" D-1, "Agenda" "N · Homologação Médica B". "Lançar 1 falta".
  3. Gestão: recarregue o absenteísmo.
- Resultado esperado: no passo 1, a linha mostra "Agendados" 7, "Faltas" 4, "Taxa de faltas" "57,1%", "Chegaram" 2 e
  "Sem baixa" 1 (os cancelados e os remarcados não contam), e o aviso "1 agendado de um dia que passou está sem a falta
  lançada: use a baixa de faltas do dia." (o aviso soma as agendas da unidade no período: com outra agenda de treino
  com dia passado sem baixa, o número é maior). No passo 2, "Lançar a falta de 1 agendado de <dia da semana>, <D-1> na
  agenda N · Homologação Médica B que não chegou?" e "1 falta lançada.". No passo 3, "Faltas" 5, "Taxa de faltas"
  "71,4%" e "Sem baixa" 0, sem o aviso.
- Diferença para o legado: os sem baixa vêm à parte, para a taxa não parecer menor (`../../AGENDA.md`, seção 2.1).
- Conferido: `apps/api/src/modules/agenda/agendamentos.service.ts:894`;
  `apps/web/src/components/agenda/agendamentos-regras.ts:1091-1113` (taxaDeFaltas, o aviso e o período padrão);
  `../../AGENDA.md`, seção 8.3 (o absenteísmo); testes `apps/api/test/agenda-agendamentos.test.ts`, "falta só depois do
  horário…; absenteísmo" (4 faltas, 2 sem baixa), e `apps/web/test/agenda-agendamentos.test.ts`, "a taxa de faltas e os
  totais do absenteísmo; o período padrão de 30 dias" (rodados em 22/12/2026, passaram).

## Quem faz o quê

### HOM-AGE-36 — O menu e os botões da agenda de cada papel
- Função do legado: Gerar Agenda, Manutenção da Agenda e Agendamentos
- Quem executa: gestão, recepção, profissional ("Médica Treino B" e "Enfermeira Treino A") e acadêmico ("Acadêmico
  Treino A"), cada um na sua conta
- Prioridade: essencial
- Preparar: dia D, com os agendamentos dos casos anteriores.
- Passos:
  1. Cada um olha, no menu, os itens da agenda (o menu inteiro de cada papel está nos HOM-PES-11 a HOM-PES-15).
  2. Recepção: abre "Gerar agenda" pelo endereço (/agenda/gerar).
  3. Gestão e médica: abrem "Agendamentos", o dia D+1 da agenda de homologação e o "Ações" de um agendamento; depois, a
     visão "Lista de espera" e a "Manutenção da agenda".
  4. Enfermeira e acadêmico: abrem /agenda pelo endereço.
- Resultado esperado: a gestão tem "Agendamentos", "Gerar agenda" e "Manutenção da agenda"; a recepção e a médica, só
  "Agendamentos" e "Manutenção da agenda"; a enfermeira e o acadêmico, nenhum dos três. A recepção vê "Só a gestão da
  agenda gera e altera as agendas". Em "Agendamentos", a gestão tem "Encaixe" e "Gerar agenda", mas não "Novo
  agendamento" nem "Baixa de faltas", e na lista de espera não tem "Incluir na lista", "Agendar" nem "Tirar da lista".
  A médica não tem nenhum botão de marcar: os horários livres são só texto, e o "Ações" só tem "Imprimir comprovante",
  "Baixar comprovante (PDF)" e "Histórico"; na Manutenção, não tem "Novo", "Alterar", "Desfazer" nem as caixas dos
  afetados. A enfermeira e o acadêmico veem "Seu papel nesta unidade não acessa a agenda.".
- Diferença para o legado: na UNIRG, a gestão não marca nem lança a baixa de faltas (é da recepção), e a enfermagem e o
  acadêmico não veem a agenda. Se isso bate com o legado e com o que a UNIRG quer: (a confirmar; item 9 de
  [../VIRADA.md](../VIRADA.md)).
- Conferido: `packages/shared/src/roles.ts:204-230` (recepção), `:231-265` (enfermagem, sem agenda), `:266-297`
  (médico), `:379-437` (gestão) e `:485` (acadêmico); `apps/web/src/lib/nav.ts:62-64`;
  `apps/web/src/app/(app)/agenda/page.tsx:139` e `:149-171`; `apps/web/src/app/(app)/agenda/gerar/page.tsx:40-52`;
  `apps/web/src/components/agenda/agendamentos-regras.ts:678-684`; testes `apps/api/test/agenda-agendamentos.test.ts`,
  "cada rota, com cada papel: sem sessão 401, sem a permissão 403…", `apps/web/test/agenda-agendamentos.test.ts`, "sem
  agenda.marcar, nenhum botão de marcar…" e "o menu: Agendamentos para quem lê a agenda (recepção e médico)", e
  `apps/web/test/agenda-manutencao.test.ts`, "quem só lê não vê novo, alterar nem desfazer" e "com quem só lê: a lista,
  sem caixas nem ações" (rodados em 22/12/2026, passaram); conferência pontual de 22/12/2026 (o gestor não marca, com
  403, mas encaixa; a enfermagem e o acadêmico não leem a agenda), com um teste temporário que não fica no
  repositório.

## Gerar Agenda: várias vagas no mesmo horário

### HOM-AGE-37 — Duas vagas no mesmo horário
- Função do legado: Gerar Agenda (várias vagas por horário)
- Quem executa: recepção
- Prioridade: importante
- Preparar: dia D, depois do HOM-AGE-08: a cópia "Homologação cópia" (M) reaberta, com "Vagas por horário" 2 no turno
  das 07:00–10:00 de D+1 (o turno 1 do dia) e 8 vagas desse turno reservadas à "UBS Treino Norte"; a Íris em D+1,
  07:00. Este caso fica no fim do caderno porque roda no dia D, depois do HOM-AGE-08.
- Passos:
  1. "Novo agendamento" para "Quitéria Treino Alves", "Retorno", agenda "Homologação cópia", "Unidade solicitante" a
     própria unidade, "Escolher o dia" D+1. Leia as opções do turno 1. Escolha 07:00, "Canal" "Recepção", "Marcar".
  2. Abra outro "Novo agendamento" para "Sara Treino Bastos", mesma agenda, unidade e dia, e leia as opções. Feche sem
     marcar.
  3. Visão "Dia", agenda "Homologação cópia", dia D+1: leia o turno 1.
- Resultado esperado: no passo 1, as opções do turno 1 dizem "07:00 · 1 de 2 livres" e "07:20 · 2 de 2 livres" (e
  assim até 09:40), todas habilitadas, sem aviso; a Quitéria é marcada às 07:00, junto com a Íris. No passo 2, o 07:00
  não aparece mais (o horário lotou); o 07:20 continua "2 de 2 livres". No passo 3, o horário 07:00 tem a Íris e a
  Quitéria; o turno diz "2 de 18 vagas ocupadas · abertas a qualquer solicitante: 2 de 10", "Primeira consulta: 0 de 2
  (2 restantes)", "Retorno: 2 (sem limite)" e "UBS Treino Norte: 0 de 8 reservadas"; os números do dia são
  "Oferecidas" 23 (18 do turno 1 e 5 fichas), "Ocupadas" 2 e "Restantes" 21.
- Conferido: `apps/web/src/components/agenda/agendamentos-regras.ts:436-451` (opcoesDoDia: "· 1 de 2 livres" e só os
  horários com vaga), `:327-335` (textoDaCota e textoDaReserva); `apps/web/src/components/agenda/vagas-dia.tsx:40-65`;
  `packages/shared/src/agenda.ts:629-653` (ocuparVagas: as posições do mesmo horário) e `:682-723` (usoDosTurnos: as
  abertas são as oferecidas menos as reservadas, linha 719); testes `apps/api/test/agenda-agendas.test.ts`, "vagas por
  horário e cotas por tipo e por unidade solicitante" (duas posições no mesmo horário, a terceira recusada com
  "VAGA_OCUPADA"), e `apps/web/test/agenda-agendamentos.test.ts`, "as opções do dia: cada horário livre na hora marcada
  e uma ficha por turno, com o aviso do turno" ("07:20 · 2 de 2 livres") (rodados em 23/12/2026, passaram).

## Ao terminar

- A recepção cancela, com o motivo "Homologação", os agendamentos que sobraram nas duas agendas de homologação, e tira
  da lista de espera quem ficou.
- A gestão decide os atendimentos abertos da Nair e do Paulo ("Cancelar (aberto por engano)", em "Gerar atendimentos" >
  "Fechar o dia") e encerra as agendas "Homologação Médica B" e "Homologação cópia" a partir de hoje
  ([../TREINAMENTO.md](../TREINAMENTO.md), seção 2.3, passo 8).
- A gestão desfaz a ausência do HOM-AGE-13 ("Desfazer", "Motivo" "Fim da homologação"): sem isso, a agenda de treino
  da "Médica Treino B" fica fechada em D+3.
- A "UBS Treino Norte" e o tipo "Pré-natal (homologação)" podem ser desativados.

## Fora deste caderno

- A marcação pela regulação: desligada na UNIRG (`regulacaoEnabled`).
- A confirmação, a remarcação e o cancelamento pelo WhatsApp ou pelo aplicativo do cidadão: não fazem parte da virada
  da UNIRG; os testes da API cobrem o canal ("WhatsApp e aplicativo: confirmar, remarcar e cancelar gravam o canal do
  cidadão…").
- A importação das agendas e dos agendamentos do legado: está no ensaio da virada ([../VIRADA.md](../VIRADA.md)).
- Os relatórios AG02 a AG09 da agenda: caderno dos relatórios.
- O "Agendar" com a vaga oferecida já escolhida e abrir a agenda num feriado: ainda não existem (`../../AGENDA.md`,
  decisão 41 e seção 15).

## Como foi conferido

Cada "Conferido" cita o código da cópia congelada com a entrega 7 e os testes rodados em 22/12/2026; os do HOM-AGE-37
e o "encerrar no futuro e hoje; reabrir" rodaram de novo em 23/12/2026 e passaram. O arquivo de testes da API
`apps/api/test/agenda-agendamentos.test.ts` não abre numa cópia sem o build do servidor de simulações (`infra/mocks`);
ele rodou por uma cópia temporária idêntica, que só importa as simulações do código-fonte, e todos os 25 testes
passaram. As conferências pontuais dos HOM-AGE-16, HOM-AGE-27 e HOM-AGE-36 foram feitas com testes temporários,
escritos só para este caderno. Eles não ficam no repositório: foram apagados depois, com a cópia temporária e os
bancos de teste que eles criaram.

Na revisão de 23/12/2026, os passos e os resultados foram conferidos de novo no código. Houve também uma conferência
pontual da web, só com as regras e sem banco, com um teste temporário que não fica no repositório. Ela passou: os 10
turnos e as vagas do HOM-AGE-01; os 3 campos com erro do HOM-AGE-02; os 2 campos da agenda nova do HOM-AGE-06; o
motivo do HOM-AGE-08; a lista sem os desfeitos do HOM-AGE-14; e o texto de cada próximo horário livre do HOM-AGE-19.
