# Fase 1: OmniSaúde no lugar do módulo "Gestão da Saúde" do Assessor Público

Objetivo: pôr em uso real, na Fundação UNIRG (unidade 1, Ambulatório de Saúde Comunitária UNIRG), tudo o que o módulo
"Gestão da Saúde" do Assessor Público faz hoje, com aparência e usabilidade modernas. O que estiver fora deste escopo
fica congelado em [`BACKLOG-FASE-2.md`](BACKLOG-FASE-2.md). As decisões tomadas ficam em
[`DECISOES-FASE-1.md`](DECISOES-FASE-1.md).

## 1. Inventário (07/12/2026)

Feito sobre o código publicado (commit `bc92ffb`). Situação: **pronto** (atende o uso real com ajuste pequeno),
**parcial** (há base que se reaproveita, mas falta parte) ou **faltando**. Esforço: P (até 1 dia), M (2 a 4 dias),
G (1 semana ou mais). A paridade fina de campos, filtros, colunas e totais só se confirma com os prints e PDFs do legado.

### Módulos do legado

| Item | Situação | O que já existe | O que falta | Esforço |
|---|---|---|---|---|
| Pessoa (cadastro) | parcial | Cadastro completo (NUC-1): documentos, nome social, filiação, raça/cor, CPF e CNS validados e únicos, NIS, CEP que preenche o endereço, OCR de documento, CADSUS, domicílio e família, aviso de duplicidade e unificação de cadastros | Óbito sem rota que grave; situação do cadastro; responsável legal; código do legado; etnia e nacionalidade na tela; mais de um telefone; busca por nascimento, mãe, telefone e código; lista com filtros; busca operável pelo teclado; duplicidade avisada enquanto digita; erro no próprio campo; módulo próprio no menu (a recepção não vê "Pacientes") | M |
| Gerar Agenda | parcial (**feito** e publicado na entrega 2, 09/12/2026) | Agenda contínua por profissional: grade semanal com turnos, duração do horário e cotas de 1ª consulta e retorno; vagas calculadas na hora (`/agenda`, `apps/api/src/modules/scheduling`) | Vigência (período), editar, desativar e versionar a grade; várias vagas por horário ou ordem de chegada; tipos de vaga; copiar agenda; prévia das vagas; feriados | G |
| Manutenção da Agenda | parcial (**feito** e publicado na entrega 2, 09/12/2026) | Bloqueio de período com aviso de quantos agendados caem nele | Listar, editar e desfazer bloqueios; feriados e pontos facultativos; ausência e férias do profissional; remanejar e cancelar em lote os agendados afetados, com aviso ao paciente; encaixe e vaga extra | G |
| Agendamentos | parcial (**feito** e publicado na entrega 2, 09/12/2026) | Marcar, confirmar (recepção, WhatsApp e app), cancelar com oferta à lista de espera, falta, chegada, remarcar; agendamento regulado com cotas e PPI | Trava contra dois agendamentos no mesmo horário; conferência da unidade nas ações; quem confirmou, cancelou e lançou falta; motivo e canal da remarcação; agendar a partir do paciente com "próximo horário livre"; semana e filtros; comprovante; baixa de faltas | G |
| Gerar Atendimentos | parcial (**feito** e publicado na entrega 3, 12/12/2026) | A chegada (recepção ou agenda) abre o atendimento, um paciente por vez; a produção (BPA ou e-SUS) é lançada sozinha | Chegada em lote dos agendados; fechamento do dia (falta e evasão); lançamento de produção em lote, se for esse o sentido no legado | M |
| Atendimento | parcial (**feito** e publicado na entrega 3, 12/12/2026) | SOAP com ditado, CID/CIAP, prescrição, exames, atestado, encerramento com desfecho, assinatura com trilha (ICP A1 opcional), histórico da rede (`/atendimento`) | Procedimentos realizados (SIGTAP por nome); impressão de receita, pedido de exame e guia sem certificado; busca de CID por nome; cancelar atendimento e desfazer chegada; registro com data passada; "realizado" ligado ao atendimento encerrado | G |
| Encaminhamentos | parcial (**feito** e publicado na entrega 3, 12/12/2026, menos a contrarreferência do interno, que foi para o backlog) | Regulação completa: solicitação com protocolo e prioridade, fila, autorização, agendamento no executante e devolutiva (`/regulacao`) | Catálogo configurável de destinos (hoje 13 especialidades e 10 exames fixos); encaminhamento interno sem regulador ("encaminhar e já agendar"); guia impressa; busca por paciente e protocolo | M |
| Relatórios (abas "Relatórios" e "Relatórios Personalizados", com busca) | parcial (motor, tela, construtor e modelos **feitos** e publicados em 10/12/2026; os sete AG **feitos** e publicados na entrega 4, 13/12/2026; o construtor com as fontes das entregas 1 a 3 **feito** e publicado na entrega 5, 13/12/2026; a IA que monta o relatório no construtor **feita** na entrega 6, 13/12/2026, e publicada em 14/12/2026, desligada até a instituição ligar) | BI conversacional (`/bi`, só a gestão; aceitava SQL e saiu na entrega 6, trocado pela IA que monta o relatório no construtor) e relatórios avulsos (absenteísmo, controlados, produtividade); PDF de documentos | Tela `/relatorios` com as duas abas e busca; motor de relatórios fixos; PDF tabular no servidor; Excel (não há biblioteca); CSV seguro; permissões e auditoria de cada exportação | G |

### Relatórios do grupo Agenda

Nenhum existe hoje. Os dados dos agendamentos existem; o esforço supõe o motor comum de relatórios pronto.

| Relatório | Situação | O que falta além do motor | Esforço |
|---|---|---|---|
| AG02 Agendamentos por Unidade | faltando (**feito** e publicado na entrega 4, 13/12/2026) | Consulta por período e várias unidades; se "unidade" for a que marcou, gravá-la na marcação | P |
| AG03 Agendamentos por Data | faltando (**feito** e publicado na entrega 4, 13/12/2026) | Agrupar por dia no fuso da instituição (hoje há cálculo em UTC) | P |
| AG04 Cotas para Agendamentos | faltando (**feito** e publicado na entrega 4, 13/12/2026) | Vagas ofertadas, usadas, bloqueadas e livres por período; histórico da grade (sem ele, o passado muda quando a grade muda) | M |
| AG05 Agendamentos por Data e Hora | faltando (**feito** e publicado na entrega 4, 13/12/2026) | Lista nominal por data e hora, com colunas de identificação conforme a permissão e exportação auditada | P |
| AG07 Agendamentos Marcados / Realizados | faltando (**feito** e publicado na entrega 4, 13/12/2026) | Definir "realizado" (hoje ATENDIDO é a chegada, não o atendimento encerrado); período com o último dia incluído | M |
| AG08 Reagendamento de Pacientes | faltando (**feito** e publicado na entrega 4, 13/12/2026) | Motivo, canal e autor da remarcação (hoje não gravados ou gravados errado pelo WhatsApp) | M |
| AG09 Conferência Agendamentos e Atendimentos | faltando (**feito** e publicado na entrega 4, 13/12/2026) | Vínculo único e indexado entre agendamento e atendimento; regras de divergência | M |

O que os relatórios pediam dos dados da agenda existe desde a entrega 2 ([`AGENDA.md`](AGENDA.md), seção 13): a
unidade solicitante gravada na marcação (AG02), a data no fuso da instituição (AG03), a linha do dia com as cotas e a
grade versionada (AG04), o motivo, o canal e o autor da remarcação (AG08) e o vínculo único entre agendamento e
atendimento (AG09). O motor já lê esses dados (seção "Motor de relatórios", abaixo, publicado em 10/12/2026). O
atendimento realizado (AG07 e AG09) e o código do atendimento (AG09) existem desde a entrega 3
([`ATENDIMENTO.md`](ATENDIMENTO.md), seção 11), publicada em 12/12/2026; as visões dos relatórios passam a lê-los na
`0039_relatorios_ag`. Os sete AG foram feitos e publicados na entrega 4 (13/12/2026): seção "Entrega 4", abaixo.

### Critérios de aceite

| Critério | Situação | O que falta |
|---|---|---|
| 1. Aparência moderna | pronto | Feito: o menu da UNIRG só com os módulos da fase, o nome da instituição no topo do menu e nos PDFs e as tabelas com quebras, subtotais e totais. O logotipo nos PDFs foi feito na entrega 7 (a gestão o envia em Administração > Instituição, e ele sai no cabeçalho de toda página dos PDFs dos relatórios); falta a gestão da UNIRG enviar o arquivo ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 7). O menu fica sem grupos: com os itens da fase, agrupar não ajuda; vai para a Fase 2 se a gestão pedir ([`DECISOES-FASE-1.md`](DECISOES-FASE-1.md)) |
| 2. Usabilidade moderna | parcial | Feito nas entregas 1 e 2: busca global (Ctrl+K), busca de pessoa pelo teclado, agendar a partir do paciente, atalhos de filtro nas listas, erro no próprio campo, contraste dos selos e "pular para o conteúdo"; as telas da fase foram conferidas no celular (375 px). Feito na entrega 7: o aviso de erro fica até a pessoa fechar (× ou Esc) e é anunciado uma vez, com prioridade; o × e o Esc do aviso não fecham o diálogo nem a gaveta, também com vários avisos; a pilha não cobre o botão principal do diálogo; o foco volta a quem o tinha; na saída e no 401 os avisos saem, e o que chega depois não entra; e o item da lista de espera com a vaga oferecida diz qual. Também na entrega 7, a suíte no navegador (`npm run test:navegador`, rodada antes de cada publicação): a matriz do axe (as regras dele até a WCAG 2.2, níveis A e AA) em 40 estados das telas da fase, no computador (1366×860) e no tablet em pé e deitado (768×1024 e 1024×768), com 118 varreduras sem violação e sem exceção, depois de seis correções nas telas; o foco dos relatórios, do Gerar atendimentos e da Validação medido no `document.activeElement`; e os avisos no Chromium (o anúncio, o Esc e o ×, o foco e a pilha sobre os rodapés). Segue parcial: falta, da equipe, conferir com leitor de tela de verdade (NVDA, VoiceOver, TalkBack), porque o axe e o foco medido não provam o que o leitor fala nem o foco não encoberto (WCAG 2.4.11) por inteiro, com dois defeitos já conhecidos a conferir com ele (o 409 do Marcar e do Remarcar, dito no campo do horário e no aviso, pode ser lido duas vezes; e a pilha que já estava na tela fica fora da navegação do leitor enquanto um diálogo modal está aberto e ela tem algum aviso), além do × de um aviso, que fecha o menu suspenso aberto; e também o celular (375 px) na suíte, as incompletas do axe conferidas à mão e o foco depois da recusa na Validação ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 7) |
| 3. Mesmos dados | parcial | O importador das seis entidades (pessoas, agendas, cotas do dia, agendamentos, atendimentos e encaminhamentos) está publicado (as pessoas desde a entrega 1, as demais nas entregas 2 e 3), com prévia, aplicação idempotente, de-para e conferência de totais, testado só com dados sintéticos. Na entrega 7, os exemplos da importação passaram a esconder o CPF e o CNS e a ser apagados com o arquivo, cada leitura do detalhe vai para a trilha, e o XLSX passou a ser lido com tetos. Falta a importação real, que depende do encarregado de dados (LGPD; também o prazo de guarda do que fica depois da importação) e do formato da exportação do legado |
| 4. Os 7 relatórios em tela, PDF e Excel | pronto | Feitos e publicados na entrega 4 (13/12/2026), conferidos com os PDFs do legado; falta conferi-los com quem usa nas primeiras semanas de uso (o AG08 em especial) |
| 5. Construtor dinâmico | pronto | Feito e publicado na entrega 5 (13/12/2026): especificação estruturada, compilador seguro, escopo por perfil e unidade, modelos salvos e compartilhados, a tela do construtor e as fontes do que as entregas 1 a 3 criaram (com a fonte nova dos encaminhamentos). O que as telas mostram e ficou de fora entra se a gestão pedir |
| 6. IA para saída de dados | parcial | Feita na entrega 6 (13/12/2026) e publicada em 14/12/2026: o pedido em português vira a especificação do construtor, conferida pela mesma validação, com o catálogo e o escopo de quem pede, e a pessoa revisa antes de gerar; ao modelo vão o catálogo de quem pede, a data, as unidades e os tipos de vaga que ela pode usar e o pedido, com CPF, CNS, telefone e e-mail trocados por marcadores (nunca linhas de dados); cada pedido fica registrado e na trilha encadeada, com limites de uso e um interruptor próprio; o BI que aceitava SQL vindo do navegador saiu. Falta, para o uso real: quem contrata a chave do provedor, o aval do encarregado de dados (LGPD), a avaliação com o modelo de verdade (o script está pronto), com a revisão dos casos aceitos da máscara, e ligar `iaRelatoriosEnabled` na UNIRG ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 6) |

