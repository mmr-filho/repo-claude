# Agenda: Gerar Agenda, Manutenção da Agenda e Agendamentos (Fase 1, entrega 2)

Entrega 2 da [Fase 1](FASE-1.md): as telas **Gerar Agenda**, **Manutenção da Agenda** e **Agendamentos** do Assessor
Público no OmniSaúde. Este documento é o **desenho**: o modelo de dados (a migração `0036_agenda`, escrita e testada),
as regras puras, as rotas com os tipos, as permissões, as telas, a divisão do trabalho em duas etapas e a importação
do legado. A API e as telas são feitas a partir daqui, nas etapas **AGENDAS** e **AGENDAMENTOS** (seção 11), com a
API e as telas de cada etapa em paralelo. Os campos exatos das telas do legado só virão com os prints: o que está aqui
é genérico, e o que depende deles ou de uma decisão da instituição está nas perguntas do fim (seção 15).

| Parte | Onde | Situação |
|---|---|---|
| Regras puras (a mesma conta na API e na tela) | `packages/shared/src/agenda.ts` (testes em `packages/shared/test/agenda.test.ts`) | feito |
| Contrato da API: corpos, respostas, `ROTAS_AGENDA` e `ERROS_AGENDA` | `packages/shared/src/agenda-api.ts` | feito |
| Permissão nova `agenda.encaixar` | `packages/shared/src/roles.ts` | feito |
| Banco | migração `0036_agenda` e `schema.prisma` (teste em `apps/api/test/migracao-0036.test.ts`) | feito |
| Carga de demonstração no modelo novo | `packages/database/src/seed/demo.ts` | feito |
| API | `apps/api/src/modules/agenda`, rotas em `/api/agenda`; o acolhimento da recepção (`modules/reception`) registra a chegada do agendamento de hoje | feito (etapas AGENDAS e AGENDAMENTOS) |
| Telas | `/agenda/gerar`, `/agenda/manutencao`, `/agenda`, a aba "Agendados hoje" da recepção e o cartão da ficha | feito (etapas AGENDAS e AGENDAMENTOS) |
| Importação do legado | entidades `AGENDAS`, `COTAS_DIA` e `AGENDAMENTOS` da [migração](MIGRACAO.md) (seção 12) | feito |

> **Situação**: feita e publicada em 09/12/2026 (as duas etapas, a importação, a verificação e as correções). A
> `0036` foi publicada sozinha; a migração dos relatórios entra depois dela, como `0037` (seção 3). `/api/scheduling` e
> os componentes `scheduling` saíram.

## 1. Conceitos

| Conceito | No modelo | O que é |
|---|---|---|
| Agenda | `schedules` | De um profissional, numa unidade (a **unidade realizadora**), com um CBO (a **especialidade**). Tem código de exibição, situação (ativa ou encerrada), horizonte de marcação, limite de encaixes por dia e orientações para o comprovante |
| Versão da grade | `schedule_versions` | A grade com vigência (de, até ou sem fim) e o motivo. Mudar a grade é criar uma versão a partir de uma data de hoje em diante: o passado não muda |
| Modo | do turno: `schedule_rules.slot_minutes` ou `tickets` (`modoDoTurno`) | `HORA_MARCADA` (horários com duração e vagas por horário) ou `ORDEM_CHEGADA` (fichas). A mesma agenda pode ter turnos dos dois modos (fichas de manhã, hora marcada à tarde); `modosDaGrade` diz quais a grade usa |
| Turno | `schedule_rules` | Dia da semana, início e fim (no máximo até `24:00`: o plantão que passa da meia-noite é um turno até `24:00` e outro desde `00:00`); o modo, com a duração do horário (hora marcada) ou o número de fichas (ordem de chegada); vagas por horário; os tipos de vaga aceitos, com a cota de cada um; as vagas reservadas a unidades solicitantes |
| Horário e posição | gerados por `gerarDia`; `appointments.seat` | Na hora marcada, cada horário tem tantas posições quantas as vagas por horário; o agendamento ocupa uma |
| Ficha | `appointments.ticket` | Na ordem de chegada, o turno tem N fichas, cada uma uma posição de 1 minuto a partir do início (07:00, 07:01, ..., como o legado mostra no AG05), com o número da ficha. A ficha é a ordem, não a hora: quem marca leva a menor ficha livre do turno, e o fechamento de parte do turno fecha as últimas fichas, na proporção dos minutos fechados |
| Tipo de vaga | `slot_types` | Catálogo: Primeira consulta e Retorno (do sistema) e os que a instituição cadastrar |
| Cota do tipo | `schedule_rule_quotas` | Quantos agendamentos de um tipo o turno aceita no dia (nula: sem teto além das vagas do turno) |
| Unidade solicitante | `appointments.requesting_unit_id` | Quem pediu ou marcou: a própria unidade (recepção), a unidade da solicitação (regulação) ou uma unidade externa |
| Unidade externa | `units.external` | Só solicitante: sem agenda, lotação nem produção; com o CNES de verdade ou um provisório (`X000001`) |
| Reserva por solicitante | `schedule_rule_requesters` | Vagas do turno guardadas para uma unidade solicitante; o resto é aberto a todas |
| Linha do dia | `schedule_days`, `schedule_day_requesters` | Uma por agenda e dia: as vagas da grade, as fechadas e as oferecidas (as "Cotas" do AG04) e as reservas por solicitante. Retrato que não muda depois que o dia passa, e a trava das marcações do dia |
| Fechamento | gerado por `fechamentosDoDia` | Feriado, ponto facultativo que fecha, ausência do profissional, bloqueio, agenda encerrada ou profissional desativado: a vaga que encosta nele não é oferecida |
| Bloqueio e ausência | `schedule_blocks`, `schedule_block_events` | Período fechado de uma agenda, de um profissional (férias, licença, folga, capacitação, outra) ou da unidade inteira; altera-se e desfaz-se, com histórico |
| Feriado | `holidays` e `feriadosNacionais` | Os nacionais, fixos e móveis, são calculados; os estaduais, municipais e da instituição são cadastrados |
| Encaixe | `appointments.extra` | Vaga extra, fora das posições e das cotas, com o motivo e quem autorizou |
| Afetado | gerado por `afetadosDoDia` | Agendado (de hoje em diante) que caiu num fechamento ou ficou fora da grade nova: vai para a lista de remanejar ou cancelar |
| Remarcação e remanejamento | `appointments.rescheduled_from_id` | Remarcar cria outro agendamento ligado ao anterior; remanejar é a remarcação em lote dos afetados |
| Histórico | `appointment_events` | Cada ação no agendamento: quem (usuário, papel e unidade da sessão), quando, por qual canal, com que motivo e o que mudou. Base do AG08 |
| Horizonte de marcação | `schedules.booking_horizon_days` | Até quantos dias à frente a agenda aceita marcação, em todos os canais (padrão 90) |

## 2. As decisões do desenho, uma a uma

| Questão | Decisão |
|---|---|
| (a) Código, profissional, realizadora, CBO, modo e situação da agenda; profissional inativo | `schedules.code` (sequência da instituição; a importada guarda o código do legado quando ele está livre), `professional_id`, `unit_id` (a realizadora), `cbo` (o de uma lotação ativa do profissional na unidade). O modo é de cada turno (a agenda pode ter os dois). A situação é `ATIVA` ou `ENCERRADA` (`active`, com `closed_at`, `closed_by` e `close_reason`; CHECK `schedules_encerrada`). O profissional desativado, ou sem lotação ativa na unidade da agenda, fecha o dia inteiro (`PROFISSIONAL_INATIVO`): a agenda não oferece vagas e os agendados viram afetados |
| (b) Grade versionada | `schedule_versions` com número, vigência, motivo e quem criou. A versão nova começa numa data de hoje em diante: a que estava em vigor termina na véspera, as que ainda não tinham começado são descartadas (ficam no histórico) e, se a nova tem fim, a parte da grade anterior depois dele continua numa cópia (`planejarNovaVersao`). Versões em vigor não se sobrepõem (gatilho que trava a agenda, erro 23P01, provado com transações simultâneas). A resposta traz os agendados afetados, que não mudam sozinhos. Os turnos são da versão (chave composta `version_id, schedule_id`): dia da semana, início e fim, modo (duração ou fichas), vagas por horário, cotas por tipo e reservas por solicitante |
| (c) Tipos de vaga | Catálogo `slot_types`: `PRIMEIRA_CONSULTA` e `RETORNO` são do sistema (não saem nem se desativam); a instituição cadastra outros (`agenda.gerir`). O tipo entra na cota pelo turno: `schedule_rule_quotas` lista os tipos que o turno aceita e a cota de cada um (nula: sem teto). Só os tipos listados se marcam no turno (`TIPO_NAO_ACEITO`). `appointments.kind` passa do enum para chave do catálogo |
| (d) Cotas por agenda e data, por solicitante; AG04 com o passado | **Materializado**: `schedule_days` guarda, por agenda e dia, as vagas da grade (`capacity`), as fechadas (`blocked`) e as oferecidas (`offered`, as "Cotas" do AG04); `schedule_day_requesters` guarda as reservas do dia por solicitante (a coluna "Unidades Solicitantes"). "Utilizadas" é a contagem dos agendamentos do dia que ocupam vaga (situação que ocupa, sem encaixe); "Restante" é a diferença. As linhas só se recalculam de hoje em diante, e as versões do passado não mudam: o AG04 de um período passado dá sempre o mesmo número (seção 5) |
| (e) Unidade solicitante e unidades externas | `appointments.requesting_unit_id`, obrigatória: a da sessão na recepção, a da solicitação na regulação, a da agenda no WhatsApp e no aplicativo, a escolhida na tela. A unidade que não usa o sistema entra como **unidade externa** (`units.external`): o CNES de verdade, ou, sem ele, um provisório `X` + 6 dígitos da sequência `units_provisional_cnes_seq` (CHECK `units_cnes_provisorio`: só a externa tem), que se troca pelo de verdade depois. O `0000000` (`CNES_PENDENTE`) continua só para a unidade própria sem CNES. A externa fica fora das listas de unidades em operação (seção 11) |
| (f) Feriados e ausências | Os nacionais são calculados (`feriadosNacionais`: os fixos da lei, 20/11 desde 2024, e a Sexta-feira Santa pela Páscoa) e sempre fecham. Os pontos facultativos nacionais (Carnaval, Quarta-feira de Cinzas e Corpus Christi) só são sugeridos: fecham se a instituição cadastrar. Os estaduais, municipais e da instituição ficam em `holidays` (para todas as unidades ou uma; recorrentes ou não): o feriado sempre fecha, o ponto facultativo fecha se `closes`. A ausência do profissional é um bloqueio de escopo `PROFISSIONAL` com o tipo (férias, licença, folga, capacitação, outra), que fecha todas as agendas dele na unidade |
| (g) Bloqueios editáveis e desfazíveis; encaixe | `schedule_blocks` com escopo (agenda, profissional, unidade), tipo, dia inteiro ou horas, alteração (`updated_*`) e desfazer (`undone_*` com o motivo), e o histórico em `schedule_block_events` (criado, alterado com antes e depois, desfeito). O encaixe é `appointments.extra` com `extra_authorized_by` (o usuário que fez, com `agenda.encaixar`) e `extra_reason`: não ocupa posição nem cota, tem limite por dia na agenda (`extras_per_day`, nulo sem limite) e o evento `ENCAIXE` com o motivo |
| (h) Trava contra a marcação dupla e o estouro da cota | `SELECT ... FOR UPDATE` na linha do dia (`schedule_days`) antes de ler, conferir e gravar; o índice único parcial `appointments_vaga_ocupada` segura a posição de quem não passar pela trava. Todo caminho trava na mesma ordem (agenda, pessoa, agendamentos, dias em ordem crescente, lista de espera), o que evita o impasse; a trava da pessoa (`FOR SHARE`) segura a marcação contra o óbito e a unificação simultâneos. Provado com transações simultâneas de verdade (seção 4) |
| (i) Histórico do agendamento | `appointment_events`: tipo, quando, usuário, papel e unidade da sessão, canal, motivo e o que mudou. Motivo obrigatório (CHECK) no cancelamento, na remarcação, no remanejamento, no encaixe e na falta desfeita feitos pela equipe; o canal é obrigatório sempre. É a base do AG08 (seção 7) |
| (j) Código do agendamento e vínculo com o atendimento | `appointments.code` (sequência, único; o importado guarda o do legado quando livre) e `encounters.appointment_id` único e com chave estrangeira (um atendimento por agendamento; o agendamento apagado deixa nulo) |
| (k) Número do prontuário do legado | `patient_records` (pessoa, unidade, número, origem): o número é único na unidade; vem da importação ou é dado pela unidade |
| (l) Dados que existem | Convertidos pela própria `0036`, sem perda (seção 3.10) |
| (m) Índices | Dos relatórios e da trava (seção 3.11) |

### 2.1 Os riscos do inventário da agenda

| Risco | Como fica |
|---|---|
| Marcação dupla e estouro da cota (recepção, WhatsApp, aplicativo e regulação ao mesmo tempo) | Resolvido: a trava da linha do dia e o índice único da posição (seção 4), por onde passam todos os caminhos de marcação, o `book` antigo inclusive desde a etapa AGENDAS. Provado no banco com transações simultâneas; a etapa AGENDAMENTOS repete a prova pela API |
| Unidade não conferida | Resolvido nas rotas novas: toda rota age na unidade da sessão (a de outra unidade dá 404), e a regulação segue a regra dela (`exigirExecutante`). As rotas antigas de `/scheduling` continuam sem conferir até a etapa AGENDAMENTOS tirá-las; a publicação é depois dela |
| Feriados e bloqueios; profissional desativado | Resolvido: `fechamentosDoDia` (feriados nacionais calculados e os cadastrados, ausências, bloqueios, agenda encerrada, profissional desativado ou sem lotação) fecha as vagas em todos os canais, o assistente inclusive, porque todos montam o dia por `gerarDia`. Os agendados que caem num fechamento vão para os afetados, com o remanejamento e o cancelamento em lote e a lista de quem avisar |
| Vagas calculadas e não gravadas (editar a grade reescreve o passado) | Resolvido: versões da grade com vigência (editar é criar versão de hoje em diante) e a linha do dia materializada (o AG04 do passado não muda, seção 5) |
| Migração das marcações passadas e fora da grade | Desenho na seção 12: o passado entra sem trava nem conferência; o futuro, pela trava e sem recusa (o que cai fora da grade vira afetado); de-para de unidade, profissional, pessoa, tipo e situação; códigos do legado; conferência de totais. Sem o dicionário de dados do legado, os campos ficam nas perguntas |
| Totais diferentes do legado | Em parte: datas civis no fuso da instituição em tudo (`appointments.date`; o absenteísmo com `de` e `ate` inclusivos); a baixa de faltas; `ATENDIDO` aparece como "Chegou"; os agendados sem baixa contados à parte no absenteísmo (`semBaixa`). As definições do AG07 e do AG09 são da entrega 4, com as perguntas da seção 15 |
| Autoria | Resolvido: `appointment_events` com usuário, papel, unidade da sessão, canal e motivo em cada ação; `created_by` nulo só quando é o cidadão (CHECK `appointments_autor`); a `0036` corrige o autor das remarcações do WhatsApp e reconstrói o histórico |
| Lista fixa de especialidades da regulação | Fora desta entrega: a agenda aceita qualquer CBO (o do profissional na unidade); a lista da regulação só limita as cotas e os pedidos regulados, e o catálogo de destinos é da entrega 3 |
| Papéis (gestor não marca, enfermagem não vê, assistente só nas UBS) | Permissões da seção 9, com `agenda.encaixar` nova; os três pontos seguem como hoje e estão nas perguntas da seção 15 |
| Maturidade (sem revisão adversarial nem teste de tela) | O desenho passou pela revisão adversarial; cada etapa tem os testes da API e da web da seção 11, e o teste de fumaça (`e2e/smoke.e2e.mjs`) passa a abrir as três telas |

## 3. Modelo de dados (migração `0036_agenda`)

Migração escrita à mão, como as anteriores; publicada em 09/12/2026 e travada em `migracoes-publicadas.json`. As
restrições novas sobre colunas antigas que a API nunca validou entram `NOT VALID` (valem para o que for gravado daqui
em diante).

**Ordem com os relatórios**: a `0036` foi publicada sozinha, e a migração do motor de relatórios (a outra frente), que
seria a `0035`, entra como `0037`. O executor aplica o que falta pela ordem do nome: uma `0035` publicada depois da
`0036` rodaria depois dela nas instituições que já existem e antes dela nas novas (o teste de
`migracoes-publicadas.json` recusa migração nova com nome menor que a última publicada). E a `0036` tira o enum
`AppointmentKind`, `schedules.slot_minutes`, `schedule_rules.first_visit_quota` e `return_quota`, colunas que as visões
dos relatórios liam: como `0037`, elas nascem sobre o modelo novo. O número `0035` fica sem uso.

### 3.1 Unidades

| Coluna | Regra |
|---|---|
| `external` boolean | Unidade só solicitante. Padrão falso |
| `legacy_source`, `legacy_code` | Código no sistema anterior (de-para da importação); únicos juntos; um não vem sem o outro |
| CHECK `units_cnes_provisorio` | O CNES que começa com `X` só na unidade externa, e no formato `X` + 6 dígitos |
| sequência `units_provisional_cnes_seq` | Numera os CNES provisórios (`cnesProvisorio(nextval)`) |

### 3.2 Agendas (`schedules`)

