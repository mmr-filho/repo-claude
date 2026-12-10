# Atendimento: Gerar Atendimentos, o Atendimento e os Encaminhamentos (Fase 1, entrega 3)

Entrega 3 da [Fase 1](FASE-1.md): as telas **Gerar Atendimentos**, **Atendimento** e **Encaminhamentos** do Assessor
Público no OmniSaúde. Este documento é o **desenho**: o modelo de dados (a migração `0038_atendimento`, escrita e
conferida do zero e sobre a demonstração), as regras puras, as rotas com os tipos, as permissões, as telas, a divisão do
trabalho em quatro etapas paralelas e a importação do histórico. A API e as telas são feitas a partir daqui, nas etapas
**API-ATENDIMENTO**, **API-FLUXOS**, **TELAS-ATENDIMENTO** e **TELAS-FLUXOS** (seção 9). Não há prints dessas telas do
legado: o que está aqui é genérico, os campos que faltarem entram onde a seção 8 indica, e o que depende do legado ou
de uma decisão da instituição está nas perguntas do fim (seção 13).

| Parte | Onde | Situação |
|---|---|---|
| Regras puras (a mesma conta na API e na tela) | `packages/shared/src/atendimento.ts` (testes em `packages/shared/test/atendimento.test.ts`) | feito |
| Contrato da API: corpos, respostas, `ROTAS_ATENDIMENTO`, `ROTAS_ALTERADAS`, `ERROS_ATENDIMENTO` e `AUDITORIA_ATENDIMENTO` | `packages/shared/src/atendimento-api.ts` | feito |
| Papel `ACADEMICO` e as permissões novas | `packages/shared/src/roles.ts` | feito |
| Canal `ENCAMINHADO` e evento `CHEGADA_ANULADA` da agenda | `packages/shared/src/agenda.ts` | feito |
| `/encaminhamentos` no menu do módulo `regulacao` | `packages/shared/src/modulos.ts` | feito |
| Chave `regulacaoEnabled` da instituição | `packages/database/src/settings.ts` (teste em `packages/database/test/settings.test.ts`) | feito |
| Banco | migração `0038_atendimento` e `schema.prisma` (seção 3) | feito |
| Demonstração: a acadêmica e a médica preceptora | `packages/database/src/seed/fixtures.ts`, `demo.ts` e `completar.ts`; `README.md` | feito |
| Componentes de contrato da web | `apps/web/src/components/encaminhamentos/do-atendimento.tsx` e `apps/web/src/components/atendimento/cid-busca.tsx` | esqueleto (as etapas das telas completam) |
| API | `apps/api/src/modules/atendimento`, `gerar-atendimentos` e `encaminhamentos` | etapas API-ATENDIMENTO e API-FLUXOS |
| Telas | `/atendimento`, `/atendimentos`, `/atendimentos/validacao`, `/atendimentos/gerar`, `/encaminhamentos` e duas abas da Administração | etapas TELAS-ATENDIMENTO e TELAS-FLUXOS |
| Importação do histórico | entidades `ATENDIMENTOS` e `ENCAMINHAMENTOS` da [migração](MIGRACAO.md) (seção 10) | desenho; outra etapa |

> **Situação**: desenho (10/12/2026). A `0038` não entra em `migracoes-publicadas.json` até a publicação. A `0037`
> (relatórios, na outra cópia) é publicada antes dela ou junto: o teste das migrações publicadas recusa migração nova
> com nome menor que a última publicada. As duas não mexem nos mesmos objetos (a `0038` só acrescenta colunas e troca
> CHECK; as visões da `0037` não travam isso).

## 1. Conceitos

| Conceito | No modelo | O que é |
|---|---|---|
| Atendimento | `encounters` | A ida da pessoa à unidade. Abre na chegada do agendamento (Gerar Atendimentos, Agendamentos ou o acolhimento da recepção), no acolhimento sem agendamento ou no registro com data passada. Tem código, tipo, situação, o profissional responsável e, no estágio, o acadêmico |
| Código do atendimento | `encounters.code` | Número de exibição, sequencial na instituição (o "Código do Atendimento" do AG09); o importado guarda o do legado quando ele é número e está livre |
| Situação gravada | `encounters.status` | `ABERTO` (aguardando), `TRIADO` (classificado), `EM_ATENDIMENTO`, `ENCERRADO`, `CANCELADO` e `EVADIU` (evasão) |
| Situação exibida | `situacaoExibidaDoAtendimento` | A gravada, com o encerrado separado em **Realizado**, **Aguardando o preceptor** e **Encerrado sem registro** (`SITUACOES_EXIBIDAS_ATENDIMENTO`) |
| Realizado | `encounters.realized_at` | Encerrado, com ao menos um registro assinado (o atestado sozinho não conta) e nenhum registro do acadêmico com o preceptor. Mantido pelo banco em todo caminho (seção 3.4) |
| Registrado depois | `encounters.late_entry_reason` e `created_at` | O atendimento de um dia que passou, digitado do papel: `started_at` é quando aconteceu, `created_at` quando foi digitado |
| Cancelado | `encounters.cancelled_at`, `cancelled_by`, `cancel_reason` | O atendimento aberto por engano, sem nada que aconteceu nele |
| Chegada desfeita | evento `CHEGADA_ANULADA`; `encounters.former_appointment_id` | O agendamento volta à situação de antes da chegada, com a vaga dele; o atendimento cancelado guarda de onde veio |
| Acadêmico | papel `ACADEMICO`; `encounters.academic_id` | O estudante em estágio supervisionado: registra, não assina, só vê o atendimento que conduz |
| Preceptor | `user_assignments.preceptor`; `encounters.responsible_id` | O profissional habilitado na unidade, da mesma profissão do acadêmico, que confere, edita, devolve ou valida e assina |
| Registro do acadêmico | `clinical_notes.submitted_at`, `returned_*`, `validated_by` | Rascunho → aguardando o preceptor → (devolvido para correção → aguardando) → validado (`situacaoDoRegistro`) |
| Procedimento informado | `clinical_notes.data.procedimentos` → `production_records` | O procedimento SIGTAP feito no atendimento, com quantidade e CID; vira produção na assinatura (ou na validação), com `note_id` e a origem `REGISTRO` |
| Consulta automática | `consultaAutomatica` | A consulta que a assinatura do SOAP lança sozinha fora da atenção básica, pelo CBO de quem assina |
| Chegada em lote | — | A chegada da agenda (a da entrega 2, com a trava dela) para vários agendados de uma vez, cada um com o seu resultado |
| Fechamento do dia | `day_closings` | A ação de quem fecha o dia na unidade: lança a falta de quem não veio (a baixa de faltas da agenda) e grava o resumo; os atendimentos abertos aparecem para encerrar, cancelar ou marcar a evasão |
| Destino | `referral_destinations` | Item do catálogo da instituição: especialidade ou serviço, interno (marca na agenda da instituição) ou externo (guia de referência), com protocolo opcional |
| Encaminhamento | `referrals`, `referral_events` | Feito no atendimento, com o protocolo `ENC-AAAA-NNNNNN`, a situação e o histórico |
| Guia de referência | PDF de `POST /encaminhamentos/:id/guia` | O documento do encaminhamento externo para a regulação do município (SISREG ou central própria) |
| Regulação própria | `regulation_requests` (REG-1 a REG-4) | Continua como está para quem a usa (a demonstração); a chave `regulacaoEnabled` a tira do atendimento e do menu da instituição que não usa (a UNIRG) |

## 2. As decisões do desenho, uma a uma