### Riscos para o uso real (corrigidos dentro das entregas)

- Marcação dupla: dois agendamentos podem ocupar o mesmo horário ao mesmo tempo (recepção, WhatsApp e regulação).
  **Resolvido na entrega 2** (a trava da linha do dia, [`AGENDA.md`](AGENDA.md), seção 4).
- Ações de agendamento não conferem a unidade de quem age. **Resolvido na entrega 2** (toda rota age na unidade da
  sessão).
- A agenda oferece horário em feriado, e o bloqueio não mexe nos agendados. **Resolvido na entrega 2** (feriados e
  bloqueios fecham as vagas; os agendados vão para os afetados).
- Duas chegadas simultâneas podem abrir dois atendimentos para o mesmo agendamento. **Resolvido na entrega 2** (um
  atendimento por agendamento, índice único).
- Os totais de pessoas do BI contam cadastros unificados. **Resolvido na entrega 6** (o BI conversacional saiu; a fonte
  Pessoas dos relatórios não conta os cadastros unificados).
- A instituição nova nasce sem unidade e sem gestor; o simulador (CADSUS, RNDS) vale para o container inteiro enquanto a
  demonstração estiver ligada. **Resolvido na entrega 0** (seção 3).

## 2. Plano em ordem de entrega

Cada entrega é pequena e testável: implementação, testes, uma revisão adversarial focada, correções, roteiro no
navegador e publicação, com o resumo do que já pode ser usado. A migração dos dados (critério 3) anda junto: cada
entrega importa a parte do legado que ela cobre, com conferência de totais.

| Entrega | Conteúdo | O que passa a ser usado |
|---|---|---|
| 0. Base para uso real (**feita** e publicada em 08/12/2026; falta criar a UNIRG, seção 3) | Instituição UNIRG criada com a unidade e o primeiro gestor; menu da UNIRG só com os módulos da fase; modo real sem simulador por instituição; atualização de segurança do Next.js | Acesso da UNIRG em produção |
| 1. Pessoa (**feita** e publicada em 08/12/2026, sem os campos que dependem dos prints) | Campos que faltarem (pelos prints), óbito, situação, responsável legal e código do legado; busca global (Ctrl+K); busca de pessoa pelo teclado e por nascimento, mãe, telefone e código; lista com filtros; duplicidade ao digitar; validação no campo. Motor de importação do legado (prévia, aplicação idempotente, de-para e conferência de totais), começando pelas pessoas | Cadastro e busca de pessoas; base de pessoas do legado importada e conferida |
| 2. Agenda (**feita** e publicada em 09/12/2026; [`AGENDA.md`](AGENDA.md)) | Gerar Agenda com vigência, versões, vagas por horário, tipos de vaga, cópia, prévia e feriados; Manutenção da Agenda com bloqueios editáveis, ausências, remanejamento e cancelamento em lote, encaixe; Agendamentos com trava de marcação dupla, autoria e canal, motivo da remarcação, agendar a partir do paciente e próximo horário livre, visão semanal e comprovante. Importação das agendas e dos agendamentos | Montar e manter agendas e marcar pacientes |
| 3. Atendimento e encaminhamentos (**feita** e publicada em 12/12/2026; [`ATENDIMENTO.md`](ATENDIMENTO.md)) | Gerar Atendimentos (chegada em lote e fechamento do dia); procedimentos realizados, impressões sem certificado, cancelar e desfazer chegada, data passada; encaminhamentos com catálogo de destinos, encaminhamento interno e guia impressa. Importação do histórico | O dia completo do Ambulatório, da chegada ao encaminhamento |
| 4. Relatórios fixos (**feita** e publicada em 13/12/2026; [`RELATORIOS.md`](RELATORIOS.md), "Os AG do legado") | Tela `/relatorios` com as abas e a busca; motor com quebras, subtotais e totais; PDF e Excel no servidor; CSV; permissões e auditoria; AG02, AG03, AG04, AG05, AG07, AG08 e AG09 conferidos com os PDFs do legado | Os 7 relatórios em tela, PDF e Excel |
| 5. Construtor dinâmico (**feita** e publicada em 13/12/2026; [`RELATORIOS.md`](RELATORIOS.md)) | Especificação estruturada e compilador seguro; fontes de dados (agendamentos, atendimentos, encaminhamentos, pessoas, cotas); escopo por perfil e unidade; modelos salvos e compartilhados; tela do construtor | Relatórios personalizados salvos e reutilizados |
| 6. IA para saída de dados (**feita** em 13/12/2026 e publicada em 14/12/2026; [`RELATORIOS.md`](RELATORIOS.md), "IA que monta a especificação") | Pedido em linguagem natural vira especificação do construtor (ao modelo vão o catálogo, a data, as unidades, os tipos de vaga e o pedido, com CPF, CNS, telefone e e-mail mascarados; nunca linhas de dados), validada pela camada segura; saída em tela, PDF, XLSX e CSV; ajustar e salvar como modelo; auditoria encadeada; fim do SQL vindo do navegador no BI | Pedir um relatório em português e ajustá-lo (quando a instituição ligar a IA dos relatórios) |
| 7. Pendências da equipe (**feita** em 22/12/2026 e publicada em 23/12/2026; seção 3, "Entrega 7") | As pendências das entregas 1 a 5 que dependiam só da equipe: a chave de busca do nome social e da mãe; a máscara e a guarda dos exemplos da importação e a leitura do XLSX com tetos; a data e o motivo do cancelamento na reimportação; a vaga oferecida na lista de espera; o logotipo e a memória do PDF dos relatórios, o "Sem profissional" do XLSX e a repetição com todos os filtros; o histórico da troca de preceptor, a assinatura da guia longa e a regra da emissão no acompanhamento do encaminhamento; o aviso de erro que fica até a pessoa fechar; a suíte no navegador (acessibilidade, foco e avisos), com o teste do foco das entregas 3 e 4; e os tetos da carga da SIGTAP | Os PDFs dos relatórios com o logotipo da instituição, os avisos de erro que não somem, a importação com os exemplos protegidos e as telas conferidas no navegador antes de cada publicação |

### Material do legado que cada entrega precisa

| Entrega | Material |
|---|---|
| 1 | Prints de todas as abas da tela Pessoa; um exemplo de exportação de pessoas (ou o dicionário de dados) |
| 2 | Prints de Gerar Agenda, Manutenção da Agenda e Agendamentos |
| 3 | Prints de Atendimento, Gerar Atendimentos e Encaminhamentos |
| 4 | Um PDF de cada relatório (AG02, AG03, AG04, AG05, AG07, AG08 e AG09) do mesmo período, com os filtros visíveis; prints das abas Relatórios e Relatórios Personalizados |

## 3. Andamento

### Entregas 0 e 1 (feitas em 08/12/2026)

Implementadas em três frentes (base, pessoa e migração), integradas, verificadas e publicadas em 08/12/2026, com as
migrações `0032_pessoa_cadastro`, `0033_migracao_legado` e `0034_sessoes_encerradas` (travadas em
`packages/database/prisma/migracoes-publicadas.json`).

**O que já pode ser usado (entrega 0, base para uso real):**

- Criar a instituição pela plataforma (`POST /api/platform/tenants`) ou pela linha de comando (`tenant:create`) já com a
  **unidade inicial** e o **primeiro gestor**, com senha provisória trocada no primeiro acesso; a repetição antes do
  primeiro acesso refaz a senha (o caminho quando a resposta se perdeu). Detalhes em
  [`ARQUITETURA.md`](ARQUITETURA.md) (Criação da instituição).
- **Módulos por instituição**: o menu, os cartões do Início e o botão de POPs mostram só os módulos ligados; a
  instituição da Fase 1 é criada com o conjunto `MODULOS_FASE_1` (`--modules fase1` ou a lista no corpo da criação:
  Pessoas, Recepção, Agenda, Atendimento, Encaminhamentos e regulação, Relatórios, que ainda virão, e Administração). O
  BI conversacional respondia 403 com o módulo desligado (saiu na entrega 6; hoje são os relatórios que recusam); os
  outros módulos desligados só saem do menu.
- **Simulador só na demonstração**: a instituição nova não usa o simulador do container; sem configuração, a
  integração diz que não está configurada (CADSUS, SEFAZ, RNDS, PEC e WhatsApp).
- A IA (OCR, organização do ditado e assistente do WhatsApp) nasce desligada; a IA dos relatórios, da entrega 6, também,
  com chave própria (o BI conversacional, que estava nesta lista, saiu na entrega 6).
- Next.js 16.4.6 (atualização de segurança).

**O que já pode ser usado (entrega 1, Pessoa e importador):**

- Módulo **Pessoas** ([`PESSOA.md`](PESSOA.md)): lista com busca, atalhos (ativos, inativos, falecidos, todos), busca
  avançada (nascimento, mãe, telefone e código anterior), paginação e possíveis duplicidades; cadastro com o erro no
  próprio campo, máscaras, duplicidade avisada enquanto se digita e os campos novos (etnia, nacionalidade, telefones
  fixo e de recado, ponto de referência, responsável legal e código do sistema anterior); ficha com registro e
  desfazer do óbito (com os efeitos na agenda, nas mensagens e na lista de espera) e a situação do cadastro.
- **Busca global** (Ctrl+K) de pessoas e telas e a busca de pessoa operável pelo teclado em todas as telas que a usam.
- Acessibilidade: "Pular para o conteúdo", menu do celular com o foco preso, foco devolvido ao fechar os diálogos e o
  contraste dos selos e do placeholder.
- **Migração do legado**, começando pelas pessoas ([`MIGRACAO.md`](MIGRACAO.md)): Administração > Migração do
  legado, com modelo, leitura de CSV e XLSX, mapeamento guardado, prévia, aplicação idempotente e retomável e
  conferência de totais. Só com arquivos sintéticos até definido o encarregado de dados (LGPD).

**Correção das entregas 0 e 1 (08/12/2026, lacunas da integração e achados da verificação):**