| Coluna | Regra |
|---|---|
| `code` | Sequência `schedules_code_seq`, única; as que existem são numeradas pela ordem de criação |
| `booking_horizon_days` | 1 a 366, padrão 90 |
| `extras_per_day` | Encaixes por dia; nulo = sem limite |
| `instructions` | Orientações impressas no comprovante |
| `closed_at`, `closed_by`, `close_reason` | `active = (closed_at IS NULL)`; a agenda inativa antes da `0036` fica encerrada com o motivo da migração |
| `created_by`, `updated_at`, `legacy_source`, `legacy_code` | Autor, alteração e código no sistema anterior (único com a origem) |
| sai `slot_minutes` | A duração passou para o turno |

### 3.3 Versões da grade (`schedule_versions`)

`schedule_id`, `number` (único na agenda), `valid_from`, `valid_to` (nulo = sem fim; não antes do começo), `reason`,
`created_by`, `created_at`, `discarded_at` e `discarded_by`. A versão não tem modo: o modo é de cada turno (seção 3.4),
e a mesma versão pode ter turnos de hora marcada e de fichas. O gatilho `schedule_versions_sem_sobreposicao` recusa
duas versões não descartadas da mesma agenda com vigências que se cruzam (SQLSTATE 23P01, restrição
`schedule_versions_sem_sobreposicao`). Ele trava a agenda (`SELECT ... FROM schedules WHERE id = ... FOR NO KEY
UPDATE`) antes de conferir, e cada comando da função tem a sua leitura: duas transações que gravam versões da mesma
agenda ao mesmo tempo se enfileiram, e a segunda vê a primeira (provado no teste). A API pega a mesma trava antes de
planejar a versão. `FOR NO KEY UPDATE`, e não `FOR UPDATE`, para não segurar as marcações da agenda (a chave
estrangeira delas só pede `FOR KEY SHARE`; com `FOR UPDATE`, a versão nova e uma marcação podiam esperar uma pela
outra). Cada agenda que existe ganha a versão 1, sem fim, com os turnos em hora marcada, desde o primeiro dia em que
foi usada (o da criação ou o do agendamento mais antigo, o que vier antes, no fuso da instituição).

### 3.4 Turnos (`schedule_rules`)

| Coluna | Regra |
|---|---|
| `version_id` | Chave estrangeira composta `(version_id, schedule_id)`: o turno é da versão e da mesma agenda |
| `slot_minutes` | Hora marcada: duração do horário, 1 a 240 |
| `capacity` | Vagas por horário, 1 a 50 (1 na ordem de chegada) |
| `tickets` | Ordem de chegada: número de fichas (1 ou mais; a API limita a 500 e aos minutos do turno) |
| CHECK `schedule_rules_modo` | Duração (hora marcada) ou fichas (ordem de chegada), nunca os dois: é o modo do turno (`modoDoTurno`) |
| CHECKs `schedule_rules_dia`, `schedule_rules_horario` (NOT VALID) | Dia 0 a 6 (0 = domingo); `HH:MM`, fim até `24:00` e depois do início |
| saem `first_visit_quota` e `return_quota` | Viraram as cotas de `PRIMEIRA_CONSULTA` e `RETORNO` em `schedule_rule_quotas` |

`schedule_rule_quotas (rule_id, slot_type, quota)`: os tipos aceitos no turno, com a cota (nula = sem teto; a soma
pode passar das vagas, e os tipos disputam, ou ficar abaixo, e sobra vaga). `schedule_rule_requesters (rule_id,
requesting_unit_id, quota ≥ 1)`: as reservas do turno por unidade solicitante.

### 3.5 Tipos de vaga (`slot_types`)

`code` (chave; maiúsculas, `^[A-Z][A-Z0-9_]{1,29}$`, gerado do rótulo por `codigoTipoVaga`), `label`, `active`,
`system` (o do sistema não se desativa), `sort_order`, `created_by`, `created_at`. Começa com `PRIMEIRA_CONSULTA` e
`RETORNO`. O código não muda (`ON UPDATE CASCADE` só por segurança).

### 3.6 Linha do dia (`schedule_days`, `schedule_day_requesters`)

`schedule_days`: `schedule_id` e `date` (únicos juntos), `version_id` (a versão que gerou o dia), `capacity`,
`blocked`, `offered` (CHECK `offered = capacity - blocked`), `closed_reason` (o motivo do dia inteiro fechado),
`source` (`GRADE`: gerada pela versão; `LEGADO`: cotas importadas; `MIGRACAO`: criada pela `0036` para os
agendamentos que já existiam) e `computed_at`. Todo agendamento aponta para a linha do dia dele (chave estrangeira
`(schedule_id, date)`). `schedule_day_requesters (day_id, requesting_unit_id, quota)`: as reservas do dia por
solicitante, a soma das reservas dos turnos com vaga oferecida, cada uma até as vagas oferecidas do turno
(`reservasDoDia`). Sem linha, o dia é aberto a qualquer solicitante.

### 3.7 Feriados cadastrados (`holidays`)

`date`, `name`, `scope` (`ESTADUAL`, `MUNICIPAL`, `INSTITUCIONAL`), `kind` (`FERIADO`, `PONTO_FACULTATIVO`), `closes`
(o feriado sempre fecha: CHECK `holidays_feriado_fecha`), `unit_id` (nulo = todas as unidades), `recurring` (todo ano no
mesmo dia e mês), autor, alteração e remoção lógica (`removed_at`, `removed_by`). Um feriado valendo por dia e unidade
(índice único parcial `holidays_dia`).

### 3.8 Bloqueios e ausências (`schedule_blocks`, `schedule_block_events`)

| Coluna | Regra |
|---|---|
| `scope` | `AGENDA` (com `schedule_id`), `PROFISSIONAL` (com `professional_id`: todas as agendas dele na unidade) ou `UNIDADE` (só `unit_id`); CHECK `schedule_blocks_escopo` |
| `kind` | `BLOQUEIO` nos escopos de agenda e unidade; `FERIAS`, `LICENCA`, `FOLGA`, `CAPACITACAO` ou `OUTRO` no de profissional (CHECK `schedule_blocks_tipo`; `tipoDoBloqueioValido`) |
| `unit_id` | Obrigatório (a unidade da agenda, do profissional ou a bloqueada) |
| `all_day` | O período vai da meia-noite do primeiro dia à do dia seguinte ao último, no fuso da instituição |
| `created_at`, `updated_at`, `updated_by` | Os bloqueios que existem ganham `created_at` da migração |
| `undone_at`, `undone_by`, `undo_reason` | Desfeito, com o motivo (CHECK `schedule_blocks_desfeito`) |
| CHECK `schedule_blocks_periodo` (NOT VALID) | Fim depois do começo |

`schedule_block_events (block_id, kind CRIADO|ALTERADO|DESFEITO, at, user_id, data)`. Os bloqueios que existem viram
de agenda, com o evento `CRIADO` (`data.migrado`).

### 3.9 Agendamentos (`appointments`) e histórico (`appointment_events`)

| Coluna | Regra |
|---|---|
| `kind` | `varchar(30)`, chave do catálogo `slot_types` (sai o enum `AppointmentKind`) |
| `code` | Sequência `appointments_code_seq`, único |
| `date` | Data do agendamento no fuso da instituição; com `schedule_id`, aponta para a linha do dia |
| `seat`, `ticket` | Posição no horário (1 até as vagas por horário; 1 na ficha) e o número da ficha; nulos no encaixe |
| `extra`, `extra_authorized_by`, `extra_reason` | Encaixe com quem autorizou e o motivo (CHECK `appointments_encaixe`) |
| `requesting_unit_id` | Obrigatória, chave de `units` |
| `channel` | Canal da marcação: `RECEPCAO`, `TELEFONE`, `WHATSAPP`, `APLICATIVO`, `REGULACAO`, `IMPORTACAO` ou `SISTEMA` |
| `created_by` | Pode ser nulo só nos canais `WHATSAPP`, `APLICATIVO` e `IMPORTACAO` (o cidadão ou o usuário do legado; CHECK `appointments_autor`) |
| `confirmed_by`, `cancelled_by`, `cancel_channel` | Quem confirmou e quem cancelou, e o canal do cancelamento (`confirmation_channel` já existia; `APP` virou `APLICATIVO`) |
| `no_show_at`, `no_show_by`, `arrived_at`, `arrived_by` | A falta e a chegada |
| `updated_at`, `legacy_source`, `legacy_code`, `legacy_data` | Alteração, código no sistema anterior (único com a origem) e os campos de lá sem lugar no modelo (o usuário que marcou, a situação original e, no que não entrou cancelado, a data e o motivo do cancelamento de lá, atualizados na reimportação, que vão para o `REMARCADO` da remarcação importada) |
| `rescheduled_from_id` | Ganha a chave estrangeira (a remarcação aponta para o anterior) |
| índice único parcial `appointments_vaga_ocupada` | `(schedule_id, starts_at, seat)` quando a situação ocupa a vaga (`AGENDADO`, `CONFIRMADO`, `ATENDIDO`, `FALTOU`) e não é encaixe |

`appointment_events`: `appointment_id`, `kind` (`MARCADO`, `ENCAIXE`, `CONFIRMADO`, `CANCELADO`, `FALTA`,
`FALTA_DESFEITA`, `CHEGADA`, `REMARCADO`, `REMANEJADO`, `IMPORTADO`), `at`, `user_id`, `role`, `unit_id`, `channel`
(obrigatório), `reason`, `data`. CHECK `appointment_events_motivo`: com usuário (a equipe), os tipos `CANCELADO`,
`REMARCADO`, `REMANEJADO`, `ENCAIXE` e `FALTA_DESFEITA` exigem o motivo.

`encounters.appointment_id` passa a único, com chave estrangeira (`ON DELETE SET NULL`). `patient_records (patient_id,
unit_id, number, source, created_by, created_at)`: o número é único na unidade; a pessoa pode ter mais de um na mesma
unidade depois de uma unificação de cadastros (vale o mais antigo).

A visão `bi.agendamentos` sai e volta igual (dependia do enum), com o `GRANT` ao papel do BI. Ela não ganha as colunas
novas: elas já estão em `bi.rel_agendamentos`, a view do construtor de relatórios (fonte Agendamentos), e o SQL vindo
do navegador (`/bi`) sai na entrega 6 (decisão da entrega 5; [RELATORIOS.md](RELATORIOS.md), decisão 77).

### 3.10 Conversão do que existe (sem perda)

| O que existe | Vira |
|---|---|
| Agenda | Código pela ordem de criação; a inativa fica encerrada com o motivo da migração; a grade vira a versão 1 (turnos em hora marcada, sem fim, desde o primeiro dia usado) |
| Turno | Da versão 1, com a duração da agenda, 1 vaga por horário e as cotas de primeira consulta e retorno em `schedule_rule_quotas` (negativa vira 0) |
| Bloqueio | Bloqueio de agenda, com a unidade da agenda e o evento `CRIADO` |
| Agendamento | Código pela ordem de criação; data no fuso da instituição: o banco da instituição não guarda o fuso (fica em `tenants.time_zone`, no banco mestre), e o executor das migrações o passa em `omni.fuso`, só na transação da migração (`applyMigrations(url, 'tenant', { fuso })`, no provisionamento e em `migrateAllTenants`); sem ele, `America/Sao_Paulo`; um nome que não existe faz a migração falhar sem gravar nada (provado no teste, com `America/Rio_Branco`, -05). Posição: os que ocupam o mesmo horário da mesma agenda ficam em posições seguidas pela ordem de criação (a marcação dupla antiga não some), os outros na 1 |
| Cadeia de remarcação | A raiz de cada cadeia decide: ligada a uma solicitação de regulação (pelo agendamento ou pelo protocolo na observação) é canal `REGULACAO` com a solicitante da solicitação; a raiz do assistente do WhatsApp é `WHATSAPP` sem autor (a remarcação pelos botões gravava como autor o profissional da agenda); o resto é `RECEPCAO` da própria unidade. O vínculo para um agendamento que não existe sai |
| Confirmação e cancelamento | `APP` vira `APLICATIVO`; o canal do cancelamento pelo motivo que cada caminho gravava (aplicativo, WhatsApp, óbito = `SISTEMA`, regulação, recepção) |
| Chegada | `arrived_at` e `arrived_by` do atendimento aberto por ela |
| Linha do dia | Uma por agenda e dia com agendamento, com as vagas da versão 1 naquele dia da semana (`source = MIGRACAO`). Não desconta os bloqueios antigos (`blocked = 0`): os dias de hoje em diante, a tarefa `agenda` recalcula na primeira hora (os bloqueios convertidos passam a fechar e os agendados neles aparecem nos afetados); os que já passaram ficam assim (antes da `0036` não havia AG04 no OmniSaúde; o do legado vem com a importação) |
| Histórico | Reconstruído: `MARCADO` de todos; `CONFIRMADO`, `CANCELADO` (o motivo gravado, ou "Cancelado antes da migração 0036 (sem motivo registrado)"), `FALTA`, `CHEGADA` e `REMARCADO` (de, para e o novo horário) conforme a situação; `data.migrado = true` e, quando o horário é estimado, `data.horarioAproximado = true`; os instantes (`inicio`, `de`, `novoInicio`) em UTC no formato da API |
| Atendimento com agendamento | O vínculo para agendamento inexistente sai; de duas chegadas que abriram dois atendimentos, o mais antigo fica com o vínculo (o outro passa a "sem agenda", como no AG09); a migração avisa quantos |

### 3.11 Índices

| Índice | Para |
|---|---|
| `appointments_vaga_ocupada` (único parcial) | A trava da posição |
| `schedule_days (schedule_id, date)` (único) | A trava do dia e o AG04 |
| `schedule_days (date)` | AG04 por período |
| `appointments (unit_id, date)`, `(schedule_id, date)`, `(requesting_unit_id, date)` | AG02, AG03, AG05, AG07, AG09 e as telas |
| `appointments (created_at)` | Filtro por data de digitação (AG02) |
| `appointments (rescheduled_from_id)` | Cadeia de remarcação |
| `appointments (code)`, `(legacy_source, legacy_code)` (únicos) | Busca pelo código e de-para |
| `appointment_events (appointment_id, at)`, `(kind, at)` | Histórico e AG08 por período |
| `encounters (appointment_id)` (único) | AG09 |
| `schedule_versions (schedule_id, valid_from)`, `schedule_rules (version_id)` | Versão em vigor |
| `schedule_blocks (unit_id, starts_at)`, `(professional_id, starts_at)`, `holidays (date)` | Fechamentos de um período |
| `schedules (professional_id)`, `schedule_rule_requesters (requesting_unit_id)`, `schedule_day_requesters (requesting_unit_id)` | Ausências e reservas |
| `patient_records (unit_id, number)` (único), `(patient_id)` | AG02 |

## 4. A trava da marcação

Toda gravação que ocupa ou libera vaga (marcar, remarcar, encaixar, remanejar, importar agendamento futuro) faz, numa
transação `READ COMMITTED`:

1. Trava a pessoa (`SELECT deceased_at, merged_into_id FROM patients WHERE id = $1 FOR SHARE`) e confere de novo o
   óbito (422 `PACIENTE_FALECIDO`) e a unificação (409 `PACIENTE_UNIFICADO`). O registro do óbito e a unificação mudam
   a pessoa antes de ler os agendamentos dela (a unificação já trava as pessoas com `FOR UPDATE`), e o `FOR SHARE`
   espera por eles e é esperado por eles: ou a marcação vê o óbito e a unificação, ou eles veem a marcação (o óbito a
   cancela, a unificação a leva). Sem a trava, a marcação que conferiu a pessoa antes do óbito gravava um agendamento
   ativo de quem morreu (a chave estrangeira só pede `FOR KEY SHARE`, que o `UPDATE` do óbito não segura).
2. `garantirDia(agenda, data)`: cria a linha do dia, se não existe (`INSERT ... ON CONFLICT (schedule_id, date) DO
   NOTHING`). Com vários dias, insere em ordem crescente de `(schedule_id, date)`, como a trava: dois pedidos que
   criassem os mesmos dias em ordens diferentes esperariam um pelo outro no índice único.
3. `SELECT ... FROM schedule_days WHERE schedule_id = $1 AND date = $2 FOR UPDATE`. Com mais de um dia (remarcação de
   um dia para outro, lote), trava em ordem crescente de `(schedule_id, date)`, o que evita o impasse.
4. Lê a agenda (situação, profissional, horizonte, limite de encaixes), as versões, os feriados, os bloqueios e os
   agendamentos do dia **depois** da trava e monta o dia (`gerarDia`). A agenda lida antes só serve para achar os dias
   a travar: a versão nova, o encerramento ou o bloqueio gravado entre essa leitura e a trava valem para a marcação,
   para o encaixe, para `recalcularDias` (que relê as agendas e os fechamentos depois de travar os dias) e para a
   importação de agendamento futuro.
5. Confere (`conferirMarcacao` ou `conferirEncaixe`), que escolhe a menor posição livre.
6. Grava o agendamento e o evento e atualiza os totais da linha do dia se mudaram. O índice único
   `appointments_vaga_ocupada` segura qualquer caminho que não passe pela trava (`23505` vira 409 `VAGA_OCUPADA`); o
   impasse ou a serialização (`40P01`, `40001`) já viram 409 `OPERACAO_SIMULTANEA`.

**Ordem das travas** (a mesma em todo caminho, o que evita o impasse):

