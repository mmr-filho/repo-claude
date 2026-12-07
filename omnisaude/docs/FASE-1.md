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
| Gerar Agenda | parcial | Agenda contínua por profissional: grade semanal com turnos, duração do horário e cotas de 1ª consulta e retorno; vagas calculadas na hora (`/agenda`, `apps/api/src/modules/scheduling`) | Vigência (período), editar, desativar e versionar a grade; várias vagas por horário ou ordem de chegada; tipos de vaga; copiar agenda; prévia das vagas; feriados | G |
| Manutenção da Agenda | parcial | Bloqueio de período com aviso de quantos agendados caem nele | Listar, editar e desfazer bloqueios; feriados e pontos facultativos; ausência e férias do profissional; remanejar e cancelar em lote os agendados afetados, com aviso ao paciente; encaixe e vaga extra | G |
| Agendamentos | parcial | Marcar, confirmar (recepção, WhatsApp e app), cancelar com oferta à lista de espera, falta, chegada, remarcar; agendamento regulado com cotas e PPI | Trava contra dois agendamentos no mesmo horário; conferência da unidade nas ações; quem confirmou, cancelou e lançou falta; motivo e canal da remarcação; agendar a partir do paciente com "próximo horário livre"; semana e filtros; comprovante; baixa de faltas | G |
| Gerar Atendimentos | parcial | A chegada (recepção ou agenda) abre o atendimento, um paciente por vez; a produção (BPA ou e-SUS) é lançada sozinha | Chegada em lote dos agendados; fechamento do dia (falta e evasão); lançamento de produção em lote, se for esse o sentido no legado | M |
| Atendimento | parcial | SOAP com ditado, CID/CIAP, prescrição, exames, atestado, encerramento com desfecho, assinatura com trilha (ICP A1 opcional), histórico da rede (`/atendimento`) | Procedimentos realizados (SIGTAP por nome); impressão de receita, pedido de exame e guia sem certificado; busca de CID por nome; cancelar atendimento e desfazer chegada; registro com data passada; "realizado" ligado ao atendimento encerrado | G |
| Encaminhamentos | parcial | Regulação completa: solicitação com protocolo e prioridade, fila, autorização, agendamento no executante e devolutiva (`/regulacao`) | Catálogo configurável de destinos (hoje 13 especialidades e 10 exames fixos); encaminhamento interno sem regulador ("encaminhar e já agendar"); guia impressa; busca por paciente e protocolo | M |
| Relatórios (abas "Relatórios" e "Relatórios Personalizados", com busca) | faltando | BI conversacional (`/bi`, só a gestão) e relatórios avulsos (absenteísmo, controlados, produtividade); PDF de documentos | Tela `/relatorios` com as duas abas e busca; motor de relatórios fixos; PDF tabular no servidor; Excel (não há biblioteca); CSV seguro; permissões e auditoria de cada exportação | G |

### Relatórios do grupo Agenda

Nenhum existe hoje. Os dados dos agendamentos existem; o esforço supõe o motor comum de relatórios pronto.

| Relatório | Situação | O que falta além do motor | Esforço |
|---|---|---|---|
| AG02 Agendamentos por Unidade | faltando | Consulta por período e várias unidades; se "unidade" for a que marcou, gravá-la na marcação | P |
| AG03 Agendamentos por Data | faltando | Agrupar por dia no fuso da instituição (hoje há cálculo em UTC) | P |
| AG04 Cotas para Agendamentos | faltando | Vagas ofertadas, usadas, bloqueadas e livres por período; histórico da grade (sem ele, o passado muda quando a grade muda) | M |
| AG05 Agendamentos por Data e Hora | faltando | Lista nominal por data e hora, com colunas de identificação conforme a permissão e exportação auditada | P |
| AG07 Agendamentos Marcados / Realizados | faltando | Definir "realizado" (hoje ATENDIDO é a chegada, não o atendimento encerrado); período com o último dia incluído | M |
| AG08 Reagendamento de Pacientes | faltando | Motivo, canal e autor da remarcação (hoje não gravados ou gravados errado pelo WhatsApp) | M |
| AG09 Conferência Agendamentos e Atendimentos | faltando | Vínculo único e indexado entre agendamento e atendimento; regras de divergência | M |

### Critérios de aceite