- **Unidade sem CNES**: a importação do CNES aponta a unidade sem o número, sugere os estabelecimentos de nome parecido e
  completa a unidade escolhida (mesma unidade: gestor, lotações e agendas continuam); até o número chegar, o BPA, o
  e-SUS e a RNDS recusam a unidade, e o documento dela para a RNDS espera na fila com o motivo à vista.
- **Ditado clínico com chave própria** (`ditadoEnabled`): desligado nas instituições novas (a UNIRG nasce sem ele) e
  ligado na demonstração; sem a chave, o botão e a dica de voz somem e a estruturação do ditado é recusada.
- **Recuperação do acesso do gestor** pela plataforma: nova senha provisória, sessões abertas encerradas, com trilha
  na plataforma e na instituição ([`PUBLICACAO.md`](PUBLICACAO.md)).
- Busca de pessoa: as setas e o Enter só valem para a lista do que está digitado (antes, o Enter logo depois de digitar
  podia escolher a pessoa da busca anterior).
- Migração do legado: o código repetido de uma linha duplicada, o código no cadastro unificado, a coluna de data com o
  formato "Geral" do Excel e o código que entrou como duplicado, que numa importação seguinte não altera mais o
  cadastro da outra pessoa; a aplicação parada no meio pode ser encerrada ([`MIGRACAO.md`](MIGRACAO.md)).
- Na publicação, mais quatro achados menores: o fuso horário que não existe é recusado na criação da instituição
  (antes, ela nascia e a agenda, os painéis e o óbito respondiam 500); a busca acha o telefone digitado com o +55 ou o
  0 da discagem; a importação sem uma coluna guarda o valor anterior dela, e a seguinte, com a coluna, não passa por
  cima do que a recepção corrigiu; o texto cortado no meio de um emoji não derruba o envio nem trava a aplicação. Os
  menores que ficaram estão em [`PENDENCIAS.md`](PENDENCIAS.md) (Publicação, riscos conhecidos e pendências nossas).

**O que falta para o uso real:**

- Criar a instituição UNIRG em produção (sigla, nome oficial, CNPJ e o tipo da unidade; o gestor é o da rodada 2 de
  [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md)), com `MODULOS_FASE_1` e o fuso `America/Araguaina`: roteiro em
  [`PUBLICACAO.md`](PUBLICACAO.md) (Nova instituição e recuperação do acesso do gestor).
- CNES da unidade: criada sem CNES, ela nasce com o 0000000 (pendente) e não produz: o BPA, o e-SUS e a RNDS recusam
  com a mensagem de onde informar o número. O número oficial entra em Administração > Unidades ou pela importação do
  CNES, que pergunta qual estabelecimento do CNES é a unidade sem CNES e a completa, sem criar outra.
- Os prints da tela Pessoa e um exemplo de exportação (ou o dicionário de dados) do legado: campos exatos, campos
  obrigatórios, o que o cadastro inativo impede, tabelas de nacionalidade e etnia e o mapeamento do importador.
- O encarregado de dados, antes de qualquer dado real.

**Verificação da integração (08/12/2026, das 10h56 às 11h25 de Brasília, fora das janelas dos testes que dependem da
hora):** tipos dos pacotes, da API e da web sem erro; formatação conferida nos arquivos alterados; a cadeia de migrações
aplicada do zero (tenant 0001 a 0033 e mestre 0001 e 0002) em banco SQL_ASCII e UTF8, e a atualização de 0031 para 0033
num banco com cadastros; suítes completas: bibliotecas 61 arquivos e 510 testes, web 43 arquivos e 513 testes, API 105
arquivos e 798 testes. No cluster de testes (SQL_ASCII), 8 arquivos da API falham sem relação com as entregas: 7 da
vigilância e da demonstração usam `normalize()` no SQL, que exige banco UTF8, e passam num cluster UTF8; o de 60 mil
linhas (`vigilancia-importacao-banco`) estoura a espera quando roda junto com outros arquivos e passa sozinho. No
cluster UTF8, 104 dos 105 arquivos passam, e o 105º é esse mesmo.

**Verificação da publicação (08/12/2026, das 17h às 17h20 de Brasília, cluster de testes UTF8):** tipos dos pacotes, da
API e da web sem erro; formatação conferida nos arquivos alterados; suítes completas: bibliotecas 61 arquivos e 511
testes, web 45 arquivos e 527 testes, API 107 arquivos e 820 testes, com uma falha só, a do envio de 60 mil linhas
(`vigilancia-importacao-banco`), que estoura a espera quando roda junto com os outros e passou sozinho. A exportação
estática da web (a mesma da Cloudflare) foi gerada, e o teste de fumaça passou nela: 25 telas de 13 papéis. No
navegador, o caminho da UNIRG com dados sintéticos: a criação recusa o fuso com acento, cria com o fuso
`America/Araguaina` e a unidade com o CNES pendente; com a senha provisória, o menu só tem "Minha conta"; depois da
troca pela tela, o menu mostra só os módulos da Fase 1 que o papel alcança (Início, Recepção, Agenda, Pessoas,
Regulação, Auditoria e Administração) e as telas de Pessoas, Agenda, Recepção e Administração (com a aba Migração do
legado) abrem sem erro. A lista de unidades passou a mostrar "Pendente" no lugar do 0000000.

### Entrega 2, Agenda (feita e publicada em 09/12/2026)

Feita em duas etapas (AGENDAS e AGENDAMENTOS) e a importação, sobre o desenho de [`AGENDA.md`](AGENDA.md), com a
migração `0036_agenda`, publicada sozinha e travada em `migracoes-publicadas.json` (a dos relatórios entra depois,
como `0037`). Verificada em quatro frentes (desenho, telas, dados e legado) e corrigida no mesmo dia.

**O que já pode ser usado:**

- **Gerar agenda** (`/agenda/gerar`): agenda por profissional e especialidade (CBO); grade com vigência e versões
  (mudar a grade é criar versão de hoje em diante); turnos de hora marcada, com várias vagas por horário, ou de fichas
  (ordem de chegada); tipos de vaga com cota; reservas por unidade solicitante; cópia; prévia das vagas com os
  feriados; encerrar e reabrir. Tipos de vaga e unidades solicitantes (as externas com CNES provisório).
- **Manutenção da agenda** (`/agenda/manutencao`): bloqueios e ausências que se alteram e se desfazem, com histórico;
  feriados (os nacionais calculados; os estaduais, os municipais e os pontos facultativos cadastrados); os agendados
  afetados, com remanejamento e cancelamento em lote e o aviso pronto (telefones, texto e WhatsApp); encaixe.
- **Agendamentos** (`/agenda`): dia, semana e lista; marcar com a trava contra a marcação dupla, o "próximo horário
  livre" e a pessoa vinda da ficha ou da recepção; confirmar, cancelar (com a oferta à lista de espera), falta e
  baixa de faltas, desfazer a falta, chegada e remarcar com motivo e canal; o histórico de cada agendamento (quem,
  papel, unidade, canal e motivo: a base do AG08); comprovante impresso ou em PDF; lista de espera e absenteísmo.
- **Recepção**: a aba "Agendados hoje" e o acolhimento, que é a chegada do agendamento de hoje (na dúvida, a recepção
  escolhe o agendamento ou acolhe sem ele).
- **Migração do legado**: agendas, cotas do dia e agendamentos, com prévia, aplicação idempotente e retomável e a
  conferência com as tabelas do AG04 e do AG07 ([`MIGRACAO.md`](MIGRACAO.md)).

**Correções da verificação (09/12/2026):** a marcação e o encaixe passam a conferir a agenda e a grade relidas depois
da trava (uma versão nova ou um bloqueio gravado no meio passava); o acolhimento da recepção é a chegada do agendamento
de hoje (antes abria outro atendimento, e a baixa lançava a falta de quem foi atendido); a regulação não desmarca mais
o dia que passou; a falta do encaixe num turno de fichas só depois do fim do turno; a reimportação não passa por cima
do que o OmniSaúde mudou; a remarcação importada aparece no histórico (AG08); o resumo de "Agendados hoje" conta o dia
todo; e menores de texto, foco e histórico. O que ficou está em [`PENDENCIAS.md`](PENDENCIAS.md) (Entrega 2, Agenda).

**Verificação das correções (09/12/2026, das 17h30 às 17h50 de Brasília, cluster de testes UTF8):** tipos dos pacotes,
da API e da web sem erro; formatação conferida nos arquivos de código novos e alterados (o prettier ainda aponta as
rotas da Cloudflare e o `wrangler.jsonc`, que já falhavam antes da entrega); suítes completas: bibliotecas 62 arquivos
e 549 testes, web 49 arquivos e 670 testes, API 110 arquivos e 880 testes, todos passando (a da API duas vezes, a
segunda depois da última mudança da `0036`). Cada grave da verificação tem um teste regular que falha no código de
antes e passa no de agora.

**Publicação (09/12/2026):** conferida de novo antes de publicar, das 17h56 às 18h06 de Brasília: tipos sem erro;
2.099 testes em 221 arquivos (bibliotecas 549, web 670, API 880), todos passando; exportação estática gerada; teste de
fumaça com a API compilada, a partida da instituição de demonstração do zero e a exportação estática servida como no
Worker: 27 telas de 13 papéis, entre elas Agendamentos, Gerar agenda e Manutenção da agenda. A `0036` entrou em
`migracoes-publicadas.json`.

**O que falta para o uso real da agenda:**

- Os prints das três telas do legado (campos e filtros exatos) e as respostas das perguntas de
  [`AGENDA.md`](AGENDA.md) (seção 15) e de [`PENDENCIAS.md`](PENDENCIAS.md).
- Cadastrar os feriados estaduais (Tocantins), municipais (Gurupi) e os pontos facultativos que a UNIRG segue antes da
  primeira marcação; e, antes de importar as agendas, os profissionais (com o CPF) e as unidades.

### Motor de relatórios (segunda frente, 08 a 10/12/2026; publicado em 10/12/2026)

Feito numa cópia separada do código, em paralelo à entrega 2, verificado (motor e tela) e corrigido; integrado à agenda
publicada em 09/12/2026 (verificado e corrigido em 10/12/2026), com a migração `0037_relatorios` (nova, depois da
`0036`), publicada em 10/12/2026. É a base das entregas 4, 5 e 6; o contrato e os detalhes estão em
[`RELATORIOS.md`](RELATORIOS.md).

- Tela **Relatórios** (`/relatorios`) com as abas "Relatórios" e "Relatórios Personalizados", cada uma com busca, e o
  histórico das execuções; o **construtor** (fonte, colunas, filtros, período, grupos, totais, ordenação e limite, com
  a validação no próprio campo) e os **modelos** salvos, compartilhados e reutilizados (critério 5); o resultado em
  tela, PDF, XLSX e CSV.
- Motor na API: especificação validada (nunca SQL livre), 7 fontes de dados, escopo pela unidade da sessão e pelas
  permissões das telas, leitura na réplica só de leitura, e cada execução e exportação no histórico e na trilha de
  auditoria.
- Verificação e correção (09/12/2026): 4 achados graves (totais e linhas de retratos diferentes do banco, PDF que travava
  a API com filtros ou textos longos, execução sem registro com página fora do formato) e 12 menores, todos corrigidos,
  com testes. Tipos sem erro; suítes completas: bibliotecas 62 arquivos e 584 testes, web 48 arquivos e 582 testes, API
  112 arquivos e 932 testes.