| Questão | Decisão | Por quê |
|---|---|---|
| (a) Cancelar o atendimento aberto por engano e desfazer a chegada | `POST /atendimento/encounters/:id/cancelar` e `POST /atendimento/agendamentos/:id/desfazer-chegada`, com o motivo (3 a 500 caracteres). Grava `status = CANCELADO`, `cancelled_at`, `cancelled_by` e `cancel_reason` (CHECK `encounters_cancelamento`). Só se cancela o que não aconteceu (`recusaDoCancelamento`): aberto; sem registro assinado nem enviado ao preceptor (o atestado conta); sem prescrição; sem exame coletado ou com resultado; sem encaminhamento ativo; sem internação; sem produção exportada nem lançamento individualizado (BPA-I) para a pessoa. Na mesma transação: os rascunhos nunca enviados são apagados; os pedidos de exame só solicitados passam a `CANCELADO`; a classificação de risco fica, com a produção consolidada dela (o ato aconteceu). Com agendamento, a chegada se desfaz junto: o agendamento volta a `CONFIRMADO` (se tinha `confirmed_at`) ou `AGENDADO` (`situacaoAntesDaChegada`), sem `arrived_at`, com o evento `CHEGADA_ANULADA` e o motivo; o vínculo vai para `former_appointment_id` (CHECK `encounters_chegada_desfeita`), o que libera o agendamento para outra chegada. A vaga continua dele: é o mesmo agendamento, na mesma posição. Prazo: até `DIAS_PARA_DESFAZER_FALTA` (7) dias depois do dia do agendamento, o mesmo de desfazer a falta. Se a chegada só tinha ligado um atendimento avulso que já existia (`decidirChegada` → `LIGAR`, evento `CHEGADA` com `dados.ligado`), desfazer tira só a ligação e o atendimento continua aberto (`atendimentoMantido`). Quem: `atendimento.cancelar`; a recepção e a gestão em qualquer atendimento da unidade, o profissional só no que abriu ou de que é o responsável | O engano (a pessoa errada, o agendamento errado, o atendimento em dobro) tem de se desfazer sem deixar um "realizado" nem uma falta que não existiram. O que aconteceu (registro assinado, prescrição, exame coletado, procedimento lançado) não se apaga: o atendimento se encerra (ou se marca a evasão). Ficar com o mesmo agendamento guarda a vaga e o histórico; o prazo é o mesmo da falta porque depois dele o histórico da agenda (AG07, AG09) não muda mais |
| (b) "Realizado" | Atendimento **encerrado**, com **ao menos um registro clínico assinado** (fora o atestado sozinho) e **nenhum registro do acadêmico com o preceptor** (enviado e ainda não validado). Gravado em `encounters.realized_at`, mantido pelo banco (funções `omni_realizado_em`, gatilhos `encounters_calcula_realizado` e `clinical_notes_calcula_realizado`): o encerramento, a internação e a alta, o fechamento do dia, a validação do preceptor e a carga da demonstração dão a mesma resposta. A data é a mais tarde entre o encerramento e a última assinatura (com acadêmico, a validação). O rascunho que ninguém enviou não tira o realizado (o encerramento novo o recusa; o de antes da `0038`, a internação e a alta podem tê-lo deixado). A evasão (`EVADIU`) e o cancelado nunca são realizados; o atendimento nunca encerrado também não, e aparece no fechamento do dia como pendente (sem encerramento automático: pergunta 1). O importado (`legacy_source`) traz o realizado do legado e o banco não mexe. A mesma regra está em `atendimentoRealizado` (a tela diz o que vai acontecer) | O AG07 (Executados = agendamento com atendimento realizado) e o AG09 dependem dele, e a decisão do usuário diz que com acadêmico só conta depois da validação. Uma coluna mantida pelo banco é uma leitura só para os relatórios e não depende de cada caminho do código lembrar de gravar |
| (c) Acadêmico e preceptor | **Papel novo `ACADEMICO`** ("Acadêmico (estágio supervisionado)"), com lotação na unidade e o CBO da profissão do curso (a família do CBO diz a profissão: `profissaoDoCbo`). Permissões: `prontuario.evoluir`, `prontuario.encerrar_proprio`, `pop.consultar` e `libras.acionar`; sem `paciente.ler` (sem busca de pessoas) e sem `prontuario.ler` (sem prontuário fora do atendimento). A API recusa o papel em toda rota sem `@PermiteAcademico` (403); nas que o têm, ele vê os aguardando da unidade (para assumir) e só mexe no atendimento que conduz (`academic_id`). **Preceptor**: a gestão habilita a lotação (`user_assignments.preceptor`, só de papel clínico) e pode dar ao acadêmico um preceptor padrão (`default_preceptor_id`). O acadêmico assume o atendimento (`POST .../academico`) escolhendo entre os **elegíveis** (`preceptorElegivel`: lotação ativa na mesma unidade, papel clínico, habilitada, da mesma profissão, outra pessoa); a tela sugere o profissional da agenda, se elegível, senão o padrão (`preceptorSugerido`). O preceptor vira o responsável (`responsible_id`). O acadêmico escreve o registro (SOAP ou evolução, com procedimentos), **não assina** (`ACADEMICO_NAO_ASSINA`) e **envia ao preceptor** (`submitted_at`); enquanto está com o preceptor, não edita (`REGISTRO_COM_PRECEPTOR`). A **fila do preceptor** (`GET /atendimento/preceptoria/fila`) traz o que aguarda, o mais antigo primeiro, e o que foi devolvido; o preceptor confere, pode editar, **devolve com comentário** (`returned_*`; o acadêmico corrige, mesmo com o atendimento encerrado, e envia de novo) ou **valida e assina** (`status ASSINADO`, `signed_at`, `validated_by`; o autor continua o acadêmico). Troca de preceptor enquanto há registro não validado (o acadêmico ou a gestão, com motivo). A **produção** sai na validação, em nome do preceptor (o profissional da sessão: CNS e CBO da lotação dele), com `note_id` (o registro de quem escreveu). O acadêmico encerra o atendimento que conduz com desfecho administrativo (alta, encaminhamento, evasão); encerrado com registro aguardando, fica **Aguardando o preceptor** e vira realizado na validação do último. Auditoria: `atendimento.academico`, `atendimento.preceptor`, `prontuario.enviar`, `prontuario.devolver`, `prontuario.validar` (com `editou`) | Um papel separado deixa o mínimo de acesso explícito (LGPD, art. 6º, III: necessidade) e a recusa por padrão protege das rotas novas que ninguém lembrar de fechar. O preceptor por atendimento, entre os habilitados da mesma profissão, segue o que acontece no estágio (o preceptor do dia pode não ser o padrão) e o conselho de cada profissão (o preceptor responde pelo ato). O BPA-I não aceita acadêmico (sem CNS profissional no CNES): a produção é de quem valida, e o registro guarda quem escreveu |
| (d) Enfermagem | `prontuario.encerrar_proprio` (encerra só o atendimento de que é a responsável, com qualquer desfecho, sem o atestado) e `exame.solicitar` (pede exames e imprime o pedido), como na consulta de enfermagem; também `prontuario.validar` (preceptora de acadêmicos de enfermagem), `atendimento.cancelar`, `atendimento.data_passada` e as de encaminhamento. A enfermeira assume o atendimento (fica responsável) e, nele, vê Encerrar, a aba Exames com Solicitar, o pedido de exames e o comprovante para imprimir. A consulta automática vai pelo CBO (enfermeiro: a de nível superior; técnico e auxiliar: nenhuma) | A decisão do usuário. O "dela" é o atendimento de que é a responsável: a enfermagem não tem agenda (decisão da entrega 2), então o atendimento dela é o que ela assumiu. O CBO, e não o papel, diz a consulta, porque o papel ENFERMAGEM junta o enfermeiro e o técnico |
| (e) Procedimentos realizados | O registro em rascunho guarda os procedimentos (`clinical_notes.data.procedimentos`: código SIGTAP de 10 dígitos, quantidade de 1 a 999, CID opcional; até 20; `validarProcedimentos`). A busca da SIGTAP por nome ou código, sem acento (`GET /atendimento/sigtap`, `consultaDaSigtap`), é de quem atende (`prontuario.evoluir` ou `prontuario.validar`, sem `faturamento.ler`) e marca a compatibilidade com o CBO da sessão. A crítica pré-glosa (`evaluateRecord` de `billing/pre-glosa.ts`) roda enquanto digita (`POST /atendimento/procedimentos/critica`): aviso no item, e bloqueio só no que não está na SIGTAP ou não é de BPA (`REGRAS_QUE_BLOQUEIAM`; a assinatura e a validação respondem 422 `PROCEDIMENTO_BLOQUEADO`). Na assinatura (ou na validação), fora da atenção básica, cada procedimento vira um `production_records` com `encounter_id`, `note_id`, `origin = REGISTRO`, o profissional e o CBO de quem assina, o instrumento pela SIGTAP (`instrumentoDoProcedimento`: BPA-I quando a SIGTAP permite), `performed_at` = o início do atendimento e a competência de `competenciaDoLancamento`; a consulta automática não sai duas vezes (`procedimentosParaProducao`). Na UBS, a produção segue pelo e-SUS APS, como hoje, e o bloco de procedimentos não aparece | A produção nasce do ato, sem digitação depois, e a crítica no momento evita a glosa. Só bloqueia o que nunca seria faturado; o resto (CBO, idade, sexo, CID) pode ter justificativa e continua na crítica do faturamento, como hoje |
| (f) Registro com data passada | `POST /atendimento/data-passada` (`atendimento.data_passada`: médico, enfermagem e multiprofissional; não a recepção nem o acadêmico): de ontem até `DIAS_DATA_PASSADA` (7) dias atrás, com motivo obrigatório, em nome de quem registra (o responsável). `started_at` = o dia e a hora informados (ou o horário do agendamento), `created_at` = agora, `late_entry_reason` = o motivo (CHECK `encounters_data_passada`). O agendamento daquele dia da pessoa na unidade (agendado, confirmado ou faltou, sem atendimento nem remarcação ativa) pode ser ligado: vira `ATENDIDO` com o evento `CHEGADA` (`dados.dataPassada`); se tinha faltado, a falta se desfaz antes (`FALTA_DESFEITA` com o motivo). Marca visível "Registrado depois" (quando e por quem) no atendimento, nas listas e no PDF. Na produção, `performed_at` é o dia verdadeiro e a competência é a do dia, ou a próxima aberta se a do dia já foi exportada no BPA (`competenciaDoLancamento`). Auditoria `atendimento.data_passada` (ids e datas) | A contingência (queda de energia ou de rede, atendimento externo) precisa entrar no sistema sem mentir a data. O prazo é o da falta desfeita: o agendamento daquele dia ainda pode deixar de ser falta, e o histórico da agenda se firma depois. A produção atrasada vai na competência seguinte, que é o que o BPA aceita |
| (g) CID-10 por nome | Tabela `cid10` (código sem ponto, descrição, descrição abreviada, categoria ou subcategoria, restrição de sexo), **vazia na migração**: entra pela carga do arquivo oficial do DATASUS (CID10CSV.ZIP, com `CID-10-CATEGORIAS.CSV` e `CID-10-SUBCATEGORIAS.CSV`, ISO-8859-1, separado por `;`) em `POST /atendimento/cid/carga` (`parametros.gerir`), que troca a tabela inteira numa transação (repetir o arquivo não muda nada; auditoria `cid10.carregar` com as contagens e o sha256). A busca (`GET /atendimento/cid`, `consultaDoCid`) é por começo de código ("J18", "j18.9") ou por todas as palavras, sem acento, pela coluna gerada `search_key` (`omni_chave_busca`, a mesma regra de `chaveDeBusca`), sem os códigos do outro sexo. Sem a tabela, o campo aceita o código digitado (`normalizarCid`) e avisa | Fonte oficial e sem dado pessoal, como pede a regra. Carga e não migração: a tabela tem versões do DATASUS e não pesa na migração; é a mesma contingência da SIGTAP, que a gestão já carrega |
| (h) Documentos impressos sem certificado | `POST /atendimento/encounters/:id/documentos` gera no servidor o PDF da **receita** (a comum e a de controle especial, cada uma em duas vias: `VIAS_DA_RECEITA`; os itens das listas A, B, C2, C3 e C4 ficam fora e a tela avisa: `receitaDoItem`), do **pedido de exames**, do **atestado** (o registro `ATESTADO` emitido como hoje) e do **comprovante de comparecimento** (do início ao fim, com o acompanhante, sem CPF, CNS nem motivo); a **guia de referência** sai de `POST /encaminhamentos/:id/guia`. Todos com `renderDocument` de `signatures/pdf.ts` (sem mudança): cabeçalho da unidade, a pessoa, o profissional (com acadêmico, o preceptor), o conteúdo, `linhasDaAssinatura` (linha, nome, conselho, CBO, "Assinatura e carimbo") e o rodapé "sem assinatura digital" com quem imprimiu e quando; cada via é um documento, juntado num PDF só pelo pdf-lib. Quem imprime: `podeImprimir` (a receita, quem prescreve; o pedido, quem pede exame; o atestado, o médico e a equipe multiprofissional; o comprovante, a recepção e quem atende; a guia, quem lê os encaminhamentos; o acadêmico nunca). Auditoria `documento.imprimir` (tipo, atendimento, referência, vias, sha256) e `encaminhamento.guia` (com o evento `GUIA_IMPRESSA`). A assinatura com certificado ICP-Brasil continua como está: a tela oferece o PDF assinado (`assinaturaDigitalId`) ao lado da impressão; o registro validado do acadêmico é assinado com o certificado pelo preceptor (`validated_by`), não pelo autor | A unidade precisa do papel para a farmácia, o laboratório, o empregador e a regulação do município; a assinatura à mão é o que eles aceitam sem certificado. Reaproveitar o `renderDocument` mantém um modelo de documento só |
| (i) A chegada | Na chegada do agendamento (`AgendamentosService.chegada`, usada pela tela de Agendamentos, pela chegada em lote e pelo acolhimento), `decidirChegada`: o atendimento aberto ligado a outro agendamento do mesmo dia não conta; o avulso de hoje, sem agendamento, do tipo da agenda, fora da urgência, sem responsável ou com o profissional da agenda, é **ligado** ao agendamento (a mesma ida da pessoa); qualquer outro aberto **recusa** a chegada (409 `ATENDIMENTO_ABERTO`); sem aberto, abre. O tipo do atendimento vem da agenda (`tipoDoAtendimentoDaAgenda`: odontológico na de saúde bucal, CBO 2232 ou 3224; ambulatorial nas outras); pelo acolhimento, vale o tipo escolhido, como hoje | Resolve a pendência da entrega 2 (dois atendimentos para a mesma ida; o ambulatorial na agenda de saúde bucal). A urgência não liga sozinha, como já decidido; a pergunta dela continua |
| (j) Gerar Atendimentos | **Chegada em lote** (`POST /atendimento/dia/chegadas`, até 200): cada agendamento na sua transação, pela chegada da agenda (a mesma trava e a mesma regra, inclusive a (i)); o resultado de cada um (registrada, já registrada, não registrada com o código e a mensagem), sem desfazer os outros. **Fechamento do dia** (`POST /atendimento/dia/fechamento`, de hoje até 7 dias atrás): lança a falta dos agendados e confirmados sem chegada cujo horário passou (a baixa de faltas da entrega 2, `baixaDeFaltas`) e grava o resumo em `day_closings` (uma linha por unidade e dia, com o primeiro e o último a fechar e quantas vezes); repetir só lança o que falta (idempotente). Os atendimentos abertos (do dia e os pendentes de antes) aparecem para encerrar, cancelar ou marcar a evasão, cada um pela rota dele (`acoesDoFechamento`); quem fecha o dia sem `prontuario.encerrar` encerra só com desfecho administrativo e registro assinado. Quem: `atendimento.gerar` (a recepção e a gestão). **Chegada tardia** (`POST /atendimento/agendamentos/:id/chegada-tardia`): no próprio dia, a falta lançada se desfaz e a chegada abre o atendimento, numa transação. Datas no fuso da instituição | A decisão do usuário: "a chegada em lote dos agendados do dia e o fechamento do dia (quem não veio vira falta)". O fechamento é uma ação de alguém, não uma tarefa automática: a decisão "sem baixa automática de faltas" da entrega 2 continua valendo |
| (k) Encaminhamentos | **Catálogo** `referral_destinations` por instituição: especialidade (com CBO) ou serviço (psicologia, fisioterapia, nutrição), **interno** (marca na agenda da instituição: as agendas ativas com o CBO do destino, na unidade dele ou, sem unidade, na de quem encaminha, no tipo de vaga do destino) ou **externo** (guia de referência), com protocolo opcional e orientações. A `0038` já cria as 13 especialidades que hoje têm protocolo, como externas (a gestão liga como interna a que a instituição atende). **Interno**: `POST /encaminhamentos` marca no horário escolhido ou no próximo livre do destino (a marcação da entrega 2, com a trava, o canal `ENCAMINHADO` e a unidade solicitante = a de quem encaminha; o evento `MARCADO` leva o protocolo); sem horário, fica **aguardando vaga** e se marca depois (`POST .../agendar`). A situação exibida segue o agendamento (realizado, não compareceu, agendamento cancelado). **Externo**: sai **emitido**, com a guia; o acompanhamento registra **marcado fora** (data, local e código na regulação do município), **desmarcado**, **realizado** e **contrarreferência recebida** (`situacaoDepoisDoAcompanhamento`). Cancelar o que não foi realizado (o interno agendado desmarca o agendamento junto, canal `ENCAMINHADO`). **Busca** por pessoa, protocolo (`ENC-2026-000123` ou só o número), período (até 366 dias; sem período, os últimos 30), destino, via, situação e prioridade, paginada (50, até 200), sem o corte de 500 linhas. A regulação própria continua; a chave `regulacaoEnabled` a tira do atendimento e do menu da UNIRG | A decisão do usuário: o interno é a agenda da UNIRG e o externo é o papel para a regulação do município, que fica registrado para acompanhar. O destino e a via ficam gravados no encaminhamento como eram na emissão (o catálogo muda) |
| (l) Importação do histórico | Entidades `ATENDIMENTOS` e `ENCAMINHAMENTOS` no importador, depois de `AGENDAMENTOS` (seção 10): campos mínimos, de-para (pessoa pelo código do legado, profissional pelo CPF, unidade pelo CNES ou código, agendamento importado pelo código), a ligação com o agendamento (o AG09 do passado), idempotência por `legacy_source` e `legacy_code` (únicos) e conferência de totais (atendimentos por mês e profissional; encaminhamentos por mês e destino) | O motor da entrega 1 e o molde das entidades da entrega 2 |
| (m) Dados atuais e índices | Convertidos pela própria `0038`, sem perda (seção 3.10); os índices das consultas novas na seção 3.11 | |