| Critério | Situação | O que falta |
|---|---|---|
| 1. Aparência moderna | pronto | Menu agrupado e enxuto para a UNIRG; identidade da UNIRG no cabeçalho e nos PDFs; tabela com quebras, subtotais e totais |
| 2. Usabilidade moderna | parcial | Busca global (não existe); busca de pessoa pelo teclado; agendar a partir do paciente; filtros rápidos; validação com mensagem no campo; contraste de dois selos; "pular para o conteúdo"; testes automáticos de acessibilidade e em tablet |
| 3. Mesmos dados | faltando | Importação do legado (pessoas, agendas, agendamentos, atendimentos, encaminhamentos) com prévia, aplicação idempotente, de-para e relatório de conferência de totais. Há um molde reaproveitável (a importação da vigilância). Depende do formato dos dados do legado |
| 4. Os 7 relatórios em tela, PDF e Excel | faltando | Motor, PDF tabular, Excel, catálogo e os 7 relatórios conferidos com os PDFs do legado |
| 5. Construtor dinâmico | faltando | Especificação estruturada, compilador seguro com listas de campos e junções permitidas, escopo por perfil e unidade, modelos salvos e a tela do construtor |
| 6. IA para saída de dados | parcial | A Claude já é usada com saída estruturada (`packages/ai-engine`), mas o BI de hoje gera SQL e a API aceita SQL vindo do navegador, o que a regra proíbe. Falta trocar por especificação validada, escopo por perfil, máscara de CPF e CNS no pedido, auditoria encadeada e um interruptor próprio |

### Riscos para o uso real (corrigidos dentro das entregas)

- Marcação dupla: dois agendamentos podem ocupar o mesmo horário ao mesmo tempo (recepção, WhatsApp e regulação).
- Ações de agendamento não conferem a unidade de quem age.
- A agenda oferece horário em feriado, e o bloqueio não mexe nos agendados.
- Duas chegadas simultâneas podem abrir dois atendimentos para o mesmo agendamento.
- Os totais de pessoas do BI contam cadastros unificados.
- A instituição nova nasce sem unidade e sem gestor; o simulador (CADSUS, RNDS) vale para o container inteiro enquanto a
  demonstração estiver ligada.

## 2. Plano em ordem de entrega

Cada entrega é pequena e testável: implementação, testes, uma revisão adversarial focada, correções, roteiro no
navegador e publicação, com o resumo do que já pode ser usado. A migração dos dados (critério 3) anda junto: cada
entrega importa a parte do legado que ela cobre, com conferência de totais.

| Entrega | Conteúdo | O que passa a ser usado |
|---|---|---|
| 0. Base para uso real | Instituição UNIRG criada com a unidade e o primeiro gestor; menu da UNIRG só com os módulos da fase; modo real sem simulador por instituição; atualização de segurança do Next.js | Acesso da UNIRG em produção |
| 1. Pessoa | Campos que faltarem (pelos prints), óbito, situação, responsável legal e código do legado; busca global (Ctrl+K); busca de pessoa pelo teclado e por nascimento, mãe, telefone e código; lista com filtros; duplicidade ao digitar; validação no campo. Motor de importação do legado (prévia, aplicação idempotente, de-para e conferência de totais), começando pelas pessoas | Cadastro e busca de pessoas; base de pessoas do legado importada e conferida |
| 2. Agenda | Gerar Agenda com vigência, versões, vagas por horário, tipos de vaga, cópia, prévia e feriados; Manutenção da Agenda com bloqueios editáveis, ausências, remanejamento e cancelamento em lote, encaixe; Agendamentos com trava de marcação dupla, autoria e canal, motivo da remarcação, agendar a partir do paciente e próximo horário livre, visão semanal e comprovante. Importação das agendas e dos agendamentos | Montar e manter agendas e marcar pacientes |
| 3. Atendimento e encaminhamentos | Gerar Atendimentos (chegada em lote e fechamento do dia); procedimentos realizados, impressões sem certificado, cancelar e desfazer chegada, data passada; encaminhamentos com catálogo de destinos, encaminhamento interno e guia impressa. Importação do histórico | O dia completo do Ambulatório, da chegada ao encaminhamento |
| 4. Relatórios fixos | Tela `/relatorios` com as abas e a busca; motor com quebras, subtotais e totais; PDF e Excel no servidor; CSV; permissões e auditoria; AG02, AG03, AG04, AG05, AG07, AG08 e AG09 conferidos com os PDFs do legado | Os 7 relatórios em tela, PDF e Excel |
| 5. Construtor dinâmico | Especificação estruturada e compilador seguro; fontes de dados (agendamentos, atendimentos, encaminhamentos, pessoas, cotas); escopo por perfil e unidade; modelos salvos e compartilhados; tela do construtor | Relatórios personalizados salvos e reutilizados |
| 6. IA para saída de dados | Pedido em linguagem natural vira especificação do construtor (só o esquema vai ao modelo, com CPF e CNS mascarados), validada pela camada segura; saída em tela, PDF, XLSX e CSV; ajustar e salvar como modelo; auditoria encadeada; fim do SQL vindo do navegador no BI | Pedir um relatório em português e ajustá-lo |

### Material do legado que cada entrega precisa

| Entrega | Material |
|---|---|
| 1 | Prints de todas as abas da tela Pessoa; um exemplo de exportação de pessoas (ou o dicionário de dados) |
| 2 | Prints de Gerar Agenda, Manutenção da Agenda e Agendamentos |
| 3 | Prints de Atendimento, Gerar Atendimentos e Encaminhamentos |
| 4 | Um PDF de cada relatório (AG02, AG03, AG04, AG05, AG07, AG08 e AG09) do mesmo período, com os filtros visíveis; prints das abas Relatórios e Relatórios Personalizados |