- Integração com a agenda (09/12/2026): as views e o catálogo leem o modelo da `0036` (unidade solicitante, códigos de
  exibição, prontuário, tipo de vaga, canal e encaixe; a fonte nova **Remarcações**, com o motivo, o canal e quem
  remarcou; **Vagas e cotas** pela linha do dia da agenda, com as reservas por unidade solicitante); dos 4 índices
  ficaram 3, conferidos de novo com `EXPLAIN ANALYZE`; o modelo salvo com campo que saiu abre com o aviso de ajuste, sem
  erro. Testes novos: a migração sobre um banco na `0036` com dados (nenhuma linha da agenda muda) e do zero, e as
  fontes da agenda (vagas do dia, códigos, remarcações, conferência e o escopo da unidade solicitante).
- Verificação e correção da integração (10/12/2026): 1 achado grave (o PDF cortava a data e a hora nas colunas padrão,
  como as da fonte Remarcações) e 14 menores. Corrigidos o grave e 12 menores, com testes: o PDF com a largura mínima
  de cada coluna e o título em até duas linhas, o subtotal que passa de página com o cabeçalho do grupo, o "Sem Agenda"
  de todo tipo, a "Qtde Agendamentos" do AG07 pela seção 13 da agenda, a remarcação importada entre unidades, o tipo de
  vaga da instituição pelo nome, a lista de unidades sem a externa, o nome antigo do campo e o lugar de cada erro no
  construtor, o link de Relatórios sem a busca antecipada e os testes de memória da importação. Os 2 restantes (a
  consulta de conferência fora do repositório e o índice do git) ficam para a entrega 4 e a publicação. Tipos sem erro;
  suítes completas: bibliotecas 63 arquivos e 625 testes, web 52 arquivos e 733 testes, API 118 arquivos e 1.018 testes.
- Falta: os sete AG registrados e conferidos com os PDFs do legado (entrega 4), a IA que gera a especificação na
  entrega 6 e os dados que vêm da entrega 3 (código do atendimento e atendimento realizado). Pendências em
  [`PENDENCIAS.md`](PENDENCIAS.md) (Publicação, motor de relatórios).

**Publicação (10/12/2026):** conferida antes de publicar, das 3h58 às 4h15 de Brasília: tipos sem erro; 2.376 testes em
233 arquivos (bibliotecas 625, web 733, API 1.018), todos passando; exportação estática gerada. Ensaio da partida como
na publicação: a instituição de demonstração criada do zero na `0036` e a API nova aplicando a `0037` sobre ela, com os
dados. Teste de fumaça com a API compilada e a exportação estática servida como no Worker: 27 telas de 13 papéis e, com a
gestão da UBS Centro, a tela `/relatorios` com as duas abas, as 7 fontes executadas, a exportação em PDF, XLSX e CSV e as
10 execuções no histórico. O pedaço com o zod baixou só em `/relatorios`. A `0037` entrou em `migracoes-publicadas.json`.

### Entrega 3, Atendimento e Encaminhamentos (feita e publicada em 12/12/2026)

Feita sobre o desenho de [`ATENDIMENTO.md`](ATENDIMENTO.md) (revisado em 10/12/2026), com as respostas da rodada 4 (o
que muda e o que fica em [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md)): a API em duas etapas (o atendimento e os fluxos),
as telas em duas, e a importação do histórico. A migração é a `0038_atendimento` (nova, escrita à mão; a `0035` fica sem
uso), travada em `migracoes-publicadas.json` na publicação. Verificada em três frentes (dados, telas e legado),
corrigida no mesmo dia e reverificada até não sobrar grave da entrega.

**O que já pode ser usado:**

- **Gerar atendimentos** (`/atendimentos/gerar`): os agendados do dia com a situação de cada um, busca e filtros
  rápidos; a chegada em lote (até 200 de uma vez, cada uma na sua transação) ou pela linha; desfazer a chegada; a
  chegada tardia de quem levou falta hoje; o comprovante de comparecimento na linha; o fechamento do dia, com prévia,
  que lança as faltas de quem não chegou (refazer só lança o que falta).
- **Atendimento** (`/atendimentos` e `/atendimento`): procedimentos realizados pela SIGTAP (nome ou código), com a
  crítica pré-glosa enquanto digita; CID-10 por nome ou código (a tabela oficial do DATASUS, que a gestão carrega);
  receita, pedido de exames, atestado e comprovante impressos sem certificado; cancelar o atendimento aberto por
  engano; registro com data passada (até 7 dias, com o motivo e a marca "Registrado depois"); o "realizado"
  (encerrado com registro assinado e nada com o preceptor), que a produção e os relatórios da entrega 4 contam. A
  enfermagem encerra os próprios atendimentos e pede exames.
- **Acadêmico e preceptor**: o papel Acadêmico (estágio supervisionado) só vê o atendimento que conduz; o registro vai
  ao preceptor, que confere, devolve com comentário ou valida e assina na Validação (`/atendimentos/validacao`); a
  gestão habilita os preceptores e o preceptor padrão na lotação.
- **Encaminhamentos** (no atendimento e em `/encaminhamentos`): catálogo de destinos (as 13 especialidades com
  protocolo já vêm como destinos externos; a gestão cadastra os internos e os serviços); o interno marca direto na
  agenda de outra especialidade da UNIRG; o externo imprime a guia de referência para a regulação do município (SISREG)
  e fica para o acompanhamento (marcação fora, realização e contrarreferência); busca por pessoa, protocolo e período.
  A regulação própria (REG-1 a REG-4) continua como está; a chave `regulacaoEnabled`, desligada na UNIRG ao publicar,
  tira-a do menu e do atendimento.
- **Recepção**: a aba Comprovantes, com os atendimentos de hoje.
- **Migração do legado**: atendimentos e encaminhamentos, com prévia, de-para da situação e do destino, aplicação
  idempotente e conferência ([`MIGRACAO.md`](MIGRACAO.md)).

**Correções da verificação (12/12/2026):** 6 achados graves e 12 menores. Corrigidos 5 graves, com teste regular que
falha no código de antes e passa no de agora: o CID principal do encerramento (a recepção, a gestão e o acadêmico o
gravavam e abriam a notificação compulsória em nome deles; agora só o médico e a equipe multiprofissional o informam);
a lista de documentos, que entregava à recepção os exames pedidos e os remédios da receita; o comprovante, que a
recepção não conseguia imprimir em nenhuma tela; o motivo do encaminhamento, que vinha do atestado; e a regra do "Não
Compareceram" do AG09, acertada com o legado. O grave restante (as visões dos relatórios publicadas contam o
atendimento encerrado como executado, inclusive o do acadêmico que o preceptor não validou) fica com a entrega 4, que
refaz as visões; até lá é risco conhecido, com pergunta em [`PENDENCIAS.md`](PENDENCIAS.md). Dos menores, corrigidos a
marca "Registrado depois" nos PDFs, a guia numa folha só nos casos comuns, o foco depois das ações em Gerar atendimentos
e na Validação, o rótulo da data do acompanhamento, os testes e a formatação, e a documentação; ficaram o motivo da
troca de preceptor, que não é gravado, o código do atendimento no construtor (entrega 4) e a contrarreferência do
interno (backlog).

**Verificação das correções (12/12/2026):** tipos dos pacotes, da API e da web sem erro; formatação conferida nos
arquivos de código novos e alterados; suítes completas: bibliotecas 64 arquivos e 675 testes, web 57 arquivos e 878
testes, API 130 arquivos e 1.112 testes, todos passando.

**Reverificações e correções seguintes (12/12/2026):** duas reverificações, mais três correções e uma verificação
independente da última. Corrigidos, cada um com teste regular que falha no código de antes e passa no de agora: o CID
pré-preenchido no encaminhamento, no encerramento e no atestado (vinha de qualquer registro; agora vem do mesmo registro
que dá o motivo); a evasão marcada por quem só fecha o dia no atendimento que virou internação (o leito ficava ocupado);
a alta do leito depois da evasão marcada pelo médico, que virava alta realizada; o "quem encerrou" na alta e na
internação em outra unidade; o foco da Validação depois do último registro da fila; e as travas da alta com a
transferência de leito, da internação dupla da mesma pessoa e da classificação de risco que reabria o atendimento
encerrado. A verificação da última correção achou quatro falhas de trava antigas em Leitos e na central de leitos,
iguais às do código já publicado e fora da Fase 1: ficaram em [`PENDENCIAS.md`](PENDENCIAS.md).

**Publicação (12/12/2026):** conferida antes de publicar, das 22h28 às 22h37 de Brasília: tipos sem erro; 2.687 testes
em 251 arquivos (bibliotecas 676, web 881, API 1.130), todos passando menos um, o dos indicadores da APS, que falha das
21h à meia-noite de Brasília pelo defeito de data já registrado em [`STATUS.md`](STATUS.md) (fora da entrega);
exportação estática gerada. Ensaio da partida como na publicação: a demonstração criada na `0037` com o código
publicado e a API nova aplicando a `0038` sobre ela, sem perder dados (a demonstração ganha a acadêmica e as 13
especialidades como destinos externos). Teste de fumaça com a API compilada e a exportação estática servida como no
Worker: 43 telas, entre elas Gerar atendimentos, Encaminhamentos, a Validação do preceptor e os Atendimentos da
acadêmica, também a 375 px. A `0038` entrou em `migracoes-publicadas.json`.

**O que falta para o uso real do atendimento:**

- Criar a UNIRG em produção com o roteiro atualizado, que já desliga a regulação própria (`regulacaoEnabled: false`).
- Antes do primeiro atendimento: a carga da CID-10 do DATASUS, os destinos internos do catálogo, os preceptores
  habilitados e as lotações dos acadêmicos; antes de importar o histórico, as visões da entrega 4.

### Entrega 4, Relatórios fixos AG02 a AG09 (feita e publicada em 13/12/2026)

Feita em três etapas (o modelo e o motor, as definições dos sete AG e a tela) sobre o motor publicado em 10/12/2026,
com as respostas do usuário (o que muda e o que fica em [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md)) e a migração
`0039_relatorios_ag` (nova, escrita à mão, só views e o GRANT; travada em `migracoes-publicadas.json` na publicação).
Verificada em três frentes (dados, telas e paridade com o legado), corrigida no mesmo dia e reverificada sem achados. O desenho de cada AG está
em [`RELATORIOS.md`](RELATORIOS.md) ("Os AG do legado").

**O que já pode ser usado:**

- Aba **Relatórios** de `/relatorios`, com busca (pelo código, pelo título e pelos nomes que a recepção usa:
  "pendentes", "faltosos", "cotas", "reagendamento", "conferência"): os sete AG do "Gestão da Saúde", AG02
  (Agendamentos por Unidade), AG03 (por Data), AG04 (Cotas), AG05 (por Data e Hora), AG07 (Marcadas x Realizadas),
  AG08 (Reagendamento, desenhado nesta fase) e AG09 (Conferência de Agendamentos e Atendimentos), com os filtros, os
  grupos, as colunas, os subtotais, os totais, as quebras de página e a orientação do legado.