1. A agenda (`SELECT ... FROM schedules WHERE id = $1 FOR NO KEY UPDATE`): versão nova, encerrar, reabrir e alterar a
   agenda; o gatilho das versões pega a mesma.
2. A pessoa (`FOR SHARE`): marcar, encaixar, remarcar, cada item do remanejamento, o item novo da lista de espera e a
   importação de agendamento futuro. O óbito (o `UPDATE` da pessoa é o primeiro comando) e a unificação (`FOR UPDATE`
   nas pessoas, em ordem de id) também começam por ela. Na remarcação, o agendamento é lido sem trava para saber a
   pessoa; se depois das travas a pessoa dele mudou (unificação no meio), 409 `OPERACAO_SIMULTANEA`.
3. Os agendamentos que a ação muda (`SELECT ... FROM appointments WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE`):
   confirmar, cancelar, falta, desfazer falta, chegada, remarcar, cada item do lote; a situação é lida de novo depois
   da trava (o segundo pedido simultâneo vê o que o primeiro fez: 409 `SITUACAO_NAO_PERMITE` ou `JA_REMARCADO`).
4. As linhas dos dias, em ordem crescente de `(schedule_id, date)` (`FOR UPDATE`): marcar, encaixar, remarcar (o dia
   de saída e o de chegada), remanejar, `recalcularDias` (todos os dias do período, em ordem, antes de recalcular).
5. A lista de espera (o item oferecido ou atendido).

Os afetados se calculam depois das travas. A falta, a baixa de faltas, a chegada e o cancelamento não travam o dia (não
ocupam vaga nova; cancelar só libera). `FOR NO KEY UPDATE` na agenda e no agendamento, e não `FOR UPDATE`: as gravações
que só apontam para eles (a marcação, a linha do dia, o evento, o atendimento) pedem `FOR KEY SHARE`, que essa trava não
segura; com `FOR UPDATE`, a versão nova (agenda, depois os dias) e uma marcação (o dia, depois a chave estrangeira da
agenda) esperariam uma pela outra.