## 3. Modelo de dados (migração `0038_atendimento`)

SQL escrito à mão, no padrão das anteriores; o `schema.prisma` acompanha (os gatilhos, as funções, a chave estrangeira
de `former_appointment_id` e as colunas `search_key` ficam só no SQL). Depois de mudar o `schema.prisma`:
`npx prisma generate --config prisma.tenant.config.ts` em `packages/database` (nunca `prisma format` nem `migrate`).

### 3.1 Papel e preceptoria

- `"Role"` ganha `ACADEMICO` (`ALTER TYPE ... ADD VALUE`: nada na mesma migração o usa).
- `user_assignments.preceptor boolean NOT NULL DEFAULT false`: preceptor habilitado na unidade.
- `user_assignments.default_preceptor_id uuid` (FK `users`, `ON DELETE SET NULL`): na lotação do acadêmico, o
  preceptor sugerido. CHECK `user_assignments_preceptor_padrao`: só em lotação que não é de preceptor e nunca a própria
  pessoa. A elegibilidade (mesma unidade, papel clínico, mesma profissão) é da API (`preceptorElegivel`).

### 3.2 Atendimento (`encounters`)

| Coluna | O que é |
|---|---|
| `code integer NOT NULL` | Sequência `encounters_code_seq`, único (`encounters_code_key`) |
| `created_at timestamp NOT NULL DEFAULT now()` | Quando foi registrado (`started_at` é quando aconteceu) |
| `realized_at timestamp` | Realizado, mantido pelo banco (3.4); CHECK `encounters_realizado`: só no encerrado |
| `ended_by uuid` | Quem encerrou (o profissional, o acadêmico ou quem fechou o dia) |
| `cancelled_at`, `cancelled_by`, `cancel_reason` | CHECK `encounters_cancelamento`: `CANCELADO` se e só se `cancelled_at`, e com o motivo |
| `former_appointment_id uuid` | FK `appointments` (`SET NULL`); CHECK `encounters_chegada_desfeita`: nunca junto com `appointment_id` |
| `academic_id uuid` | FK `users` (`RESTRICT`): o acadêmico que atendeu; o `responsible_id` é o preceptor |
| `late_entry_reason text` | Registro com data passada (CHECK `encounters_data_passada`: não vazio) |
| `legacy_source`, `legacy_code`, `legacy_data` | Importação (único `encounters_legacy_source_legacy_code_key`; CHECK `encounters_legado_com_origem`) |

### 3.3 Registro clínico (`clinical_notes`)

`submitted_at` (o último envio ao preceptor), `returned_at`, `returned_by` e `return_comment` (a última devolução;
CHECK `clinical_notes_devolucao`: os dois juntos, só de registro enviado e com o comentário) e `validated_by` (CHECK
`clinical_notes_validacao`: só no assinado, enviado e por outra pessoa que não o autor). Cada envio e devolução fica,
com o conteúdo, na trilha de auditoria. O gatilho `clinical_notes_signed_immutable` continua: o registro assinado não
muda nem se apaga.

### 3.4 Realizado

`omni_realizado_em(atendimento, situacao, encerrado_em, iniciado_em)`: a regra da seção 2 (b). O gatilho `BEFORE
INSERT OR UPDATE OF status, ended_at ON encounters` grava `realized_at` (menos no importado); o `AFTER INSERT OR DELETE
OR UPDATE OF status, signed_at, submitted_at, encounter_id ON clinical_notes` recalcula o atendimento encerrado (no
aberto o cálculo dá nulo e nada muda; o rascunho que passa a outro atendimento recalcula os dois). **Nenhum código
grava `realized_at`**, fora a importação (com `legacy_source`).

### 3.5 Produção (`production_records`)

`note_id` (FK `clinical_notes`, `SET NULL`): o registro assinado que gerou o lançamento. `origin varchar(12) NOT NULL
DEFAULT 'SISTEMA'` (`SISTEMA`, `REGISTRO`, `FATURAMENTO`, `IMPORTACAO`; CHECK `production_records_registro`: `note_id`
só com `REGISTRO`). A chave estrangeira `encounter_id → encounters` passa a valer (o lançamento que apontava para
atendimento inexistente fica sem o vínculo, com aviso na aplicação). CHECK `production_records_quantidade` (`quantity >=
1`, `NOT VALID`: o que existe não é conferido).

### 3.6 CID-10 e a chave de busca

`omni_chave_busca(texto)` (imutável): sem acento, maiúsculas, só letras, números e espaços simples, igual a
`chaveDeBusca` (a conferência comparou 15 textos e o nulo). `sigtap_procedures.search_key` é coluna gerada (a carga da
SIGTAP não muda). `cid10 (code varchar(4) PK, description, short_description, category, sex_restriction char(1),
search_key gerada)`, com CHECK do código (`^[A-Z][0-9]{2}[0-9]?$`, categoria = 3 caracteres) e do sexo (`M`, `F`). Sem
índice na chave: as duas tabelas têm poucos milhares de linhas e a busca percorre a tabela em milissegundos.

### 3.7 Histórico do agendamento

CHECK `appointment_events_tipo` com `CHEGADA_ANULADA`; `appointment_events_motivo` exige o motivo dele (da equipe);
os CHECK de canal de `appointment_events`, `appointments` (`channel` e `cancel_channel`) aceitam `ENCAMINHADO`.

### 3.8 Fechamento do dia (`day_closings`)

`unit_id`, `date` (no fuso da instituição; único por unidade e dia), `first_closed_at`/`by`, `closed_at`/`by`, `runs`
(quantas vezes) e `summary` (`ResumoFechamento`).

### 3.9 Encaminhamentos

- `referral_destinations`: `code` (único, `^[A-Z][A-Z0-9_]{1,29}$`), `name`, `kind` (`ESPECIALIDADE`, `SERVICO`), `route`
  (`INTERNO`, `EXTERNO`), `cbo`, `unit_id`, `slot_type` (FK `slot_types.code`), `protocol` (código de `ESPECIALIDADES`),
  `instructions`, `active`, `sort_order`. CHECK: o interno tem CBO e tipo de vaga; o externo não tem unidade nem tipo de
  vaga.
- `referrals`: `code` (sequência), `protocol` (`ENC-AAAA-NNNNNN`, único), a pessoa, o atendimento, a unidade de quem
  encaminha, o destino e, como eram na emissão, `destination_name`, `route` e `cbo`; quem pediu e o CBO dele; prioridade
  (`VERMELHA`, `AMARELA`, `VERDE`, `AZUL`); motivo; CID; critérios do protocolo e as pendências dele; `status`
  (`referrals_situacao_da_via`: o interno `AGUARDANDO_VAGA`, `AGENDADO`, `REALIZADO`, `CANCELADO`; o externo `EMITIDO`,
  `AGENDADO`, `REALIZADO`, `CONTRARREFERENCIA`, `CANCELADO`); `appointment_id` (único; só no interno; obrigatório no
  interno agendado, fora o importado); o acompanhamento do externo (`external_scheduled_at`, `external_place`,
  `external_code`, `performed_at`, `counter_referral_at`, `counter_referral`); o cancelamento (CHECK como o do
  atendimento); `legacy_*` (o importado pode vir sem atendimento e sem quem pediu).
- `referral_events`: tipo (`CRIADO`, `AGENDADO`, `GUIA_IMPRESSA`, `MARCADO_FORA`, `DESMARCADO_FORA`, `REALIZADO`,
  `CONTRARREFERENCIA`, `CANCELADO`, `OBSERVACAO`, `IMPORTADO`), quando, usuário, papel e unidade da sessão, de e para,
  observação (obrigatória da equipe no cancelamento, na desmarcação e na observação) e `data` (só ids, datas e códigos).

### 3.10 Conversão do que existe (sem perda)

Atendimentos, registros, triagens, prescrições, exames, produção e as solicitações da regulação continuam como estão. Os
atendimentos ganham o código na ordem de início (e a sequência continua dali), `created_at = started_at`; o cancelado
ganha `cancelled_at` (o fim ou o início) e o motivo "Cancelado antes da migração 0038 (sem motivo registrado)"; o
encerrado com registro assinado (fora o atestado sozinho) vira realizado. A produção existente fica com a origem
`SISTEMA`. Nenhum registro assinado é reescrito. A migração não depende do fuso. Na demonstração (conferida em
10/12/2026): 12 atendimentos, 8 registros, 2 triagens, 2 prescrições, 1 exame, 6 lançamentos de produção e 4
solicitações da regulação, as mesmas contagens antes e depois.

### 3.11 Índices

| Consulta | Índice |
|---|---|
| Atendimentos do dia da unidade (Gerar Atendimentos, lista, fechamento, AG09 "Sem Agenda") | `encounters (unit_id, started_at)` |
| Os do responsável (a fila do preceptor junta pelos dele) e os do acadêmico | `encounters (responsible_id, status)`, `encounters (academic_id)` |
| Fila do preceptor | `clinical_notes (submitted_at) WHERE status = 'RASCUNHO' AND submitted_at IS NOT NULL` |
| Produção do atendimento e do registro | `production_records (encounter_id)`, `(note_id)` |
| Encaminhamentos por pessoa, unidade, destino e situação no período | `referrals (patient_id, created_at)`, `(unit_id, created_at)`, `(destination_id, created_at)`, `(status, created_at)`, `(encounter_id)`; únicos `code`, `protocol`, `appointment_id`, `(legacy_source, legacy_code)` |
| Histórico do encaminhamento | `referral_events (referral_id, at)` |
| Fechamento do dia | único `day_closings (unit_id, date)` |

### 3.12 Conferência feita no desenho