- O formulário de cada um com os rótulos do legado ("Dt. Agendamento", "Dt. Digitação", "Período", "Período
  Solicitado"); o AG02 e o AG03 abrem nos pendentes (Agendado e Confirmado).
- O resultado na tela e em PDF (cabeçalho com a instituição, o título, os filtros, a emissão e "Página X de Y"; rodapé
  com o usuário), XLSX e CSV, com os mesmos números; a gestão vê a rede, e a recepção, a unidade da sessão (o AG02 sem
  o CPF de quem marcou).
- As regras de contagem: o remarcado conta só na data nova; o executado é o atendimento realizado; o "Não
  Compareceram" do AG09 é o agendado que não virou atendimento; o AG05 e a "Qtde Agendamentos" do AG07 contam o
  cancelado, como o legado; o AG04 lista os dias de agenda, com as utilizadas sem o cancelado, o remarcado e o encaixe,
  e o restante, que pode ficar negativo. O construtor passa a contar o executado pelo atendimento realizado e ganha o
  código e o resultado do atendimento.

**Correções da verificação (13/12/2026):** 3 achados graves, corrigidos, cada um com teste regular que falha no código
de antes e passa no de agora: o AG09 na tela perdia o grupo sem linha visível dentro de outro sem linha (o "Sem
profissional" com o dia de agenda) quando os dois caíam em páginas diferentes; o AG04 listava todo dia do horizonte da
agenda, com o fim de semana e o dia fora da grade a 0 cotas (um ano de 36 agendas passava do teto da tela); e a
especificação gravada da conferência mudava de sentido com a `0039` (o modelo salvo e o histórico passavam a contar o
dia de agenda). Dos menores, corrigidos os títulos dos totais e da data no XLSX e no CSV (os do legado), o separador do
telefone e do código sem o valor seguinte, o foco ao abrir e ao voltar do relatório, o aviso ao repetir um AG pelo
histórico, a conferência da importação do legado com a regra do AG07 e a documentação com a regra antiga
([`AGENDA.md`](AGENDA.md), [`ATENDIMENTO.md`](ATENDIMENTO.md) e [`MIGRACAO.md`](MIGRACAO.md)). Ficaram, em
[`PENDENCIAS.md`](PENDENCIAS.md) (entrega 4): repetir um AG com todos os filtros, o nome da especialidade com CBO fora
das sugestões, o "Sem profissional" na aba Totais do XLSX, os filtros do detalhe no construtor e a memória do PDF
grande.

**Verificação das correções (13/12/2026, das 2h45 às 2h54 de Brasília, cluster de testes UTF8):** tipos dos pacotes, da
API e da web sem erro; formatação conferida nos arquivos de código novos e alterados; suítes completas: bibliotecas 64
arquivos e 688 testes, web 58 arquivos e 903 testes, API 132 arquivos e 1.163 testes, todos passando.

**Reverificação (13/12/2026):** uma verificação independente das correções, sem achado novo; no volume de um ano da
UNIRG, o AG09 sem grupo perdido entre as páginas (o PDF de 1.661 páginas em 1,8 s) e o AG04 com os 900 dias de agenda (o
PDF de 22 páginas).

**Publicação (13/12/2026):** conferida antes de publicar, das 3h31 às 3h41 de Brasília: tipos sem erro; 2.754 testes em
254 arquivos (bibliotecas 688, web 903, API 1.163), todos passando; exportação estática gerada. Ensaio da partida como
na publicação: a API nova aplicando a `0039` sobre a demonstração na `0038`, com o retrato do banco antes e depois: só
as quatro views mudaram (as colunas de antes na mesma ordem e as novas no fim), sem mudar nenhuma linha das tabelas,
índice, restrição ou permissão. Conferência pela API, como no Worker: os sete AG na lista e na busca ("pendentes",
"faltosos", "cotas", "reagendamento", "conferência"), cada um gerado com um ano de período, o AG09 em PDF, XLSX e CSV, o
AG04 em PDF e o AG07 em XLSX, a recepção com o AG02 da unidade dela sem o CPF de quem marcou e a acadêmica sem acesso
aos relatórios. Teste de fumaça com a API compilada e a exportação estática servida como no Worker: 44 telas e seis AG
gerados na tela e baixados em PDF (o AG09, o AG04, o AG07 e o AG02 da gestão, o AG09 também a 375 px; o AG02 e o AG05 da
recepção). A `0039` entrou em `migracoes-publicadas.json`.

**O que falta para o uso real dos relatórios:**

- Criar a UNIRG em produção (o roteiro de criação) e importar o histórico da agenda e dos atendimentos, que os AG
  passam a mostrar.
- Conferir os AG com quem usa os relatórios nas primeiras semanas (o AG08 em especial) e responder às perguntas que
  ficaram em [`PENDENCIAS.md`](PENDENCIAS.md) (o código de quem não veio do legado e o escopo da unidade que pede o
  agendamento).

### Entrega 5, Construtor dinâmico (feita e publicada em 13/12/2026)

Feita em três etapas (o modelo e o motor, a tela e a demonstração) sobre o construtor publicado em 10/12/2026, com as
decisões do orquestrador (em [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md)) e a migração `0040_construtor` (nova, escrita
à mão, só views, o GRANT e os comentários; travada em `migracoes-publicadas.json` na publicação). Verificada em três
frentes (dados, telas e cobertura das telas das entregas 1 a 3), corrigida no mesmo dia, reverificada e corrigida de
novo (o PDF do construtor, duas vezes) e reverificada uma última vez, sem achado. O contrato está em
[`RELATORIOS.md`](RELATORIOS.md) (decisões 73 a 85).

**O que já pode ser usado:**

- A fonte **Encaminhamentos** no construtor: os encaminhamentos feitos no atendimento (entrega 3), com a situação e a
  ordem da tela (o interno segue o agendamento no fim da cadeia das remarcações), o destino, a via, a prioridade, os
  prazos (dias até o agendamento e até a realização), o agendamento do interno (a data, o código, a agenda e o
  profissional), a marcação fora e a contrarreferência, sem nenhum texto; o CID só para quem lê o prontuário. A unidade
  vê os enviados por ela e os recebidos nela, como a tela de Encaminhamentos; a rede, só com a permissão da rede.
- A fonte da regulação passa a se chamar **Solicitações à regulação** e some do catálogo com a regulação própria
  desligada: os modelos salvos dela ficam na lista, com o aviso, e voltam a rodar quando a regulação volta.
- **Atendimentos** com o acadêmico, a revisão do preceptor (com o acadêmico, aguardando, devolvido, validado), quem
  validou e quando, a situação da lista, o realizado em, quem encerrou, o lançado com data passada, a soma dos
  procedimentos, a agenda do agendamento e o importado. **Pessoas** com a fonte do óbito, quando a situação mudou e os
  campos codificados do cadastro (etnia, nacionalidade, escolaridade, situação no mercado de trabalho, ocupação e
  situação de rua).
- Os relatórios que a gestão pede no dia a dia montados no construtor, salvos e compartilhados: encaminhamentos por
  destino e situação, atendimentos por acadêmico e revisão do preceptor, faltas por profissional e pessoas por situação
  do cadastro, na tela e em PDF, XLSX e CSV com os mesmos números.
- Na tela: os campos em grupos (o registro, as datas, as unidades, os profissionais, o paciente e os dados clínicos);
  o aviso antes de baixar em PDF quando as colunas não cabem ou quando valores diferentes sairiam iguais; os filtros do
  detalhe dos modelos (mostrar, editar e tirar); o "hoje" que vira à meia-noite; e, no PDF, a lista longa dos filtros
  numa faixa antes dos títulos das colunas e a enumeração e o protocolo com a largura do valor (inteiros, ou ao menos
  sem dois valores iguais).
- A demonstração com destinos internos e externos e encaminhamentos sintéticos nas oito situações: a carga do zero os
  cria, e a complementação, a cada partida, só na demonstração que não tem encaminhamento nem destino da gestão.
- Desempenho no volume da UNIRG (um ano de seis unidades: 45 mil agendamentos, 37 mil atendimentos, 12 mil
  encaminhamentos e 30 mil pessoas): toda consulta medida abaixo de 0,3 s, sem índice novo (o motor desliga o JIT na
  transação de cada relatório).

**Correções da verificação (13/12/2026):** nenhum achado grave. Dos menores, corrigidos: o foco que caía no começo da
página ao baixar pelo teclado, quando a API recusava a prévia e depois de Repetir pelo histórico; o CBO dos
Encaminhamentos, que passa a se chamar "CBO do destino"; os campos que as telas mostram e as fontes não tinham (os
campos codificados da pessoa, que um motivo errado nos documentos deixava de fora; a agenda e o importado nos
atendimentos; a agenda e o profissional do agendamento nos encaminhamentos); e os documentos que ainda descreviam a tela
de antes. Ficaram, em [`PENDENCIAS.md`](PENDENCIAS.md) (entrega 5): o rótulo longo de enumeração e o código comprido
cortados no PDF (resolvido na correção 2, abaixo), a realização antes da emissão aceita no acompanhamento do
encaminhamento externo, o teste de navegador do foco e o que as telas mostram e ficou de fora das fontes (a gestão diz
o que falta).

**Verificação das correções (13/12/2026, das 9h14 às 9h23 de Brasília, cluster de testes UTF8):** tipos dos pacotes, da
API e da web sem erro; formatação conferida nos 45 arquivos de código novos e alterados; suítes completas: bibliotecas
64 arquivos e 692 testes, web 59 arquivos e 929 testes, API 137 arquivos e 1.203 testes, todos passando. A medida do
desempenho, refeita com os campos da correção no volume da UNIRG, ficou abaixo de 0,3 s ([`RELATORIOS.md`](RELATORIOS.md),
"Migração `0040_construtor`").

**Reverificação e correção 2 (13/12/2026):** a reverificação achou um grave: o PDF do construtor e dos modelos cortava,
sem aviso, valores dos campos e da fonte novos até saírem iguais ("Ensino fundamental EJA…" para as séries iniciais e as
finais da escolaridade; "ENC-2026-00…" em todo protocolo de Encaminhamentos com 10 colunas). Corrigido: no layout do
construtor, a enumeração pede a largura do maior rótulo (até 1/4 da página) e, no mínimo, a em que nenhum rótulo sai
igual a outro, e o código de formato fixo (o protocolo, o código SIGTAP), a do maior valor; sem espaço nem para isso, o
construtor avisa antes de baixar. O PDF dos AG saiu igual ao validado com o legado. Ficou em
[`PENDENCIAS.md`](PENDENCIAS.md) (entrega 5) o aviso, que não prevê os tipos de vaga cadastrados pela instituição
(resolvido na correção 3, abaixo).
Verificação (das 12h14 às 12h23 de Brasília): tipos dos pacotes, da API e da web sem erro; formatação conferida nos 45
arquivos de código da entrega; suítes completas: bibliotecas 64 arquivos e 693 testes, web 59 arquivos e 930 testes,
API 137 arquivos e 1.214 testes, todos passando.

**Reverificação 2 e correção 3 (13/12/2026):** a reverificação 2 achou um grave: com tipos de vaga cadastrados pela
instituição de nome longo e começo igual ("Fisioterapia - avaliação" e "Fisioterapia - sessão"), o PDF do construtor
dividia a página inteira só pelos títulos (o tipo saía "Fisiote…" nos dois, e a situação e a faixa etária também
saíam cortadas), e o aviso da tela, que contava só os tipos do sistema, dizia que as colunas cabiam. Corrigido: o
construtor e a aba Modelos leem a lista dos tipos de vaga e contam o mesmo que o PDF da API; e, quando os valores sem
colisão não cabem juntos, as colunas abrem mão deles uma a uma (a que pede mais largura primeiro): só essa sai
cortada, com o aviso, e as outras ficam legíveis. O PDF dos AG saiu igual. Verificação (das 13h29 às 13h38 de
Brasília): tipos dos pacotes, da API e da web sem erro; formatação conferida nos 45 arquivos de código da entrega;
suítes completas: bibliotecas 64 arquivos e 697 testes, web 59 arquivos e 931 testes, API 137 arquivos e 1.217
testes, todos passando.

**Reverificação 3 (13/12/2026):** uma verificação independente da correção 3, sem achado. Em 36 relatórios sorteados
com tipos de vaga da instituição (de 8 a 22 colunas), o PDF da API cortou exatamente o que a tela previu, com o aviso
nos 14 em que valores saíam iguais; a fonte Encaminhamentos e os campos novos de Atendimentos bateram com a conta feita
direto nas tabelas; com a regulação desligada, a fonte saiu do catálogo e a execução, a exportação e os modelos dela
foram recusados; e a complementação da demonstração, rodada duas vezes seguidas e três ao mesmo tempo, não duplicou
nada. Suítes completas: bibliotecas 64 arquivos e 697 testes, web 59 arquivos e 931 testes, API 137 arquivos e 1.217
testes, todos passando.

**Publicação (13/12/2026):** conferida antes de publicar, das 14h12 às 14h21 de Brasília: tipos sem erro; 2.845 testes
em 260 arquivos (bibliotecas 697, web 931, API 1.217), todos passando; exportação estática gerada. Ensaio da partida
como na publicação, com o retrato do banco antes e depois: a API nova aplicando a `0040` sobre a demonstração na `0039`
mudou só as views de pessoas e atendimentos (as colunas de antes na mesma ordem e as novas no fim) e criou a dos
encaminhamentos, com a leitura do BI só nela, sem mudar nenhuma linha das tabelas, índice ou restrição; a
complementação da demonstração incluiu os 5 destinos e os 13 encaminhamentos sintéticos (com os agendamentos e os
atendimentos deles) sem mudar nem apagar nenhuma linha, e a segunda partida não mudou nada. Conferência pela API, como
no Worker: o catálogo da gestão com a fonte Encaminhamentos e as Solicitações à regulação; os 13 encaminhamentos nas
oito situações, no sintético e no analítico, em PDF, XLSX e CSV (o CSV com as mesmas 13 linhas); os atendimentos pela
revisão do preceptor; os sete AG na lista, na busca e gerados com um ano de período; a recepção com o AG02 da unidade
dela; e a acadêmica sem acesso aos relatórios. Teste de fumaça com a API compilada e a exportação estática servida como
no Worker: 44 telas, os seis AG gerados na tela e baixados em PDF e o construtor com as fontes Encaminhamentos (a
375 px) e Atendimentos, com a prévia e o PDF baixado. A `0040` entrou em `migracoes-publicadas.json`. Em produção, a
complementação criou 10 dos 13 encaminhamentos de exemplo (os que pedem horário livre nas agendas de Cardiologia e
Oftalmologia da demonstração ficaram de fora, como o roteiro prevê).

**O que falta para o uso real do construtor:**

- Criar a UNIRG em produção e importar o histórico da agenda e dos atendimentos, que o construtor passa a mostrar.
- A gestão dizer, nas primeiras semanas de uso, o que falta nos relatórios entre o que as telas mostram
  ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 5).

### Entrega 6, IA para saída de dados (feita em 13/12/2026 e publicada em 14/12/2026)

Feita em três etapas (o motor; a tela; a saída do BI, com a demonstração e a avaliação), com as decisões do orquestrador
(em [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md)) e a migração `0041_relatorios_ia` (nova, escrita à mão: só a tabela
`report_ai_requests` e os índices dela; travada em `migracoes-publicadas.json` na publicação). Verificada em três
frentes (segurança, tela no navegador e qualidade da IA) e corrigida no mesmo dia. O contrato está em
[`RELATORIOS.md`](RELATORIOS.md) ("IA que monta a especificação", decisões 86 a 100). Neste ambiente não há chave do
provedor: os testes usam respostas roteirizadas (`FakeLlmClient`), que passam pelo mesmo esquema, pela mesma
conferência, pelo mesmo registro e pela mesma trilha; o uso de verdade depende da instituição (abaixo).

**O que passa a ser usado (quando a instituição ligar a IA dos relatórios):**

- Na aba Relatórios Personalizados, o painel **"Montar com a IA"**: quem monta relatórios (a gestão) descreve o que
  quer em português ("faltas por profissional no mês passado", "encaminhamentos aguardando vaga por destino") e a IA
  preenche o construtor com a fonte, as colunas, os filtros, o período, os grupos e os totais, com um título e uma
  explicação curta. O que só a pessoa sabe (a profissional citada pelo nome, a agenda) vem como pendência, marcada no
  lugar dela no construtor. A pessoa confere, gera a prévia, baixa em PDF, XLSX ou CSV e salva como modelo, como no
  construtor; a recepção, que não monta relatórios, não tem o painel.
- A IA nunca executa nada, nunca escreve SQL e nunca vê linha de dado: a especificação passa pela mesma validação, só
  com os ids das unidades e dos tipos de vaga que foram na mensagem, e a execução usa as permissões e o escopo de quem
  pede. Ao modelo vão o catálogo de quem pede (os nomes e as descrições dos campos), a data, as unidades (o nome, o
  CNES e o código do sistema anterior) e os tipos de vaga e o pedido, com CPF, CNS, telefone e e-mail trocados por
  marcadores (o valor volta só no filtro). A tela avisa para não escrever nomes de pacientes.
- Cada pedido fica registrado (`report_ai_requests`, com o texto mascarado) e na trilha encadeada
  (`relatorio.ia_montar`, com o hash do pedido), e cada execução do que a IA montou leva ao pedido. Limites: 20 pedidos
  por pessoa por hora e 300 por instituição por dia.
- O BI conversacional, que aceitava SQL vindo do navegador, saiu (isso vale desde a publicação, com a IA ligada ou
  não): nenhuma rota recebe SQL, o item saiu do menu e o endereço antigo `/bi` abre os Relatórios Personalizados (com o
  painel, quando a IA está disponível).
- A chave `iaRelatoriosEnabled` nasce desligada na instituição nova e fica desligada na UNIRG; a demonstração a liga.
  Sem a chave do provedor no servidor, o painel aparece desativado, com a mensagem. Fora da produção, a API pode usar o
  modelo simulado (`OMNI_AI_SIMULADO=1`), que monta os pedidos de exemplo.

**Correções da verificação (13/12/2026):** quatro graves, corrigidos: a máscara deixava passar ao provedor e ao registro
o CPF com espaços, o CNS com hífens e o telefone em formatos comuns ("63 9 8765-4321", "3212-3456"); agora cada número
do pedido é lido como grupos de dígitos e classificado pelos formatos do CPF, do CNS e do telefone (com os DDDs) e pelo
rótulo antes dele, e na dúvida mascara. A resposta do modelo com um caractere nulo na chave da fonte fazia a gravação
falhar (400, o pedido ficava "em andamento" e sem trilha): agora dá 422 "a IA não montou", com o registro e a trilha, e
uma falha ao gravar o fechamento fecha o pedido como falho, também com a trilha. O mês citado sem o ano saía no ano
errado na virada ("dezembro" pedido em janeiro, "janeiro" pedido em dezembro): o prompt resolve pelo que o pedido conta
(o que já aconteceu, na ocorrência mais recente; o que vai acontecer, na próxima) e diz o ano na explicação. Dos
menores, corrigidos: o filtro por um id que não veio da mensagem (a profissional com id inventado, a unidade fora do
escopo da recepção) montava um relatório que sairia vazio, e agora volta à correção; o código de 11 dígitos depois de
"código", "protocolo" ou "prontuário" saía como CPF; o pedido da fila sem período ficava só no mês atual (agora, os
últimos 24 meses, com um exemplo no prompt); na tela, o foco depois de "Tentar de novo", o Esc fora do campo, o painel
que continuava depois de "Salvar como modelo" (um pedido novo trocava o modelo sem perguntar), o subtítulo que falava da
IA com o painel desativado e o texto longo do modelo que fazia a página rolar de lado no celular; e os documentos (os
tamanhos do prompt, o interruptor geral da IA, as menções ao BI e as decisões da tela). A avaliação ganhou três casos (o
mês sem o ano nas duas viradas e a fila sem período). Ficaram, em [`PENDENCIAS.md`](PENDENCIAS.md) (entrega 6): o par de
números de 4 dígitos ligados por hífen que sai como telefone, o "Cancelar" que só para de esperar, o pedido "em
andamento" quando o processo cai, o nome digitado sem máscara e a avaliação com o modelo de verdade.

**Verificação das correções (13/12/2026, das 18h40 às 18h48 de Brasília, cluster de testes UTF8):** tipos dos
pacotes, da API e da web sem erro; formatação conferida nos arquivos de código novos e alterados; suítes completas:
bibliotecas 65 arquivos e 746 testes, web 61 arquivos e 972 testes, API 141 arquivos e 1.239 testes, todos passando,
menos o teste de carga da importação da vigilância, que falha com a máquina ocupada e passou sozinho. Os testes novos
da correção falham no código de antes (9 nas bibliotecas e 4 na API) e passam no corrigido.

**Segunda correção (reverificação da máscara, 13/12/2026):** um grave, corrigido: o número colado de um PDF, do Word ou
de uma página (o hífen tipográfico, o travessão ou o sinal de menos, " - " ou dois espaços entre os grupos, a quebra de
linha, a tabulação, o espaço fino ou um caractere invisível) ia sem máscara ao provedor e ao registro, também logo
depois de "CPF" ou "cartão SUS". Agora o pedido se normaliza antes da máscara (é o normalizado que vai ao modelo e ao
registro), o hífen e a barra ligam os grupos com ou sem espaços em volta, depois de "CPF" e de "CNS" ou "cartão" os
grupos ligados por qualquer coisa que não seja letra contam até os 11 ou os 15 dígitos, e o CPF e o CNS válidos com
outro separador ("529,982,247,25") viram marcador. Dos menores, corrigidos: o CPF em 4-4-3 saía como um telefone e um
resto, e o e-mail com o apóstrofo, com os sinais que o padrão admite ou com o acento combinado deixava o começo fora
do marcador; e os documentos passaram a dizer o que vai das unidades na mensagem (além do id e do nome, o CNES, o
código do sistema anterior e a situação, como na lista de opções do construtor). Verificação (das 20h05 às 20h16 de
Brasília, cluster de testes UTF8): tipos dos pacotes, da API e da web sem erro; formatação conferida nos arquivos de
código novos e alterados; suítes completas: bibliotecas 65 arquivos e 753 testes, web 61 arquivos e 972 testes, API
141 arquivos e 1.240 testes, todos passando. Os testes novos falham no código de antes (7 nas bibliotecas, entre eles o
de propriedade, em que 6.732 dos 8.712 casos deixavam o número à mostra, 1 na API e a conferência nova do aviso na web)
e passam no corrigido.

**Correções da máscara (14/12/2026):** mais três rodadas, só na máscara do pedido, cada uma com a trava de regressão nos
casos das anteriores ([`RELATORIOS.md`](RELATORIOS.md), decisões 98 a 100). A segunda reverificação achou dois menores
(decisão 98): o intervalo de datas logo depois de "sem CPF de" virava marcador de documento (a data agora nunca é
documento nem telefone), e o celular com o ponto do meio ou o sublinhado entre os grupos, o e-mail com o arroba pequeno
e o CPF de dígito errado com o ponto do meio iam sem máscara. A verificação 1 da máscara achou três graves (decisão 99):
o código (CNES, agenda, CBO, CID, sala) ligado à data ou ao ano virava documento ou telefone e sumia do pedido; o
telefone ou o CNS ao lado da data, do ano ou da quantidade juntava o vizinho; e o fixo com o DDD entre parênteses ou o
+55 cujas metades parecem anos ia sem máscara. A verificação 2 achou dois graves (decisão 100): o rótulo do código
seguido do qualificador do paciente ("agenda do paciente 98765-4321") engolia o telefone e o documento de dígito errado,
que iam sem máscara (regressão da decisão 99), e, depois do rótulo do telefone, o celular colado com o DDD que fecha um
CPF válido virava CPF. Todos foram corrigidos, com os menores baratos e testes novos. A verificação 3 achou 0 graves e
13 menores, em grafias raras, aceitos sem mudar o código: estão no preço da dúvida e no "Não pega" da "Máscara do
pedido", com testes que afirmam a saída de hoje, e se revisam com a avaliação do modelo de verdade, antes de ligar
`iaRelatoriosEnabled` na UNIRG. Ficam em [`PENDENCIAS.md`](PENDENCIAS.md) (entrega 6) os 13 casos raros e dois casos
aceitos na correção da verificação 2: o CNES ou o CBO seguido do ano sem o rótulo do código, que sai como telefone, e o
número com cara de telefone logo depois do rótulo do código, que vai como veio.

**Publicação (14/12/2026):** conferida antes de publicar, das 4h36 às 4h53 de Brasília: tipos sem erro; 2.994 testes em
267 arquivos (bibliotecas 781, web 973, API 1.240), todos passando; exportação estática gerada; o build da Cloudflare
reproduzido num checkout limpo do commit (instalação, exportação e API). Ensaio da partida como na publicação, com o
retrato do banco antes e depois: a API nova aplicando a `0041` sobre a demonstração na `0040` criou só a tabela
`report_ai_requests` (vazia) e os índices dela, sem mudar nenhuma linha das tabelas; a partida ligou
`iaRelatoriosEnabled` na demonstração, e a segunda partida não mudou nada. Conferência pela API, como no Worker e sem a
chave do provedor: o catálogo com a IA indisponível (`SEM_PROVEDOR`), a rota nova com 503 sem gravar, as rotas antigas
do BI com 404, a recepção sem o painel (`SEM_PERMISSAO`) e a acadêmica sem acesso aos relatórios. Teste de fumaça com a
API compilada e a exportação estática servida como no Worker: sem a chave, 56 verificações (as telas da fase e, como a
demonstração tem todos os módulos, 16 telas de fora da fase; os AG e o construtor com a prévia e o PDF; o `/bi` levando
aos Relatórios Personalizados e o painel desativado com o motivo, também a 375 px); com o modelo simulado, 10 (montado,
prévia e PDF, o CPF com marcador e de volta no filtro, fora do escopo, esclarecer, provedor fora, recusa e cancelar com
o Esc). A `0041` entrou em `migracoes-publicadas.json`. Em produção, as mesmas conferências pela API e as da entrega 5
passaram, com 28 verificações no navegador (gestão, acadêmica e recepção).

**O que falta para o uso real da IA dos relatórios:**

- A instituição decidir quem contrata a chave do provedor e o encarregado de dados aprovar o envio do catálogo e do
  pedido mascarado ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 6 e linha Transversal).