Por que a linha do dia: as cotas são contagens (por tipo, por solicitante, por dia) que nenhuma restrição do banco
expressa; a linha do dia já existe para o AG04 e serializa só quem marca na mesma agenda e no mesmo dia. `SERIALIZABLE`
obrigaria a repetir as transações sob carga; a trava consultiva (`pg_advisory_xact_lock`) não deixa rastro nem
retrato. A prova está em `apps/api/test/migracao-0036.test.ts` ("trava da marcação com transações simultâneas de
verdade"), com seis conexões ao mesmo tempo num turno de cota 3 e, nos outros casos, duas ou três:

| Caso | Resultado |
|---|---|
| Sem a trava, as seis leem antes de gravar (barreira) | As seis gravam: a cota estoura (6 > 3), e o índice único só protege a posição |
| Com `FOR UPDATE`, a primeira segura a trava até as outras cinco estarem esperando (`pg_stat_activity`, espera do tipo `Lock`) | Exatamente 3 gravam (07:00 posição 1, 07:00 posição 2, 07:20 posição 1) e 3 recebem `COTA_ESGOTADA` |
| Duas transações gravam a mesma posição ao mesmo tempo | A segunda espera a primeira e recebe `23505` na restrição `appointments_vaga_ocupada` |
| Duas transações gravam versões sobrepostas da mesma agenda ao mesmo tempo | A segunda espera a trava da agenda (gatilho) e recebe `23P01`; fica uma versão |
| Uma marcação enquanto a versão nova da mesma agenda não terminou | Não espera (`lock_timeout` de 2 s no teste): a trava da agenda é `FOR NO KEY UPDATE` |
| Marcação e óbito da mesma pessoa ao mesmo tempo | Sem a trava da pessoa, a marcação não espera o óbito e fica `AGENDADO` de quem morreu; com `FOR SHARE`, a marcação que travou antes é vista e cancelada pelo óbito, e a que chega depois espera, relê a pessoa e recusa |

A etapa AGENDAMENTOS repete a prova pela API (pedidos simultâneos à mesma vaga e ao mesmo tipo).

## 5. As vagas de cada dia (linha do dia)

- **Quando nasce**: na primeira marcação ou consulta do dia (`garantirDia`) e pela tarefa `agenda`, de hora em hora,
  para todos os dias de hoje até o fim do horizonte de cada agenda ativa. Assim todo dia tem a linha antes de passar.
  A tarefa abre uma transação por agenda (cria e trava os dias dela em ordem, recalcula e grava só os totais que
  mudaram), para não segurar as marcações das outras agendas; rodar em duas instâncias ao mesmo tempo só faz uma
  esperar a outra.
  A tarefa roda onde as outras rodam: no BullMQ (com Redis), no temporizador local (desenvolvimento) e, na publicação
  no Cloudflare (o contêiner tem `RUN_JOBS=false`), pelo Cron Trigger do Worker, que chama `POST /api/jobs/tick` com
  `tasks=agenda` (seção 11.1).
- **Quando muda**: só de hoje em diante (`recalcularDias`), na mesma transação da versão nova, do encerramento, da
  reabertura, do feriado e do bloqueio; a tarefa `agenda` recalcula os dias futuros a cada hora (pega o profissional
  desativado e a lotação encerrada na Administração). A marcação confere com o dia montado na hora (`gerarDia`), não
  com os totais gravados, e atualiza os totais se mudaram.
- **Depois que o dia passa**: a linha não muda mais. O AG04 de um período passado lê as linhas (as "Cotas") e conta os
  agendamentos que ocupam vaga (as "Utilizadas"); como cancelar e remarcar só valem de hoje em diante e a falta e a
  chegada não liberam a vaga, o passado dá sempre o mesmo número. O dia passado sem linha (a tarefa parada o dia todo)
  é gerado uma vez pela grade da época, que não muda.
- **Agendamento fora da grade**: o que ocupa um horário que a grade nova não tem continua ocupando o turno em que cai
  (conta na cota dele) e aparece em `foraDaGrade` e na lista de afetados.
- **O que ainda muda um dia que passou** (de propósito, e só isto): o óbito registrado com data passada cancela os
  agendados desde o dia do óbito (decisão da entrega 1), o que os tira das "Utilizadas" daqueles dias (pergunta na
  seção 15); a reimportação do legado que mudou a situação de um agendamento do passado (mudou lá também); e a `0036`,
  uma vez: a segunda chegada que abriu outro atendimento do mesmo agendamento fica sem o vínculo (o AG09 passa a
  contá-la em "Sem Agenda") e a linha do dia que ela cria não desconta os bloqueios antigos. Versão nova, feriado,
  bloqueio, encerramento, cancelamento, remarcação e remanejamento não mudam o passado. Conferido na demonstração
  publicada (0034) com a `0036` por cima: AG04 e AG07 iguais antes e depois; o AG09 só muda pela chegada repetida.

## 6. Regras (`packages/shared/src/agenda.ts`)

| Regra | Funções |
|---|---|
| Datas civis e fuso da instituição | `dataValida`, `diaDaSemana`, `somarDias`, `diasEntre`, `datasDoPeriodo`, `minutosDoHorario`, `horarioDeMinutos`, `instanteLocal`, `limitesDoDia`, `dentroDoHorizonte` |
| Feriados nacionais (sempre fecham) e pontos facultativos nacionais (só sugestão) | `pascoa`, `feriadosNacionais`, `pontosFacultativosNacionais`, `feriadoNacional`, `feriadosNoDia` (com os cadastrados da unidade e os recorrentes) |
| Grade e versões | `vagasDoTurno`, `janelaDoTurno`, `modoDoTurno` (o modo do turno gravado: fichas ou duração), `modosDaGrade` (os modos que a grade usa, para a lista e o comprovante), `versaoVigente`, `planejarNovaVersao` |
| Fechamentos do dia | `bloqueioValeParaAgenda`, `fechamentosDoDia` (agenda encerrada, profissional inativo, feriado que fecha, bloqueio e ausência que encostam no dia) |
| Vagas do dia | `gerarDia`: hora marcada, horários de `duracaoMin` do início ao fim do turno (a sobra no fim não vira horário), cada um com as posições; ordem de chegada, fichas de 1 minuto a partir do início. O horário que encosta num fechamento fica fechado; na ordem de chegada, o fechamento fecha as últimas fichas do turno, na proporção dos minutos do turno que ele pega, arredondada para cima (o médico que sai às 9h de um turno das 7h às 11h fecha a metade; o que pega o turno inteiro fecha todas). Devolve `capacidade`, `bloqueadas`, `oferecidas`, os fechamentos do dia e o do dia inteiro. `rotuloDaVaga`: "07:20" ou "Ficha 5" (a tela); `horarioParaPaciente`: "07:20" ou "07:00, ficha 5" (o que a pessoa lê: o começo do turno, não a posição de 1 minuto) |
| Ocupação | `ocuparVagas`: a vaga de hora marcada passa quando o horário começa; a ficha, quando o turno acaba (a pessoa ainda pega ficha com o turno correndo). `usoDosTurnos`: vagas, oferecidas, ocupadas, por tipo (cota, usadas, restantes), por solicitante (reservadas, usadas), abertas e encaixes. `reservasDoDia` |
| Conferência da marcação | `conferirMarcacao`, nesta ordem: fora da grade, vaga fechada, vaga passada, paciente já marcado na agenda no dia (agendado ou confirmado), sem posição livre, tipo não aceito no turno, cota do tipo esgotada, sem vaga para a solicitante (a unidade com reserva usa a dela primeiro, depois disputa as abertas; sem reserva, só as abertas). Escolhe a menor posição livre; na ordem de chegada, a menor ficha livre e aberta do turno, que pode não ser a pedida (duas marcações simultâneas no mesmo turno levam fichas seguidas, sem 409). Na remarcação, `ignorar` tira o agendamento que sai |
| Encaixe | `conferirEncaixe`: dentro de um turno do dia, antes do fim do turno, fora de fechamento (o instante pedido contra os fechamentos do dia, `DiaGerado.fechamentos`, e não contra as vagas: as fichas ocupam só o começo do turno), sem outro horário do paciente no dia, dentro do limite de encaixes. `turnoDoInstante`: o turno do dia em que um instante cai |
| Próximo horário livre | `primeiraVagaLivre` (num dia) e `ordenarVagasLivres` (várias agendas e dias: pelo início, depois pelo código da agenda) |
| Afetados | `afetadosDoDia`: fora da vigência, horário fechado (com o motivo do fechamento), fora da grade nova ou acima das vagas do horário na grade nova (pela ordem das posições ocupadas: com a posição 1 livre, o da posição 2 cabe numa vaga só); o encaixe só por fechamento ou turno que deixou de existir |
| Prévia | `previaDoPeriodo`: por dia, a versão, as vagas, as fechadas, os turnos e os feriados (também os que não fecham) |
| Validação da grade | `validarGrade`: vigência (de hoje em diante, salvo na importação), turnos (dia, horários até `24:00`, o modo de cada turno e a duração ou as fichas conforme ele, vagas por horário, sobreposição no mesmo dia, também entre turnos de modos diferentes), tipos (pelo menos um, ativos, sem repetir, cota até as vagas) e reservas (sem repetir, soma até as vagas). Erros e avisos com o caminho do campo (`turnos.0.modo`); `detalhesDaGrade` os põe nos `details` do 400 |
| Ações do agendamento | `acoesDoAgendamento` e `faltaPodeSerLancada` (seção 8.3) |
| Catálogos | `codigoTipoVaga`, `codigoTipoVagaValido`, `cnesProvisorio`, `isCnesProvisorio`, `telefonesParaAvisar` |

Os rótulos (situações, canais, eventos, escopos, tipos de bloqueio e de feriado, motivos de fechamento e de afetado)
e os limites (`LIMITES_GRADE`, `HORIZONTE_PADRAO_DIAS`, `DIAS_PARA_DESFAZER_FALTA`) estão no mesmo arquivo. A situação
`ATENDIDO` aparece como "Chegou": é a chegada; o atendimento realizado é o da entrega 3.

## 7. Histórico do agendamento (base do AG08)

Cada mudança grava o evento na mesma transação (`registrarEvento`, etapa AGENDAMENTOS), com o usuário, o papel e a
unidade da sessão (nulos quando foi o cidadão ou o sistema):

| Evento | Quando | Canal | Motivo | `data` |
|---|---|---|---|---|
| `MARCADO` | Marcação (também a nova da remarcação) | o da marcação | não | `inicio`, `posicao`, `ficha`, `solicitanteId`, `listaEsperaId`, `remarcacaoDe` |
| `ENCAIXE` | Encaixe | o informado | obrigatório | `inicio`, `autorizadoPor` |
| `CONFIRMADO` | Confirmação | o informado (recepção, telefone, WhatsApp, aplicativo) | não | |
| `CANCELADO` | Cancelamento | obrigatório | obrigatório (equipe) | `lote`, `ofertadaA` |
| `FALTA` | Falta lançada ou baixa do dia | `RECEPCAO` ou `SISTEMA` | não | `baixa` |
| `FALTA_DESFEITA` | Falta desfeita | `RECEPCAO` | obrigatório | `situacaoAnterior` |
| `CHEGADA` | Chegada | `RECEPCAO` | não | `atendimentoId` |
| `REMARCADO` | No agendamento que sai (também o importado: abaixo) | obrigatório | obrigatório (equipe) | `de`, `para`, `novoInicio`, `novaAgendaId` |
| `REMANEJADO` | Remarcação em lote | obrigatório | obrigatório | `lote`, `de`, `para`, `novoInicio`, `novaAgendaId` |
| `IMPORTADO` | Importação do legado | `IMPORTACAO` | não | `importacao`, `linha` (o número da linha no arquivo), `codigoLegado`, `situacao`, `inicio`, `posicao`, `ficha`, `encaixe`, `remarcadoDe`, `conflito`; na reimportação, `mudou` |

`de` e `novoInicio` são instantes em UTC no formato da API (`2027-01-11T10:20:00.000Z`): `de` é o horário que o
agendamento tinha, e `para`, o id do agendamento novo. O AG08 lê os eventos `REMARCADO` e `REMANEJADO` do período:
data do reagendamento (`at`), paciente, data e hora anteriores (`data.de`), nova data e hora (`data.novoInicio`),
motivo, canal e usuário. A remarcação importada do legado também entra: no fim da aplicação, a importação grava o
`REMARCADO` na origem (situação `REMARCADO` ou `FALTOU` sem o evento), com o canal `IMPORTACAO`, o autor do
agendamento novo, o motivo do cancelamento de lá (ou "Remarcado no sistema anterior") e a data do cancelamento de lá
(ou a digitação do novo) como `at`. Na reimportação, a data e o motivo do cancelamento de lá são atualizados em
`legacy_data` (quando a situação muda e também na falta remarcada depois, fora do agendamento cancelado), e a origem
ligada nessa aplicação ganha o `REMARCADO` com eles. Só o par ligado na própria aplicação ganha o evento: o `REMARCADO`
gravado antes com o padrão não é refeito quando o legado passa a trazer a data e o motivo, e a origem ligada numa
importação anterior que só depois fica remarcada ou faltosa não o ganha (pendência em [`MIGRACAO.md`](MIGRACAO.md),
"Limites e pendências").

## 8. API

Convenções (as do cabeçalho de `agenda-api.ts`): rotas em `/api/agenda`; datas civis `AAAA-MM-DD` no fuso da
instituição; instantes em ISO 8601 (UTC); horários `HH:MM`. **Toda rota age na unidade da sessão**: agenda,
agendamento, bloqueio e feriado de outra unidade respondem 404 `NAO_ENCONTRADO`. A regulação segue a regra dela: marca
na unidade executante pelos serviços, e as duas rotas `/regulacao/solicitacoes/:id/agendas` e `/vagas` mostram as
vagas da executante a quem regula (seção 8.4). Formato e grade inválidos: 400 `VALIDACAO` com `details: { path,
message }[]` (o caminho do campo no corpo, `grade.turnos.0.fim`), que a tela põe no campo. Impasse: 409
`OPERACAO_SIMULTANEA`. Cada rota está em `ROTAS_AGENDA` com a etapa, o método, o caminho, as permissões (basta uma),
o tipo da entrada e o da resposta (50 rotas: 28 da etapa AGENDAS e 22 da AGENDAMENTOS, duas delas no controlador da
regulação); o teste de cada etapa confere os controladores contra o catálogo.

### 8.1 Rotas da etapa AGENDAS (28)

| Método e caminho | Permissão | Entrada → resposta | Erros próprios |
|---|---|---|---|
| `GET /agenda/agendas` | `agenda.ler` | `FiltroAgendas` → `ResumoAgenda[]` | |
| `POST /agenda/agendas` (201) | `agenda.gerir` | `NovaAgenda` → `DetalheAgenda` | `PROFISSIONAL_INVALIDO`, `TIPO_VAGA_INATIVO` |
| `GET /agenda/agendas/:id` | `agenda.ler` | → `DetalheAgenda` | |
| `PATCH /agenda/agendas/:id` | `agenda.gerir` | `AlterarAgenda` → `DetalheAgenda` | `AGENDA_ENCERRADA` |
| `POST /agenda/agendas/:id/versoes` (201) | `agenda.gerir` | `NovaVersao` → `ResultadoNovaVersao` | `AGENDA_ENCERRADA`, `DIA_PASSADO` |
| `POST /agenda/agendas/:id/encerrar` | `agenda.gerir` | `EncerrarAgenda` → `ResultadoEncerramento` | `AGENDA_ENCERRADA`, `DIA_PASSADO` |
| `POST /agenda/agendas/:id/reabrir` | `agenda.gerir` | `ReabrirAgenda` → `DetalheAgenda` | (a agenda ativa volta sem mudança) |
| `POST /agenda/agendas/:id/copiar` (201) | `agenda.gerir` | `CopiarAgenda` → `DetalheAgenda` | `PROFISSIONAL_INVALIDO`, `AGENDA_SEM_VAGAS` (sem versão para copiar) |
| `POST /agenda/previa` | `agenda.gerir` | `PedidoPrevia` → `RespostaPrevia` | (os erros da grade voltam em `erros`, com 200) |
| `GET /agenda/agendas/:id/vagas` | `agenda.ler` | `{ data? }` → `VagasDoDia` | |
| `GET /agenda/agendas/:id/dias` | `agenda.ler` | `{ de, ate }` (até 62 dias) → `DiasDaAgenda` | |
| `GET /agenda/vagas-livres` | `agenda.ler` | `FiltroVagasLivres` → `VagaLivre[]` | |
| `GET /agenda/tipos-vaga` | `agenda.ler` | → `TipoVagaDto[]` | |
| `POST /agenda/tipos-vaga` (201) | `agenda.gerir` | `NovoTipoVaga` → `TipoVagaDto` | `TIPO_VAGA_DUPLICADO` |
| `PATCH /agenda/tipos-vaga/:codigo` | `agenda.gerir` | `AlterarTipoVaga` → `TipoVagaDto` | `TIPO_VAGA_DO_SISTEMA`, `TIPO_VAGA_EM_USO` |
| `GET /agenda/unidades-solicitantes` | `agenda.ler` | → `UnidadeSolicitanteDto[]` | |
| `POST /agenda/unidades-solicitantes` (201) | `agenda.gerir` | `NovaUnidadeSolicitante` → `UnidadeSolicitanteDto` | `CNES_EM_USO` |
| `PATCH /agenda/unidades-solicitantes/:id` | `agenda.gerir` | `AlterarUnidadeSolicitante` → `UnidadeSolicitanteDto` | `CNES_EM_USO` (só acha a externa; a da rede: 404) |
| `GET /agenda/feriados` | `agenda.ler` | `{ ano? }` → `FeriadosDoAno` | |
| `POST /agenda/feriados` (201) | `agenda.gerir` | `NovoFeriado` → `ResultadoFeriado` | `FERIADO_DUPLICADO` |
| `PATCH /agenda/feriados/:id` | `agenda.gerir` | `AlterarFeriado` → `ResultadoFeriado` | |
| `POST /agenda/feriados/:id/remover` | `agenda.gerir` | `RemoverFeriado` → `ResultadoFeriado` | |
| `GET /agenda/bloqueios` | `agenda.ler` | `FiltroBloqueios` → `BloqueioDto[]` | |
| `POST /agenda/bloqueios` (201) | `agenda.gerir` | `NovoBloqueio` → `ResultadoBloqueio` | `DIA_PASSADO` |
| `PATCH /agenda/bloqueios/:id` | `agenda.gerir` | `AlterarBloqueio` → `ResultadoBloqueio` | `BLOQUEIO_DESFEITO`, `BLOQUEIO_PASSADO` |
| `POST /agenda/bloqueios/:id/desfazer` | `agenda.gerir` | `DesfazerBloqueio` → `ResultadoBloqueio` | `BLOQUEIO_DESFEITO`, `BLOQUEIO_PASSADO` |
| `GET /agenda/bloqueios/:id/historico` | `agenda.ler` | → `EventoDoBloqueio[]` | |
| `GET /agenda/afetados` | `agenda.ler` | `FiltroAfetados` → `ListaAfetados` | |

Regras:

- **Agenda nova**: o profissional ativo com lotação ativa na unidade da sessão, e o CBO de uma lotação dele ali (senão
  422 `PROFISSIONAL_INVALIDO`); nome padrão "<ocupação> - <profissional>"; a grade vira a versão 1 (`validarGrade`,
  vigência de hoje em diante). A agenda de outra unidade não se cria: a unidade é a da sessão.
- **Versão nova**: trava a agenda, valida a grade, aplica `planejarNovaVersao` (encerra a que está em vigor, descarta
  as futuras, cria a continuação), recalcula os dias de `vigenciaDe` em diante e devolve os afetados e os avisos da
  grade. Motivo obrigatório. Os agendados afetados não mudam sozinhos. A versão que começa depois do fim da última
  (a agenda encerrada com data futura que volta depois, uma licença longa) deixa dias sem grade: não é erro; esses dias
  ficam sem vagas e sem fechamento (`versao` nulo em `VagasDoDia`, "Sem grade neste dia" na tela), a prévia os mostra e
  a resposta traz o aviso em `avisos`, no campo `vigenciaDe` ("De dd/mm a dd/mm a agenda fica sem grade"). O agendado
  num desses dias é afetado (`FORA_DA_VIGENCIA`).
- **Encerrar** (`aPartirDe`, padrão hoje, de hoje em diante): a grade termina na véspera (o mesmo plano, sem versão
  nova). Hoje: a agenda fica `ENCERRADA` (não marca mais; o dia de hoje também fecha). Data futura: a agenda continua
  ativa e oferece vagas até a véspera. Devolve os afetados. **Reabrir**: volta a ativa, sem grade; as vagas voltam com
  uma versão nova. **Copiar**: agenda nova (outro profissional ou CBO) com a grade da versão em vigor (ou da próxima)
  como versão 1, as reservas e os parâmetros; tipo desativado sai, com aviso.
- **Prévia**: não grava nada; até 92 dias; com `agendaId`, entram os fechamentos e os afetados da agenda; com
  `profissionalId`, as ausências dele.
- **Vagas do dia**: garante a linha do dia (o dia passado sem linha é gerado uma vez), monta o dia e a ocupação;
  `podeMarcar` = data de hoje em diante, dentro do horizonte, agenda que oferece vagas e dia não fechado.
- **Próximo horário livre**: uma agenda, ou as agendas ativas do CBO (e do profissional) na unidade; a partir de agora
  (ou `aPartirDe`), até o horizonte de cada agenda; pula os dias em que o paciente já tem horário na agenda; padrão 10,
  máximo 50. Na ordem de chegada, entra uma vez por turno e dia, com a menor ficha livre (a que a marcação leva):
  listar as fichas uma a uma só repetiria o turno.
- **O horário para a pessoa** (`horarioParaPaciente`): na hora marcada, a hora; na ordem de chegada, o começo do turno
  e a ficha ("07:00, ficha 5"), porque a posição de 1 minuto da ficha (07:04) não é a hora de chegar. Vale em tudo que
  a pessoa lê: a confirmação do WhatsApp (o campo `horario` do modelo `confirmacao_consulta`), os botões e as
  respostas do assistente (o botão de 20 caracteres mostra o começo do turno), o aplicativo do cidadão, o aviso do lote
  e o comprovante.
- **Tipos de vaga**: o código vem do rótulo quando não informado; desativar o tipo usado por versão em vigor ou futura:
  409 `TIPO_VAGA_EM_USO`; o do sistema não se desativa.
- **Unidades solicitantes**: a lista traz as da rede (ativas) e as externas; a externa nova tem nome, tipo (padrão UBS),
  município (padrão o da instituição) e CNES válido e único, ou recebe o provisório; a alteração troca o provisório pelo
  de verdade e desativa.
- **Feriados**: a lista do ano traz os nacionais (calculados), as sugestões (pontos facultativos nacionais, marcadas
  quando já cadastradas) e os cadastrados (os recorrentes com a data do ano). Cadastrar, alterar e remover recalculam
  os dias de hoje em diante das agendas atingidas (todas as unidades ou a da sessão) e devolvem os afetados; a data e a
  unidade não mudam (remove-se e cadastra-se outro); o motivo da remoção vai para a trilha de auditoria. O feriado de
  todas as unidades (o padrão) é da instituição, como o cadastro de unidades: quem tem `agenda.gerir` em qualquer
  unidade o cadastra, altera e remove, e ele fecha as agendas das outras unidades (a trilha guarda a unidade da
  sessão); o de uma unidade, só quem está nela (o de outra: 404).
- **Bloqueios**: escopo agenda (da unidade da sessão), profissional (lotado na unidade; tipo de ausência) ou unidade
  (a da sessão); dia inteiro ou horas (um período contínuo, do começo no primeiro dia ao fim no último); motivo
  obrigatório; começa hoje ou depois. O que já começou só muda o fim (não para antes de hoje) e o motivo; o que já
  acabou não muda nem se desfaz. Cada mudança grava o evento (`CRIADO`, `ALTERADO` com antes e depois, `DESFEITO` com o
  motivo), recalcula os dias de hoje em diante e devolve os afetados.
- **Afetados**: os agendados e confirmados de hoje até o fim do horizonte (ou o período pedido) que `afetadosDoDia`
  aponta, com o motivo; a lista é calculada na hora (resolvido o caso, sai da lista).
- Toda mudança de grade, feriado ou bloqueio vai para a trilha de auditoria (`agenda.*`) e emite `agenda.alterada`
  (`{ agendaId, data }`) no tempo real da unidade.

### 8.2 Rotas da etapa AGENDAMENTOS (22)

| Método e caminho | Permissão | Entrada → resposta | Erros próprios |
|---|---|---|---|
| `GET /agenda/agendamentos` | `agenda.ler` | `FiltroAgendamentos` → `ListaAgendamentos` | |
| `POST /agenda/agendamentos` (201) | `agenda.marcar` | `MarcarAgendamento` → `DetalheAgendamento` | `AGENDA_ENCERRADA`, `AGENDA_SEM_VAGAS`, `PACIENTE_FALECIDO`, `PACIENTE_UNIFICADO`, `TIPO_VAGA_INATIVO`, `DIA_PASSADO`, `FORA_DO_HORIZONTE` e as recusas de `RECUSAS_MARCACAO` |
| `GET /agenda/agendamentos/:id` | `agenda.ler` | → `DetalheAgendamento` | |
| `POST /agenda/agendamentos/:id/confirmar` | `agenda.marcar` | `ConfirmarAgendamento` → `DetalheAgendamento` | `SITUACAO_NAO_PERMITE` |
| `POST /agenda/agendamentos/:id/cancelar` | `agenda.marcar` | `CancelarAgendamento` → `ResultadoCancelamento` | `SITUACAO_NAO_PERMITE` |
| `POST /agenda/agendamentos/:id/falta` | `agenda.marcar` | → `DetalheAgendamento` | `SITUACAO_NAO_PERMITE`, `FALTA_ANTES_DO_HORARIO` |
| `POST /agenda/agendamentos/:id/desfazer-falta` | `agenda.marcar` | `DesfazerFalta` → `DetalheAgendamento` | `SITUACAO_NAO_PERMITE`, `PRAZO_DESFAZER_FALTA`, `JA_REMARCADO` |
| `POST /agenda/agendamentos/:id/chegada` | `agenda.marcar` | → `ResultadoChegada` | `SITUACAO_NAO_PERMITE`, `CHEGADA_FORA_DO_DIA` |
| `POST /agenda/agendamentos/:id/remarcar` (201) | `agenda.marcar` | `RemarcarAgendamento` → `ResultadoRemarcacao` | `SITUACAO_NAO_PERMITE`, `JA_REMARCADO` e os da marcação |
| `GET /agenda/agendamentos/:id/historico` | `agenda.ler` | → `EventoDoAgendamento[]` | |
| `GET /agenda/agendamentos/:id/comprovante` | `agenda.ler` | `{ formato?: "pdf" }` → `ComprovanteAgendamento` (com `formato=pdf`, o PDF) | `SITUACAO_NAO_PERMITE` (só o agendado ou confirmado) |
| `POST /agenda/faltas` | `agenda.marcar` | `BaixaDeFaltas` → `ResultadoBaixaDeFaltas` | `DIA_PASSADO` (data futura) |
| `POST /agenda/encaixes` (201) | `agenda.encaixar` | `Encaixe` → `DetalheAgendamento` | os da marcação e as recusas de `RECUSAS_ENCAIXE` |
| `POST /agenda/lotes/remanejar` | `agenda.gerir` ou `agenda.marcar` | `RemanejarLote` → `ResultadoLote` | `LOTE_GRANDE`; por item, em `recusados` |
| `POST /agenda/lotes/cancelar` | `agenda.gerir` ou `agenda.marcar` | `CancelarLote` → `ResultadoLote` | `LOTE_GRANDE`; por item, em `recusados` |
| `GET /agenda/pacientes/:pacienteId/agendamentos` | `agenda.ler` | → `AgendamentosDoPaciente` | |
| `GET /agenda/lista-espera` | `agenda.ler` | `{ situacao? }` → `ItemListaEspera[]` | |
| `POST /agenda/lista-espera` (201) | `agenda.marcar` | `NovoItemListaEspera` → `ItemListaEspera` | `PACIENTE_FALECIDO` |
| `POST /agenda/lista-espera/:id/desistir` | `agenda.marcar` | → `ItemListaEspera` | `SITUACAO_NAO_PERMITE` |
| `GET /agenda/absenteismo` | `agenda.ler` | `{ de, ate }` → `LinhaAbsenteismo[]` | |
| `GET /regulacao/solicitacoes/:id/agendas` | `regulacao.regular` ou `agenda.marcar` (com a sessão na executante) | → `AgendasDaSolicitacao` | os da regulação (403 fora da executante; 409 se a solicitação não está autorizada nem agendada) |
| `GET /regulacao/solicitacoes/:id/vagas` | `regulacao.regular` ou `agenda.marcar` (com a sessão na executante) | `{ agendaId, data? }` → `VagasDaSolicitacao` | `AGENDA_DE_OUTRA_UNIDADE` (422, o da regulação) |

### 8.3 Regras dos agendamentos

- **Marcar**: agenda da unidade da sessão, ativa e que oferece vagas; pessoa sem óbito (422 `PACIENTE_FALECIDO`) e não
  unificada (409 `PACIENTE_UNIFICADO`, com `details: { mergedIntoId }`, o cadastro que ficou, como a ficha da pessoa já
  responde); o cadastro inativo não impede (decisão da entrega 1: "o cadastro inativo não bloqueia nada até virem as
  regras do legado"), e a tela avisa; tipo ativo; solicitante ativa (padrão a unidade da sessão); data de hoje em diante
  e dentro do horizonte. Depois, a trava (seção 4, que relê o óbito e a unificação depois de travar a pessoa) e
  `conferirMarcacao`: as recusas de "o que os outros marcaram" (`VAGA_OCUPADA`, `COTA_ESGOTADA`,
  `COTA_SOLICITANTE_ESGOTADA`, `PACIENTE_JA_MARCADO_NO_DIA`) são 409 e a tela recarrega as vagas; as de regra
  (`FORA_DA_GRADE`, `VAGA_FECHADA`, `VAGA_PASSADA`, `TIPO_NAO_ACEITO`) são 422. Grava o início da vaga conferida (na
  ficha, a menor livre do turno, que pode não ser a pedida: a resposta diz qual), `date`, `seat`, `ticket`, o
  canal (padrão `RECEPCAO`), a solicitante, o autor e o evento `MARCADO`; agenda a confirmação pelo WhatsApp (como
  hoje) e, com `listaEsperaId`, passa o item da lista de espera da mesma pessoa a `AGENDADO`.
- **Ações** (`acoesDoAgendamento`, com a permissão da sessão aplicada): confirmar o agendado de hoje em diante;
  cancelar o agendado ou confirmado de hoje em diante (o do passado é falta), com motivo e canal; lançar a falta depois
  do horário (`faltaPodeSerLancada`: na ficha, e no encaixe num turno de fichas, só depois do fim do turno
  (`fimDoTurnoDeFichas`), porque a pessoa pega ficha enquanto o turno corre; sem o turno na grade, depois do dia);
  desfazer a falta até 7 dias depois do dia, sem atendimento e sem
  remarcação ativa (volta a confirmado ou agendado: no próprio dia, a chegada volta a valer; no dia que passou, o
  atendimento com data passada da entrega 3 se liga a ele); registrar a chegada só no dia, que abre o atendimento
  (repetir devolve o mesmo atendimento, `jaRegistrada`; a chegada simultânea esbarra no índice único de
  `encounters.appointment_id` e devolve o que ficou); remarcar o agendado ou confirmado de hoje em diante, ou o que
  faltou e ainda não tem remarcação ativa (o faltoso continua `FALTOU`; o outro passa a `REMARCADO`), com motivo e
  canal. **Remarcação ativa** é um agendamento ligado a este (`rescheduled_from_id`) numa situação que ocupa vaga: com
  ela, o faltoso não volta a valer nem se remarca de novo (seriam dois horários para a mesma consulta; a API responde
  409 `JA_REMARCADO`). O agendamento da regulação que a solicitação não acompanha mais (`foraDaSolicitacao`, seção 8.4)
  não se remarca nem tem a falta desfeita pela agenda. Cada ação trava o agendamento (`FOR NO KEY UPDATE`, seção 4),
  relê a situação e grava o evento.
- **Cancelar** libera a vaga e a oferece ao primeiro da lista de espera do CBO (como hoje: item `OFERTADO`, mensagem e
  `agenda.vaga_liberada` no tempo real), se o horário ainda não passou (o de hoje que já passou não se oferece: ninguém
  chega nele); o cancelamento em lote não oferece (o dia costuma estar fechado). O item oferecido diz qual é a vaga
  (`vagaOfertada`, entrega 7, PENDENCIAS-92): a agenda, o dia, o início, a ficha e se era encaixe, lidos do agendamento
  cancelado, sem a pessoa que cancelou. O encaixe cancelado também se oferece (como antes), e a tela diz que era
  encaixe.
- **Remarcar**: na mesma agenda (padrão) ou noutra da unidade; trava o agendamento e depois os dois dias em ordem;
  confere a vaga nova sem contar o agendamento que sai (`ignorar`); o anterior passa a `REMARCADO` (o que faltou fica
  `FALTOU`) **antes** de o novo ser gravado, na mesma transação, para o índice único deixar o novo no mesmo horário e
  posição; o novo herda a solicitante e o tipo (a menos que venham no corpo) e aponta para o anterior; a confirmação
  do WhatsApp é refeita.
- **Encaixe** (`agenda.encaixar`): na data (de hoje em diante, no horizonte) e na hora pedida, ou no início do primeiro
  turno que ainda não acabou; motivo obrigatório; quem faz é quem autoriza (`extra_authorized_by`); fora das posições e
  das cotas; limite `extras_per_day`.
- **Baixa de faltas**: lança a falta dos agendados e confirmados de um dia (até hoje) para os quais
  `faltaPodeSerLancada` vale (o horário passou; na ficha e no encaixe num turno de fichas, o fim do turno) e que não
  chegaram, numa agenda ou em todas da unidade; um evento `FALTA` por agendamento (`data.baixa`). O acolhimento da
  recepção ligado ao agendamento é a chegada dele (seção 10.4): esse não entra na baixa.
- **Lotes** (até 200 agendamentos): um por vez, cada um na sua transação, na ordem dos horários. Remanejar leva cada
  um à primeira vaga livre da agenda destino (a partir de `aPartirDe` ou de agora) com o mesmo tipo e solicitante,
  evento `REMANEJADO` no que sai; o agendamento que sai não conta (nem como a pessoa já marcada no dia, nem como vaga
  ocupada), e o remanejamento para a mesma agenda a partir do mesmo dia acha a vaga livre daquele dia. Cancelar grava
  `CANCELADO`. O que não dá certo vai para `recusados` com o código. A
  resposta traz os avisos: a pessoa, os telefones sem repetir e o texto pronto ("Sua consulta de 12/01 às 07:20 na
  Unidade X foi remarcada para 19/01 às 08:00. Motivo: ..."; o cancelamento, "... foi cancelada. Motivo: ...
  Procure a unidade para marcar de novo."), sem o profissional, a especialidade nem o tipo de vaga (o telefone de
  recado pode ser de outra pessoa, e o nome do profissional diz a especialidade), que a tela mostra para conferir e
  oferece para copiar ou abrir no WhatsApp.
- **Comprovante**: dados para a página de impressão (instituição, unidade com endereço e telefone, código, data e
  horário (`horarioParaPaciente`: na ficha, o começo do turno e a ficha), o modo da vaga, tipo, encaixe, profissional com o conselho, a pessoa com nome, CNS, nascimento e
  prontuário, sem CPF nem telefone, orientações da agenda, quem emitiu). Impressão no navegador (`PrintPortal`); com
  `?formato=pdf`, o mesmo conteúdo num PDF feito no servidor (`pdf-lib`), para baixar ou mandar; só do agendado ou
  confirmado; cada emissão vai para a trilha de auditoria (`agenda.comprovante`, com o formato).
- **Lista**: `data` ou `de`/`ate` (até 92 dias; padrão hoje), filtros e `porSituacao` (contagem sem o filtro de
  situação, para as abas); `texto` acha nome, CNS, CPF, código anterior da pessoa ou código do agendamento (a lista não
  devolve o CPF nem os telefones: `PacienteRef`).
- **Do paciente**: os próximos, os 20 mais recentes do passado e as faltas dos últimos 12 meses, na unidade da sessão.
- **Lista de espera** e **absenteísmo**: os de `/scheduling`, com os tipos de `agenda-api.ts` e a data local. O item
  que teve oferta traz `vagaOfertada` (`VagaOfertada`: `agenda`, `data`, `inicio`, `ficha`, `encaixe`), também depois
  de `AGENDADO`; null sem oferta ou quando o agendamento oferecido não existe mais (a coluna não tem chave estrangeira).
  O absenteísmo conta por `appointments.date`, com `de` e `ate` inclusivos (o de `/scheduling` usava instantes em UTC e
  o `ate` exclusivo): `total` sem os cancelados e os remarcados, `faltas` (`FALTOU`), `atendidos` (`ATENDIDO`, a
  chegada) e `semBaixa` (agendado ou confirmado de um dia que já passou: a falta que ninguém lançou, como no legado),
  para a taxa não parecer menor do que é.

### 8.4 Quem marca de fora (etapa AGENDAMENTOS)

Todo caminho que muda um agendamento passa pelo `AgendamentosService`, com o evento na mesma transação:

| Caminho | Canal | Autor | Solicitante |
|---|---|---|---|
| Regulação (agendar, remarcar, desmarcar, falta) | `REGULACAO` | o usuário da regulação | a unidade da solicitação |
| Assistente do WhatsApp e resposta ao lembrete | `WHATSAPP` | nenhum (o cidadão) | a unidade da agenda |
| Aplicativo do cidadão (confirmar e cancelar) | `APLICATIVO` | nenhum | (não muda) |
| Óbito registrado na ficha ou pela importação de pessoas | cancelamento `SISTEMA` | quem registrou | (não muda) |

- **Regulação**: marca na unidade executante como hoje (`exigirExecutante`: quem regula, ou `agenda.marcar` com a
  sessão na executante); a agenda de outra unidade responde 422 `AGENDA_DE_OUTRA_UNIDADE`; o tipo da marcação regulada
  é `PRIMEIRA_CONSULTA`. Para escolher o horário, as rotas da solicitação: `GET /regulacao/solicitacoes/:id/agendas`
  (as agendas ativas da executante que aceitam o tipo, cada uma com os próximos horários livres para a unidade
  solicitante e a pessoa da solicitação) e `GET /regulacao/solicitacoes/:id/vagas?agendaId=&data=` (um dia, sem os
  agendamentos das outras pessoas: quem regula de outra unidade vê as vagas, não quem está marcado). `GET
  /regulacao/prestadores/:id/agendas` continua como está (a tela da autorização e o teste `rnds-regulacao` usam). A rota
  de remarcar da regulação passa a pedir `motivo` (`{ startsAt, motivo }`). As cotas da regulação (`regulation_quotas`:
  prestador, competência, tipo e especialidade) continuam contadas pelas solicitações autorizadas, como hoje: a
  marcação na agenda não as consome de novo. As reservas da agenda por unidade solicitante são outra coisa (vagas do
  turno), e a marcação regulada passa por elas com a unidade da solicitação. Desmarcar vale de hoje em diante, como o
  cancelamento da agenda: o agendamento de um dia que já passou responde 409 `SITUACAO_NAO_PERMITE` ("lance a
  falta"), para o passado não mudar o AG04 nem sumir do AG07.
- **A solicitação acompanha o agendamento** (`reconciliar`, ao ler a solicitação): `ATENDIDO` → realizada;
  `CANCELADO` → volta a autorizada (agendamento cancelado); `REMARCADO` → segue o novo (o mais recente ligado a ele,
  até o fim da cadeia); `FALTOU` **com remarcação ativa** (a agenda remarcou o faltoso) → segue o novo, soma a falta
  (`no_show_count + 1`) e grava o evento `REMARCADA` ("faltou em ...; remarcado para ..."), e continua agendada;
  `FALTOU` sem remarcação → volta a autorizada com a falta somada, como hoje.
- **Agendamento da regulação que a solicitação não acompanha mais** (`foraDaSolicitacao` em `acoesDoAgendamento`:
  canal `REGULACAO`, ou a remarcação de um deles feita pela agenda, e nenhuma solicitação agendada aponta para ele nem
  para um anterior dele na cadeia das remarcações, porque a regulação lançou a falta ou desmarcou): a agenda não o
  remarca nem desfaz a falta dele (409 `SITUACAO_NAO_PERMITE`); quem agenda de novo é a regulação. Assim não ficam dois
  horários para a mesma solicitação.
- **Assistente do WhatsApp**: calcula o tipo antes de ofertar (retorno se a pessoa foi atendida na agenda nos últimos
  180 dias, como hoje) e oferta só vagas desse tipo (`vagasLivres` com `tipo` e `pacienteId`); a vaga tomada entre a
  oferta e o toque (409 da marcação) responde "esse horário acabou de ser ocupado" com ofertas novas. Continua
  ofertando só as UBS com agenda ativa (pergunta na seção 15).
- **Aplicativo do cidadão**: confirma com o canal `APLICATIVO` (o `APP` de antes fere o CHECK
  `appointments_canal_confirmacao`; a `0036` converteu os gravados) e cancela com `APLICATIVO` e o motivo do cidadão.
- **Óbito**: grava `CANCELADO` com o motivo "Óbito registrado no cadastro", canal `SISTEMA` e quem registrou, desde o
  dia do óbito (decisão da entrega 1; o AG04 dos dias que passaram muda: seção 5). Começa pelo `UPDATE` da pessoa (a
  trava da seção 4, como hoje), lê os agendamentos depois dele e cancela com a situação conferida no próprio `UPDATE`
  (`status IN ('AGENDADO', 'CONFIRMADO')`), para não regravar o cancelamento que alguém fez no meio. **Unificação de cadastros**: leva os
  agendamentos (como hoje) e os prontuários (`patient_records`); marcar no cadastro que saiu responde 409
  `PACIENTE_UNIFICADO`.

### 8.5 Códigos de erro

Além de 400 `VALIDACAO`, 403, 404 `NAO_ENCONTRADO` e 409 `OPERACAO_SIMULTANEA`, os 34 de `ERROS_AGENDA` (a mensagem é
a mesma na API e na tela):

| Código | Status | Mensagem |
|---|---|---|
| `AGENDA_ENCERRADA` | 422 | Agenda encerrada: não aceita marcação nem grade nova |
| `AGENDA_SEM_VAGAS` | 422 | A agenda não oferece vagas (sem grade em vigor ou profissional inativo) |
| `PROFISSIONAL_INVALIDO` | 422 | O profissional precisa estar ativo e lotado na unidade |
| `FORA_DO_HORIZONTE` | 422 | Data além do horizonte de marcação da agenda |
| `DIA_PASSADO` | 422 | Data no passado |
| `PACIENTE_FALECIDO` | 422 | Pessoa com óbito registrado |
| `PACIENTE_UNIFICADO` | 409 | Este cadastro foi unificado em outro; use o cadastro que ficou (`details.mergedIntoId`) |
| `SITUACAO_NAO_PERMITE` | 409 | A situação do agendamento não permite esta ação |
| `JA_REMARCADO` | 409 | Este agendamento já foi remarcado: use o agendamento novo |
| `PRAZO_DESFAZER_FALTA` | 422 | A falta só se desfaz até 7 dias depois e sem atendimento |
| `FALTA_ANTES_DO_HORARIO`, `CHEGADA_FORA_DO_DIA` | 422 | A falta só se lança depois do horário (na ficha, depois do fim do turno); a chegada só no dia |
| `TIPO_VAGA_INATIVO`, `TIPO_VAGA_DO_SISTEMA` | 422 | Tipo desativado; primeira consulta e retorno não se desativam |
| `TIPO_VAGA_EM_USO`, `TIPO_VAGA_DUPLICADO` | 409 | Tipo usado por grade em vigor ou futura; código repetido |
| `UNIDADE_EXTERNA` | 422 | Unidade externa: só solicitante (lotação e agenda recusadas) |
| `CNES_EM_USO`, `FERIADO_DUPLICADO`, `BLOQUEIO_DESFEITO` | 409 | CNES de outra unidade; feriado no mesmo dia e unidade; bloqueio já desfeito |
| `BLOQUEIO_PASSADO` | 422 | O que já passou do bloqueio não muda |
| `LOTE_GRANDE` | 422 | Até 200 agendamentos por lote |
| `VAGA_OCUPADA`, `COTA_ESGOTADA`, `COTA_SOLICITANTE_ESGOTADA`, `PACIENTE_JA_MARCADO_NO_DIA`, `LIMITE_DE_ENCAIXES` | 409 | Dependem do que os outros marcaram: outra vaga resolve |
| `FORA_DA_GRADE`, `VAGA_FECHADA`, `VAGA_PASSADA`, `TIPO_NAO_ACEITO`, `ENCAIXE_FORA_DO_TURNO`, `ENCAIXE_FECHADO`, `ENCAIXE_PASSADO` | 422 | As de regra (`RECUSAS_MARCACAO`, `RECUSAS_ENCAIXE`) |

### 8.6 Trilha de auditoria e dados pessoais

Cada mudança grava a entrada na trilha de auditoria (`audit.record`) na mesma transação, com `entityType` e
`entityId` e um `payload` só de ids, datas, horários, posições e códigos (nunca nome, CPF, CNS ou telefone):

| Etapa | Ações |
|---|---|
| AGENDAS | `agenda.criar`, `agenda.alterar`, `agenda.versao`, `agenda.encerrar`, `agenda.reabrir`, `agenda.copiar`, `agenda.tipo_vaga`, `agenda.unidade_externa`, `agenda.feriado` (com `acao`: criado, alterado, removido e o motivo), `agenda.bloqueio` (criado, alterado, desfeito) |
| AGENDAMENTOS | `agenda.marcar`, `agenda.encaixe`, `agenda.confirmar`, `agenda.cancelar`, `agenda.falta`, `agenda.falta_desfeita`, `agenda.chegada` (já existe), `agenda.remarcar`, `agenda.baixa_faltas`, `agenda.lote_remanejar`, `agenda.lote_cancelar` (com o `lote`), `agenda.lista_espera`, `agenda.comprovante` (a emissão, que leva dado pessoal para fora do sistema) |

Dados pessoais (LGPD, o mínimo para a finalidade): as listas (vagas do dia, agendamentos, afetados, lista de espera)
trazem a pessoa sem CPF nem telefones (`PacienteRef`); o detalhe do agendamento traz os telefones (`PacienteDetalhe`:
é onde se liga para a pessoa); o comprovante, nome, CNS, nascimento e prontuário; o aviso do lote, o nome e os
telefones, e o texto sem o profissional, a especialidade nem o tipo de vaga (o telefone de recado pode ser de outra
pessoa); a vaga oferecida da lista de espera leva só a agenda, o dia, a hora, a ficha e o encaixe, sem a pessoa que
cancelou; as rotas da regulação não mostram quem está marcado; o histórico (`appointment_events.data`) guarda ids,
datas e posições. O tempo real (`agenda.alterada`, `agenda.vaga_liberada`) leva só ids e datas.

## 9. Permissões

| Permissão | Papéis | O que libera |
|---|---|---|
| `agenda.ler` | Recepção, Médico, Multiprofissional, Serviço social, NIR, Gestor | Ver agendas, vagas, agendamentos, histórico, comprovante, feriados, bloqueios e afetados |
| `agenda.marcar` | Recepção, Serviço social | Marcar, confirmar, cancelar, falta, desfazer falta, chegada, remarcar, baixa de faltas, lista de espera, lotes |
| `agenda.gerir` | Gestor | Gerar agenda (grade, versões, encerrar, copiar, prévia), tipos de vaga, unidades solicitantes, feriados, bloqueios e ausências, lotes |
| `agenda.encaixar` (nova) | Recepção, Gestor | Encaixe |

Enfermagem não tem permissão da agenda (como hoje). O gestor não marca (não tem `agenda.marcar`), mas remaneja e
cancela em lote os afetados. Os dois pontos estão nas perguntas. As duas rotas da regulação
(`/regulacao/solicitacoes/:id/agendas` e `/vagas`) pedem `regulacao.regular` (NIR e Gestor) ou `agenda.marcar` com a
sessão na unidade executante (a regra de `exigirExecutante`). Sem `agenda.marcar`, as ações do agendamento vêm todas
falsas (`acoes`) e a tela não mostra os botões. O feriado de todas as unidades é a única mudança da agenda que vale
fora da unidade da sessão (seção 8.1).

## 10. Telas

O módulo `agenda` do menu passa a ter três itens: **Agendamentos** (`/agenda`, `CalendarDays`, `agenda.ler`), **Gerar
agenda** (`/agenda/gerar`, `CalendarCog`, `agenda.gerir`) e **Manutenção da agenda** (`/agenda/manutencao`,
`CalendarX`, `agenda.ler`). Os três caem no módulo `agenda` (`moduloDoMenu` casa o prefixo `/agenda`). A busca global
(Ctrl+K) ganha os sinônimos ("grade", "vagas", "cotas", "feriado", "bloqueio", "férias", "encaixe", "remanejar") e o
Início, as descrições.

**Estados comuns**: carregando (esqueleto); vazio (sem agenda na unidade: link para Gerar agenda com `agenda.gerir`);
erro com "Tentar de novo"; dia fechado (aviso com o motivo, "Feriado: Natal"); fora do horizonte ("Marcação até
dd/mm"); agenda encerrada ou sem grade (só leitura, com o selo e o motivo); sem a permissão de escrever (os botões não
aparecem); 409 de vaga (aviso de erro com a mensagem, que fica até a pessoa fechar, e as vagas recarregadas); erro de
campo (400 com `details`, no próprio campo). O tempo real (`agenda.alterada`, `agenda.vaga_liberada`) recarrega o dia
aberto.

**Atalhos** (fora dos campos de texto e com nenhum diálogo aberto, pelo `code` da tecla, que funciona com o Option do
Mac): Alt+Shift+N novo agendamento (ou nova agenda em Gerar agenda), Alt+Shift+← e Alt+Shift+→ dia (ou semana)
anterior e seguinte, Alt+Shift+H hoje, Alt+Shift+E encaixe; Ctrl+Enter salva o formulário aberto e Esc fecha (dentro
do diálogo). Ctrl+K continua sendo a busca global. Alt+seta é voltar e avançar no navegador, e Alt+letra abre os menus
do navegador no Windows (Alt+E, Alt+H): por isso o Shift; o sistema não usa `accesskey` (que no Firefox é Alt+Shift).
Nenhum atalho de uma tecla só (WCAG 2.1.4: o leitor de tela e quem digita por voz disparariam sem querer). O botão
mostra o atalho no título e em `aria-keyshortcuts`.

**Celular**: uma coluna; os filtros num painel recolhível; a grade de vagas vira cartões por horário; as ações do
agendamento num menu do cartão; a semana vira uma fila de dias rolável; os diálogos ocupam a tela.

**Acessibilidade** (com os componentes de `components/ui`): todo campo no `Field` (rótulo, `RequiredLegend`, erro
ligado por `aria-describedby` e `aria-invalid`); o foco visível do sistema; o `Dialog` prende o foco e o devolve a quem
abriu; a situação, o tipo e o fechamento aparecem como texto no `Badge` (nunca só pela cor), com contraste de pelo
menos 4,5:1; a vaga é um botão com o nome acessível, e a grade se percorre com Tab; o aviso de 409 e o "salvo" saem
no aviso de `components/ui/toast.tsx` (entrega 7, critério 2): o erro fica até a pessoa fechar (o × ou o Esc) e o leitor
de tela o anuncia uma vez, com prioridade (região `assertive`, "Erro: …"); no Marcar e no Remarcar, o 409 sai também no
formulário (em geral no campo do horário, que recebe o foco) e pode ser lido duas vezes (defeito conhecido, a conferir
com o leitor de tela; [`PENDENCIAS.md`](PENDENCIAS.md), entrega 7); o "salvo" fica 5 s, com pausa sob o ponteiro
e o foco, e é anunciado sem interromper (região `polite`). Com o diálogo aberto (o Marcar, o Remarcar), o clique no
× de um aviso não fecha o diálogo, também com dois ou mais avisos à vista (o cartão que o × tira continua contando como
aviso, `[data-aviso]`), e o primeiro Esc fecha o aviso que apareceu com ele aberto; o segundo, o diálogo; o aviso de
antes de abrir fica até a pessoa fechar. Se a pilha já estava na tela quando o diálogo abriu, ela fica com `aria-hidden`
enquanto ele está aberto e ela tem algum aviso (o Radix marca uma vez só, ao abrir; quando o último aviso sai, o
seguinte vem numa pilha nova, que o Radix não marca): o anúncio sai, mas os cartões dela, também os que chegam com o
diálogo aberto, e o × de cada um ficam fora da navegação do leitor de tela (outro defeito conhecido, no mesmo item do
PENDENCIAS). Quando o último aviso sai, o foco volta a quem o tinha antes; o botão que fica
desabilitado enquanto envia (na Validação, o Validar e assinar e o Devolver do diálogo) volta a recebê-lo, se estiver
habilitado de novo, em vez do conteúdo. No Gerar atendimentos, o Registrar chegada do lote e o Chegada da linha ficam
ocupados sem desabilitar enquanto a API responde (`BotaoOcupavel`, em `components/ui/button.tsx`), e o foco fica no
botão durante o pedido e depois da recusa. Os avisos sobem acima da barra fixa do rodapé da tela, e do rodapé do diálogo
e da gaveta, quando passariam por cima dos botões deles. `useFolgaDoRodape` publica em `--folga-do-rodape` a distância
do topo da barra até o fim da janela (no diálogo e na gaveta, `useFolgaDoRodape({ camada: true })`, sem mexer na rolagem
da página). Ela é medida de novo quando a página, a barra, a janela ou a pilha mudam, e também na rolagem, na barra da
tela. Quando a pilha cabe embaixo dos botões da barra (no máximo sobre o espaçamento de baixo dela) ou fica à direita
dela, não sobe: o Marcar não fica coberto em 1280×720, 1366×768 e 1366×860, e na janela alta ou larga a pilha fica onde
está. Com a lista curta, a barra do Gerar atendimentos fica no meio da janela, e nem o Registrar chegada nem o Chegada
das últimas linhas ficam cobertos. Com a pilha erguida por uma barra da tela, a folga da rolagem da página leva a altura
da pilha e mais 24 px, e o fim de `#conteudo` ganha a altura da pilha (`--avisos-sobre-a-pagina`,
`shell/app-shell.tsx`); o fim do corpo da gaveta e do diálogo em tela cheia no celular ganha o espaço dela
(`--avisos-sobre-a-camada`). Assim, o campo que recebe o foco pelo Tab rola para cima da pilha. A suíte no navegador
confere três erros à vista no Gerar atendimentos, na Validação, no editor da grade, no construtor e na gaveta do
encaminhamento, em 1366×860 e 768×1024, e o Tab com três erros na lista curta e na lista longa do Gerar atendimentos e
no editor da grade. Na saída e na sessão recusada (401), os avisos saem e o que uma tela dessa sessão ainda pedir (a
resposta de um pedido em voo, o erro do próprio 401) não entra: a tela de entrada fica sem aviso. A tabela de turnos tem
o cabeçalho de cada coluna e o rótulo de cada campo da linha ("Início do turno 2").

### 10.1 Gerar agenda (`/agenda/gerar`, etapa AGENDAS)

- **Lista das agendas** da unidade: filtros (situação, profissional, especialidade, texto) e colunas código, nome,
  profissional (selo "inativo"), especialidade, vigência em vigor (e a próxima), os modos ("Hora marcada", "Fichas" ou
  os dois), vagas por semana e situação.
  Ações: nova agenda, nova versão da grade, copiar, encerrar ou reabrir, ver versões.
- **Editor da grade** (agenda nova, versão nova, cópia): profissional e CBO (das lotações dele na unidade), nome,
  horizonte, encaixes por dia, orientações; vigência de e até; tabela de turnos (dia, início, fim, o modo do turno,
  hora marcada ou fichas, e conforme ele a duração e as vagas por horário ou o número de fichas, tipos com a cota,
  reservas por solicitante, e a coluna calculada de vagas), com "Adicionar turno" e "Repetir nos dias" (copia o turno
  para outros dias da semana); motivo na versão nova. O plantão que passa da meia-noite são dois turnos (até `24:00` e
  desde `00:00`), e a tela explica isso no erro do fim antes do início. A validação é
  `validarGrade` enquanto se digita: erro no campo e avisos abaixo da tabela; gravar fica desabilitado com erro.
- **Prévia** (antes de gravar): período (padrão 4 semanas, até 92 dias), calendário com as oferecidas por dia, os dias
  fechados com o motivo, os pontos facultativos que não fecham (com o atalho para cadastrar), os totais e, na versão
  nova, os agendados que ficam fora.
- **Depois de gravar** a versão nova: as versões encerradas, descartadas e a continuação, e os afetados, com o link
  para a Manutenção.
- **Versões**: linha do tempo com número, vigência, os modos, motivo, quem e quando, os turnos e as descartadas.
- Abas **Tipos de vaga** (catálogo; os do sistema travados) e **Unidades solicitantes** (as da rede, só leitura, e as
  externas, com o selo "CNES provisório").

Arquivos: `app/(app)/agenda/gerar/page.tsx`, `components/agenda/agendas-lista.tsx`, `grade-editor.tsx`, `previa.tsx`,
`versoes.tsx`, `tipos-vaga.tsx`, `unidades-solicitantes.tsx` e `agenda-regras.ts` (formulário ↔ `EntradaGrade`, caminho
do erro ↔ campo, rótulos).

### 10.2 Manutenção da agenda (`/agenda/manutencao`, etapas AGENDAS e AGENDAMENTOS)

Leitura com `agenda.ler`; mudanças com `agenda.gerir`. Três abas:

- **Bloqueios e ausências**: filtros (período, agenda, profissional, escopo, incluir desfeitos); colunas escopo, alvo,
  tipo, período (dia inteiro ou horas), motivo, situação e quem criou; novo (escopo, alvo, tipo da ausência, dia
  inteiro, de e até, horas, motivo), alterar, desfazer (motivo) e histórico. Depois de gravar, os afetados.
- **Feriados**: o ano; os nacionais (só leitura), as sugestões (pontos facultativos nacionais, com "Cadastrar" e a
  escolha de fechar ou não) e os cadastrados (novo, alterar, remover com motivo). Cada mudança mostra os afetados.
- **Agendados afetados**: a lista por data e agenda, com o motivo. Na etapa AGENDAS, só a lista, com o link para o dia
  do agendamento; na etapa AGENDAMENTOS, a seleção e as ações do lote (remanejar para uma agenda a partir de uma data,
  cancelar), com motivo e canal, e o resultado com os avisos (telefones, texto para copiar, link do WhatsApp).

Arquivos: `app/(app)/agenda/manutencao/page.tsx`, `components/agenda/bloqueios.tsx`, `feriados.tsx` e `afetados.tsx`
(etapa AGENDAS); `components/agenda/lote-afetados.tsx`, ligado em `afetados.tsx` (etapa AGENDAMENTOS).

### 10.3 Agendamentos (`/agenda`, etapa AGENDAMENTOS)

- **Cabeçalho**: agenda (ou "todas da especialidade"), data com anterior, seguinte e hoje, e a visão (dia, semana,
  lista). Endereço com `?agenda=&data=&paciente=` (o link da ficha da pessoa abre a marcação com ela).
- **Dia**: o resumo (oferecidas, ocupadas, restantes, encaixes; por turno, os tipos com cota, usadas e restantes, e as
  reservas por solicitante); a grade de vagas, uma linha por horário ou ficha, com as posições ocupadas (pessoa, tipo,
  situação, solicitante quando não é a própria unidade) e as livres ("Marcar"); os encaixes do turno; os que ficaram
  fora da grade. Cada vaga é um botão com o nome acessível ("07:20, 1 de 2 vagas livres").
- **Semana**: sete colunas com as livres e oferecidas de cada dia e os feriados; o dia abre a visão do dia.
- **Lista**: filtros (período, agenda, profissional, especialidade, solicitante, canal, encaixe, texto), abas por
  situação com a contagem, paginação; colunas código, data e horário, pessoa, agenda, tipo, solicitante, situação e
  canal.
- **Marcar**: pessoa (busca de pessoa; a falecida recusada com o motivo; a unificada recusada com o link para o
  cadastro que ficou; a inativa só com aviso; os próximos agendamentos e as faltas dos últimos 12 meses), tipo,
  solicitante (padrão a unidade), canal (recepção, telefone, WhatsApp), a vaga escolhida na grade ou pelo "Próximo
  horário livre" (`vagas-picker`), observação; depois, o comprovante. Vindo da ficha ou da recepção
  (`?paciente=`), a pessoa já vem escolhida e o foco cai no tipo: marcar o próximo horário livre leva dois cliques.
- **Ações** no menu de cada agendamento: confirmar (canal), cancelar (motivo e canal), lançar falta, desfazer falta
  (motivo), registrar chegada (com o link para o atendimento), remarcar (vaga, motivo e canal), comprovante e
  histórico (quem, papel, unidade, canal, motivo, de e para).
- **Encaixe** (`agenda.encaixar`): pessoa, data, hora, tipo, solicitante, canal e motivo, com o uso do limite ("2 de 3
  encaixes hoje"). **Baixa de faltas** do dia, com a confirmação de quantos. **Lista de espera** e **absenteísmo**.
  O item com a vaga oferecida diz qual, para a recepção falar na ligação ("Vaga oferecida: Quarta-feira, 09/12/2026,
  07:20 · 12 · Clínica médica - Ana Exemplo"); na ordem de chegada, só o turno ("turno das 13:00 (ordem de chegada)"),
  porque a marcação dá a menor ficha livre do turno, não a do cancelado; no encaixe, "07:20 (encaixe)". O Agendar abre
  a marcação sem a vaga, como antes (`descricaoDaVagaOfertada`, em `agendamentos-regras.ts`).

Arquivos: `app/(app)/agenda/page.tsx` (reescrita), `components/agenda/vagas-dia.tsx`, `semana.tsx`,
`agendamentos-lista.tsx`, `marcar-dialog.tsx`, `vagas-picker.tsx`, `acoes-agendamento.tsx`, `encaixe-dialog.tsx`,
`historico.tsx`, `comprovante.tsx` e `lista-espera.tsx`.

### 10.4 Recepção, ficha da pessoa e regulação (etapa AGENDAMENTOS)

- Recepção: a aba **Agendados hoje** (`GET /agenda/agendamentos?data=<hoje>&situacao=AGENDADO,CONFIRMADO,ATENDIDO,
  FALTOU&porPagina=200`) com registrar chegada e as ações; "Agendar" leva a `/agenda?paciente=<id>`
  (`app/(app)/recepcao/page.tsx`). Os números do alto vêm de `porSituacao` (o dia todo); com mais agendados que a
  página, um aviso diz que a lista mostra os 200 primeiros pelo horário, e a busca vai à API (`texto`), que procura em
  todos. Depois da chegada pelo cartão (o botão some com a situação), o foco vai para o título da lista.
- **Acolhimento** (`POST /reception/check-in`, a aba de acolher da recepção): de quem tem agendamento hoje na unidade
  (agendado ou confirmado), o acolhimento **é a chegada** desse agendamento (`AgendamentosService.chegada`: a situação
  `ATENDIDO`, o evento `CHEGADA` e o atendimento com o vínculo, do tipo escolhido no acolhimento, com a senha). O
  agendamento único do dia que combina com o tipo (odontológico com a agenda de saúde bucal, CBO 2232 ou 3224; o
  ambulatorial com as outras) liga sozinho; com mais de um, com o tipo que não combina ou na urgência, a API responde
  409 `AGENDADOS_HOJE` com `details.agendamentos` (`id`, `horario`, `agenda`) e a tela pergunta: "Chegada: 08:30 ·
  <agenda>" (manda `agendamentoId`) ou "Acolher sem o agendamento" (`semAgendamento`). Assim a baixa de faltas não
  lança a falta de quem foi atendido.
- Ficha da pessoa: cartão **Agendamentos** (próximos, anteriores e faltas) e o botão "Agendar"
  (`app/(app)/paciente/page.tsx`).
- Regulação: o diálogo usa o `vagas-picker` com as rotas da solicitação (`/regulacao/solicitacoes/:id/agendas` e
  `/vagas`, sem quem está marcado) e pede o motivo da remarcação (`components/regulation/detail-dialog.tsx`).

## 11. Divisão em etapas

Duas etapas em sequência. Em cada uma, a API e as telas andam em paralelo a partir deste contrato (os tipos de
`agenda-api.ts`); os arquivos de cada lado são de um dono só: o lado da API mexe só em `apps/api` (e, na etapa
AGENDAS, no agendamento da tarefa `agenda` no Cloudflare: `apps/cloudflare/src/routing.ts`, o teste dele e
`wrangler.jsonc`), o das telas só em `apps/web` e no teste de fumaça (`e2e/smoke.e2e.mjs`).

**Arquivos do contrato**: `packages/shared/src/agenda-api.ts`, `packages/shared/src/roles.ts`, `schema.prisma`, a
`0036`, `packages/database/src/migrate.ts` e `provision.ts` (o fuso da migração), `packages/messaging/src/templates.ts`
(o `horario` da confirmação; os três feitos na revisão do desenho), a
carga de demonstração e este documento ficam congelados durante as duas etapas: nenhum dos lados os muda, e o que
precisar mudar vai como pendência no resultado da etapa. `packages/shared/src/agenda.ts` e o teste dele são do lado
da API de cada etapa, só para corrigir uma regra sem mudar as assinaturas exportadas (as telas só importam).
Os outros documentos também têm um dono só: em cada etapa, só o lado da API acrescenta linhas em
`docs/BACKLOG-FASE-2.md` (seção "Agenda"), e o das telas manda as ideias fora do escopo como pendência no resultado;
`docs/FASE-1.md` (a situação da entrega) fica com quem junta e verifica as etapas.

**Regra das unidades em operação**: toda consulta de unidades "em operação" filtra `external = false`.

### 11.1 Etapa AGENDAS (primeira)

API, arquivos novos em `apps/api/src/modules/agenda/`:

| Arquivo | Conteúdo |
|---|---|
| `agenda.module.ts` | O módulo (a etapa AGENDAMENTOS acrescenta os dela); exporta `VagasService` |
| `agenda.schemas.ts` | Esquemas zod das rotas da etapa (`zv`) |
| `agendas.controller.ts`, `agendas.service.ts` | Agendas, versões, encerrar, reabrir, copiar, prévia, tipos de vaga, unidades solicitantes |
| `vagas.service.ts` | `travarPessoa` (`FOR SHARE`, relê o óbito e a unificação), `garantirDia`, `recalcularDias`, `travarDia` e `travarDias` (em ordem), `diaGerado` (versões e fechamentos → `gerarDia`), `agendamentosDoDia`, `afetados`, `vagasLivres` |
| `vagas.controller.ts` | `GET` vagas, dias, vagas-livres e afetados |
| `manutencao.controller.ts`, `manutencao.service.ts` | Feriados, bloqueios e histórico |
| `agenda.jobs.ts` | Tarefa `agenda` de hora em hora (garante e recalcula as linhas de hoje até o horizonte, uma transação por agenda) |
| `apresentacao.ts` | `ResumoAgenda`, `DetalheAgenda`, `VersaoDetalhe`, `VagaDto`, `ItemAgendamento`, `PacienteRef`, `FeriadoDto`, `BloqueioDto` |

API, arquivos alterados: `app.module.ts` (o módulo); a tarefa `agenda` em todo lugar onde as tarefas rodam:
`integrations/jobs.service.ts` (`JobName` `agenda`; no BullMQ, `pattern: '0 * * * *'`; no temporizador local, de hora
em hora), `integrations/integrations.controller.ts` (o `tick` aceita `agenda`), e, fora de `apps/api`, também deste
lado, `apps/cloudflare/src/routing.ts` (`CRON_JOBS['0 * * * *'] = 'agenda'`), `wrangler.jsonc` (o cron `0 * * * *`
em `triggers.crons`) e `apps/cloudflare/test/routing.test.ts` (sem isso, a tarefa não roda na publicação, onde o
contêiner tem `RUN_JOBS=false`);
sem as unidades externas: `auth/directory.controller.ts`, `programs/programs.service.ts`,
`vigilancia/negativa.service.ts` (a lista, a contagem e os CNES que dizem que o registro é do município),
`citizen/citizen.service.ts` (`unidades` do aplicativo), `assistant/assistant.service.ts` (as unidades que o
assistente informa), `ombudsman/ombudsman.controller.ts`, `esus/esus.service.ts`,
`bed-regulation/bed-regulation.service.ts` (hospitais e UPA), `territorio/geocodificacao.service.ts` e
`territorio/importacao.service.ts` (os municípios do território) e `admin/cnes.service.ts` (a importação do CNES não
mexe na unidade externa, que aparece como "unidade externa" no resultado, e a conciliação dos profissionais não a
lista); `admin/admin.service.ts` (a lista de unidades sem as externas; criar e alterar unidade recusam o CNES
provisório; a lotação em unidade externa responde 422 `UNIDADE_EXTERNA`); `scheduling/scheduling.controller.ts` e
`scheduling.service.ts` (saem `POST /scheduling/schedules` e `POST /scheduling/schedules/:id/blocks`; `GET
/scheduling/schedules`, `GET /scheduling/schedules/:id/slots` e a marcação antiga (`book`, `reschedule`,
`nextFreeSlots`) passam a usar o `VagasService`, com a trava, `conferirMarcacao`, as colunas obrigatórias novas e o
evento `MARCADO`, com as mesmas respostas, até a etapa AGENDAMENTOS tirar o módulo; `book` recebe o canal e a
solicitante de quem chama: a regulação `REGULACAO` e a unidade da solicitação, o assistente `WHATSAPP` e o aplicativo
`APLICATIVO`, os dois sem autor, a recepção `RECEPCAO` e a unidade da sessão); `regulation/regulation.service.ts`
(`agendasDaUnidade`: a duração vem dos turnos da versão em vigor e os próximos horários são do tipo
`PRIMEIRA_CONSULTA`; a marcação passa o canal), `assistant/` (passa o canal e o tipo calculado antes da oferta; a
ficha entra uma vez por turno, e os botões e as respostas usam `horarioParaPaciente`),
`integrations/messaging.service.ts` (a confirmação do WhatsApp passa `horario: horarioParaPaciente(...)`) e
`citizen/` (a confirmação passa `APLICATIVO` no lugar de `APP`, que fere o CHECK `appointments_canal_confirmacao`; os
agendamentos do aplicativo trazem também `ficha` e `horario`): a agenda de fichas já se gera nesta etapa, e a pessoa
não pode ler 07:04 como a hora de chegar. As
outras ações antigas (confirmar, cancelar, falta, chegada) continuam como estão, sem o evento: a publicação é depois da
etapa AGENDAMENTOS.

**As respostas antigas de `/scheduling` no meio do caminho** (até a etapa AGENDAMENTOS tirar o módulo): `GET
/scheduling/schedules` monta `slotMinutes` com a duração do primeiro turno de hora marcada da versão em vigor (nulo só
com fichas) e `rules` com os turnos dela (`firstVisitQuota` e `returnQuota` = as cotas de `PRIMEIRA_CONSULTA` e
`RETORNO`, a cota nula vira as vagas do turno); `GET /scheduling/schedules/:id/slots` devolve um horário por vaga do
dia (`gerarDia`), `LIVRE` se há posição livre, e a ficha como o horário dela; `nextFreeSlots` recebe o tipo (padrão
`PRIMEIRA_CONSULTA`) e usa `primeiraVagaLivre`; `book` e `reschedule` passam pela trava e por `conferirMarcacao`, e
`reschedule` grava o anterior como `REMARCADO` antes do novo. As rotas antigas continuam sem conferir a unidade da
sessão (como hoje), o que só se corrige com a troca na etapa AGENDAMENTOS, antes da publicação.

Testes da API: novo `apps/api/test/agenda-agendas.test.ts` (os controladores conferem com `ROTAS_AGENDA` da etapa;
agenda nova com a versão 1; versão nova com afetados, descartadas e continuação; encerrar hoje e no futuro, reabrir;
copiar; prévia com erros por campo; feriado nacional fecha, ponto facultativo sugerido não fecha, o cadastrado fecha
e recalcula só de hoje em diante; bloqueio e ausência com histórico, alteração e desfazer; o bloqueio de parte de um
turno de fichas fecha as últimas fichas; o AG04 de ontem não muda com
feriado, bloqueio ou versão nova; 404 noutra unidade; unidade externa com CNES provisório, sem lotação e fora do
diretório, do aplicativo, do assistente e da negativa; a tarefa garante as linhas do horizonte e
recalcula as que a `0036` criou de hoje em diante, também chamada por `POST /api/jobs/tick?tasks=agenda`; as respostas
antigas de `/scheduling` com uma agenda mista; a marcação numa agenda de fichas agenda a confirmação do WhatsApp com
"07:00, ficha N", o aplicativo traz `horario` e o assistente oferta o turno uma vez) e, no projeto `packages`,
`apps/cloudflare/test/routing.test.ts` (o cron da tarefa `agenda`).
Alterados: `indicators.test.ts` e `scheduling.test.ts` (criam a agenda e o bloqueio por `/api/agenda`). Passam sem
mudança (o serviço muda, o teste não): `citizen-app` (confirma pelo aplicativo), `pessoas-cadastro`, `assistant`,
`regulation-providers`, `rnds-regulacao` (agenda pela regulação por `/regulacao/prestadores/:id/agendas`),
`migracao-pessoas`, `management` e `migracao-0036`.

Web: novos `app/(app)/agenda/gerar/page.tsx`, `app/(app)/agenda/manutencao/page.tsx`, `components/agenda/`
(`agendas-lista`, `grade-editor`, `previa`, `versoes`, `tipos-vaga`, `unidades-solicitantes`, `feriados`, `bloqueios`,
`afetados` e `agenda-regras.ts`) e `apps/web/test/agenda-gerar.test.ts`; alterados `lib/nav.ts` (os três itens),
`components/shell/busca-global.tsx` (sinônimos), `app/(app)/inicio/page.tsx` (descrições), `app/(app)/agenda/page.tsx`
(saem "Nova agenda" e "Bloquear", que usavam as rotas que saem; ficam os botões para Gerar agenda e Manutenção),
`apps/web/test/nav-modulos.test.ts` e `e2e/smoke.e2e.mjs` (a jornada do Gestor abre também `/agenda/gerar` e
`/agenda/manutencao`; a da Recepção já abre `/agenda`), `app/cidadao/agenda/page.tsx` e
`components/citizen/types.ts` (o agendamento de ficha mostra `horario`, "07:00, ficha 5", e não a hora de
`quando`); apagado `components/scheduling/schedule-form.tsx`.

Fim da etapa: API, pacotes e web compilam; os testes acima passam; a agenda nova se gera, mantém e marca pela tela
antiga de agendamentos.

### 11.2 Etapa AGENDAMENTOS (segunda)

API, arquivos novos em `apps/api/src/modules/agenda/`:

| Arquivo | Conteúdo |
|---|---|
| `agendamentos.schemas.ts` | Esquemas zod das rotas da etapa |
| `agendamentos.controller.ts`, `agendamentos.service.ts` | Lista, marcar (com a trava), confirmar, cancelar, falta, desfazer falta, chegada, remarcar, encaixe, baixa de faltas, comprovante, histórico, do paciente, absenteísmo; a resposta ao lembrete do WhatsApp |
| `eventos.ts` | `registrarEvento` (papel e unidade da sessão, canal, motivo) |
| `lotes.service.ts` | Remanejar e cancelar em lote, com os avisos |
| `lista-espera.service.ts` | A lista de espera, com a oferta da vaga liberada |
| `apresentacao-agendamentos.ts` | `DetalheAgendamento`, `EventoDoAgendamento`, `ComprovanteAgendamento`, `Aviso` |

API, arquivos alterados: `agenda.module.ts` (os da etapa; exporta `AgendamentosService`), `app.module.ts` (sai o
`SchedulingModule`), `regulation/regulation.controller.ts` e `regulation.service.ts` (os agendamentos pelo
`AgendamentosService`, canal `REGULACAO`; `remarcar` com `motivo`; as rotas `/regulacao/solicitacoes/:id/agendas` e
`/vagas`; `reconciliar` com a remarcação depois da falta; `foraDaSolicitacao` nas ações), `assistant/` (`WHATSAPP`,
sem autor), `citizen/` (`APLICATIVO`), `patients/patients.service.ts` (óbito com o evento; a unificação leva os
prontuários; `PACIENTE_UNIFICADO`), `migracao/pessoas-banco.ts` (efeitos do óbito com o evento); apagado
`modules/scheduling/`. Na correção (09/12/2026), também `reception/` (o acolhimento é a chegada do agendamento de
hoje, seção 10.4; o `ReceptionModule` importa o `AgendaModule`).

Testes da API: novo `apps/api/test/agenda-agendamentos.test.ts` (os controladores conferem com `ROTAS_AGENDA` da
etapa; pedidos simultâneos à mesma vaga e ao mesmo tipo pela API; duas marcações simultâneas no mesmo turno de fichas
levam fichas seguidas; marcar enquanto outra sessão registra o óbito da pessoa ou a unifica (ou a marcação é recusada,
ou o óbito a cancela e a unificação a leva); motivo e canal obrigatórios; histórico com papel e
unidade; remarcar, inclusive depois da falta, e a segunda remarcação recusada (`JA_REMARCADO`); remarcar e cancelar
o mesmo agendamento ao mesmo tempo; cancelar em lote enquanto outra pessoa marca no mesmo dia; desfazer falta no
prazo; a falta da ficha só depois do turno; chegada repetida com um atendimento só; encaixe com limite e permissão;
baixa de faltas; lotes com avisos; comprovante sem CPF e com a auditoria; a lista sem CPF; 404 noutra unidade;
`PACIENTE_UNIFICADO`; o cadastro inativo marca; a regulação marca na executante, vê as vagas sem os marcados e
acompanha a remarcação depois da falta; o agendamento fora da solicitação não se remarca pela agenda). Alterados:
`assistant`, `citizen-app`, `indicators`, `migracao-pessoas`, `pessoas-cadastro`, `regulation-providers` e
`management` (o absenteísmo continua "Clínica médica - Dra. Carla" com 1 falta); passam sem mudança `rnds-regulacao` e
`migracao-0036`; `scheduling` sai (coberto pelos novos).

Web: reescrita de `app/(app)/agenda/page.tsx`; novos `components/agenda/` (`vagas-dia`, `semana`,
`agendamentos-lista`, `marcar-dialog`, `vagas-picker`, `acoes-agendamento`, `encaixe-dialog`, `historico`,
`comprovante`, `lista-espera`, `lote-afetados`) e `apps/web/test/agenda-agendamentos.test.ts`; alterados
`components/agenda/afetados.tsx` (as ações do lote), `app/(app)/recepcao/page.tsx`, `app/(app)/paciente/page.tsx` e
`components/regulation/detail-dialog.tsx`; apagado `components/scheduling/`.

Fim da etapa: nenhuma rota `/scheduling` nem componente `scheduling` restante; as suítes da API e da web passam.

### 11.3 Importação (depois das duas)

`packages/shared/src/migracao.ts` (as colunas dos modelos e `disponivel: true`) e `apps/api/src/modules/migracao/`
(`agendas.ts`, `agendamentos.ts` e o registro em `entidades.ts`), com o desenho da seção 12. Usa o `VagasService` e o
`AgendamentosService` para os agendamentos futuros.

## 12. Importação do legado

O motor é o da entrega 1 ([`MIGRACAO.md`](MIGRACAO.md)): modelo, prévia sem gravar, aplicação em lotes idempotente e
retomável, vínculo origem → destino (`legacy_links`) e conferência de totais. A ordem é PESSOAS, AGENDAS, as cotas do
dia (se houver) e AGENDAMENTOS (cada uma exige a anterior aplicada).

**De-para que as duas entidades usam**:

| Do legado | No OmniSaúde | Sem correspondência |
|---|---|---|
| Unidade realizadora (código ou CNES) | `units.legacy_code` (com a origem) ou `units.cnes`; o código é gravado na unidade na primeira importação | Recusa a linha (`UNIDADE_NAO_ENCONTRADA`): a unidade própria se cadastra na Administração |
| Unidade solicitante | O mesmo, entre todas as unidades | Cria a unidade externa (CNES válido ou provisório), com o código do legado e o vínculo `UNIDADE` em `legacy_links` (origem `CRIADO`) |
| Profissional (CPF; código opcional) | `users.cpf`; o código do legado vira o vínculo `PROFISSIONAL` em `legacy_links` (origem `EXISTENTE`) | Recusa (`PROFISSIONAL_NAO_ENCONTRADO`): o profissional se cadastra na Administração (inativo, se já saiu) e a importação se repete |
| Pessoa (código do legado) | O vínculo `PESSOAS` da entrega 1 | Recusa (`PESSOA_NAO_IMPORTADA`) |
| Tipo de vaga e situação | Tabelas de de-para na prévia (padrão: primeira consulta e retorno; agendado, confirmado, atendido, faltou, cancelado, remarcado) | Recusa até o de-para ser escolhido |
| Usuário que marcou (CPF e nome) | `created_by` quando o CPF é de um usuário; o nome e o CPF ficam em `legacy_data.usuario` | Fica sem autor (canal `IMPORTACAO`) |

**AGENDAS** (uma linha por turno de uma versão): código da agenda (a chave), unidade, CPF do profissional, CBO, nome,
vigência de e até, dia da semana, início, fim, o modo do turno (duração ou fichas), vagas por horário, cotas por tipo,
situação e, se houver, reservas por solicitante. As linhas com o mesmo código formam a agenda; com o mesmo começo de vigência, a
versão (numerada pela data). `validarGrade` com o passado permitido; versões sobrepostas recusam a agenda. O código do
legado vai para `schedules.legacy_code` e para `code` quando é número e está livre. Reimportar a mesma agenda não muda
nada (`content_hash`); a versão do passado que mudou no legado vira aviso (não se aplica); a futura vira versão nova,
com os afetados. A agenda inativa no legado entra encerrada.

**AGENDAMENTOS** (um por linha): código (a chave), código da agenda, código da pessoa, data, hora de início e de fim,
ficha, tipo, situação, unidade solicitante, data de digitação, CPF e nome de quem marcou, encaixe, cancelamento (data e
motivo), código do agendamento de origem da remarcação, prontuário e observação.

- **Passado** (antes de hoje): sem trava nem conferência de grade ou cota (o que aconteceu, aconteceu; ninguém marca
  no passado). A posição é a seguinte à maior ocupada no mesmo horário, na ordem do arquivo (como na `0036`); o
  encaixe do legado é `extra`, com o importador como autorizador e o motivo "Encaixe importado do sistema anterior". A
  linha do dia vem das cotas importadas ou, sem elas, da grade importada; o dia sem grade fica com 0 vagas (`LEGADO`).
  O agendado que ficou no passado sem falta nem atendimento (o legado não lança a falta) entra como está.
- **De hoje em diante**: pela trava do dia, como a marcação, mas sem recusar por grade ou cota (a pessoa já foi
  avisada): o que cai fora da grade ou passa da cota entra e aparece em `foraDaGrade` e nos afetados, para a gestão
  resolver. A posição é a seguinte à maior ocupada no horário.
- Canal `IMPORTACAO`, evento `IMPORTADO` (com a linha), `created_at` = data de digitação, `legacy_source` e
  `legacy_code`; a situação original e o usuário em `legacy_data`; o prontuário em `patient_records` (origem = o
  sistema). A remarcação é ligada pelo código de origem (no mesmo arquivo ou importado antes: as origens são gravadas
  primeiro), e a origem ganha o evento `REMARCADO` (seção 7), para o AG08 do OmniSaúde mostrar a remarcação feita no
  legado. O vínculo com o atendimento (AG09) vem com a importação dos atendimentos (entrega 3).
- Reimportar: a mesma linha não muda nada; a situação que mudou no legado (durante a transição) atualiza o agendamento
  e grava `IMPORTADO` com `data.mudou` e, em `legacy_data`, a situação de lá e, fora do cancelado, a data e o motivo do
  cancelamento; a linha que muda sem mudar a situação (a falta remarcada no legado depois da última importação) também
  leva a data e o motivo, se o agendamento não está cancelado (o `||` troca só essas chaves; o cálculo do hash da linha
  não mudou); nada se apaga. O que o OmniSaúde gravou depois da última importação vale: o
  agendamento com evento de outro canal depois do último `IMPORTADO`, ou com o atendimento ligado, fica como está
  (aviso `MUDOU_NO_OMNISAUDE`); e a situação que o faria voltar a ocupar um horário de hoje em diante sem vaga
  (ocupado, fora da grade, fechado ou acima da cota) não se aplica (aviso `VOLTA_SEM_VAGA`). Os dois avisos vão para
  as pendências da importação.
- **Códigos explícitos e as sequências**: a agenda e o agendamento importados guardam o código do legado em `code`
  quando ele é número e está livre; depois de cada lote, na mesma transação, a importação acerta a sequência
  (`SELECT setval('schedules_code_seq', GREATEST((SELECT max(code) FROM schedules), ...) + 1, false)` e o mesmo para
  `appointments_code_seq`), para o próximo código dado pelo sistema não esbarrar num importado (o `nextval` não sabe dos
  códigos gravados à mão). A trava do dia vale também para os agendamentos futuros importados.

**Cotas do dia** (entidade proposta `COTAS_DIA`, se o legado exportar o AG04 em planilha): código da agenda, data,
cotas e unidades solicitantes com as vagas. Grava `schedule_days` (`source = LEGADO`, no lugar da linha que veio da
grade) e `schedule_day_requesters` só dos dias passados: o AG04 do OmniSaúde dá o mesmo que o do legado no passado.

**Conferência de totais**: por unidade realizadora, data e situação, o arquivo contra o banco; e os totais do AG04
(Cotas, Utilizadas, Restante) e do AG07 (Agendamentos, Executados) do período, comparados na tela com os números que o
usuário digita do relatório do legado. Os números reais de conferência não vão para o repositório.

## 13. Conceito dos AG → origem no modelo novo

| Relatório e conceito | Origem |
|---|---|
| Unidade Realizadora (todos) | `appointments.unit_id` = `schedules.unit_id` → `units` (código: `legacy_code` do migrado ou CNES; decisão da entrega 4) |
| Unidade Solicitante (AG03, AG05, AG07, AG02) | `appointments.requesting_unit_id` → `units` (inclusive as externas) |
| Profissional (AG02, AG03, AG04, AG09) | `schedules.professional_id` → `users` (nome social ou civil); o código numérico do legado no vínculo `PROFISSIONAL` |
| Especialidade (AG02, AG07) | `schedules.cbo` e o nome da ocupação (`cboLabel`) |
| Agenda, código (AG02, AG04, AG09) | `schedules.code` |
| Agendamento, código (AG03) | `appointments.code` |
| Paciente, código e nome; sexo; nascimento; telefone; município | `patients` (o código do legado em `legacy_code`; os novos não têm código numérico: pergunta) |
| Prontuário (AG02) | `patient_records.number` da unidade realizadora (o mais antigo) |
| Data agendada, horário, hora inicial e final (AG02, AG03, AG05) | `appointments.date`, `starts_at` e `ends_at` no fuso da instituição (a ficha é a posição de 1 minuto, como no legado) |
| Data de digitação (AG02) | `appointments.created_at` (o importado: a do legado) |
| Usuário que agendou (AG02) | `appointments.created_by` → `users` (CPF e nome); o importado sem usuário: `legacy_data.usuario`; o marcado pelo cidadão (WhatsApp, aplicativo), sem usuário: o canal |
| Cotas (AG04) | `schedule_days.offered` (agenda e data), só nos dias de agenda: a linha do dia existe para todo dia do horizonte, e o AG04 lista o dia com turno na grade (`capacity > 0`, mesmo que tenha fechado depois) ou com agendado que ocupa vaga (`dia_de_agenda` em `bi.rel_agenda_dias`, na `0039_relatorios_ag`) |
| Utilizadas (AG04) | Agendamentos da agenda e data em situação que ocupa (`AGENDADO`, `CONFIRMADO`, `ATENDIDO`, `FALTOU`), sem encaixe (os encaixes à parte) |
| Unidades Solicitantes (AG04) | `schedule_day_requesters` do dia (sem linha: aberto a todas) |
| Restante, Total Diário Restante (AG04) | Cotas − Utilizadas, por linha e por data; fica negativo quando um fechamento ou uma grade nova deixou agendados acima das cotas e ninguém os remanejou, e o AG04 mostra o negativo (decisão da entrega 4; a tela da agenda mostra 0 e os afetados à parte) |
| Qtde Agendamentos (AG07) | Agendamentos da data, com o cancelado, como o legado (resposta do usuário na entrega 4: "Sim, como o legado"); o remarcado conta só na data nova (a definição tira a situação `REMARCADO`) |
| Executados (AG07) | Agendamento com atendimento realizado: `encounters.appointment_id` com `realized_at` (a regra da entrega 3, [`ATENDIMENTO.md`](ATENDIMENTO.md), seção 11; as visões dos relatórios a seguem desde a `0039_relatorios_ag`); o atendimento cancelado não conta |
| Não Executados (AG07) | `status = FALTOU` (`no_show_at`). No legado vem 0 (ninguém lança a falta), e os agendamentos do passado importados entram como estão (também 0); com a baixa de faltas do OmniSaúde, passa a ter número |
| Não Compareceram (AG09) | O agendado (fora o cancelado e o remarcado) que não virou atendimento realizado: a falta lançada, o agendado sem baixa, a chegada desfeita e o atendimento que existe e não foi realizado (resposta do usuário na entrega 4: "Agendado que não virou atendimento"; campo `nao_compareceu_sem_atendimento`) |
| Reagendamento: data, de, para, motivo, canal, usuário (AG08) | `appointment_events` `REMARCADO` e `REMANEJADO` (`at`, `data.de`, `data.novoInicio`, `reason`, `channel`, `user_id`, `role`, `unit_id`) |
| Código do Atendimento, Situação (AG09) | `encounters.code` pelo vínculo único `appointment_id`, sem o cancelado (vazio sem atendimento); a Situação é "Atendido" (realizado), "Não Atendido" (o atendimento existe e não foi realizado) ou em branco |
| Sem Agenda (AG09) | `encounters` com `appointment_id` nulo no dia, profissional (`responsible_id`) e unidade, de todo tipo, fora o cancelado (inclui a segunda chegada que a `0036` desligou e a chegada desfeita que manteve o atendimento) |
| Hora Agendamento (AG09) | `appointments.starts_at` |

## 14. Decisões

1. Rotas novas em `/api/agenda`, em português; `/api/scheduling` sai em duas etapas (cada uma tira as suas rotas e
   atualiza os testes que as chamam).
2. Linha do dia materializada (`schedule_days`) como trava e como retrato do AG04; recalculada só de hoje em diante.
3. Trava por `SELECT ... FOR UPDATE` na linha do dia, com o índice único parcial da posição como última defesa;
   `READ COMMITTED`, sem `SERIALIZABLE` nem trava consultiva.
4. Grade versionada: editar é criar versão de hoje em diante; a parte depois do fim da versão nova continua como era;
   os afetados são listados, nunca mudados sozinhos.
5. Fichas como posições de 1 minuto a partir do início do turno (o mesmo que o AG05 do legado mostra); a ficha se
   marca enquanto o turno corre, e a falta dela só se lança depois do fim do turno. A ficha é a ordem, não a hora:
   quem marca leva a menor ficha livre do turno (sem 409 entre marcações simultâneas no mesmo turno), e o fechamento
   de parte do turno fecha as últimas fichas, na proporção dos minutos fechados (arredondada para cima).
6. Tipos de vaga em catálogo da instituição; cota por tipo no turno (nula = sem teto); reservas por solicitante no
   turno, com o resto aberto (a mesma regra das cotas da regulação).
7. Unidade externa na tabela de unidades (`external`), com CNES provisório `X` + 6 dígitos quando o número não é
   conhecido; fora das listas de unidades em operação.
8. Pontos facultativos nacionais só sugeridos (não fecham sem cadastro).
9. Motivo e canal obrigatórios no cancelamento, na remarcação e no remanejamento pela equipe; motivo no encaixe e na
   falta desfeita; o banco confere (CHECK).
10. Encaixe com permissão própria (`agenda.encaixar`, recepção e gestor); quem faz é quem autoriza; limite por dia na
    agenda; fora das cotas e do "Utilizadas" do AG04.
11. Remarcar a partir da falta: o faltoso continua `FALTOU`; desfazer a falta até 7 dias depois, sem atendimento;
    chegada só no dia e idempotente.
12. Encerrar com data: hoje encerra a agenda; data futura só termina a vigência.
13. Bloqueio com período contínuo (dia inteiro ou do começo ao fim); o passado do bloqueio não muda.
14. Conversão da `0036` no fuso da instituição (`omni.fuso`, que o executor das migrações passa do banco mestre; sem
    ele, `America/Sao_Paulo`); nada se perde (marcação dupla antiga vira posições seguidas).
15. Comprovante impresso pelo navegador (`PrintPortal`) ou baixado em PDF (`?formato=pdf`, feito no servidor com o
    mesmo conteúdo); aviso do lote como texto e telefones (sem envio automático).
16. Lote: até 200, um agendamento por transação, com recusas por item.
17. Prontuário por unidade (`patient_records`), vindo da importação; a numeração automática fica para depois.
18. O modo é do turno, não da versão: a mesma agenda tem fichas e hora marcada (o banco deriva o modo de `tickets`,
    e não há como os dois discordarem).
19. O cadastro inativo marca (com aviso), como decidido na entrega 1; o unificado responde 409 `PACIENTE_UNIFICADO`
    com o cadastro que ficou; o falecido, 422 `PACIENTE_FALECIDO`.
20. Uma ordem só de travas (agenda, pessoa, agendamentos, dias em ordem crescente, lista de espera), com `FOR NO KEY
    UPDATE` na agenda e no agendamento, para não segurar as chaves estrangeiras das marcações, e `FOR SHARE` na pessoa,
    para a marcação não passar pelo óbito nem pela unificação simultâneos; o gatilho das versões trava a agenda, e duas
    versões gravadas ao mesmo tempo não se sobrepõem.
21. Remarcar: o anterior vira `REMARCADO` antes do novo, na mesma transação; com a remarcação ativa, nem segunda
    remarcação nem falta desfeita (`JA_REMARCADO`).
22. Regulação: escolhe o horário por rotas da solicitação, que mostram as vagas da executante sem quem está marcado; a
    solicitação segue a remarcação feita depois da falta; o agendamento que ela não acompanha mais é dela para
    reagendar.
23. LGPD: listas sem CPF nem telefones; comprovante sem CPF nem telefone, com a emissão auditada; histórico, auditoria e
    tempo real só com ids.
24. Atalhos com Alt+Shift (Alt+seta e Alt+letra são do navegador) e nenhum de uma tecla só (WCAG 2.1.4).
25. Os arquivos do contrato ficam congelados durante as etapas; as regras de `agenda.ts` são do lado da API, sem mudar
    assinaturas.
26. Absenteísmo por data civil, com `de` e `ate` inclusivos, e os agendados sem baixa à parte (`semBaixa`), sem baixa
    automática: o legado não lança a falta, e lançá-la sozinho mudaria os totais da conferência.
27. Dias sem grade entre duas versões são permitidos (aviso, não erro); o agendado neles é afetado.
28. A `0036` é publicada sozinha, e a migração dos relatórios entra depois dela, como `0037` (as visões dos relatórios
    nascem sobre o modelo novo); o número `0035` fica sem uso.
29. A tarefa `agenda` roda de hora em hora nos três lugares onde as tarefas rodam: BullMQ, temporizador local e o Cron
    Trigger do Cloudflare (pelo `tick`), uma transação por agenda; a marcação não depende dela (confere com o dia
    montado na hora).
30. Na ordem de chegada, a pessoa lê o começo do turno e a ficha ("07:00, ficha 5", `horarioParaPaciente`) em toda
    mensagem, no aplicativo e no comprovante, e a vaga livre de fichas aparece uma vez por turno.
31. O feriado de todas as unidades é da instituição, como o cadastro de unidades: quem tem `agenda.gerir` em qualquer
    unidade o mantém; o resto da agenda age só na unidade da sessão.
32. O aviso do lote (que pode ir a um telefone de recado) leva a data, a hora, a unidade e o motivo, sem o
    profissional, a especialidade nem o tipo de vaga.
33. Correção (09/12/2026): o acolhimento da recepção de quem tem agendamento hoje é a chegada dele. Liga sozinho só o
    único do dia que combina com o tipo (odontológico com a agenda de saúde bucal); com mais de um, com o tipo que não
    combina ou na urgência, a recepção escolhe o agendamento ou acolhe sem ele (409 `AGENDADOS_HOJE`).
34. A agenda, a grade e os fechamentos valem como estão depois da trava dos dias (a leitura de antes só acha os dias).
35. Cancelar e desmarcar pela regulação valem de hoje em diante; o horário que já passou não se oferece à lista de
    espera.
36. A reimportação não passa por cima do que o OmniSaúde gravou depois da última importação nem faz o agendamento
    voltar a uma vaga que não existe mais (avisos `MUDOU_NO_OMNISAUDE` e `VOLTA_SEM_VAGA`).
37. A remarcação importada grava o `REMARCADO` na origem (o AG08 mostra também a remarcação feita no legado).
38. A falta do encaixe num turno de fichas, como a da ficha, só depois do fim do turno.
39. Os instantes do histórico (`inicio`, `de`, `novoInicio`) ficam em UTC no formato da API, também os que a `0036`
    reconstrói; `de` é o horário anterior, e `para`, o id do agendamento novo.
40. O remanejamento em lote não conta o agendamento que sai; o afetado acima das vagas é o que passa delas na ordem
    das posições ocupadas.
41. Entrega 7 (PENDENCIAS-92): o item da lista de espera com a vaga oferecida mostra o dia, a hora e a agenda; na
    ordem de chegada, só o turno (sem o número da ficha, que a marcação não garante), e o encaixe dito. A linha
    aparece só no `OFERTADO`; o Agendar com a vaga oferecida já escolhida ficou para depois.

## 15. Perguntas em aberto

- O gestor também marca (dar `agenda.marcar` ao Gestor)? Hoje só remaneja e cancela em lote.
- A enfermagem vê a agenda (`agenda.ler`)?
- Os pontos facultativos nacionais fecham a agenda da UNIRG sem cadastro? (O desenho só sugere.)
- O encaixe precisa de autorização de outra pessoa (supervisor) e de um limite por dia padrão? (O desenho: quem faz
  autoriza; limite por agenda, nulo sem limite.)
- O prazo de 7 dias para desfazer a falta serve?
- No AG04, "Unidades Solicitantes" é a lista das que têm reserva no dia ou uma linha por solicitante? "Utilizadas"
  inclui os encaixes? O "Restante" mostra o negativo (agendados que ficaram num fechamento e não foram remanejados) ou
  zero? _Decidido na entrega 4 (13/12/2026): a lista das reservas do dia, na linha da agenda; as "Utilizadas" sem o
  encaixe (que não ocupa cota), o cancelado e o remarcado; o "Restante" mostra o negativo._
- A remarcação depois da falta entra no AG08? _Decidido na entrega 4: entra (a falta fica na data antiga)._
- O prontuário do legado é por unidade ou por pessoa? A unidade numera os novos?
- Outras unidades da rede marcam direto na agenda da UNIRG (com a sessão delas), ou só pela regulação?
- Os relatórios precisam de código numérico do paciente e do profissional para quem não veio do legado?
- Os filtros e a regra do AG02 e do AG03 (que parecem listar só os pendentes na hora da emissão) ficam para a
  entrega 4. _Respondida na entrega 4: "Filtro de situação, padrão pendentes" (abrem com Agendado e Confirmado)._
- O legado exporta as cotas por dia (o AG04 em planilha) para a conferência do passado?
- No AG09, "Não Compareceram" é a falta lançada (como "Não Executados" do AG07, que vem 0 no legado) ou o agendado
  que não virou atendimento? _Respondida na entrega 4: o "Agendado que não virou atendimento" (realizado)._
- O óbito registrado com data passada cancela os agendamentos do passado (como hoje, desde o dia do óbito, o que muda o
  AG04 daqueles dias) ou só os de hoje em diante?
- Quais feriados estaduais (Tocantins), municipais (Gurupi) e pontos facultativos a UNIRG segue? Precisam estar
  cadastrados antes da primeira marcação (o desenho só calcula os nacionais).
- O assistente do WhatsApp oferece horários só das UBS (como hoje): a UNIRG quer a marcação pelo WhatsApp nas unidades
  dela?
- O Ambulatório atende em algum feriado (mutirão, plantão)? O desenho fecha sempre os feriados nacionais e os
  cadastrados; abrir uma agenda num feriado ficou no backlog.
- A urgência (ou a demanda espontânea) de quem tem agendamento hoje conta como a chegada do agendamento? Hoje a
  recepção escolhe: o acolhimento de urgência nunca liga sozinho (decisão 33).
- Na reimportação, a situação do legado que faria o agendamento voltar a um horário sem vaga deve entrar como encaixe?
  Hoje não se aplica e vira aviso (`VOLTA_SEM_VAGA`), o mais conservador.

O que ficou fora do escopo está em [`BACKLOG-FASE-2.md`](BACKLOG-FASE-2.md) (seção "Agenda").