A `0038` foi aplicada do zero num banco de teste e sobre uma instituição semeada com a demonstração até a `0036` (a
carga de antes), e a carga nova rodou depois dela (34 lotações; a acadêmica com a preceptora padrão). Conferido: as
contagens iguais antes e depois; o código na ordem de início e a sequência seguinte; o realizado da conversão; os
gatilhos (aberto com registro assinado não é realizado; o encerramento realiza; o registro enviado depois tira o
realizado até a validação, que realiza na data dela; evasão nunca; o atestado sozinho não realiza; o rascunho que
ninguém enviou não tira o realizado; descartá-lo não muda nada; o registro enviado que passa a outro atendimento
recalcula os dois; o registro assinado não se apaga); os CHECK (devolução sem comentário ou de registro nunca enviado, o
autor validando o próprio registro, cancelamento sem motivo, realizado fora do encerrado, código do legado sem origem,
produção do registro sem a origem `REGISTRO`, quantidade zero, destino interno sem CBO ou externo com tipo de vaga,
situação que não é da via, interno agendado sem agendamento, desmarcação fora sem motivo, evento desconhecido, canal
desconhecido); o canal `ENCAMINHADO` e o evento `CHEGADA_ANULADA`; os 13 destinos com o CBO certo; e a paridade de
`omni_chave_busca` com `chaveDeBusca`. A etapa API-ATENDIMENTO transforma esse roteiro no teste
`apps/api/test/migracao-0038.test.ts` (seção 9).

## 4. Regras (`packages/shared/src/atendimento.ts`)

TypeScript puro (sem zod), exportado no `index.ts`, como `agenda.ts`. A API confere com elas e a tela mostra o que vale.

| Grupo | Exportações |
|---|---|
| Situação e realizado | `SITUACOES_ATENDIMENTO`, `SITUACOES_ABERTAS`, `TIPOS_ATENDIMENTO`, `DESFECHOS_ATENDIMENTO`, `SITUACOES_EXIBIDAS_ATENDIMENTO`, `REGISTROS_QUE_NAO_REALIZAM`, `atendimentoRealizado`, `situacaoExibidaDoAtendimento`, `conferirEncerramento` (`RECUSAS_ENCERRAMENTO`) |
| Registro do acadêmico | `SITUACOES_REGISTRO`, `situacaoDoRegistro`, `registroComPreceptor`, `podeValidarRegistro` |
| Quem faz o quê | `PAPEIS_CLINICOS`, `papelClinico`, `podeEmitirAtestado`, `acoesDoAtendimento` (`AcoesDoAtendimento`: assumir, assumir como acadêmico, registrar, enviar, encerrar, evasão, cancelar, desfazer a chegada, prescrever, pedir exame, encaminhar, atestado, comprovante, trocar preceptor e o motivo do que não vale), `DESFECHOS_ADMINISTRATIVOS`, `desfechoPermitido` |
| Cancelamento | `RECUSAS_CANCELAMENTO`, `recusaDoCancelamento`, `situacaoAntesDaChegada` |
| Preceptor | `PROFISSOES`, `profissaoDoCbo`, `preceptorElegivel`, `preceptorSugerido` |
| Textos | `LIMITES_TEXTO`, `validarMotivo`, `validarComentarioDevolucao` |
| Data passada e competência | `DIAS_DATA_PASSADA`, `validarDataPassada`, `proximaCompetencia`, `competenciaDoLancamento` |
| Chegada | `tipoDoAtendimentoDaAgenda`, `decidirChegada` |
| Gerar Atendimentos | `LIMITE_CHEGADAS_POR_LOTE`, `SITUACOES_NO_DIA`, `situacaoNoDia`, `FILTROS_DO_DIA`, `passaNoFiltroDoDia`, `chegadaPermitida`, `chegadaTardiaPermitida`, `conferirLoteDeChegadas`, `RESULTADOS_CHEGADA`, `ACOES_FECHAMENTO`, `acoesDoFechamento`, `validarFechamento`, `ResumoFechamento` |
| Procedimentos | `ORIGENS_PRODUCAO`, `LIMITES_PROCEDIMENTOS`, `validarProcedimentos`, `REGRAS_PRE_GLOSA`, `REGRAS_QUE_BLOQUEIAM`, `instrumentoDoProcedimento`, `procedimentosParaProducao`, `CONSULTAS_AUTOMATICAS`, `consultaAutomatica` |
| Busca | `chaveDeBusca`, `normalizarCid`, `formatarCid`, `consultaDoCid`, `consultaDaSigtap` |
| Documentos | `TIPOS_DOCUMENTO`, `RECEITAS_DO_ITEM`, `receitaDoItem`, `VIAS_DA_RECEITA`, `separarReceitas`, `podeImprimir`, `linhasDaAssinatura` |
| Encaminhamentos | `TIPOS_DESTINO`, `VIAS_ENCAMINHAMENTO`, `SITUACOES_ENCAMINHAMENTO`, `SITUACOES_DA_VIA`, `SITUACOES_EXIBIDAS_ENCAMINHAMENTO`, `situacaoExibidaDoEncaminhamento`, `EVENTOS_ENCAMINHAMENTO`, `protocoloEncaminhamento`, `protocoloEncaminhamentoValido`, `codigoDoDestino`, `validarDestino`, `validarEncaminhamento`, `ACOES_ACOMPANHAMENTO`, `situacaoDepoisDoAcompanhamento`, `validarAcompanhamento`, `acoesDoEncaminhamento`, `PAGINA_ENCAMINHAMENTOS`, `PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS` |

As validações devolvem `ErroDeCampo[]` (`{ campo, mensagem }`, o da agenda): a tela mostra a mensagem no próprio campo
enquanto digita, e a API responde as mesmas em 400 `VALIDACAO` (`details`). A data de "hoje" é sempre a do fuso da
instituição, como na agenda (`VagasService.hoje`).

## 5. API

Rotas novas em `/api/atendimento` e `/api/encaminhamentos`, em português. Convenções da agenda: datas civis
`AAAA-MM-DD` no fuso da instituição, instantes ISO 8601, horários `HH:MM`; corpos validados com zod (`zv`) a partir dos
tipos de `atendimento-api.ts`; `DomainError(código, mensagem, status)`. Toda rota age na **unidade da sessão**: o
atendimento, o registro, o agendamento e o encaminhamento de outra unidade respondem 404 (o encaminhamento interno
também é visto pela unidade de destino, na lista `RECEBIDOS`). As listas trazem a pessoa como `PacienteRef` (sem CPF nem
telefones). O teste de cada etapa confere os controladores com `ROTAS_ATENDIMENTO` da etapa e as mudanças de
`ROTAS_ALTERADAS`.