- Antes de cadastrar a chave, desligar as duas IAs da demonstração, que tem a senha pública (`aiEnabled` e
  `iaRelatoriosEnabled`), e de novo se ela for recriada: a chave vale para o servidor inteiro.
- Com a chave, rodar a avaliação com o modelo de verdade (36 pedidos no jeito da UNIRG, para a gestão e a recepção),
  rever com ela os casos aceitos da máscara e, com o resultado, ligar `iaRelatoriosEnabled` na UNIRG pela plataforma
  ([`PUBLICACAO.md`](PUBLICACAO.md), "IA dos relatórios").

### Entrega 7, Pendências da equipe (feita em 22/12/2026 e publicada em 23/12/2026)

As pendências que dependiam só da equipe, do inventário do fim da fase: as das entregas 1 a 5 em
[`PENDENCIAS.md`](PENDENCIAS.md) (66, 67, 68, 92, 94, 113, 116, 152, 153, 154, 178, 179, 181 e 204) e, do critério 2, o
aviso de erro e a suíte no navegador; e mais o teto da carga da SIGTAP, achado na revisão da leitura do XLSX. Feita em
frentes (banco; relatórios; atendimento e encaminhamentos; logotipo; leitura do XLSX; importação do legado; avisos e
lista de espera; suíte no navegador; carga da SIGTAP), cada uma com desenho, crítica, implementação, revisão e
correção (a da SIGTAP, sem desenho nem crítica, partiu do achado), com as decisões em
[`DECISOES-FASE-1.md`](DECISOES-FASE-1.md) (entrega 7) e duas migrações novas, escritas à mão: a
`0042_pendencias_da_equipe` (só as tabelas `encounter_events` e `institution_logo`) e a `0043_chave_do_nome` (a função
da chave do nome e o recálculo das chaves que mudam). São duas porque o executor para na primeira falha: se a `0043`
falhar (pela espera da trava em `patients` ou por um impasse), a `0042` já entrou, a API nova funciona e a `0043` volta
na próxima partida. As duas entram em `migracoes-publicadas.json` na publicação.