**O acadêmico (`@PermiteAcademico`)**: a guarda (`core/auth.guard.ts`) recusa o papel `ACADEMICO` (403 `PROIBIDO`, "O
acadêmico só acessa o atendimento que conduz") em toda rota que não é `@Public` e não tem o decorador novo
`@PermiteAcademico` (`core/academico.ts`). Têm o decorador: as rotas da sessão que não são públicas (`GET /auth/me`,
`POST /auth/password`, `POST /auth/mfa/setup`, `POST /auth/mfa/enable`), `GET /directory`, `GET /accessibility/config`,
`GET /pops` e `GET /pops/:id`, as rotas novas com "acadêmico: sim" e as alteradas com "acadêmico: sim". Nelas, o serviço
confere o atendimento (`academic_id` = a sessão; nas listas, também os aguardando da unidade): fora dele, 403
`ACADEMICO_FORA_DO_ATENDIMENTO`. O certificado digital e `/signatures` ficam fechados para ele.

### 5.1 Rotas da etapa API-ATENDIMENTO (24)

| Método e caminho | Permissão (basta uma) | Acadêmico | Entrada | Resposta | O que faz |
|---|---|---|---|---|---|
| `GET /atendimento/lista` | `prontuario.ler`, `prontuario.evoluir`, `atendimento.gerar` | sim | `FiltroAtendimentos` | `ListaAtendimentos` | Atendimentos do dia, abertos e pendentes |
| `GET /atendimento/encounters/:id` | `prontuario.ler`, `prontuario.evoluir` | sim | | `PainelAtendimento` | Situação, realizado, acadêmico, agendamento e ações |
| `POST /atendimento/encounters/:id/cancelar` | `atendimento.cancelar` | | `CancelarAtendimento` | `ResultadoCancelamentoAtendimento` | Cancela o atendimento aberto por engano |
| `POST /atendimento/agendamentos/:id/desfazer-chegada` | `atendimento.cancelar` | | `DesfazerChegada` | `ResultadoCancelamentoAtendimento` | Desfaz a chegada do agendamento |
| `POST /atendimento/agendamentos/:id/chegada-tardia` | `atendimento.gerar`, `agenda.marcar` | | `ChegadaTardia` | `ResultadoChegadaTardia` | Desfaz a falta de hoje e registra a chegada |
| `PATCH /atendimento/notes/:id/procedimentos` | `prontuario.evoluir` | sim | `AlterarProcedimentos` | `ProcedimentosDoRegistro` | Procedimentos do registro em rascunho |
| `POST /atendimento/procedimentos/critica` | `prontuario.evoluir`, `prontuario.validar` | sim | `PedidoCritica` | `RespostaCritica` | Crítica pré-glosa enquanto digita |
| `GET /atendimento/sigtap` | `prontuario.evoluir`, `prontuario.validar` | sim | `FiltroSigtap` | `RespostaSigtap` | Busca da SIGTAP por nome ou código |
| `GET /atendimento/cid` | `prontuario.ler`, `prontuario.evoluir`, `encaminhamento.registrar`, `faturamento.criticar` | sim | `FiltroCid` | `RespostaCid` | Busca da CID-10 por nome ou código |
| `GET /atendimento/cid/situacao` | `parametros.gerir` | | | `SituacaoTabelaCid` | A tabela CID-10 carregada |
| `POST /atendimento/cid/carga` | `parametros.gerir` | | zip do DATASUS ou `{ fileBase64 }` | `ResultadoCargaCid` | Carga da CID-10 oficial do DATASUS |
| `GET /atendimento/encounters/:id/documentos` | `prontuario.ler`, `prontuario.evoluir`, `fila.emitir` | | | `DocumentosDoAtendimento` | Documentos que o atendimento imprime |
| `POST /atendimento/encounters/:id/documentos` | `prescricao.emitir`, `exame.solicitar`, `prontuario.encerrar`, `prontuario.evoluir`, `fila.emitir` | | `PedidoDocumento` | PDF | Receita, pedido de exames, atestado ou comprovante (sem certificado) |
| `GET /atendimento/data-passada/agendamentos` | `atendimento.data_passada` | | `{ pacienteId; data }` | `AgendamentoParaDataPassada[]` | Agendamentos da pessoa no dia passado |
| `POST /atendimento/data-passada` | `atendimento.data_passada` | | `RegistrarDataPassada` | `PainelAtendimento` (201) | Abre o atendimento de um dia que passou |
| `GET /atendimento/preceptores` | `prontuario.evoluir`, `cadastros.profissionais` | sim | `{ atendimentoId }` | `OpcoesDePreceptor` | Preceptores elegíveis e o sugerido |
| `POST /atendimento/encounters/:id/academico` | `prontuario.evoluir` | sim | `AssumirComoAcademico` | `PainelAtendimento` | O acadêmico assume o atendimento |
| `POST /atendimento/encounters/:id/preceptor` | `prontuario.evoluir`, `cadastros.profissionais` | sim | `TrocarPreceptor` | `PainelAtendimento` | Troca o preceptor |
| `POST /atendimento/notes/:id/enviar` | `prontuario.evoluir` | sim | | `RegistroResumo` | O acadêmico envia o registro ao preceptor |
| `GET /atendimento/preceptoria/fila` | `prontuario.validar` | | | `FilaPreceptoria` | Registros enviados ao preceptor da sessão |
| `POST /atendimento/notes/:id/devolver` | `prontuario.validar` | | `DevolverRegistro` | `RegistroResumo` | Devolve ao acadêmico com comentário |
| `POST /atendimento/notes/:id/validar` | `prontuario.validar` | | `ValidarRegistro` | `RegistroResumo` | Confere, edita e assina o registro do acadêmico |
| `GET /atendimento/preceptoria/lotacoes` | `cadastros.profissionais` | | | `LotacaoPreceptoria[]` | Lotações da unidade: preceptores e acadêmicos |
| `PATCH /atendimento/preceptoria/lotacoes/:id` | `cadastros.profissionais` | | `AlterarPreceptoria` | `LotacaoPreceptoria` | Habilita preceptor e o preceptor padrão |

### 5.2 Rotas da etapa API-FLUXOS (15)

| Método e caminho | Permissão (basta uma) | Entrada | Resposta | O que faz |
|---|---|---|---|---|
| `GET /atendimento/dia` | `atendimento.gerar` | `FiltroDia` | `DiaDeAtendimentos` | Os agendados do dia com a situação de cada um |
| `POST /atendimento/dia/chegadas` | `atendimento.gerar` | `ChegadaEmLote` | `ResultadoChegadaEmLote` | Chegada em lote (cada uma na sua transação) |
| `GET /atendimento/dia/fechamento` | `atendimento.gerar` | `{ data? }` | `PreviaFechamento` | Prévia do fechamento do dia |
| `POST /atendimento/dia/fechamento` | `atendimento.gerar` | `FecharDia` | `ResultadoFechamento` | Lança as faltas e grava o fechamento (idempotente) |
| `GET /encaminhamentos/destinos` | `encaminhamento.ler`, `encaminhamento.registrar`, `encaminhamento.destinos` | `FiltroDestinos` | `DestinoDto[]` | Catálogo de destinos |
| `POST /encaminhamentos/destinos` | `encaminhamento.destinos` | `NovoDestino` | `DestinoDto` (201) | Cadastra destino |
| `PATCH /encaminhamentos/destinos/:id` | `encaminhamento.destinos` | `AlterarDestino` | `DestinoDto` | Altera, desativa ou reativa destino |
| `GET /encaminhamentos/destinos/:id/vagas` | `encaminhamento.registrar`, `agenda.marcar` | `FiltroVagasDoDestino` | `VagasDoDestino` | Próximos horários livres do destino interno |
| `GET /encaminhamentos` | `encaminhamento.ler`, `encaminhamento.registrar` | `FiltroEncaminhamentos` | `ListaEncaminhamentos` | Lista e busca (paginada) |
| `POST /encaminhamentos` | `encaminhamento.registrar` | `NovoEncaminhamento` | `ResultadoEncaminhamento` (201) | Encaminha: o interno marca na agenda; o externo sai com a guia |
| `GET /encaminhamentos/:id` | `encaminhamento.ler`, `encaminhamento.registrar` | | `DetalheEncaminhamento` | O encaminhamento com o histórico |
| `POST /encaminhamentos/:id/agendar` | `encaminhamento.registrar`, `agenda.marcar` | `AgendarEncaminhamento` | `ResultadoEncaminhamento` | Marca o interno na agenda |
| `POST /encaminhamentos/:id/acompanhamento` | `encaminhamento.acompanhar` | `RegistrarAcompanhamento` | `DetalheEncaminhamento` | Marcação fora, realização, contrarreferência |
| `POST /encaminhamentos/:id/cancelar` | `encaminhamento.registrar`, `encaminhamento.acompanhar` | `CancelarEncaminhamento` | `DetalheEncaminhamento` | Cancela (o interno desmarca junto) |
| `POST /encaminhamentos/:id/guia` | `encaminhamento.ler`, `encaminhamento.registrar` | | PDF | Guia de referência (sem certificado) |

Nenhuma rota da API-FLUXOS aceita o acadêmico.

### 5.3 Rotas que já existem e mudam (11, etapa API-ATENDIMENTO)

| Método e caminho | Permissão | Acadêmico | O que muda |
|---|---|---|---|
| `POST /agenda/agendamentos/:id/chegada` | `agenda.marcar` | | `decidirChegada` (o avulso de hoje é ligado; outro aberto recusa 409 `ATENDIMENTO_ABERTO`) e o tipo pela agenda (`tipoDoAtendimentoDaAgenda`) |
| `GET /clinical/encounters/:id` | `prontuario.ler`, `prontuario.evoluir` | sim | Aceita `prontuario.evoluir` (o acadêmico, só no que conduz) e devolve `code`, `realizedAt`, `academicId`, `cancelReason`, `lateEntryReason` |
| `POST /clinical/encounters/:id/start` | `prontuario.evoluir` | | Recusa o acadêmico (ele usa `/atendimento/encounters/:id/academico`) |
| `POST /clinical/encounters/:id/notes` | `prontuario.evoluir` | sim | O acadêmico só no atendimento que conduz; `data.procedimentos` validado (`validarProcedimentos`) |
| `PATCH /clinical/notes/:id` | `prontuario.evoluir` | sim | Recusa o registro aguardando o preceptor (409 `REGISTRO_COM_PRECEPTOR`); o devolvido volta a ser editável, mesmo com o atendimento encerrado |
| `DELETE /clinical/notes/:id` | `prontuario.evoluir` | sim | Recusa o registro que já foi ao preceptor (409 `REGISTRO_JA_ENVIADO`) |
| `POST /clinical/notes/:id/sign` | `prontuario.evoluir` | | Recusa o acadêmico (403 `ACADEMICO_NAO_ASSINA`); crítica que bloqueia (422 `PROCEDIMENTO_BLOQUEADO`); produção dos procedimentos (`note_id`, `REGISTRO`) e `consultaAutomatica` pelo CBO |
| `POST /clinical/encounters/:id/close` | `prontuario.encerrar`, `prontuario.encerrar_proprio`, `atendimento.gerar` | sim | `conferirEncerramento` (o registro enviado ao preceptor não impede), quem encerra (`acoesDoAtendimento`), `desfechoPermitido`, `ended_by`; recusa o cancelado e a evasão |
| `POST /clinical/encounters/:id/certificate` | `prontuario.encerrar` | | Só `podeEmitirAtestado` (médico e multiprofissional); o PDF sai por `POST /atendimento/encounters/:id/documentos` |
| `GET /pops` e `GET /pops/:id` | `pop.consultar` | sim | Aceitam o acadêmico |

E, sem rota nova: `POST /signatures/sign` com o registro validado do acadêmico é do preceptor que validou
(`validated_by`), e o PDF assinado diz "Registrado por <acadêmico>; validado e assinado por <preceptor>".

### 5.4 Regras das rotas

- **Lista** (`GET /atendimento/lista`): sem data nem período, hoje; período de até 31 dias; `abertos=true` traz os
  abertos do dia e os de antes que continuam abertos (`abertoDesde`); `texto` acha por nome, CNS, CPF (só acha, não
  volta) ou código; paginada (50, até 200); `porSituacao` dá a contagem de cada situação exibida (os filtros rápidos).
  Para o acadêmico: só os aguardando (`ABERTO`, `TRIADO`) da unidade e os dele.
- **Painel** (`GET /atendimento/encounters/:id`): o que a entrega acrescenta ao atendimento, com `acoes` calculadas
  para a sessão; o texto dos registros, a triagem, a prescrição e os exames continuam em `GET /clinical/encounters/:id`.
  Audita `prontuario.visualizar`, como hoje.
- **Cancelar e desfazer a chegada**: uma transação; trava o agendamento como a agenda (`travarAgendamento`) antes de
  tocar o atendimento; `recusaDoCancelamento` → 422 `CANCELAMENTO_<RECUSA>`; o evento `CHEGADA_ANULADA` com o motivo e o
  canal `RECEPCAO`; `agendas.avisar` depois (a tela da agenda atualiza).
- **Chegada** (`AgendamentosService.chegada`): `decidirChegada` com os abertos da pessoa na unidade, dentro da trava;
  `LIGAR` grava `appointment_id` (e o responsável vazio vira o profissional da agenda) e o evento `CHEGADA` com
  `dados.ligado`. A **chegada tardia** recebe o motivo, confere `chegadaTardiaPermitida` (422
  `CHEGADA_TARDIA_NAO_PERMITIDA`) e grava `FALTA_DESFEITA` e a chegada na mesma transação. A assinatura de `chegada(ctx,
  id, acolhimento?)` continua a mesma para quem a chama (a chegada em lote da API-FLUXOS e o acolhimento).
- **Registro e assinatura**: o envio ao preceptor confere o mesmo que a assinatura (a avaliação e o CID no SOAP, os
  procedimentos sem bloqueio); a validação tem os mesmos efeitos da assinatura (a produção, a RNDS, a notificação
  compulsória), numa função só usada pelos dois caminhos.
- **Produção** (`core/production.ts`): `recordProduction` aceita `competencia` (a de `competenciaDoLancamento`, pelas
  competências já exportadas da unidade e do instrumento), `noteId` e `origin`; o profissional e o CBO continuam os da
  sessão (na validação, o preceptor).
- **Data passada**: `validarDataPassada` (400); fora do prazo, 422 `PRAZO_DATA_PASSADA`; o agendamento escolhido que
  não serve, 409 `AGENDAMENTO_INELEGIVEL`; a pessoa com atendimento aberto naquele dia não impede (é outro dia).
- **Documentos**: `GET` diz o que existe e o que a sessão imprime (`podeImprimir`), com o motivo do que não vale e os
  itens fora da receita; `POST` devolve `application/pdf` (inline), com o cabeçalho `X-Documento-Sha256`; o documento
  que não existe ou não é da sessão, 422 `DOCUMENTO_INDISPONIVEL`. A pessoa no PDF: nome, nascimento e CNS (o CPF só sem
  CNS); no comprovante, só o nome.
- **CID-10**: a carga aceita o zip cru (`application/zip`, até 10 MB) ou `{ fileBase64 }`; lê as duas planilhas
  (ISO-8859-1, `;`), confere o cabeçalho (`CARGA_CID_INVALIDA`) e troca a tabela numa transação (upsert e remoção do
  que saiu). A busca sem a tabela devolve `tabelaCarregada: false`.
- **Gerar Atendimentos** (API-FLUXOS): `GET /atendimento/dia` junta todos os agendamentos do dia da unidade (também
  os cancelados e os remarcados, que ficam no filtro "Cancelados" de `FILTROS_DO_DIA`), cada um com a situação no dia
  (`situacaoNoDia`), o atendimento dele e as ações; a chegada em lote confere o lote (`conferirLoteDeChegadas`: 422
  `LOTE_GRANDE`) e chama `AgendamentosService.chegada` um a um, guardando o resultado (a recusa leva o código:
  `CHEGADA_FORA_DO_DIA`, `SITUACAO_NAO_PERMITE`, `ATENDIMENTO_ABERTO`); audita `atendimento.chegada_lote` com as
  contagens. O fechamento confere `validarFechamento` (`DIA_FUTURO`, `FECHAMENTO_FORA_DO_PRAZO`), chama
  `AgendamentosService.baixaDeFaltas(ctx, { data, agendaId: null })`, conta o resumo e grava `day_closings` (upsert por
  unidade e dia, `runs + 1`); audita `atendimento.fechar_dia`.
- **Encaminhamentos** (API-FLUXOS): `POST /encaminhamentos` exige o atendimento aberto na unidade da sessão
  (`ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO`) e `validarEncaminhamento`; o protocolo é `protocoloEncaminhamento(ano local
  da emissão, code)`; o interno marca pelo `AgendamentosService.marcar` (canal `ENCAMINHADO`, solicitante a unidade da
  sessão, o tipo de vaga do destino, `escopo` sem unidade quando o destino é de outra unidade), no horário escolhido ou
  no primeiro livre das agendas ativas com o CBO do destino (sem agenda, 422 `DESTINO_SEM_AGENDA`; sem horário com
  `proximaVaga`, fica aguardando vaga, com `aviso`); o cancelamento do interno agendado usa
  `AgendamentosService.cancelar` com o canal `ENCAMINHADO`; a situação exibida do interno lê o agendamento no fim da
  cadeia das remarcações (`rescheduled_from_id`) e o `realized_at` do atendimento dele; a lista filtra pela situação
  exibida com essa junção. Cada ação grava o evento em `referral_events` e a auditoria (`encaminhamento.*`).
- **Guia de referência** (API-FLUXOS, `guia.ts`): `renderDocument` com a unidade de quem encaminha, a pessoa (nome, CNS,
  nascimento, sexo, nome da mãe, telefone e município: o que a regulação do município pede para marcar; o CPF só sem
  CNS), o destino, a prioridade, o motivo, o CID, os critérios e os exames do protocolo, as orientações do destino, o
  profissional que pediu e `linhasDaAssinatura`; evento `GUIA_IMPRESSA` (com o sha256) e auditoria `encaminhamento.guia`.
- **Chave `regulacaoEnabled`** (API-FLUXOS): `/auth/me` devolve `features.regulacaoEnabled` (ausente = ligada:
  `tenantSettings`); `PATCH /platform/tenants/:id` aceita a chave. As rotas da regulação continuam respondendo.

### 5.5 Códigos de erro

Além de `VALIDACAO` (400), `NAO_ENCONTRADO` (404), `PROIBIDO` (403) e `OPERACAO_SIMULTANEA` (409), os de
`ERROS_ATENDIMENTO` (o status e a mensagem estão lá): `ATENDIMENTO_ABERTO` (409), `ATENDIMENTO_ENCERRADO`,
`RASCUNHOS_PENDENTES`, `SEM_REGISTRO`, `CANCELAMENTO_<RECUSA>` (um por recusa de `RECUSAS_CANCELAMENTO`),
`DESFECHO_NAO_PERMITIDO` (403), `ACADEMICO_NAO_ASSINA` (403), `ACADEMICO_FORA_DO_ATENDIMENTO` (403),
`ATENDIMENTO_COM_ACADEMICO` (409), `PRECEPTOR_INELEGIVEL`, `REGISTRO_COM_PRECEPTOR` (409), `REGISTRO_NAO_ENVIADO`
(409), `REGISTRO_JA_ENVIADO` (409), `PROCEDIMENTO_BLOQUEADO`, `PRAZO_DATA_PASSADA`, `AGENDAMENTO_INELEGIVEL` (409),
`DOCUMENTO_INDISPONIVEL`, `TABELA_CID_VAZIA`, `CARGA_CID_INVALIDA`, `LOTE_GRANDE`, `DIA_FUTURO`,
`FECHAMENTO_FORA_DO_PRAZO`, `CHEGADA_TARDIA_NAO_PERMITIDA`, `DESTINO_DUPLICADO` (409), `DESTINO_INATIVO`,
`DESTINO_SEM_AGENDA`, `SEM_VAGA_NO_DESTINO`, `ENCAMINHAMENTO_SITUACAO` (409), `ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO`
e `PERIODO_LONGO` (os sem status indicado são 422). Os da agenda (`CHEGADA_FORA_DO_DIA`, `SITUACAO_NAO_PERMITE`,
`SEM_VAGA` e os outros de `ERROS_AGENDA`) continuam valendo nos caminhos da agenda.

### 5.6 Trilha de auditoria e dados pessoais

As ações de `AUDITORIA_ATENDIMENTO`: `atendimento.cancelar`, `agenda.chegada_desfeita`, `atendimento.data_passada`,
`atendimento.academico`, `atendimento.preceptor`, `prontuario.enviar`, `prontuario.devolver`, `prontuario.validar`,
`prontuario.procedimentos`, `documento.imprimir`, `cid10.carregar`, `preceptoria.alterar`, `atendimento.chegada_lote`,
`atendimento.fechar_dia`, `encaminhamento.destino`, `encaminhamento.criar`, `encaminhamento.agendar`,
`encaminhamento.acompanhar`, `encaminhamento.cancelar` e `encaminhamento.guia`. O `payload` guarda ids, datas, códigos e
contagens; nunca nome, CPF, CNS, telefone, motivo ou texto clínico (o envio, a devolução e a validação guardam o
conteúdo do registro como a assinatura de hoje: `prontuario.assinar` é a exceção que já existe, porque é a prova do
registro). O `data` de `referral_events` segue a mesma regra.

## 6. Permissões

Novas em `roles.ts`: `atendimento.gerar`, `atendimento.cancelar`, `atendimento.data_passada`,
`prontuario.encerrar_proprio`, `prontuario.validar`, `encaminhamento.ler`, `encaminhamento.registrar`,
`encaminhamento.acompanhar` e `encaminhamento.destinos`. Os papéis que as recebem por padrão (o que já existia fica):

| Papel | Recebe |
|---|---|
| Recepção | `atendimento.gerar`, `atendimento.cancelar`, `encaminhamento.ler`, `encaminhamento.acompanhar` (a recepção faz a chegada em lote, fecha o dia, imprime a guia e registra a marcação fora) |
| Enfermagem | `prontuario.encerrar_proprio`, `prontuario.validar`, `exame.solicitar`, `atendimento.cancelar`, `atendimento.data_passada`, `encaminhamento.ler`, `encaminhamento.registrar`, `encaminhamento.acompanhar` |
| Médico | `prontuario.validar`, `atendimento.cancelar`, `atendimento.data_passada`, `encaminhamento.ler`, `encaminhamento.registrar`, `encaminhamento.acompanhar` |
| Multiprofissional | as mesmas do médico |
| Gestor | `atendimento.gerar`, `atendimento.cancelar`, `encaminhamento.ler`, `encaminhamento.acompanhar`, `encaminhamento.destinos` (a gestão mantém o catálogo; não encaminha nem marca) |
| Acadêmico (novo) | `prontuario.evoluir`, `prontuario.encerrar_proprio`, `pop.consultar`, `libras.acionar` |

`prontuario.validar` só vale na lotação habilitada (`user_assignments.preceptor`) e no atendimento de que é o
responsável (`podeValidarRegistro`). `agenda.marcar` (recepção e serviço social) também agenda o encaminhamento interno
que aguarda vaga.

## 7. Menu por módulo

Na UNIRG (módulos da Fase 1, `MODULOS_FASE_1`):

| Item | Caminho | Módulo (`moduloDoMenu`) | Aparece com |
|---|---|---|---|
| Atendimentos (existe) | `/atendimentos` | `atendimento` | `prontuario.evoluir` |
| Gerar atendimentos (novo) | `/atendimentos/gerar` | `atendimento` | `atendimento.gerar` |
| Encaminhamentos (novo) | `/encaminhamentos` | `regulacao` ("Encaminhamentos e regulação") | `encaminhamento.ler` ou `encaminhamento.registrar` |
| Regulação (existe) | `/regulacao` | `regulacao` | `regulacao.ler` e a chave `regulacaoEnabled` ligada (ausente = ligada) |

A fila do preceptor (`/atendimentos/validacao`) é uma aba de Atendimentos, sem item próprio. Na publicação, a UNIRG
recebe `regulacaoEnabled: false` (`PATCH /platform/tenants/:id`): some o item Regulação e o painel de solicitação à
regulação no atendimento; a demonstração continua com tudo.

## 8. Telas

Todas no design system (`components/ui`: `badge`, `button`, `card`, `dialog`, `input` com `Field`, `misc`, `table`,
`tabs`, `toast`; o shell em `components/shell`), em português, com: a busca no alto; os filtros rápidos em chips com a
contagem; a validação enquanto digita, com a mensagem no próprio campo (`Field` com `error`, ligado por
`aria-describedby`); o botão de cada ação só quando ela vale (pelas `acoes` da API) e, quando não vale, desabilitado com
o motivo na dica; os estados **carregando** (esqueleto da tabela ou do cartão), **vazio** (frase do que fazer) e
**erro** (a mensagem da API e "Tentar de novo"); foco visível, teclado em tudo (diálogos com `Esc`, foco no primeiro
campo e de volta no botão que abriu), contraste de 4,5:1; no **celular**, as tabelas viram cartões, a barra de ações
fica presa embaixo e os diálogos ocupam a tela. Os campos do legado que faltarem (sem prints) entram como colunas e
filtros a mais nestas mesmas telas, sem mudar as rotas.

### 8.1 Atendimento (`/atendimento?id=`, TELAS-ATENDIMENTO)

- **Cabeçalho** (`PainelAtendimento`): a pessoa (nome, idade, sexo, CNS), "Atendimento nº <código>", o tipo, a
  situação exibida (badge), o agendamento ("07:00 · Clínica médica · Dra. Carla"), o responsável e, com acadêmico,
  "Acadêmico: <nome> · Preceptor: <nome>"; as marcas "Registrado depois" (dica: o motivo, quem e quando registrou),
  "Importado do sistema anterior" e, no cancelado, a faixa com quando, quem e o motivo.
- **Ações** (das `acoes`): Assumir; Assumir como acadêmico (diálogo com os elegíveis e o sugerido marcado); Encerrar
  (os desfechos de `desfechoPermitido`; o motivo de `motivos.encerrar` quando não vale); Evasão; Imprimir (diálogo
  Documentos: cada um com Imprimir, o motivo do que não vale, os itens fora da receita, o PDF assinado quando houver e
  as impressões já feitas); Mais: Cancelar atendimento e Desfazer chegada (diálogo com o motivo e o que vai acontecer:
  "N rascunhos descartados, N pedidos de exame cancelados, a classificação de risco fica, o agendamento volta para
  Agendado"), Trocar preceptor.
- **Abas**: Evolução (SOAP), Prescrição, Exames, Encaminhamentos (o componente `EncaminhamentosDoAtendimento` do
  contrato, no lugar do `RegulationPanel`).
- **Procedimentos** (no registro em rascunho, fora da UBS): a busca da SIGTAP (nome ou código; o resultado mostra o
  código, o nome, BPA-I ou BPA-C e "CBO incompatível"), a quantidade, o CID do item; a crítica abaixo de cada item
  (aviso em âmbar; bloqueio em vermelho, com a mensagem), pedida 400 ms depois da última tecla; a linha "A consulta
  <código> entra sozinha na assinatura".
- **CID por nome**: o campo `CidBusca` (do contrato: o código ou as palavras, sem acento; o sexo da pessoa tira os
  códigos do outro); sem a tabela carregada, aceita o código digitado e avisa.
- **Registro com data passada**: em Atendimentos, "Registrar atendimento de outro dia" (`atendimento.data_passada`):
  a pessoa (busca de pessoas), a data (de ontem a 7 dias atrás), os agendamentos dela naquele dia (escolher um ou "sem
  agendamento", com o horário), o tipo e o motivo; abre o atendimento e leva a ele.
- **O que o acadêmico vê**: Atendimentos mostra só os aguardando da unidade e os dele; no atendimento, a Evolução e os
  procedimentos, "Enviar ao preceptor" no lugar de Assinar, a faixa do comentário quando foi devolvido; sem Prescrição,
  Exames, Encaminhamentos, Imprimir, busca de pessoas, histórico da pessoa, IA e ditado (a tela só chama as rotas com
  "acadêmico: sim").
- **Enfermagem**: Encerrar no atendimento dela, a aba Exames com Solicitar, o pedido de exames e o comprovante.
- **Atalhos**: `Ctrl+Enter` assina (o acadêmico envia ao preceptor); `Alt+1` a `Alt+4` trocam de aba.

### 8.2 Atendimentos (`/atendimentos`) e a fila do preceptor (`/atendimentos/validacao`, TELAS-ATENDIMENTO)

- **Atendimentos** (`GET /atendimento/lista`): a data (hoje) e "Abertos de dias anteriores"; os filtros rápidos pela
  situação exibida (Aguardando, Em atendimento, Aguardando o preceptor, Realizados, Encerrados sem registro, Cancelados,
  Evasão) com a contagem; "Meus"; a busca (nome, CNS, código); cada linha com a hora e o código, a pessoa, o
  agendamento, a cor da classificação, o responsável e o acadêmico, a situação e as marcas; Assumir ou Abrir. Abas
  Atendimentos e Validação (com `prontuario.validar`, com o número que aguarda).
- **Validação**: aguardando (o mais antigo primeiro) e devolvidos; ao abrir um, o registro editável (os campos do SOAP e
  os procedimentos com a crítica), Devolver (diálogo com o comentário) e Validar e assinar; depois de cada ação, o
  próximo. Sem a lotação habilitada (`preceptorHabilitado: false`): "Você não está habilitado como preceptor nesta
  unidade. A gestão habilita em Administração > Preceptoria". Atalhos: `J` e `K` (próximo e anterior), `Ctrl+Enter`
  (validar e assinar), `D` (devolver).
- **Administração**: aba **Preceptoria** (`cadastros.profissionais`): as lotações da unidade, com o filtro
  Preceptores e Acadêmicos, "Preceptor habilitado" (só de papel clínico) e, na do acadêmico, o preceptor padrão (os
  elegíveis); aba **CID-10** (`parametros.gerir`): a tabela carregada (contagens, quando, quem, arquivo e sha256) e o
  envio do arquivo do DATASUS, com o resultado (novas, alteradas, removidas).

### 8.3 Gerar atendimentos (`/atendimentos/gerar`, TELAS-FLUXOS)

- O dia (hoje; até 7 dias atrás para fechar), a agenda e o profissional; os filtros rápidos de `FILTROS_DO_DIA` (Todos,
  A chegar, Presentes, Concluídos, Faltas, Cancelados) com a contagem; a busca pelo nome.
- A tabela (`LinhaDoDia`): a caixa de seleção (só nas linhas com `acoes.chegada`), o horário ou a ficha, a pessoa, a
  agenda e o profissional, o tipo de vaga, a situação no dia e o código do atendimento (leva a ele). "Selecionar os a
  chegar" marca os visíveis que podem chegar.
- A barra de ações presa embaixo: "Registrar chegada (N)" → o resultado de cada um (registradas, já tinham chegado,
  não registradas com o motivo); os recusados continuam marcados. Por linha: Chegada, Chegada tardia (o motivo) e
  Desfazer chegada (o motivo; rota da API-ATENDIMENTO).
- **Fechar o dia**: a prévia (faltas a lançar, ainda no horário, abertos do dia e pendentes de antes) e a lista dos
  abertos (`GET /atendimento/lista?abertos=true&data=`), cada um com as ações de `acoesDoFechamento` (Encerrar, com o
  desfecho; Cancelar, com o motivo; Evasão; Deixar aberto), feitas ali mesmo pelas rotas de cada uma; depois, "Lançar as
  faltas e fechar o dia" e o resumo (`ResumoFechamento`). O dia fechado mostra "Fechado às 18:02 por <nome>" (e quantas
  vezes).
- Atalhos: `/` vai à busca; `Espaço` marca a linha em foco; `Alt+A` seleciona os a chegar; `Ctrl+Enter` registra a
  chegada dos selecionados.

### 8.4 Encaminhamentos (`/encaminhamentos` e a aba do atendimento, TELAS-FLUXOS)

- **Do atendimento** (`EncaminhamentosDoAtendimento`, propriedades fixas no contrato): os encaminhamentos do atendimento
  (`GET /encaminhamentos?atendimentoId=`) e Encaminhar (com `podeEncaminhar`): o destino (agrupado em Interno e
  Externo, com os critérios e os exames do protocolo), o motivo (pré-preenchido com a avaliação e o plano), a
  prioridade, o CID (`CidBusca`, pré-preenchido), e, no interno, os próximos horários do destino (escolher um, "o
  próximo livre" ou "deixar aguardando vaga"); no externo, Imprimir a guia logo depois. Com a chave `regulacaoEnabled`
  ligada e `regulacao.solicitar`, continua ali a solicitação à regulação própria (o `RegulationPanel` de hoje).
- **Lista** (abas Enviados, Recebidos e Destinos): a busca (protocolo, nome ou CNS), o período (últimos 30 dias), os
  filtros rápidos pela situação exibida com a contagem, a via, o destino e a prioridade; paginada; cada linha com o
  protocolo, a data, a pessoa, o destino, a via, a prioridade, a situação e o agendamento ou a marcação fora. O detalhe
  (painel lateral; tela cheia no celular): o motivo, o CID, os critérios, as pendências do protocolo, o agendamento, o
  histórico e as ações de `acoesDoEncaminhamento` (Agendar, com os horários; Imprimir guia; Registrar acompanhamento,
  com os campos da ação escolhida; Cancelar, com o motivo).
- **Destinos** (`encaminhamento.destinos`): o catálogo com o código, o nome, o tipo, a via, o CBO, a unidade, o tipo de
  vaga, o protocolo e "N agendas ativas" (zero em âmbar: o encaminhamento fica aguardando vaga); Novo e Editar
  (`validarDestino` enquanto digita; o código sugerido por `codigoDoDestino`), Desativar e Reativar.
- Atalhos: `/` vai à busca; `Enter` abre a linha em foco.

## 9. Divisão em etapas

Quatro etapas em paralelo, só com este contrato. Cada arquivo tem um dono só. **Arquivos do contrato, congelados
durante as quatro**: `packages/shared/src/atendimento.ts` e o teste dele, `atendimento-api.ts`, `roles.ts`, `agenda.ts`,
`modulos.ts` e `index.ts`; `packages/database/prisma/tenant/schema.prisma` e a `0038`; `packages/database/src/settings.ts`
e o teste dele; a carga de demonstração (`packages/database/src/seed`); `README.md`; este documento. O que precisar mudar
neles vai como pendência no resultado da etapa (quem junta as etapas aplica). Os documentos: só as etapas da API
acrescentam linhas em `docs/BACKLOG-FASE-2.md` (seção "Atendimento e encaminhamentos"); as das telas mandam as ideias
como pendência; `docs/FASE-1.md` fica com quem junta. O único arquivo comum é `apps/api/src/app.module.ts`: cada etapa da
API acrescenta só a linha dos módulos dela.

### 9.1 API-ATENDIMENTO

Novos em `apps/api/src/modules/atendimento/` (os nomes de dentro são da etapa): `atendimento.module.ts` (importa o
`AgendaModule`), `atendimento.schemas.ts`, `atendimento.controller.ts` e `atendimento.service.ts` (lista, painel,
cancelar, desfazer a chegada, chegada tardia, data passada), `procedimentos.service.ts` (SIGTAP, crítica e a produção
do registro, exportado para o clínico), `cid.service.ts` (busca e carga do DATASUS, com o `zip.ts` do faturamento),
`documentos.service.ts` (os PDFs com `renderDocument`), `preceptoria.controller.ts` e `preceptoria.service.ts`,
`apresentacao.ts`; e `apps/api/src/core/academico.ts` (`PermiteAcademico`).

Alterados: `app.module.ts` (a linha do módulo); `core/auth.guard.ts` (a recusa do acadêmico); `core/production.ts`;
`modules/clinical/clinical.controller.ts`, `clinical.service.ts` e `clinical.module.ts` (as rotas da seção 5.3);
`modules/agenda/agendamentos.service.ts` (a chegada, a chegada tardia e desfazer a chegada; o `AgendaModule` continua
exportando o `AgendamentosService`); `modules/pops/pops.controller.ts`, `modules/auth/auth.controller.ts`,
`modules/auth/directory.controller.ts` e `modules/accessibility/accessibility.module.ts` (`@PermiteAcademico`);
`modules/signatures/signatures.service.ts` (o registro validado assinado pelo preceptor).

Testes: novos `apps/api/test/atendimento.test.ts` (os controladores conferem com `ROTAS_ATENDIMENTO` da etapa e
`ROTAS_ALTERADAS`; cancelar e desfazer, com o prazo e cada recusa; a chegada com aberto (ligar e recusar) e o tipo pela
agenda; a chegada tardia; o realizado pelo encerramento, pela validação e pelo fechamento; o acadêmico recusado fora
das rotas dele e fora do atendimento que conduz; o fluxo enviar, devolver, corrigir, validar; a produção em nome do
preceptor; a enfermagem encerra só o dela e pede exame; procedimentos, crítica e bloqueio; consulta automática pelo
CBO; data passada com a competência seguinte; documentos com as vias, os itens fora e a auditoria; carga e busca da
CID-10 com um zip sintético de poucos códigos oficiais) e `apps/api/test/migracao-0038.test.ts` (o roteiro da seção
3.12). Alterados, se precisar: `clinical.test.ts`, `agenda-agendamentos.test.ts`, `reception-triage.test.ts`.

### 9.2 API-FLUXOS

Novos em `apps/api/src/modules/gerar-atendimentos/`: `gerar-atendimentos.module.ts` (importa o `AgendaModule`),
`dia.schemas.ts`, `dia.controller.ts` e `dia.service.ts` (o dia, a chegada em lote e o fechamento). Novos em
`apps/api/src/modules/encaminhamentos/`: `encaminhamentos.module.ts` (importa o `AgendaModule`),
`encaminhamentos.schemas.ts`, `destinos.controller.ts` e `destinos.service.ts`, `encaminhamentos.controller.ts` e
`encaminhamentos.service.ts` (encaminhar, agendar, acompanhar, cancelar, lista e detalhe), `guia.ts` (o PDF),
`apresentacao.ts`. Dois controladores com o prefixo `atendimento` convivem (o da API-ATENDIMENTO não tem rota
`/atendimento/:id` de um segmento só).

Alterados: `app.module.ts` (as linhas dos dois módulos); `modules/auth/auth.service.ts` (`features.regulacaoEnabled`);
`modules/platform/platform.controller.ts` (a chave no `PATCH`); `packages/shared/src/regulacao.ts` (em `ESPECIALIDADES`,
o CBO da nefrologia passa a 225109 e o da dermatologia a 225135, os do catálogo da `0038`: hoje estão 225135 e 225140,
o dermatologista e o médico do trabalho; nada usa esse CBO para decidir, só o catálogo da regulação o mostra).

Testes: novos `apps/api/test/gerar-atendimentos.test.ts` (os controladores conferem com a etapa; o dia com as situações
e as ações; o lote com registrada, já registrada e recusada sem perder as outras; duas chegadas em lote simultâneas do
mesmo agendamento dão um atendimento; o fechamento lança só as vencidas, é idempotente e grava o resumo; o fuso; 404
noutra unidade) e `apps/api/test/encaminhamentos.test.ts` (o catálogo, com o CBO dos 13 destinos da `0038` igual ao de
`ESPECIALIDADES`; o interno no próximo horário, no escolhido e aguardando vaga; o canal e o solicitante no histórico do
agendamento; a situação exibida pelo agendamento, inclusive remarcado; o externo com a guia e o acompanhamento; cancelar
desmarca; a busca por pessoa, protocolo e período, paginada; `regulacaoEnabled` no `/auth/me`). A recusa
`ATENDIMENTO_ABERTO` no lote vem da chegada da API-ATENDIMENTO: o teste dela é da API-ATENDIMENTO, e o lote a herda na
junção. Alterado, se precisar: `platform.test.ts`.

### 9.3 TELAS-ATENDIMENTO

Alterados: `apps/web/src/app/(app)/atendimento/page.tsx`, reescrito `app/(app)/atendimentos/page.tsx`; novo
`app/(app)/atendimentos/validacao/page.tsx`; novos `components/atendimento/*` (os nomes são da etapa) e a busca de
verdade em `components/atendimento/cid-busca.tsx` (as propriedades de `CidBuscaProps` não mudam); alterados
`components/clinical/soap-editor.tsx`, `close-dialog.tsx`, `certificate-dialog.tsx`, `codes-input.tsx`,
`exams-panel.tsx`, `prescription-editor.tsx` e `types.ts`; `app/(app)/administracao/page.tsx` (as duas abas) e novos
`components/admin/preceptoria.tsx` e `components/admin/tabela-cid.tsx`. Teste novo: `apps/web/test/atendimento-telas.test.ts`.

### 9.4 TELAS-FLUXOS

Novos: `apps/web/src/app/(app)/atendimentos/gerar/page.tsx`, `app/(app)/encaminhamentos/page.tsx`,
`components/gerar-atendimentos/*` (com os diálogos de encerrar, cancelar, evasão, chegada tardia e desfazer chegada
dela) e `components/encaminhamentos/*`, inclusive o conteúdo de `do-atendimento.tsx` (as propriedades de
`EncaminhamentosDoAtendimentoProps` não mudam). Alterados: `lib/nav.ts` (os dois itens; Regulação some com
`features.regulacaoEnabled === false`; `itensDoMenu` passa a ler `features`), `lib/types.ts` (`regulacaoEnabled?:
boolean`), `app/(app)/inicio/page.tsx` (as descrições), `components/shell/busca-global.tsx` (sinônimos: chegada,
faltas, fechar o dia, guia de referência), `apps/web/test/nav-modulos.test.ts` e `e2e/smoke.e2e.mjs` (a recepção abre
Gerar atendimentos e Encaminhamentos). Teste novo: `apps/web/test/fluxos-telas.test.ts`.

**Fim de cada etapa**: pacotes, API e web compilam; os testes dela passam; nada fora dos arquivos dela mudou. Quem junta
roda as suítes inteiras e o teste de fumaça.

## 10. Importação do histórico (desenho; outra etapa)

O motor é o da entrega 1 ([`MIGRACAO.md`](MIGRACAO.md)) e o molde, as entidades da entrega 2 ([`AGENDA.md`](AGENDA.md),
seção 12). Ordem: PESSOAS, AGENDAS, COTAS_DIA (se houver), AGENDAMENTOS, **ATENDIMENTOS**, **ENCAMINHAMENTOS**.
Arquivos: `packages/shared/src/migracao.ts` (as colunas dos modelos) e `apps/api/src/modules/migracao/`
(`atendimentos.ts`, `encaminhamentos.ts`, a conferência e o registro em `entidades.ts`).

**De-para**: a pessoa pelo código do legado (o vínculo `PESSOAS`; sem ele, recusa `PESSOA_NAO_IMPORTADA`); o
profissional pelo CPF (`users.cpf`; sem ele, recusa `PROFISSIONAL_NAO_ENCONTRADO`, e o profissional se cadastra
inativo); a unidade pelo CNES ou pelo código (`UNIDADE_NAO_ENCONTRADA`); o agendamento pelo código do legado (o
vínculo `AGENDAMENTOS`); a situação do atendimento por uma tabela de de-para na prévia (padrão: "Atendido" → encerrado e
realizado; "Cancelado" → cancelado com o motivo "Cancelado no sistema anterior"; o resto → encerrado sem registro; a
situação original fica em `legacy_data`); o destino do encaminhamento pelo nome, por uma tabela de de-para na prévia
para os destinos do catálogo (o que não houver, a gestão cadastra antes).

**ATENDIMENTOS** (uma linha por atendimento): código (a chave), código da pessoa, unidade, CPF do profissional, CBO,
data e hora de início, data e hora do fim, situação, código do agendamento (opcional), tipo (opcional; padrão
ambulatorial) e CID principal (opcional). Grava `encounters` com `legacy_source`, `legacy_code`, `legacy_data`,
`created_at` = o início, `code` = o código do legado quando é número e está livre (e acerta a sequência no fim de
cada lote, como a agenda), `realized_at` pela situação (o banco não recalcula o importado), sem registro clínico. Com o
código do agendamento, liga `appointment_id` (o agendamento importado vira `ATENDIDO` se estava agendado ou
confirmado no passado, com o evento `IMPORTADO`; o que já tem outro atendimento vira aviso): é o que faz o AG09 do
passado mostrar o "Código do Atendimento" e o AG07 contar os executados. Sem produção (o BPA do passado já foi
entregue pelo legado).

**ENCAMINHAMENTOS** (uma linha por encaminhamento): código (a chave), data, código da pessoa, unidade, CPF de quem
pediu (opcional), código do atendimento (opcional), destino, via (padrão externo), prioridade (padrão azul), motivo,
CID, situação e as datas do acompanhamento que houver (marcado, realizado, contrarreferência). Grava `referrals` com o
protocolo `ENC-AAAA-NNNNNN` novo (o código do legado em `legacy_code`) e o evento `IMPORTADO`.

**Idempotência**: a chave é `(legacy_source, legacy_code)` (única nas duas tabelas); reimportar a mesma linha não muda
nada; a situação que mudou no legado atualiza e grava o aviso; o que o OmniSaúde gravou depois (registro, validação,
acompanhamento) vale (aviso `MUDOU_NO_OMNISAUDE`). **Conferência de totais**: atendimentos por mês e profissional
(e realizados), encaminhamentos por mês e destino, o arquivo contra o banco, e os números que o usuário digita do
relatório do legado; os números reais não vão para o repositório.

## 11. Impacto nos relatórios (para a entrega 4, na outra cópia)

A entrega 4 ajusta o catálogo e as visões dos relatórios com estas origens (a seção 13 de [`AGENDA.md`](AGENDA.md)
continua valendo para o resto):

| Conceito | Origem no modelo novo |
|---|---|
| Executados (AG07) | Agendamento com atendimento **realizado**: `encounters.appointment_id = appointments.id AND encounters.realized_at IS NOT NULL` (substitui o "atendimento encerrado" que a entrega 2 deixou pendente). O importado traz o realizado do legado |
| Não Executados (AG07) | `appointments.status = 'FALTOU'` (a falta lançada pela baixa ou pelo fechamento do dia); a escolha entre repetir o zero do legado ou mostrar as faltas continua com a entrega 4 |
| A diferença no AG07 | Agendamento `ATENDIDO` cujo atendimento não é realizado (aberto, aguardando o preceptor, encerrado sem registro, evasão) e o agendado sem chegada nem falta: nem executado nem não executado, como no legado |
| Não Compareceram (AG09) | O agendado que não virou atendimento (decisão do usuário): agendamento do dia, fora `CANCELADO` e `REMARCADO`, sem atendimento ligado (`NOT EXISTS (SELECT 1 FROM encounters e WHERE e.appointment_id = a.id)`). Inclui a falta lançada e o agendado sem baixa; a chegada desfeita conta como não compareceu (o vínculo vai para `former_appointment_id`) |
| Sem Agenda (AG09) | Atendimento sem agendamento (`appointment_id IS NULL`) no dia (`started_at` no fuso), na unidade e do profissional (`responsible_id`), fora o `CANCELADO`; inclui o registro com data passada sem agendamento e o avulso |
| Código do Atendimento (AG09) | `encounters.code` |
| Situação (AG09) | `situacaoExibidaDoAtendimento` e os rótulos de `SITUACOES_EXIBIDAS_ATENDIMENTO` (o legado imprime "Atendido": a entrega 4 escolhe se o realizado sai como "Atendido") |
| Cancelado | `encounters.status = 'CANCELADO'` (com `cancel_reason`): fica fora de toda contagem de atendimento |
| Evasão | `encounters.status = 'EVADIU'`: atendimento que existiu e não foi realizado |
| Data do atendimento | `encounters.started_at` (no fuso da instituição); `created_at` é quando foi registrado e `realized_at` quando passou a contar (a assinatura ou a validação): os relatórios por período usam `started_at` |
| Registrado com data passada | `encounters.late_entry_reason IS NOT NULL` (o motivo), com `created_at` |
| Acadêmico e preceptor | `encounters.academic_id` (quem atendeu) e `responsible_id` (o preceptor); no registro, `clinical_notes.author_id` (quem escreveu) e `validated_by` (quem validou e assinou) |
| Profissional do agendamento e do atendimento | O do agendamento continua `schedules.professional_id`; o do atendimento sem agenda, `encounters.responsible_id` |
| Produção do atendimento | `production_records.encounter_id` (com chave estrangeira), `note_id` e `origin`; a competência pode ser a seguinte à do atendimento (registro atrasado) |
| Fechamento do dia | `day_closings.summary` por unidade e dia (quem fechou, quantas vezes) |
| Encaminhamentos | `referrals` e `referral_events`; a situação exibida do interno vem do agendamento no fim da cadeia das remarcações e do `realized_at` do atendimento dele |

As visões de BI de hoje (`bi.atendimentos` da `0002`) não mostram as colunas novas: se o construtor ou os AG
precisarem delas pela réplica, a entrega 4 refaz a visão numa migração dela.

## 12. Decisões

- Papel novo `ACADEMICO`, com a recusa por padrão na API (`@PermiteAcademico`): o mínimo de acesso fica explícito.
- O preceptor é escolhido por atendimento, entre os habilitados da unidade da mesma profissão; a gestão habilita e dá o
  preceptor padrão; a produção sai em nome de quem valida.
- "Realizado" é uma coluna mantida pelo banco (`realized_at`), com uma regra só para todo caminho; o rascunho que
  ninguém enviou não o tira, o registro com o preceptor tira.
- O cancelamento só vale para o que não aconteceu; desfazer a chegada devolve o agendamento à situação de antes, com a
  vaga, até 7 dias.
- A chegada com atendimento aberto liga o avulso de hoje do mesmo tipo e recusa o resto; o tipo vem da agenda.
- O fechamento do dia é uma ação de quem fecha (sem tarefa automática), idempotente, e não encerra nada sozinho: os
  abertos aparecem para a decisão de cada um. Sem encerramento automático dos esquecidos (pergunta 1).
- A chegada tardia é da etapa API-ATENDIMENTO (muda a chegada da agenda), na tela de Gerar atendimentos.
- Procedimentos no registro, com a crítica enquanto digita; só bloqueia o que nunca seria faturado. A consulta
  automática vai pelo CBO (o técnico não ganha consulta de nível superior, como hoje acontece).
- CID-10 por carga do arquivo oficial do DATASUS, como a SIGTAP; a migração cria a tabela vazia.
- Documentos sem certificado com o `renderDocument` de hoje, com a linha de assinatura; a receita comum e a de
  controle especial em duas vias; o comprovante sem CPF, CNS nem motivo; a assinatura ICP-Brasil continua.
- Encaminhamento interno pela agenda (canal `ENCAMINHADO`, solicitante a unidade de quem encaminha); externo pela guia,
  com o acompanhamento; a regulação própria continua, escondida da UNIRG pela chave `regulacaoEnabled`.
- Os 13 destinos com protocolo entram como externos, com o CBO certo (nefrologia 225109, dermatologia 225135); a
  API-FLUXOS acerta o mesmo CBO em `ESPECIALIDADES` (`regulacao.ts`).
- Componentes de contrato na web (`EncaminhamentosDoAtendimento`, `CidBusca`) para as telas andarem em paralelo.
- Odontologia fora desta entrega (o tipo odontológico pela agenda é só para o atendimento nascer certo).

## 13. Perguntas em aberto

Cada uma com o padrão que vale enquanto não há resposta.

1. **Encerrar sozinho o atendimento esquecido aberto?** Padrão: não; ele aparece no fechamento do dia (pendentes de
   antes) e na lista com "Abertos de dias anteriores", até alguém encerrar, cancelar ou marcar a evasão.
2. **Os 7 dias servem** para o registro com data passada, desfazer a chegada e fechar um dia que passou? Padrão: 7 (o
   mesmo de desfazer a falta).
3. **O acadêmico vê o histórico da pessoa** (os atendimentos de antes, os exames)? Padrão: não, só o atendimento que
   conduz; o preceptor mostra o que for preciso.
4. **Quais situações o legado tem para o atendimento e o encaminhamento** (sem prints)? Padrão: o de-para da prévia
   da importação (seção 10).
5. **O AG09 imprime "Atendido" para o realizado?** E o AG07 repete o zero de "Não Executados"? Com a entrega 4.
6. **Que campos a guia de referência leva** para a regulação de Gurupi (SISREG ou central própria)? Padrão: os da
   seção 5.4; o modelo de guia do município, quando vier, entra no `guia.ts`.
7. **Quem é preceptor na UNIRG** e com qual preceptor padrão cada acadêmico começa? Padrão: ninguém habilitado (a
   gestão habilita em Administração > Preceptoria antes do primeiro acadêmico).
8. **O cirurgião-dentista e o psicólogo emitem atestado de afastamento?** Padrão: sim (`MULTIPROFISSIONAL`), no
   alcance do conselho de cada um.
9. **O que a enfermagem pode pedir de exame** (todos ou só os do protocolo)? Padrão: todos do catálogo; a lista por
   protocolo está no backlog.
10. **A urgência de quem tem agendamento hoje conta como a chegada?** Continua a pergunta da entrega 2 (a recepção
    escolhe; a chegada pela agenda não liga a urgência).