**O que passa a ser usado (depois da publicação):**

- **Busca de pessoas** (PENDENCIAS-66): a mãe e o nome social com letras como ś, š e ć são achados como o nome civil,
  pela regra de `personNameKey`; as letras sem decomposição (ł, ø, æ...) seguem achadas só pela grafia exata, como no
  nome civil ([`PESSOA.md`](PESSOA.md)).
- **Importação do legado** ([`MIGRACAO.md`](MIGRACAO.md)): o CPF e o CNS saem escondidos nos exemplos e nos cabeçalhos
  da estrutura e no mapeamento guardado; os exemplos são apagados com o arquivo; cada leitura do detalhe vai para a
  trilha; e a expiração de 7 dias roda de hora em hora na tarefa periódica `migracao`, sem depender de alguém abrir a
  tela (PENDENCIAS-67; o prazo de guarda do que fica depois da importação passou para o encarregado de dados). O XLSX
  é lido por um leitor de zip próprio, com tetos de linhas, colunas e textos: os três casos da crítica (a planilha
  montada para prender o processo) são recusados em menos de meio segundo, e a legítima de 400 mil linhas dá o mesmo
  resultado, no mesmo tempo de antes (PENDENCIAS-68). A reimportação guarda a data e o motivo do cancelamento do
  legado, que vão para o `REMARCADO` da origem ligada na mesma aplicação (PENDENCIAS-94).
- **Lista de espera** (PENDENCIAS-92): o item com a vaga oferecida diz qual (o dia, a hora e a agenda; na agenda por
  ordem de chegada, o turno), para a recepção falar na ligação ([`AGENDA.md`](AGENDA.md)).
- **Avisos** (critério 2): o erro fica até a pessoa fechar (× ou Esc) e é anunciado uma vez, com prioridade; o sucesso
  e a informação ficam 5 s; o × e o Esc do aviso não fecham o diálogo nem a gaveta; a pilha sobe acima dos rodapés
  fixos e do rodapé do diálogo; o foco volta a quem o tinha; e os avisos saem na saída, no 401 e na troca de lotação (o
  texto pode ter nome de paciente, e o computador da recepção é compartilhado).
- **Acessibilidade das telas** (critério 2; PENDENCIAS-113 e 154): seis correções que a suíte no navegador achou (o
  contraste do aviso de acesso restrito, na tela de entrada, o nome do botão da busca e o do Desfazer chegada, o nome da
  célula da semana na ordem do texto visível, os espaços entre os textos da célula e o tamanho dos links do resumo de
  erros do cadastro); a pilha de avisos sobe pela posição da barra fixa, e não pela altura dela (no Gerar atendimentos
  com a lista curta, a barra fica no meio da janela, e a pilha cobria o Registrar chegada), e o fim da página ganha a
  altura da pilha; e, no Gerar atendimentos, o Registrar chegada do lote e o Chegada da linha ficam ocupados sem
  desabilitar enquanto a API responde, com o foco no botão durante o pedido e depois da recusa.
- **Relatórios** ([`RELATORIOS.md`](RELATORIOS.md), decisões 101 a 104): o logotipo da instituição no cabeçalho do PDF,
  que a gestão envia, troca e remove em Administração > Instituição (PNG ou JPEG de até 300 KB e 600 pixels;
  PENDENCIAS-116); o PDF grande cabe na memória da produção (a folha compactada, a recusa pelo peso, com a mensagem que
  aponta o XLSX e o CSV, e um PDF por vez no processo; PENDENCIAS-178); o "Sem profissional" na aba Totais do XLSX do
  AG09 (PENDENCIAS-181); e repetir um AG pelo histórico traz todos os filtros (PENDENCIAS-179).
- **Atendimento e encaminhamentos** ([`ATENDIMENTO.md`](ATENDIMENTO.md)): a troca de preceptor guarda o motivo no
  histórico do atendimento, com a marca "Preceptor trocado" no cabeçalho (PENDENCIAS-152); a guia de referência longa
  não separa a assinatura do rodapé: se não cabem no fim da folha, passam juntos para a seguinte (PENDENCIAS-153); o
  acompanhamento do encaminhamento externo recusa a realização e a data marcada antes do dia da emissão
  (PENDENCIAS-204); e a carga da CID-10 lê o zip com teto (16 MB na soma e até 100.000 linhas por planilha).
- **Carga da SIGTAP** (achado da revisão da leitura do XLSX; [`PENDENCIAS.md`](PENDENCIAS.md), entrega 7): o pacote fora
  dos tetos (o tamanho de cada parte e da soma, as linhas de cada tabela, os caracteres por linha e as colunas do
  layout) é recusado como inválido antes de chegar ao banco, com o motivo na tela e no histórico; a sincronização (o
  botão e a tarefa mensal) reserva a carga do processo, como o envio (com o processo ocupado, fica o ERRO "Não iniciada"
  no histórico), e baixa até 60 MB; e o pacote legítimo dá o mesmo resultado de antes.

**Suíte no navegador** (PENDENCIAS-113 e 154; critério 2): `npm run test:navegador`, fora do `npm test`, gera as telas,
sobe a API dos testes com dados sintéticos e abre o Chromium com o relógio em hoje às 13:00 no fuso da instituição. A
matriz do axe varre as telas da fase (40 estados, com as abas, as gavetas, o editor da grade, o menu do tablet e a troca
de lotação) no computador e nos tablets em pé e deitado, e falha na violação nova, na rolagem lateral e na exceção que
deixa de acontecer; a lista de exceções começou e ficou vazia. Os testes de foco medem o `document.activeElement` nos
relatórios, no Gerar atendimentos e na Validação, e os dos avisos conferem o anúncio, o Esc e o ×, o foco, a pilha sobre
os rodapés de cinco telas com três erros à vista e a saída e o 401 com um pedido em voo. Achou um defeito de verdade: no
Gerar atendimentos com a lista curta, a pilha cobria o Registrar chegada. Desde esta entrega, a suíte roda antes de cada
publicação ([`PUBLICACAO.md`](PUBLICACAO.md), "Atualizações e operação"; como ela sobe, em
[`ARQUITETURA.md`](ARQUITETURA.md)).

**Teto da carga da SIGTAP** (decisão do orquestrador: o faturamento está fora do escopo da fase, mas é a segurança do
processo que a UNIRG vai usar): antes, um zip honesto de uns 64 KB, com 64 MiB de quebras de linha, derrubava a API de
todas as instituições em uns 4 s, pelo upload ou pela sincronização, e a demonstração pública tem usuários com o papel
Faturamento, que faz a carga. Agora a leitura só descompacta as partes que usa, com tetos de tamanho, de linhas, de
caracteres por linha e de linhas × colunas, e a gravação lê os pares em lotes de 2.500. Medido com o heap de 512 MB da
produção: o caso da revisão é recusado em 0,02 s de CPU, sem descompactar, e a carga inteira do pior caso aceito fica em
uns 146 MB acima da base, em uns 24 s. Os tetos ficam a conferir com o primeiro pacote real.

**Teto dos leitores do CNEFE e do CNES** (decisão do orquestrador: os dois leitores estão fora dos arquivos da entrega,
mas são o mesmo defeito dos achados 3 e 4 da revisão do conjunto, já em produção e ao alcance das contas públicas da
demonstração): antes, o zip de 98 KB com uma linha de 100 MB na prévia do CNEFE derrubava a API de todas as
instituições, mesmo com 1 GB de heap, e a planilha de profissionais do CNES com um valor entre aspas de 7,4 milhões de
caracteres (um JSON de 14 MB, dentro do que a rota aceita) também, com o heap de 512 MB. Agora os valores saem de fatias
do texto, com tetos conferidos antes de montá-los: no CNEFE, o CSV até 40 MB, a linha até 4.096 bytes, até 250.000
linhas e até 100 colunas no cabeçalho; no CNES, o registro até 65.536 caracteres e até 50.000 linhas. Medido com o heap
de 512 MB da produção: os dois casos da conferência são recusados em menos de 0,5 s, com menos de 1 MB de heap no CNEFE
e uns 30 MB no CNES (com o JSON do envio). Na correção 7.1 (24/12/2026), a prévia e a aplicação do CNEFE passaram a ler
o arquivo linha a linha (a prévia guarda o arquivo enviado, e a aplicação o relê), as linhas da prévia das planilhas do
CNES foram para o armazenamento, com só as células das colunas conhecidas viradas em texto e o teto baixado para 30.000
linhas, e as prévias e aplicações do território e das planilhas passaram a tomar a vez do processo, como as importações
da vigilância e da migração: no teto aceito, medida na API compilada com o heap de 512 MB da produção, cada uma usa até
uns 110 MB de heap acima da base, e duas delas, de instituições diferentes (as aplicações das planilhas, de prévias
feitas depois da correção 7.1), cabem junto com o orçamento do PDF ([`DECISOES-FASE-1.md`](DECISOES-FASE-1.md)). Nos CSV
públicos do CNEFE de Gurupi, Araguaína e Palmas (de 44 a 149 mil endereços), a leitura nova dá o mesmo resultado que a
da entrega 7; o de Palmas, o maior deles, faz a prévia em menos de 1 s, com uns 35 MB, e a aplicação em uns 6 s, com uns
80 MB pela rota. O município com mais de uns 200 mil endereços passa do teto do CNEFE. A aplicação do CNEFE, que gravava
com o `createMany` e prendia uns 460 MB com 50 mil endereços (o Prisma guarda os argumentos das 100 últimas chamadas),
passou a gravar um INSERT por lote com um vetor por coluna: 230 mil endereços em uns 11 s, e menos de 30 MB presos
depois.

**Revisões e correções:** cada frente passou por uma revisão adversarial e uma correção. Os quatro graves,
corrigidos: na leitura do XLSX, o bloco sem compressão (o XLSX gravado com compressão 0) fazia a leitura parar calada
depois de 1 KB sem saída (a recusa com a mensagem errada ou as linhas perdidas sem erro), e as strings compartilhadas,
limitadas só pela quantidade, derrubavam o processo sem memória (agora com teto em bytes e guardadas fora do heap); o
logotipo animado (APNG), que o pdf-lib abre sem limite (um arquivo de 342 bytes custava 8 s e uns 460 MB a cada PDF);
e, nos avisos, com dois avisos à vista, o × de qualquer um fechava o diálogo ou a gaveta aberta, e o que a pessoa tinha
escolhido ou digitado se perdia. Dos médios e menores, corrigidos: os escapes da máscara dos documentos (o número
exportado como decimal, o CPF de 10 dígitos com máscara, o completado com zeros, os grupos na mesma célula) e o arquivo
sem linha de cabeçalho, cuja primeira pessoa era lida sem trilha e ficava guardada depois do fim; as linhas de 8 MB
presas aos exemplos do envio; a carga da CID-10, que caía com um zip honesto só de quebras de linha (agora conta as
linhas antes de virar texto, com teto menor); no logotipo, também o PNG terminado num pedaço de texto sem o byte nulo
e sem o IEND, que prendia o processo inteiro num laço sem fim, a paleta grande, o segundo IHDR e a prévia que girava a
foto pelo EXIF; a regra da emissão com o ano de menos de 4 dígitos e a mensagem que chamava de emissão o início do
atendimento; a vez do PDF e o aviso "fora da sua lista" sem teste que os exercitasse; e, nos avisos, a pilha que
cobria o botão Marcar do diálogo, o foco que não voltava ao botão e o aviso do próprio 401, que entrava depois da
limpeza e ficava na tela de entrada. A revisão do banco mostrou o impasse possível entre a `0043` e a unificação de uma
pessoa cuja chave muda (o banco desfaz uma das duas, e as duas se refazem sozinhas ou com a repetição), e a equipe
manteve a trava decidida; a dos relatórios, que a vez do PDF no processo fica presa enquanto o PDF espera a vaga da
própria instituição, que ficou como risco a decidir ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 7).

As frentes da suíte no navegador e da carga da SIGTAP, que vieram depois, também passaram por revisão e correção (os
graves acima são das outras frentes). Na suíte, a revisão mostrou três médios: faltava conferir a pilha com três erros à
vista nas telas de rodapé fixo; no Gerar atendimentos, o foco caía no corpo da página depois do erro (o botão
desabilitado perdia o foco), e o teste aceitava isso; e, sem o PostgreSQL dos testes, a suíte ficava verde pulando quase
tudo. Dos menores: a folga que cobria as últimas linhas mesmo quando a pilha cabia embaixo, o foco pelo Tab sob a pilha
com três erros, o anúncio "uma vez" provado só em dois instantes, o estado com um erro e um sucesso à vista sem
varredura e as incompletas do axe sem dizer onde. Os oito foram corrigidos (o botão passou a ficar ocupado sem
desabilitar, e a suíte falha sem o banco), com cada teste novo provado com a tela sabotada. Na carga da SIGTAP, a
revisão achou dois graves (a gravação em lotes de 5.000 derrubava o processo com um pacote dentro dos tetos, e as
colunas largas ou sobrepostas no layout paravam o processo por 60 s e deixavam gravar um nome de 60 MiB), três médios
(as entradas sobrepostas do zip, que parariam a carga da CID-10 por quase uma hora; o CID sem teto, que levava o pior
caso a um 500 sem o ERRO no histórico; e a sincronização sem a reserva da carga nem teto do download) e as mensagens com
bytes crus. Todos foram corrigidos: a gravação passou a INSERTs em lotes de 2.500, sem baixar os tetos de linhas (só o
de bytes da tabela de procedimentos desceu para 24 MiB).

**Verificação:** cada frente rodou os testes dela, os tipos e a formatação dos arquivos que mudou, com os bancos de
teste apagados no fim. Na revisão final do conjunto, três revisores (o código, a segurança e os documentos) acharam 13
problemas, todos corrigidos; os dois graves eram o zip de 16 KB da CID-10 e o CSV de 59 MB da importação do legado, que
derrubavam o processo. Depois, uma verificação adversarial da correção, em quatro partes (os leitores de arquivo, o JPEG
do logotipo, a máscara do CPF e do CNS e os documentos), achou o que ainda faltava, corrigido e conferido de novo; dos
leitores, ficaram para a correção seguinte (a 7.1, acima) a memória da prévia do CNEFE e a vez do processo nas prévias.

**Publicação (23/12/2026):** conferida antes de publicar, das 9h31 às 9h48 de Brasília: tipos sem erro; 3.190 testes em
279 arquivos (bibliotecas 793, web 1.025, API 1.372), todos passando, e a suíte no navegador inteira (184 testes em 5
arquivos, em 281 s); exportação estática gerada; o build da Cloudflare reproduzido num checkout limpo do commit
(instalação, exportação e API). Ensaio da partida como na publicação, com o retrato do banco antes e depois: a API nova
aplicando a `0042` e a `0043` sobre a demonstração na `0041` criou só as tabelas `encounter_events` e `institution_logo`
(vazias, com os índices e as permissões) e a função da chave do nome, sem mudar nenhuma linha (a demonstração não tem
nome cuja chave mude), e as duas partidas seguintes não mudaram nada. Conferência pela API: o logotipo fechado sem
sessão (401) e aberto para a gestão (200), a busca de pessoas pelas chaves novas, o painel do atendimento com as trocas
de preceptor e o catálogo com a IA indisponível sem a chave (`SEM_PROVEDOR`). Teste de fumaça com a API compilada e a
exportação estática servida como no Worker: 113 verificações (as telas da fase em cada papel, também a 375 px; o
logotipo recusado na tela, pelo tipo e pelo tamanho, e pela API, pelos pixels, depois enviado, no PDF do AG02 e
removido; o aviso de sucesso que sai sozinho e o de erro que fica até o ×). A `0042` e a `0043` entraram em
`migracoes-publicadas.json`.

**O que falta para fechar a fase:**

- Da equipe: conferir a leitura do CNEFE com o arquivo da primeira carga real e apagar o que as prévias do território e
  das planilhas do CNES guardam no armazenamento depois da aplicação; a conferência dos avisos com leitor de tela de
  verdade (com os dois defeitos já conhecidos: o 409 do Marcar e do Remarcar lido duas vezes e a pilha sob o diálogo
  modal), o × do aviso que fecha o menu suspenso, o celular (375 px) na suíte no navegador, as incompletas do axe
  conferidas à mão e o foco depois da recusa na Validação (critério 2); conferir os tetos da carga da SIGTAP com o
  primeiro pacote real; decidir onde o PDF toma a vez do processo; e os riscos que a entrega 7 deixou
  ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 7).
- Da instituição: criar a UNIRG em produção (seção "Entregas 0 e 1"); a gestão enviar o logotipo em Administração >
  Instituição (critério 1); o encarregado de dados, antes de qualquer dado real, decidir o prazo de guarda do que fica
  depois da importação (e das prévias não aplicadas do território e das planilhas) e se os exemplos escondem também o
  nome e os dados de saúde, e o formato da exportação do legado, para a importação real (critério 3); conferir os AG com
  quem usa nas primeiras semanas (critério 4); e, para a IA dos relatórios, a chave, o aval e a avaliação com o modelo
  de verdade (critério 6). As decisões e os insumos de cada entrega estão em [`PENDENCIAS.md`](PENDENCIAS.md).
