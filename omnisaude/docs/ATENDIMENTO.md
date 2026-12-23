# Atendimento: Gerar Atendimentos, o Atendimento e os Encaminhamentos (Fase 1, entrega 3)

Entrega 3 da [Fase 1](FASE-1.md): as telas **Gerar Atendimentos**, **Atendimento** e **Encaminhamentos** do Assessor
Público no OmniSaúde. Este documento nasceu como o **desenho** e acompanha o que foi feito: o modelo de dados (a
migração `0038_atendimento`, escrita e conferida do zero e sobre a demonstração), as regras puras, as rotas com os
tipos, as permissões, as telas, a divisão do trabalho em quatro etapas paralelas e a importação do histórico. A API e
as telas foram feitas a partir daqui, nas etapas **API-ATENDIMENTO**, **API-FLUXOS**, **TELAS-ATENDIMENTO** e
**TELAS-FLUXOS** (seção 9). Não há prints dessas telas do legado: o que está aqui é genérico, os campos que faltarem
entram onde a seção 8 indica, e o que depende do legado ou de uma decisão da instituição está nas perguntas do fim
(seção 13).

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
| Componentes de contrato da web | `apps/web/src/components/encaminhamentos/do-atendimento.tsx` e `apps/web/src/components/atendimento/cid-busca.tsx` | feito (as etapas das telas completaram) |
| Módulos da API, registrados no `app.module.ts` | `apps/api/src/modules/atendimento/atendimento.module.ts`, `gerar-atendimentos/gerar-atendimentos.module.ts` e `encaminhamentos/encaminhamentos.module.ts` | feito |
| API | `apps/api/src/modules/atendimento`, `gerar-atendimentos` e `encaminhamentos` (testes em `apps/api/test/atendimento*.test.ts`, `gerar-atendimentos.test.ts`, `encaminhamentos.test.ts`, `encaminhamentos-guia.test.ts` e `migracao-0038.test.ts`) | feito (API-ATENDIMENTO e API-FLUXOS) |
| Telas | `/atendimento`, `/atendimentos`, `/atendimentos/validacao`, `/atendimentos/gerar`, `/encaminhamentos`, a aba Comprovantes da Recepção e duas abas da Administração (testes em `apps/web/test/atendimento-*.test.ts`) | feito (TELAS-ATENDIMENTO e TELAS-FLUXOS) |
| Importação do histórico | entidades `ATENDIMENTOS` e `ENCAMINHAMENTOS` da [migração](MIGRACAO.md) (seção 10): `apps/api/src/modules/migracao/atendimentos.ts`, `encaminhamentos.ts` e `conferencia-atendimento.ts` (testes em `apps/api/test/migracao-atendimento.test.ts` e `apps/web/test/migracao-atendimento-telas.test.ts`) | feito |

> **Situação**: feita em 12/12/2026 e publicada em 12/12/2026. Desenho revisado em 10/12/2026; as quatro etapas, a importação, a
> verificação (dados, telas e legado), a correção dos achados, as duas reverificações e as duas correções seguintes
> estão nas decisões da seção 12. A `0038` foi publicada e está travada em
> `migracoes-publicadas.json`. A `0037_relatorios` foi publicada antes (a `0035` fica sem
> uso); as duas não mexem nos mesmos objetos (a `0038` só acrescenta colunas e troca CHECK; as visões da `0037` não
> travam isso). As visões dos relatórios (`bi.rel_*`) não mudam nesta entrega: o que muda na semântica está na seção 11,
> feito na entrega 4 (`0039_relatorios_ag`, 13/12/2026).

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
| Registro do acadêmico | `clinical_notes.academic_id`, `submitted_at`, `returned_*`, `validated_by` | Rascunho → aguardando o preceptor → (devolvido para correção → aguardando) → validado (`situacaoDoRegistro`). Na validação o registro passa a ser do preceptor (o autor, com o papel e o CBO dele) e `academic_id` guarda quem escreveu |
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
| (a) Cancelar o atendimento aberto por engano e desfazer a chegada | `POST /atendimento/encounters/:id/cancelar` e `POST /atendimento/agendamentos/:id/desfazer-chegada`, com o motivo (3 a 500 caracteres). Grava `status = CANCELADO`, `cancelled_at`, `cancelled_by` e `cancel_reason` (CHECK `encounters_cancelamento`). Só se cancela o que não aconteceu (`recusaDoCancelamento`, com quem pede): aberto; sem registro assinado nem enviado ao preceptor (o atestado conta); sem rascunho de outro profissional (`RASCUNHO_DE_OUTRO`: o texto clínico não se apaga por quem não o escreveu, e a recepção que fecha o dia não descarta a evolução que o médico esqueceu); sem prescrição; sem exame coletado ou com resultado; sem encaminhamento ativo; sem internação; sem produção exportada nem lançamento individualizado (BPA-I) para a pessoa; com agendamento, sem a regulação própria já ter dado o agendamento como realizado (`REGULACAO_REALIZADA`: ela conclui a solicitação quando o agendamento fica `ATENDIDO` e já avisou a RNDS; a correção é com a regulação). Na mesma transação (a pessoa, o agendamento e o atendimento travados, nessa ordem: seção 5.8): os rascunhos de quem cancela são apagados; os pedidos de exame só solicitados passam a `CANCELADO`; a classificação de risco fica, com a produção consolidada dela (o ato aconteceu). Com agendamento, a chegada se desfaz junto: o agendamento volta a `CONFIRMADO` (se tinha `confirmed_at`) ou `AGENDADO` (`situacaoAntesDaChegada`), sem `arrived_at`, com o evento `CHEGADA_ANULADA` e o motivo; o vínculo vai para `former_appointment_id` (CHECK `encounters_chegada_desfeita`), o que libera o agendamento para outra chegada. A vaga continua dele: é o mesmo agendamento, na mesma posição. Prazo: até `DIAS_PARA_DESFAZER_FALTA` (7) dias depois do dia do agendamento, o mesmo de desfazer a falta. A chegada desfeita de um dia que passou deixa o agendamento agendado naquele dia (sem baixa automática): o fechamento daquele dia, refeito, lança a falta (a prévia mostra), e o AG09 já o conta como não compareceu. Se a chegada só tinha ligado um atendimento avulso que já existia (`decidirChegada` → `LIGAR`, evento `CHEGADA` com `dados.ligado`), desfazer tira só a ligação e o atendimento continua aberto (`atendimentoMantido`). Quem: `atendimento.cancelar`; a recepção e a gestão em qualquer atendimento da unidade, o profissional só no que abriu ou de que é o responsável | O engano (a pessoa errada, o agendamento errado, o atendimento em dobro) tem de se desfazer sem deixar um "realizado" nem uma falta que não existiram. O que aconteceu (registro assinado, prescrição, exame coletado, procedimento lançado) não se apaga: o atendimento se encerra (ou se marca a evasão). Ficar com o mesmo agendamento guarda a vaga e o histórico; o prazo é o mesmo da falta porque depois dele o histórico da agenda (AG07, AG09) não muda mais |
| (b) "Realizado" | Atendimento **encerrado**, com **ao menos um registro clínico assinado** (fora o atestado sozinho) e **nenhum registro do acadêmico com o preceptor** (enviado e ainda não validado). Gravado em `encounters.realized_at`, mantido pelo banco (funções `omni_realizado_em`, gatilhos `encounters_calcula_realizado` e `clinical_notes_calcula_realizado`): o encerramento, a internação e a alta, o fechamento do dia, a validação do preceptor e a carga da demonstração dão a mesma resposta. A data é a mais tarde entre o encerramento e a última assinatura (com acadêmico, a validação). O rascunho que ninguém enviou não tira o realizado (o encerramento novo o recusa; o de antes da `0038`, a internação e a alta podem tê-lo deixado). A evasão (`EVADIU`) e o cancelado nunca são realizados; o atendimento nunca encerrado também não, e aparece no fechamento do dia como pendente (sem encerramento automático: pergunta 1). O importado (`legacy_source`) traz o realizado do legado e o banco não mexe. A mesma regra está em `atendimentoRealizado` (a tela diz o que vai acontecer). O gatilho do registro trava o atendimento antes de calcular: a validação e o encerramento simultâneos não deixam o encerrado sem o realizado (seção 3.4) | O AG07 (Executados = agendamento com atendimento realizado) e o AG09 dependem dele, e a decisão do usuário diz que com acadêmico só conta depois da validação. Uma coluna mantida pelo banco é uma leitura só para os relatórios e não depende de cada caminho do código lembrar de gravar |
| (c) Acadêmico e preceptor | **Papel novo `ACADEMICO`** ("Acadêmico (estágio supervisionado)"), com lotação na unidade e o CBO da profissão do curso (a família do CBO diz a profissão: `profissaoDoCbo`). Permissões: `prontuario.evoluir`, `prontuario.encerrar_proprio`, `pop.consultar` e `libras.acionar`; sem `paciente.ler` (sem busca de pessoas) e sem `prontuario.ler` (sem prontuário fora do atendimento). A API recusa o papel em toda rota sem `@PermiteAcademico` (403); nas que o têm, ele vê só o atendimento que conduz e, para assumir, os aguardando da profissão dele (`visivelAoAcademico`: pelo CBO da agenda; o avulso sem agenda também), sem CNS nem prontuário da pessoa, e só mexe no que conduz (`academic_id`). **Preceptor**: a gestão habilita a lotação (`user_assignments.preceptor`, só de papel clínico) e pode dar ao acadêmico um preceptor padrão (`default_preceptor_id`). O acadêmico assume o atendimento (`POST .../academico`) escolhendo entre os **elegíveis** (`preceptorElegivel`: lotação ativa na mesma unidade, papel clínico, habilitada, da mesma profissão, outra pessoa); a tela sugere o profissional da agenda, se elegível, senão o padrão (`preceptorSugerido`). O preceptor vira o responsável (`responsible_id`). O acadêmico escreve o registro (SOAP ou evolução, com procedimentos), **não assina** (`ACADEMICO_NAO_ASSINA`) e **envia ao preceptor** (`submitted_at`); enquanto está com o preceptor, não edita (`REGISTRO_COM_PRECEPTOR`). A **fila do preceptor** (`GET /atendimento/preceptoria/fila`) traz o que aguarda, o mais antigo primeiro, e o que foi devolvido; o preceptor confere, pode editar, **devolve com comentário** (`returned_*`; o acadêmico corrige, mesmo com o atendimento encerrado, e envia de novo) ou **valida e assina**: o registro passa a ser do preceptor (`author_id`, `role` e `cbo` dele, com `status ASSINADO`, `signed_at` e `validated_by`) e `academic_id` guarda quem escreveu. O profissional não assume (`start`) o atendimento que um acadêmico conduz (409 `ATENDIMENTO_COM_ACADEMICO`): o preceptor muda pela troca. Troca de preceptor enquanto há registro não validado (o acadêmico ou a gestão, com motivo): o histórico do atendimento (`encounter_events`, migração `0042`, seção 3.13) guarda o evento `PRECEPTOR_TROCADO`, com quando, quem trocou, o preceptor de antes e o novo e o motivo, e o cabeçalho do atendimento mostra a marca "Preceptor trocado" (PENDENCIAS-152). A **produção** sai na validação, em nome do preceptor (o profissional da sessão: CNS e CBO da lotação dele), com `note_id` (o registro de quem escreveu). O acadêmico encerra o atendimento que conduz com desfecho administrativo (alta, encaminhamento, evasão), sem o CID principal (`podeInformarCidPrincipal`; 403 `PROIBIDO`): o diagnóstico fica no registro, que o preceptor valida, e a vigilância corre na validação, em nome do preceptor; encerrado com registro aguardando, fica **Aguardando o preceptor** e vira realizado na validação do último. Auditoria: `atendimento.academico`, `atendimento.preceptor`, `prontuario.enviar`, `prontuario.devolver`, `prontuario.validar` (com `editou`) | Um papel separado deixa o mínimo de acesso explícito (LGPD, art. 6º, III: necessidade) e a recusa por padrão protege das rotas novas que ninguém lembrar de fechar. O preceptor por atendimento, entre os habilitados da mesma profissão, segue o que acontece no estágio (o preceptor do dia pode não ser o padrão) e o conselho de cada profissão (o preceptor responde pelo ato). O BPA-I não aceita acadêmico (sem CNS profissional no CNES): a produção é de quem valida, e o registro guarda quem escreveu. O registro validado passa ao preceptor porque o e-SUS APS (as fichas de atendimento), a RNDS (o RAC), a assinatura com certificado, a pesquisa de satisfação, a produtividade e os indicadores leem o autor do registro como o profissional: com o autor sendo o aluno, o registro da UBS ia ao e-SUS e à RNDS com o CNS e o CBO dele; assim, nenhum desses caminhos muda e nenhum pode esquecer o caso |
| (d) Enfermagem | `prontuario.encerrar_proprio` (encerra só o atendimento de que é a responsável, com os desfechos administrativos: alta, encaminhamento e evasão, `desfechoPermitido`; internação, transferência e óbito são do médico; sem o atestado; sem o CID principal, que é do médico e da equipe multiprofissional: o diagnóstico fica nos registros assinados dela) e `exame.solicitar` (pede exames e imprime o pedido), como na consulta de enfermagem; também `prontuario.validar` (preceptora de acadêmicos de enfermagem), `atendimento.cancelar`, `atendimento.data_passada` e as de encaminhamento. A enfermeira assume o atendimento (fica responsável) e, nele, vê Encerrar, a aba Exames com Solicitar, o pedido de exames e o comprovante para imprimir. A consulta automática vai pelo CBO (enfermeiro: a de nível superior; técnico e auxiliar: nenhuma) | A decisão do usuário. O "dela" é o atendimento de que é a responsável: a enfermagem não tem agenda (decisão da entrega 2), então o atendimento dela é o que ela assumiu. O CBO, e não o papel, diz a consulta, porque o papel ENFERMAGEM junta o enfermeiro e o técnico. Os desfechos são os da consulta de enfermagem: o óbito no encerramento aciona a vigilância, e a internação e a transferência são decisão médica (pergunta 11) |
| (e) Procedimentos realizados | O registro em rascunho guarda os procedimentos (`clinical_notes.data.procedimentos`: código SIGTAP de 10 dígitos, quantidade de 1 a 999, CID opcional; até 20; `validarProcedimentos`). A busca da SIGTAP por nome ou código, sem acento (`GET /atendimento/sigtap`, `consultaDaSigtap`), é de quem atende (`prontuario.evoluir` ou `prontuario.validar`, sem `faturamento.ler`) e marca a compatibilidade com o CBO da sessão. A crítica pré-glosa (`evaluateRecord` de `billing/pre-glosa.ts`) roda enquanto digita (`POST /atendimento/procedimentos/critica`): aviso no item, e bloqueio só no que não está na SIGTAP ou não é de BPA (`REGRAS_QUE_BLOQUEIAM`; a assinatura e a validação respondem 422 `PROCEDIMENTO_BLOQUEADO`). Na assinatura (ou na validação), fora da atenção básica, cada procedimento vira um `production_records` com `encounter_id`, `note_id`, `origin = REGISTRO`, o profissional e o CBO de quem assina, o instrumento pela SIGTAP (`instrumentoDoProcedimento`: BPA-I quando a SIGTAP permite), `performed_at` = o início do atendimento e a competência de `competenciaDoLancamento`; a consulta automática não sai duas vezes (`procedimentosParaProducao`). Na UBS, a produção segue pelo e-SUS APS, como hoje, e o bloco de procedimentos não aparece | A produção nasce do ato, sem digitação depois, e a crítica no momento evita a glosa. Só bloqueia o que nunca seria faturado; o resto (CBO, idade, sexo, CID) pode ter justificativa e continua na crítica do faturamento, como hoje |
| (f) Registro com data passada | `POST /atendimento/data-passada` (`atendimento.data_passada`: médico, enfermagem e multiprofissional; não a recepção nem o acadêmico): de ontem até `DIAS_DATA_PASSADA` (7) dias atrás, com motivo obrigatório, em nome de quem registra (o responsável). `started_at` = o dia e a hora informados (ou o horário do agendamento), `created_at` = agora, `late_entry_reason` = o motivo (CHECK `encounters_data_passada`). O agendamento daquele dia da pessoa na unidade (agendado, confirmado ou faltou, sem atendimento nem remarcação ativa) pode ser ligado: vira `ATENDIDO` com o evento `CHEGADA` (`dados.dataPassada`); se tinha faltado, a falta se desfaz antes (`FALTA_DESFEITA` com o motivo). Marca visível "Registrado depois" (quando e por quem) no atendimento, nas listas e no rodapé dos PDFs do atendimento ("Registrado depois (em <created_at>, por <quem registrou>)", sem o motivo). Na produção, `performed_at` é o dia verdadeiro e a competência é a do dia, ou a próxima aberta se a do dia já foi exportada no BPA (`competenciaDoLancamento`). Auditoria `atendimento.data_passada` (ids e datas) | A contingência (queda de energia ou de rede, atendimento externo) precisa entrar no sistema sem mentir a data. O prazo é o da falta desfeita: o agendamento daquele dia ainda pode deixar de ser falta, e o histórico da agenda se firma depois. A produção atrasada vai na competência seguinte, que é o que o BPA aceita |
| (g) CID-10 por nome | Tabela `cid10` (código sem ponto, descrição, descrição abreviada, categoria ou subcategoria, restrição de sexo), **vazia na migração**: entra pela carga do arquivo oficial do DATASUS (CID10CSV.ZIP, com `CID-10-CATEGORIAS.CSV` e `CID-10-SUBCATEGORIAS.CSV`, ISO-8859-1, separado por `;`) em `POST /atendimento/cid/carga` (`parametros.gerir`), que troca a tabela inteira numa transação (repetir o arquivo não muda nada; auditoria `cid10.carregar` com as contagens e o sha256). A busca (`GET /atendimento/cid`, `consultaDoCid`) é por começo de código ("J18", "j18.9") ou por todas as palavras, sem acento, pela coluna gerada `search_key` (`omni_chave_busca`, a mesma regra de `chaveDeBusca`), sem os códigos do outro sexo. Sem a tabela, o campo aceita o código digitado (`normalizarCid`) e avisa | Fonte oficial e sem dado pessoal, como pede a regra. Carga e não migração: a tabela tem versões do DATASUS e não pesa na migração; é a mesma contingência da SIGTAP, que a gestão já carrega |
| (h) Documentos impressos sem certificado | `POST /atendimento/encounters/:id/documentos` gera no servidor o PDF da **receita** (a comum e a de controle especial, cada uma em duas vias: `VIAS_DA_RECEITA`; os itens das listas A, B, C2, C3 e C4 ficam fora e a tela avisa: `receitaDoItem`), do **pedido de exames**, do **atestado** (o registro `ATESTADO` emitido como hoje) e do **comprovante de comparecimento** (do início ao fim, com o acompanhante, sem CPF, CNS nem motivo); a **guia de referência** sai de `POST /encaminhamentos/:id/guia`. Todos com `renderDocument` de `signatures/pdf.ts` (sem mudança nos documentos que já existiam; a guia usa a opção `compacto`, com o texto das seções um pouco menor, para caber numa folha com a assinatura e o rodapé, e a opção `assinaturaComORodape`, que só ela liga: a assinatura não se separa da faixa de sem assinatura digital e do rodapé, e a guia longa que não os tem juntos no fim da primeira folha passa os três para a seguinte, PENDENCIAS-153): cabeçalho da unidade, a pessoa, o profissional (com acadêmico, o preceptor), o conteúdo, `linhasDaAssinatura` (linha, nome, conselho, CBO, "Assinatura e carimbo") e o rodapé "sem assinatura digital" com quem imprimiu e quando; cada via é um documento, juntado num PDF só pelo pdf-lib. Quem imprime: `podeImprimir` (a receita, quem prescreve; o pedido, quem pede exame; o atestado, o médico e a equipe multiprofissional; o comprovante, a recepção e quem atende, e a recepção o imprime pela linha de Gerar atendimentos e pela aba Comprovantes da Recepção, sem abrir o atendimento; quem não lê o prontuário recebe na lista dos documentos só os tipos que imprime, sem o nome dos exames e dos remédios; a guia, quem lê os encaminhamentos; o acadêmico nunca). Auditoria `documento.imprimir` (tipo, atendimento, referência, vias, sha256) e `encaminhamento.guia` (com o evento `GUIA_IMPRESSA`). A assinatura com certificado ICP-Brasil continua como está: a tela oferece o PDF assinado (`assinaturaDigitalId`) ao lado da impressão; o registro validado do acadêmico é assinado com o certificado pelo preceptor (`validated_by`), não pelo autor | A unidade precisa do papel para a farmácia, o laboratório, o empregador e a regulação do município; a assinatura à mão é o que eles aceitam sem certificado. Reaproveitar o `renderDocument` mantém um modelo de documento só |
| (i) A chegada | Na chegada do agendamento (`AgendamentosService.chegada`, usada pela tela de Agendamentos, pela chegada em lote e pelo acolhimento), `decidirChegada`: o atendimento aberto ligado a outro agendamento do mesmo dia não conta; o avulso de hoje, sem agendamento, do tipo da agenda, fora da urgência, sem responsável ou com o profissional da agenda, é **ligado** ao agendamento (a mesma ida da pessoa); qualquer outro aberto **recusa** a chegada (409 `ATENDIMENTO_ABERTO`); sem aberto, abre. O tipo do atendimento vem da agenda (`tipoDoAtendimentoDaAgenda`: odontológico na de saúde bucal, CBO 2232 ou 3224; ambulatorial nas outras); pelo acolhimento, vale o tipo escolhido, como hoje. **Toda abertura ou ligação** (a chegada, o lote, a chegada tardia, o acolhimento com ou sem agendamento, a data passada) **trava a pessoa** (`FOR NO KEY UPDATE`, antes do agendamento: seção 5.8) e só então lê os abertos; o acolhimento com agendamento não recusa mais antes da chegada: a decisão é a dela. A pessoa unificada (409 `PACIENTE_UNIFICADO`) e a falecida (422 `PACIENTE_FALECIDO`, os da agenda) não abrem atendimento de hoje | Resolve a pendência da entrega 2 (dois atendimentos para a mesma ida; o ambulatorial na agenda de saúde bucal). A urgência não liga sozinha, como já decidido; a pergunta dela continua. Sem a trava da pessoa, o acolhimento sem agendamento e a chegada em lote simultâneos abriam dois atendimentos, e duas chegadas da mesma pessoa (duas agendas no dia) podiam ligar o mesmo avulso, deixando um agendamento atendido sem atendimento |
| (j) Gerar Atendimentos | **Chegada em lote** (`POST /atendimento/dia/chegadas`, até 200): cada agendamento na sua transação, pela chegada da agenda (a mesma trava e a mesma regra, inclusive a (i)); o resultado de cada um (registrada, já registrada, não registrada com o código e a mensagem; na recusa `ATENDIMENTO_ABERTO`, o atendimento que impede, para a tela levar a ele), sem desfazer os outros. **Fechamento do dia** (`POST /atendimento/dia/fechamento`, de hoje até 7 dias atrás): lança a falta dos agendados e confirmados sem chegada cujo horário passou (a baixa de faltas da entrega 2, `baixaDeFaltas`) e grava o resumo em `day_closings` (uma linha por unidade e dia, com o primeiro e o último a fechar e quantas vezes, por `INSERT ... ON CONFLICT`); repetir só lança o que falta (idempotente). O resumo é a fotografia do dia depois das faltas (`faltas` do dia; `faltasLancadas` só desta execução): dois fechamentos simultâneos não lançam duas vezes (a baixa trava os agendamentos) e somam `runs`. Os atendimentos abertos (do dia e os pendentes de antes) aparecem para encerrar, cancelar ou marcar a evasão, cada um pela rota dele (`acoesDoFechamento`); quem fecha o dia sem `prontuario.encerrar` encerra só com desfecho administrativo e registro assinado, e nunca o atendimento que virou internação (`encerraInternacao`: 422 `INTERNACAO_ATIVA`), que fica fora da lista, da prévia e do resumo (a internação se encerra pela alta do leito, em Leitos). Quem: `atendimento.gerar` (a recepção e a gestão). **Chegada tardia** (`POST /atendimento/agendamentos/:id/chegada-tardia`): no próprio dia, a falta lançada se desfaz e a chegada abre o atendimento, numa transação, com as conferências de desfazer a falta da agenda (sem remarcação ativa; o agendamento da regulação que a falta devolveu à solicitação fica com a regulação: `chegadaTardiaPermitida`). Datas no fuso da instituição | A decisão do usuário: "a chegada em lote dos agendados do dia e o fechamento do dia (quem não veio vira falta)". O fechamento é uma ação de alguém, não uma tarefa automática: a decisão "sem baixa automática de faltas" da entrega 2 continua valendo |
| (k) Encaminhamentos | **Catálogo** `referral_destinations` por instituição: especialidade (com CBO) ou serviço (psicologia, fisioterapia, nutrição), **interno** (marca na agenda da instituição: as agendas ativas com o CBO do destino, na unidade dele ou, sem unidade, na de quem encaminha, no tipo de vaga do destino) ou **externo** (guia de referência), com protocolo opcional e orientações. A `0038` já cria as 13 especialidades que hoje têm protocolo, como externas (a gestão liga como interna a que a instituição atende). **Interno**: `POST /encaminhamentos` marca no horário escolhido ou no próximo livre do destino (a marcação da entrega 2, com a trava, o canal `ENCAMINHADO` e a unidade solicitante = a de quem encaminha; o evento `MARCADO` leva o protocolo); sem horário, fica **aguardando vaga** e se marca depois (`POST .../agendar`). A situação exibida segue o agendamento (realizado, não compareceu, agendamento cancelado). **Externo**: sai **emitido**, com a guia; o acompanhamento registra **marcado fora** (data, local e código na regulação do município), **desmarcado**, **realizado** e **contrarreferência recebida** (`situacaoDepoisDoAcompanhamento`). A realização (também a informada com a contrarreferência) e a data marcada não podem ser de antes do dia da emissão: o mais antigo entre o registro do encaminhamento e o início do atendimento de origem (por exemplo, o registrado com data passada ou o deixado aberto de um dia anterior, este sem limite de dias; sem atendimento, só o registro), pelo dia, no fuso da instituição (`diaDaEmissao` e `validarAcompanhamento`, na API e na tela; PENDENCIAS-204). Quando o dia vem do início do atendimento, a mensagem diz "antes do início do atendimento de origem", e não "da emissão": o detalhe e a guia mostram o registro como "Emitido em". A data com o dia fora dos anos da tela (1900 a 2200, `dataValida`) é inválida também na API. Só a data enviada no pedido é conferida, nunca a já gravada: o encaminhamento antigo, realizado antes da emissão, continua recebendo a contrarreferência sem data e a observação. Cancelar o que não foi realizado (o interno agendado desmarca o agendamento junto, canal `ENCAMINHADO`). **Concorrência**: o interno marca na mesma transação do encaminhamento; o horário escolhido que outro pedido levou no meio (a recepção marcando a última vaga) desfaz tudo (409 `VAGA_OCUPADA` ou 422 `SEM_VAGA` da agenda) e a tela recarrega os horários sem perder o formulário; no "próximo livre", passa ao seguinte (até 3 tentativas) antes de ficar aguardando vaga. A pessoa falecida não é agendada (o óbito cancela os agendamentos dela; `acoesDoEncaminhamento` não oferece Agendar) e a unificação de pessoas leva os encaminhamentos para o cadastro que fica. **Busca** por pessoa, protocolo (`ENC-2026-000123` ou só o número), período (até 366 dias; sem período, os últimos 30), destino, via, situação e prioridade, paginada (50, até 200), sem o corte de 500 linhas. A regulação própria continua; a chave `regulacaoEnabled` a tira do atendimento e do menu da UNIRG | A decisão do usuário: o interno é a agenda da UNIRG e o externo é o papel para a regulação do município, que fica registrado para acompanhar. O destino e a via ficam gravados no encaminhamento como eram na emissão (o catálogo muda) |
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
| `ended_by uuid` | Quem encerrou: o profissional, o acadêmico ou quem fechou o dia (pelo atendimento); quem deu a alta do leito, no atendimento da internação ainda aberto; quem internou em outra unidade, no atendimento de origem (seção 5.7) |
| `cancelled_at`, `cancelled_by`, `cancel_reason` | CHECK `encounters_cancelamento`: `CANCELADO` se e só se `cancelled_at`, e com o motivo |
| `former_appointment_id uuid` | FK `appointments` (`SET NULL`); CHECK `encounters_chegada_desfeita`: nunca junto com `appointment_id` |
| `academic_id uuid` | FK `users` (`RESTRICT`): o acadêmico que atendeu; o `responsible_id` é o preceptor |
| `late_entry_reason text` | Registro com data passada (CHECK `encounters_data_passada`: não vazio) |
| `legacy_source`, `legacy_code`, `legacy_data` | Importação (único `encounters_legacy_source_legacy_code_key`; CHECK `encounters_legado_com_origem`) |

### 3.3 Registro clínico (`clinical_notes`)

`academic_id` (FK `users`, `RESTRICT`, só no SQL como a de `encounters.academic_id`: o acadêmico que escreveu),
`submitted_at` (o último envio ao preceptor), `returned_at`, `returned_by` e `return_comment` (a última devolução;
CHECK `clinical_notes_devolucao`: os dois juntos, só de registro enviado e com o comentário) e `validated_by`.
CHECK `clinical_notes_academico`: só o registro do acadêmico vai ao preceptor, e ele é rascunho do próprio acadêmico
(`author_id = academic_id`) ou está validado. CHECK `clinical_notes_validacao`: `validated_by` só no assinado, enviado,
do acadêmico e igual ao autor (na validação, `author_id`, `role` e `cbo` passam a ser os do preceptor, o CBO da
lotação dele). Cada envio e devolução fica, com o conteúdo, na trilha de auditoria. O gatilho
`clinical_notes_signed_immutable` continua: o registro assinado não muda nem se apaga (a validação é a passagem de
rascunho a assinado, num comando só).

### 3.4 Realizado

`omni_realizado_em(atendimento, situacao, encerrado_em, iniciado_em)`: a regra da seção 2 (b). O gatilho `BEFORE
INSERT OR UPDATE OF status, ended_at ON encounters` grava `realized_at` (menos no importado); o `AFTER INSERT OR DELETE
OR UPDATE OF status, signed_at, submitted_at, encounter_id ON clinical_notes` recalcula o atendimento encerrado (no
aberto o cálculo dá nulo e nada muda; o rascunho que passa a outro atendimento recalcula os dois), depois de travar o
atendimento (`FOR NO KEY UPDATE`): sem a trava, a validação e o encerramento simultâneos calculavam cada um com o
estado de antes do outro, e o atendimento ficava encerrado, com o registro validado, sem o realizado. As duas funções
de gatilho são `VOLATILE` (em `READ COMMITTED`, cada comando vê o que já foi gravado). **Nenhum código grava
`realized_at`**, fora a importação (com `legacy_source`).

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

`id` (com o padrão `gen_random_uuid()`, para o `INSERT ... ON CONFLICT (unit_id, date) DO UPDATE` do fechamento),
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
| O atendimento da chegada desfeita, pelo agendamento (a chave estrangeira apaga em `SET NULL`; a importação do histórico grava) | `encounters (former_appointment_id)` |
| Fila do preceptor | `clinical_notes (submitted_at) WHERE status = 'RASCUNHO' AND submitted_at IS NOT NULL` |
| Os registros do acadêmico (os devolvidos para corrigir) | `clinical_notes (academic_id)` |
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

Na revisão do desenho (10/12/2026), de novo do zero, sobre a demonstração semeada até a `0036` com o código de antes
(com casos de borda gravados antes: o cancelado sem data, a evasão com registro assinado, o encerrado só com o atestado,
a assinatura depois do encerramento com um rascunho ao lado, o encerrado sem `ended_at`, dois inícios no mesmo instante,
a produção com atendimento inexistente e a de quantidade zero) e com a carga nova: as contagens e o conteúdo dos
registros, triagens, prescrições, exames, agendamentos e atendimentos iguais antes e depois; o cancelado de antes com a
data e o motivo genérico; o código desempatando pelo id; a produção solta perdendo só o vínculo; os CHECK do acadêmico
(o rascunho dele tem ele como autor, só o registro dele vai ao preceptor, ele não assina nem valida, a validação passa
o autor ao preceptor e o validado não volta); os índices da `0038` com os nomes que o Prisma daria; e, em conexões
separadas, com as transações de verdade: a validação e o encerramento ao mesmo tempo, nas duas ordens (um espera a trava
e o realizado sai certo; sem a trava do gatilho, os dois casos deixavam o atendimento encerrado e validado sem o
realizado); dois preceptores validando o mesmo registro (uma validação só); dois fechamentos do mesmo dia (uma linha,
`runs = 2`; sem o `GREATEST` em `closed_at`, o segundo esbarrava no CHECK `day_closings_ordem`); e o cancelamento com
o pedido de exame no meio (com a trava do atendimento o pedido vê o cancelado; sem ela, ficava pendente no cancelado).

### 3.13 Histórico do atendimento (`encounter_events`, migração `0042`)

O que acontece com o atendimento e não cabe numa coluna dele. Por ora, um tipo só: `PRECEPTOR_TROCADO`, a troca de
preceptor (PENDENCIAS-152). Cada linha tem o atendimento, o tipo (`kind`, com o CHECK `encounter_events_tipo`: um tipo
novo pede migração), quando (`at`), quem trocou (`user_id`, `role` e `unit_id` da sessão), o motivo (`reason`,
obrigatório na troca: CHECK `encounter_events_motivo`) e, em `data`, os ids `{ academicoId, anteriorId, preceptorId }`
(`anteriorId` nulo quando não havia preceptor). O índice `(encounter_id, at)` serve ao painel. Sem GRANT ao `omni_bi`:
não é fonte de relatório.

A troca (`PreceptoriaService.trocarPreceptor`) grava o evento na mesma transação do `responsible_id` novo, com o
atendimento travado, e a trilha `atendimento.preceptor` leva os ids e o `eventoId`, sem o motivo: texto livre, como
`cancel_reason` e `late_entry_reason`, ele fica só na tabela. As recusas (403, 422 e 400) e a troca para o mesmo
preceptor não gravam nada. O painel (`PainelAtendimento.trocasDePreceptor`) traz as trocas da mais antiga para a mais
nova (quando, quem trocou, de quem, para quem e o motivo), e o cabeçalho mostra uma marca "Preceptor trocado" por troca
(seção 8.1). As trocas de antes da `0042` não aparecem: o motivo nunca foi gravado, e a trilha só guarda o hash do
payload.

## 4. Regras (`packages/shared/src/atendimento.ts`)

TypeScript puro (sem zod), exportado no `index.ts`, como `agenda.ts`. A API confere com elas e a tela mostra o que vale.

| Grupo | Exportações |
|---|---|
| Situação e realizado | `SITUACOES_ATENDIMENTO`, `SITUACOES_ABERTAS`, `TIPOS_ATENDIMENTO`, `DESFECHOS_ATENDIMENTO`, `SITUACOES_EXIBIDAS_ATENDIMENTO`, `REGISTROS_QUE_NAO_REALIZAM`, `atendimentoRealizado`, `situacaoExibidaDoAtendimento`, `conferirEncerramento` (`RECUSAS_ENCERRAMENTO`) |
| Registro do acadêmico | `SITUACOES_REGISTRO`, `situacaoDoRegistro`, `registroComPreceptor`, `podeValidarRegistro`, `visivelAoAcademico` |
| Quem faz o quê | `PAPEIS_CLINICOS`, `papelClinico`, `podeEmitirAtestado`, `acoesDoAtendimento` (`AcoesDoAtendimento`: assumir, assumir como acadêmico, registrar, enviar, encerrar, evasão, cancelar, desfazer a chegada, prescrever, pedir exame, encaminhar, atestado, comprovante, trocar preceptor e o motivo do que não vale), `DESFECHOS_ADMINISTRATIVOS`, `desfechoPermitido`, `podeInformarCidPrincipal` (`MSG_CID_PRINCIPAL_DO_PROFISSIONAL`) |
| Cancelamento | `RECUSAS_CANCELAMENTO`, `recusaDoCancelamento`, `situacaoAntesDaChegada` |
| Preceptor | `PROFISSOES`, `profissaoDoCbo`, `preceptorElegivel`, `preceptorSugerido` |
| Textos | `LIMITES_TEXTO`, `validarMotivo`, `validarComentarioDevolucao` |
| Data passada e competência | `DIAS_DATA_PASSADA`, `validarDataPassada`, `proximaCompetencia`, `competenciaDoLancamento` |
| Chegada | `tipoDoAtendimentoDaAgenda`, `decidirChegada` |
| Gerar Atendimentos | `LIMITE_CHEGADAS_POR_LOTE`, `SITUACOES_NO_DIA`, `situacaoNoDia`, `FILTROS_DO_DIA`, `passaNoFiltroDoDia`, `chegadaPermitida`, `chegadaTardiaPermitida`, `conferirLoteDeChegadas`, `RESULTADOS_CHEGADA`, `ACOES_FECHAMENTO`, `acoesDoFechamento`, `validarFechamento`, `ResumoFechamento` |
| Procedimentos | `ORIGENS_PRODUCAO`, `LIMITES_PROCEDIMENTOS`, `validarProcedimentos`, `REGRAS_PRE_GLOSA`, `REGRAS_QUE_BLOQUEIAM`, `instrumentoDoProcedimento`, `procedimentosParaProducao`, `CONSULTAS_AUTOMATICAS`, `consultaAutomatica` |
| Busca | `chaveDeBusca`, `normalizarCid`, `formatarCid`, `consultaDoCid`, `consultaDaSigtap` |
| Documentos | `TIPOS_DOCUMENTO`, `RECEITAS_DO_ITEM`, `receitaDoItem`, `VIAS_DA_RECEITA`, `separarReceitas`, `podeImprimir`, `linhasDaAssinatura` |
| Encaminhamentos | `TIPOS_DESTINO`, `VIAS_ENCAMINHAMENTO`, `SITUACOES_ENCAMINHAMENTO`, `SITUACOES_DA_VIA`, `SITUACOES_EXIBIDAS_ENCAMINHAMENTO`, `situacaoExibidaDoEncaminhamento`, `EVENTOS_ENCAMINHAMENTO`, `protocoloEncaminhamento`, `protocoloEncaminhamentoValido`, `codigoDoDestino`, `validarDestino`, `validarEncaminhamento`, `ACOES_ACOMPANHAMENTO`, `situacaoDepoisDoAcompanhamento`, `diaDaEmissao`, `validarAcompanhamento`, `acoesDoEncaminhamento`, `PAGINA_ENCAMINHAMENTOS`, `PERIODO_MAXIMO_ENCAMINHAMENTOS_DIAS` |

As validações devolvem `ErroDeCampo[]` (`{ campo, mensagem }`, o da agenda): a tela mostra a mensagem no próprio campo
enquanto digita, e a API responde as mesmas em 400 `VALIDACAO` (`details`). A data de "hoje" é sempre a do fuso da
instituição, como na agenda (`VagasService.hoje`).

## 5. API

Rotas novas em `/api/atendimento` e `/api/encaminhamentos`, em português. Convenções da agenda: datas civis
`AAAA-MM-DD` no fuso da instituição, instantes ISO 8601, horários `HH:MM`; corpos validados com zod (`zv`) a partir dos
tipos de `atendimento-api.ts`; `DomainError(código, mensagem, status)`. Toda rota age na **unidade da sessão**: o
atendimento, o registro, o agendamento e o encaminhamento de outra unidade respondem 404 (o encaminhamento interno
também é visto pela unidade de destino, na lista `RECEBIDOS`). As listas trazem a pessoa como `PacienteRef` (sem CPF nem
telefones; para o acadêmico, também sem CNS, prontuário e código do legado). As rotas do clínico que esta entrega muda
(`/clinical/encounters/:id/*` e `/clinical/notes/:id/*`) passam a agir também só na unidade da sessão (hoje acham o
atendimento só pelo id). O teste de cada etapa confere os controladores com `ROTAS_ATENDIMENTO` da etapa e as mudanças
de `ROTAS_ALTERADAS`; as rotas da sessão que aceitam o acadêmico estão em `ROTAS_DA_SESSAO_DO_ACADEMICO`.

**O acadêmico (`@PermiteAcademico`)**: a guarda (`core/auth.guard.ts`) recusa o papel `ACADEMICO` (403 `PROIBIDO`, "O
acadêmico só acessa o atendimento que conduz") em toda rota que não é `@Public` e não tem o decorador novo
`@PermiteAcademico` (`core/academico.ts`). Têm o decorador: as rotas da sessão de `ROTAS_DA_SESSAO_DO_ACADEMICO` (`GET /auth/me`,
`POST /auth/password`, `POST /auth/mfa/setup`, `POST /auth/mfa/enable`, `GET /directory`, `GET /accessibility/config`
e `POST /signatures/validate`, as que o shell, Minha conta e Validar documento chamam),
`GET /pops` e `GET /pops/:id`, as rotas novas com "acadêmico: sim" e as alteradas com "acadêmico: sim" (a Libras é o
gateway de WebSocket, fora da guarda HTTP, como hoje). Nelas, o serviço confere o atendimento (`academic_id` = a
sessão; na lista e no painel, também os aguardando de `visivelAoAcademico`, sem o conteúdo clínico; a leitura do
atendimento, `GET /clinical/encounters/:id`, só o que conduz): fora dele, 403 `ACADEMICO_FORA_DO_ATENDIMENTO`. O
certificado digital e a assinatura com ele ficam fechados para ele (Minha conta não mostra o cartão do certificado ao
acadêmico). O tempo real (`/rt`, `core/realtime.gateway.ts`) também fica fora da guarda HTTP: a sessão do acadêmico
conecta, mas não entra nas salas da unidade nem do tenant (nelas passam o alerta da classificação vermelha com a
queixa, o primeiro nome da senha chamada e os eventos que vierem); a lista dele atualiza ao voltar à aba e a cada 30 s.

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
| `GET /atendimento/encounters/:id/documentos` | `prontuario.ler`, `prontuario.evoluir`, `fila.emitir` | | | `DocumentosDoAtendimento` | Documentos que o atendimento imprime; quem não lê o prontuário (a recepção) recebe só os tipos que imprime, nas duas listas (o comprovante), sem o nome dos exames e dos remédios |
| `POST /atendimento/encounters/:id/documentos` | `prescricao.emitir`, `exame.solicitar`, `prontuario.encerrar`, `prontuario.evoluir`, `fila.emitir` | | `PedidoDocumento` | PDF | Receita, pedido de exames, atestado ou comprovante (sem certificado) |
| `GET /atendimento/data-passada/agendamentos` | `atendimento.data_passada` | | `{ pacienteId; data }` | `AgendamentoParaDataPassada[]` | Agendamentos da pessoa no dia passado |
| `POST /atendimento/data-passada` | `atendimento.data_passada` | | `RegistrarDataPassada` | `PainelAtendimento` (201) | Abre o atendimento de um dia que passou |
| `GET /atendimento/preceptores` | `prontuario.evoluir`, `cadastros.profissionais` | sim | `{ atendimentoId }` | `OpcoesDePreceptor` | Preceptores elegíveis e o sugerido |
| `POST /atendimento/encounters/:id/academico` | `prontuario.evoluir` | sim | `AssumirComoAcademico` | `PainelAtendimento` | O acadêmico assume o atendimento |
| `POST /atendimento/encounters/:id/preceptor` | `prontuario.evoluir`, `cadastros.profissionais` | sim | `TrocarPreceptor` | `PainelAtendimento` | Troca o preceptor (grava o evento `PRECEPTOR_TROCADO` com o motivo: seção 3.13) |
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
| `POST /encaminhamentos/:id/acompanhamento` | `encaminhamento.acompanhar` | `RegistrarAcompanhamento` | `DetalheEncaminhamento` | Marcação fora, realização, contrarreferência (a realização e a data marcada de antes do dia da emissão, ou com o dia fora de 1900 a 2200: 400 no campo `em`) |
| `POST /encaminhamentos/:id/cancelar` | `encaminhamento.registrar`, `encaminhamento.acompanhar` | `CancelarEncaminhamento` | `DetalheEncaminhamento` | Cancela (o interno desmarca junto) |
| `POST /encaminhamentos/:id/guia` | `encaminhamento.ler`, `encaminhamento.registrar` | | PDF | Guia de referência (sem certificado) |

Nenhuma rota da API-FLUXOS aceita o acadêmico.

### 5.3 Rotas que já existem e mudam (16: 15 da API-ATENDIMENTO e 1 da API-FLUXOS)

| Método e caminho | Permissão | Acadêmico | O que muda |
|---|---|---|---|
| `POST /agenda/agendamentos/:id/chegada` | `agenda.marcar` | | `decidirChegada` (o avulso de hoje é ligado; outro aberto recusa 409 `ATENDIMENTO_ABERTO`) e o tipo pela agenda (`tipoDoAtendimentoDaAgenda`) |
| `GET /clinical/encounters/:id` | `prontuario.ler`, `prontuario.evoluir` | sim | Na unidade da sessão; aceita `prontuario.evoluir` (o acadêmico lê só o que conduz: o aguardando de `visivelAoAcademico` ele vê no painel, sem o conteúdo clínico); a pessoa só com os campos da tela (`id`, `name`, `socialName`, `cpf`, `cns`, `birthDate`, `sex`, `age`, `allergies` e as `conditions` ativas; para o acadêmico, `cpf` e `cns` nulos), não mais a ficha inteira (endereço, telefones, filiação, documentos); devolve `code`, `realizedAt`, `academicId`, `cancelReason`, `lateEntryReason` e, nos registros, `academicId` |
| `POST /clinical/encounters/:id/start` | `prontuario.evoluir` | | Recusa o acadêmico (ele usa `/atendimento/encounters/:id/academico`), o atendimento que um acadêmico conduz (409 `ATENDIMENTO_COM_ACADEMICO`: o preceptor muda pela troca) e o que não está aberto (422 `ATENDIMENTO_ENCERRADO`, também a evasão, que hoje voltava a `EM_ATENDIMENTO`) |
| `POST /clinical/encounters/:id/notes` | `prontuario.evoluir` | sim | Só no atendimento aberto (422 `ATENDIMENTO_ENCERRADO`, também na evasão); o acadêmico só no que conduz, e o registro dele nasce com `academic_id` = o autor (CHECK `clinical_notes_academico`); `data.procedimentos` validado (`validarProcedimentos`) |
| `PATCH /clinical/notes/:id` | `prontuario.evoluir` | sim | Recusa o registro aguardando o preceptor (409 `REGISTRO_COM_PRECEPTOR`); o devolvido volta a ser editável, mesmo com o atendimento encerrado |
| `DELETE /clinical/notes/:id` | `prontuario.evoluir` | sim | Recusa o registro que já foi ao preceptor (409 `REGISTRO_JA_ENVIADO`) |
| `POST /clinical/notes/:id/sign` | `prontuario.evoluir` | | Recusa o acadêmico (403 `ACADEMICO_NAO_ASSINA`); crítica que bloqueia (422 `PROCEDIMENTO_BLOQUEADO`); produção dos procedimentos (`note_id`, `REGISTRO`) e `consultaAutomatica` pelo CBO |
| `POST /clinical/encounters/:id/close` | `prontuario.encerrar`, `prontuario.encerrar_proprio`, `atendimento.gerar` | sim | `conferirEncerramento` (o registro enviado ao preceptor não impede), quem encerra (`acoesDoAtendimento`), `desfechoPermitido`, `ended_by`; recusa o cancelado e a evasão. O CID principal (`mainCid`) só de quem tem `prontuario.encerrar` e não é acadêmico (`podeInformarCidPrincipal`: o médico e a equipe multiprofissional); dos outros (a recepção e a gestão que fecham o dia, a enfermagem, o acadêmico), 403 `PROIBIDO`, antes de qualquer gravação (a vigilância não abre rascunho). O código é conferido e gravado sem ponto (`normalizarCid`: ' j18.9 ' vira `J189`); o inválido é 400 `VALIDACAO` no campo `mainCid`. O que virou internação (`virouInternacao`: o tipo `INTERNACAO` ou a internação ligada) só quem tem `prontuario.encerrar` encerra ou marca a evasão (`encerraInternacao`); dos outros (quem fecha o dia, a enfermagem, o acadêmico), 422 `INTERNACAO_ATIVA`, antes de gravar: a internação se encerra pela alta do leito (Leitos), que libera o leito, encerra a internação e as prescrições e manda o sumário de alta |
| `POST /clinical/encounters/:id/certificate` | `prontuario.encerrar` | | Só `podeEmitirAtestado` (médico e multiprofissional); o PDF sai por `POST /atendimento/encounters/:id/documentos` |
| `POST /clinical/encounters/:id/prescriptions` | `prescricao.emitir` | | Na unidade da sessão; trava o atendimento (`FOR NO KEY UPDATE`) e relê: só no aberto (422 `ATENDIMENTO_ENCERRADO`; hoje a evasão aceita), para a prescrição não entrar no atendimento que o cancelamento está cancelando |
| `POST /clinical/encounters/:id/exams` | `exame.solicitar` | | Na unidade da sessão; trava o atendimento e relê: só no aberto (422 `ATENDIMENTO_ENCERRADO`; hoje o pedido entra até no encerrado e no cancelado) |
| `POST /clinical/encounters/:id/protocol-exams` | `exame.solicitar` | | As mesmas do pedido de exames (chama o mesmo pedido) |
| `GET /pops` e `GET /pops/:id` | `pop.consultar` | sim | Aceitam o acadêmico |
| `POST /reception/check-in` | `fila.emitir` | | Trava a pessoa antes de conferir os abertos; com agendamento, a decisão é a da chegada (`decidirChegada`: liga o avulso de hoje ou recusa 409 `ATENDIMENTO_ABERTO`); sem agendamento, o aberto na unidade recusa (409 `ATENDIMENTO_ABERTO`), conferido depois da trava |
| `POST /patients/:id/merge` (API-FLUXOS) | `paciente.unificar` | | Leva os encaminhamentos (`referrals`) do duplicado para o cadastro que fica (`moved.referrals`) |

E, sem rota nova: `POST /signatures/sign` com o registro validado do acadêmico é do preceptor, que passou a ser o
autor na validação (a regra de hoje, "só o autor assina", continua), e o PDF assinado diz "Registrado por <acadêmico>;
validado e assinado por <preceptor>" (`academic_id`).

Fora do contrato das etapas (`ROTAS_ALTERADAS`), a terceira correção mudou duas rotas de Leitos, com as mesmas
permissões e sem o acadêmico: `POST /admissions` (o atendimento de origem de outra unidade se encerra em nome de quem
internou; a origem encerrada no meio recusa com 422 `ATENDIMENTO_ENCERRADO`) e `POST /admissions/:id/discharge` (a alta
encerra o atendimento ainda aberto em nome de quem a deu e não mexe no que o médico já encerrou ou de que marcou a
evasão). O que muda está na seção 5.7, e a trava, na 5.8.

A quarta correção (verificação da alta) mudou mais duas, também fora do contrato e com as mesmas permissões:
`POST /admissions/:id/transfer` (trava o atendimento e a internação como a alta: depois da alta, 422
`INTERNACAO_ENCERRADA`, sem ocupar o leito de destino) e `POST /triage/encounters/:id` (trava o atendimento: só no
aberto, 422 `ATENDIMENTO_ENCERRADO` também na evasão, e só o `ABERTO` passa a `TRIADO`). Na mesma correção,
`POST /admissions` trava a pessoa e recusa a segunda internação dela ao mesmo tempo (409 `CONFLITO`), e a alta libera o
leito em que a pessoa está quando a trava sai (o da transferência que terminou no meio).

### 5.4 Regras das rotas

- **Lista** (`GET /atendimento/lista`): sem data nem período, hoje; período de até 31 dias; `abertos=true` traz os
  abertos do dia e os de antes que continuam abertos (`abertoDesde`); `semInternacao=true` tira os que viraram
  internação (o tipo `INTERNACAO`: o Fechar o dia usa; sem ele, a lista continua com a internação, que o médico abre
  pelos abertos de dias anteriores); `texto` acha por nome, CNS, CPF (só acha, não volta) ou código; paginada (50, até 200); `porSituacao` dá a contagem de cada situação exibida (os filtros rápidos).
  Para o acadêmico: só o que `visivelAoAcademico` deixa (os dele e os aguardando da profissão dele), a busca só por
  nome ou código e a pessoa sem CNS, prontuário nem código do legado.
- **Painel** (`GET /atendimento/encounters/:id`): o que a entrega acrescenta ao atendimento, com `acoes` calculadas
  para a sessão; o texto dos registros, a triagem, a prescrição e os exames continuam em `GET /clinical/encounters/:id`.
  Audita `prontuario.visualizar`, como hoje.
- **Cancelar e desfazer a chegada**: uma transação; trava a pessoa, o agendamento (`travarAgendamento`, como a
  agenda) e o atendimento, nessa ordem, e relê; `recusaDoCancelamento(atendimento, hoje, sessão)` → 422
  `CANCELAMENTO_<RECUSA>` (`regulacaoRealizada`: há `regulation_requests` `REALIZADA` ligada ao agendamento); apaga só os
  rascunhos de quem cancela; o evento `CHEGADA_ANULADA` com o motivo e o canal `RECEPCAO`; `agendas.avisar` depois (a
  tela da agenda atualiza).
- **Chegada** (`AgendamentosService.chegada`): lê o agendamento sem trava para saber a pessoa, trava a pessoa (`FOR NO
  KEY UPDATE`; a unificada e a falecida recusam com os códigos da agenda) e o agendamento, relê (a pessoa que mudou no
  meio, pela unificação, responde 409 `OPERACAO_SIMULTANEA`, como na remarcação) e decide com `decidirChegada` pelos
  abertos da pessoa na unidade; `LIGAR` grava `appointment_id` (e o responsável vazio vira o profissional da agenda) e
  o evento `CHEGADA` com `dados.ligado`; pelo acolhimento, a senha fica finalizada ligada ao atendimento que já existia.
  A **chegada tardia** recebe o motivo, confere `chegadaTardiaPermitida` (com `foraDaSolicitacao`, a conta de desfazer
  a falta; 422 `CHEGADA_TARDIA_NAO_PERMITIDA`) e grava `FALTA_DESFEITA` e a chegada na mesma transação. O
  **acolhimento** (`ReceptionService.checkIn`) trava a pessoa antes de tudo: com agendamento, chama a chegada (que
  decide); sem agendamento, recusa o aberto na unidade (409 `ATENDIMENTO_ABERTO`) lido depois da trava. A assinatura de `chegada(ctx,
  id, acolhimento?)` continua a mesma para quem a chama (a chegada em lote da API-FLUXOS e o acolhimento).
- **Registro e assinatura**: toda escrita no atendimento e nos registros dele (criar, inclusive o atestado, editar,
  enviar, devolver, validar, assinar e descartar o registro; os procedimentos; assumir, trocar o preceptor, encerrar, a evasão) trava
  primeiro o atendimento (`FOR NO KEY UPDATE`) e depois o registro (`FOR UPDATE`), e relê a situação depois da trava:
  dois preceptores (ou o duplo clique) validando ao mesmo tempo dão uma validação só e uma produção só (o segundo recebe
  409 `REGISTRO_NAO_ENVIADO`); a troca de preceptor e a validação, o encerramento e a validação, e dois acadêmicos
  assumindo o mesmo atendimento (409 `ATENDIMENTO_COM_ACADEMICO`) se serializam. O envio ao preceptor confere o mesmo que
  a assinatura (a avaliação e o CID no SOAP, os procedimentos sem bloqueio); a validação grava, num comando, o conteúdo
  conferido, `author_id`, `role` e `cbo` do preceptor (o CBO da lotação dele na unidade), `status = ASSINADO`,
  `signed_at` e `validated_by` (o `academic_id` fica), e tem os mesmos efeitos da assinatura (a produção em nome dele,
  a RNDS, a notificação compulsória), numa função só usada pelos dois caminhos. A prescrição e os pedidos de exame (também os do
  protocolo) travam o atendimento do mesmo modo e só entram no aberto: o cancelamento, que confere a prescrição e
  cancela os pedidos pendentes, não deixa nenhum para trás num atendimento cancelado. Iniciar (`start`) e o registro
  novo recusam também a evasão (422 `ATENDIMENTO_ENCERRADO`); o resultado do exame continua entrando depois do
  encerramento, como hoje.
- **Produção** (`core/production.ts`): `recordProduction` aceita `competencia` (a de `competenciaDoLancamento`, pelas
  competências já exportadas da unidade e do instrumento, a partir da competência do `started_at` no fuso da
  instituição: o atendimento que começou às 23:50 do último dia do mês e foi assinado depois da meia-noite fica no mês
  em que começou), `noteId` e `origin`; o profissional e o CBO continuam os da sessão (na validação, o preceptor).
- **Data passada**: `validarDataPassada` (400); fora do prazo, 422 `PRAZO_DATA_PASSADA`; o agendamento escolhido que
  não serve, 409 `AGENDAMENTO_INELEGIVEL`; a pessoa com atendimento aberto naquele dia não impede (é outro dia). Trava a
  pessoa (e o agendamento escolhido) como a chegada; a pessoa unificada recusa (409 `PACIENTE_UNIFICADO`) e a falecida
  só antes do dia do óbito (o atendimento de antes aconteceu; no dia do óbito ou depois, 422 `PACIENTE_FALECIDO`). O
  dia e a hora informados são no fuso da instituição (`started_at` em UTC).
- **Documentos**: `GET` diz o que existe e o que a sessão imprime (`podeImprimir`), com o motivo do que não vale e os
  itens fora da receita; quem não lê o prontuário (sem `prontuario.ler` nem `prontuario.evoluir`: a recepção) recebe só
  os tipos que imprime, nas duas listas (o que existe e o que já foi impresso), e não fica sabendo dos exames e dos
  remédios do atendimento. `POST` devolve `application/pdf` (inline), com o cabeçalho `X-Documento-Sha256`; o documento
  que não existe ou não é da sessão, 422 `DOCUMENTO_INDISPONIVEL`. A pessoa no PDF: nome, nascimento e CNS (o CPF só sem
  CNS); no comprovante, só o nome. O atendimento registrado com data passada leva no rodapé de cada PDF "Registrado
  depois (em <created_at>, por <quem registrou>)", sem o motivo.
- **CID-10**: a carga aceita o zip cru (`application/zip`, até 10 MB) ou `{ fileBase64 }`; lê as duas planilhas
  (ISO-8859-1, `;`), confere o cabeçalho (`CARGA_CID_INVALIDA`) e troca a tabela numa transação (upsert e remoção do que
  saiu). Desde a entrega 7, o zip é lido com teto: até 16 MB na soma dos tamanhos que as entradas do zip declaram (cada
  uma descompacta só até o tamanho que declara, sem dividir bytes com outra e com o fluxo dentro do tamanho declarado,
  `billing/zip.ts`) e cada planilha até 100.000 linhas, contadas antes de virar texto (o DATASUS tem menos de 15 mil
  subcategorias), com até 4.096 caracteres por linha, medidos nos bytes (a do DATASUS tem menos de 300); acima disso,
  `CARGA_CID_INVALIDA` ("O arquivo não é a CID-10 do DATASUS: o zip não abriu", "...: <planilha> passa de 100.000
  linhas" ou "...: a linha N de <planilha> passa de 4.096 caracteres"). Antes, o campo entre aspas de quase 16 MB, num
  zip de 16 KB, era montado letra a letra e derrubava o processo da API (de todas as instituições); agora a linha é
  recusada antes de virar texto, em uns 15 ms, e os campos saem de fatias da linha. A busca sem a tabela devolve
  `tabelaCarregada: false`.
- **Gerar Atendimentos** (API-FLUXOS): `GET /atendimento/dia` junta todos os agendamentos do dia da unidade (também
  os cancelados e os remarcados, que ficam no filtro "Cancelados" de `FILTROS_DO_DIA`), cada um com a situação no dia
  (`situacaoNoDia`), o atendimento dele e as ações; a chegada em lote confere o lote (`conferirLoteDeChegadas`: 422
  `LOTE_GRANDE`) e chama `AgendamentosService.chegada` um a um, guardando o resultado (a recusa leva o código:
  `CHEGADA_FORA_DO_DIA`, `SITUACAO_NAO_PERMITE`, `ATENDIMENTO_ABERTO`); audita `atendimento.chegada_lote` com as
  contagens. O fechamento confere `validarFechamento` (`DIA_FUTURO`, `FECHAMENTO_FORA_DO_PRAZO`), chama
  `AgendamentosService.baixaDeFaltas(ctx, { data, agendaId: null })`, lê o resumo do dia depois dela (sem a internação,
  como a prévia: os abertos do dia, os pendentes de antes e os atendimentos que começaram no dia não contam o tipo
  `INTERNACAO`) e grava
  `day_closings` (`INSERT ... ON CONFLICT (unit_id, date) DO UPDATE`, `runs + 1`, `closed_by`, o resumo e `closed_at =
  GREATEST(day_closings.closed_at, EXCLUDED.closed_at)`: o fechamento que começou antes e gravou depois, esperando o
  outro, não volta o relógio nem esbarra no CHECK `day_closings_ordem`);
  audita `atendimento.fechar_dia`. A recusa `ATENDIMENTO_ABERTO` de cada item do lote leva o atendimento que impede em
  `ItemChegadaEmLote.atendimento`.
- **Encaminhamentos** (API-FLUXOS): `POST /encaminhamentos` trava a pessoa (`VagasService.travarPessoa`, `FOR SHARE`,
  a da agenda) e o atendimento (`FOR SHARE`), nessa ordem, exige o atendimento aberto na unidade da sessão
  (`ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO`) e `validarEncaminhamento`; o protocolo é `protocoloEncaminhamento(ano local
  da emissão, code)`; o interno marca na mesma transação (`AgendamentosService.emTransacao` e `marcarNaTransacao` com
  `pessoaTravada: true`: canal `ENCAMINHADO`, solicitante a unidade da sessão, o tipo de vaga do destino, sem unidade
  quando o destino é de outra), no horário escolhido ou no primeiro livre das agendas ativas com o CBO do destino (sem
  agenda, 422 `DESTINO_SEM_AGENDA`). O horário escolhido que outro pedido levou desfaz a transação inteira (409
  `VAGA_OCUPADA` ou 422 `SEM_VAGA` da agenda, nada gravado); com `proximaVaga`, a recusa da agenda passa ao horário
  seguinte (até 3 tentativas, na mesma transação: a recusa da marcação é da aplicação, conferida depois da trava do
  dia, antes de gravar) e, sem nenhum, fica aguardando vaga, com `aviso`; um erro do banco (a vaga única, `23505`, que
  `emTransacao` traduz) aborta a transação e responde 409 `VAGA_OCUPADA` ao pedido inteiro, sem passar ao seguinte. Na
  mesma transação audita `agenda.marcar` (os dados que `marcar` grava, com o canal `ENCAMINHADO`) e
  `encaminhamento.criar` (em `POST .../agendar`, `encaminhamento.agendar`); depois do commit, `AgendamentosService.depois(ator, { confirmar: [id], avisar: [gravado]
  })`, como `marcar`: a confirmação pelo WhatsApp e o aviso `agenda.alterada` às telas da agenda (sem isso, o
  agendamento do encaminhamento ficava sem confirmação e sem trilha na agenda). `POST .../agendar` segue o mesmo
  caminho. O cancelamento do interno agendado chama `AgendamentosService.cancelar` (canal
  `ENCAMINHADO`, na transação dele) e depois cancela o encaminhamento; o agendamento que já não se cancela (o dia
  passou) fica como está, e o histórico do encaminhamento diz; se a segunda transação falhar, a situação exibida já
  mostra o agendamento cancelado e cancelar de novo completa. O agendamento de pessoa falecida não se faz
  (`acoesDoEncaminhamento` recebe `falecida`; a marcação recusa 422 `PACIENTE_FALECIDO`); a situação exibida do interno lê o agendamento no fim da
  cadeia das remarcações (`rescheduled_from_id`) e o `realized_at` do atendimento dele; a lista filtra pela situação
  exibida com essa junção. Cada ação grava o evento em `referral_events` e a auditoria (`encaminhamento.*`).
- **Detalhe do encaminhamento** (`GET /encaminhamentos/:id`): mostra o motivo, o CID e os critérios (dado clínico) a
  quem lê os encaminhamentos (a recepção imprime a guia): audita `encaminhamento.visualizar` (só o id), como o
  prontuário audita a leitura.
- **Guia de referência** (API-FLUXOS, `guia.ts`): `renderDocument` com a unidade de quem encaminha, a pessoa (nome, CNS,
  nascimento, sexo, nome da mãe, telefone e município: o que a regulação do município pede para marcar; o CPF só sem
  CNS), o destino, a prioridade, o motivo, o CID, os critérios e os exames do protocolo, as orientações do destino, o
  profissional que pediu e `linhasDaAssinatura`, com as opções `compacto` e `assinaturaComORodape` (decisão h); evento
  `GUIA_IMPRESSA` (com o sha256) e auditoria `encaminhamento.guia`.
- **Chave `regulacaoEnabled`** (API-FLUXOS): `/auth/me` devolve `features.regulacaoEnabled` (ausente = ligada:
  `tenantSettings`); `PATCH /platform/tenants/:id` aceita a chave. As rotas da regulação continuam respondendo.

### 5.5 Códigos de erro

Além de `VALIDACAO` (400), `NAO_ENCONTRADO` (404), `PROIBIDO` (403) e `OPERACAO_SIMULTANEA` (409), os de
`ERROS_ATENDIMENTO` (o status e a mensagem estão lá): `ATENDIMENTO_ABERTO` (409), `ATENDIMENTO_ENCERRADO`,
`RASCUNHOS_PENDENTES`, `SEM_REGISTRO`, `INTERNACAO_ATIVA` (quem não encerra a internação: "O paciente está internado:
o atendimento se encerra pela alta do leito, em Leitos"), `CANCELAMENTO_<RECUSA>` (um por recusa de `RECUSAS_CANCELAMENTO`, inclusive
`CANCELAMENTO_RASCUNHO_DE_OUTRO` e `CANCELAMENTO_REGULACAO_REALIZADA`),
`DESFECHO_NAO_PERMITIDO` (403), `ACADEMICO_NAO_ASSINA` (403), `ACADEMICO_FORA_DO_ATENDIMENTO` (403),
`ATENDIMENTO_COM_ACADEMICO` (409), `PRECEPTOR_INELEGIVEL`, `REGISTRO_COM_PRECEPTOR` (409), `REGISTRO_NAO_ENVIADO`
(409), `REGISTRO_JA_ENVIADO` (409), `PROCEDIMENTO_BLOQUEADO`, `PRAZO_DATA_PASSADA`, `AGENDAMENTO_INELEGIVEL` (409),
`DOCUMENTO_INDISPONIVEL`, `TABELA_CID_VAZIA`, `CARGA_CID_INVALIDA`, `LOTE_GRANDE`, `DIA_FUTURO`,
`FECHAMENTO_FORA_DO_PRAZO`, `CHEGADA_TARDIA_NAO_PERMITIDA`, `DESTINO_DUPLICADO` (409), `DESTINO_INATIVO`,
`DESTINO_SEM_AGENDA`, `SEM_VAGA_NO_DESTINO`, `ENCAMINHAMENTO_SITUACAO` (409), `ENCAMINHAMENTO_SEM_ATENDIMENTO_ABERTO`
e `PERIODO_LONGO` (os sem status indicado são 422). Os da agenda (`CHEGADA_FORA_DO_DIA`, `SITUACAO_NAO_PERMITE`,
`SEM_VAGA`, `VAGA_OCUPADA`, `PACIENTE_FALECIDO`, `PACIENTE_UNIFICADO` e os outros de `ERROS_AGENDA`) continuam valendo
nos caminhos da agenda e nos que passam por ela (a chegada, o acolhimento, a data passada e o encaminhamento interno).

### 5.6 Trilha de auditoria e dados pessoais

As ações de `AUDITORIA_ATENDIMENTO`: `atendimento.cancelar`, `agenda.chegada_desfeita`, `atendimento.data_passada`,
`atendimento.academico`, `atendimento.preceptor`, `prontuario.enviar`, `prontuario.devolver`, `prontuario.validar`,
`prontuario.procedimentos`, `documento.imprimir`, `cid10.carregar`, `preceptoria.alterar`, `atendimento.chegada_lote`,
`atendimento.fechar_dia`, `encaminhamento.destino`, `encaminhamento.criar`, `encaminhamento.agendar`,
`encaminhamento.acompanhar`, `encaminhamento.cancelar`, `encaminhamento.guia` e `encaminhamento.visualizar`. O `payload` guarda ids, datas, códigos e
contagens; nunca nome, CPF, CNS, telefone, motivo ou texto clínico (o envio, a devolução e a validação guardam o
conteúdo do registro como a assinatura de hoje: `prontuario.assinar` é a exceção que já existe, porque é a prova do
registro). O `data` de `referral_events` e o de `encounter_events` seguem a mesma regra. A troca de preceptor
(`atendimento.preceptor`) leva `{ academicoId, anteriorId, preceptorId, eventoId }`: o motivo fica no evento de
`encounter_events` (seção 3.13), e o `eventoId` liga a trilha a ele.

### 5.7 Quem já usa o atendimento hoje, e como fica

| Quem | Hoje | Na entrega 3 |
|---|---|---|
| Recepção e acolhimento (`ReceptionService.checkIn`) | Recusa a pessoa com qualquer aberto na unidade (sem trava); com agendamento de hoje, é a chegada da agenda; sem, abre o avulso | Trava a pessoa antes; com agendamento, a decisão é a da chegada (liga o avulso de hoje ou recusa); sem, recusa o aberto lido depois da trava (API-ATENDIMENTO) |
| Classificação de risco (triagem) | Lista os abertos da unidade; `ABERTO` → `TRIADO`; produção consolidada | Trava o atendimento e relê (seção 5.8): só classifica o aberto (422 `ATENDIMENTO_ENCERRADO` também na evasão e no atendimento que a internação, o encerramento ou a evasão encerraram no meio) e só o `ABERTO` passa a `TRIADO`. Antes, a classificação lia o atendimento fora da transação, e a que chegava junto com a internação em outra unidade devolvia a origem encerrada a `TRIADO` (`triage.service.ts`, quarta correção). O cancelamento deixa a classificação e a produção dela (o ato aconteceu) |
| Agenda (entrega 2): chegada, falta, baixa, desfazer a falta, remarcar | A chegada abre o ambulatorial, com a trava do agendamento | A chegada trava a pessoa, decide com os abertos (`decidirChegada`) e tira o tipo da agenda; a baixa é a do fechamento do dia; desfazer a falta continua recusando o agendamento com atendimento; a chegada desfeita (`CHEGADA_ANULADA`) devolve o agendamento e permite outra chegada |
| Regulação própria (REG-1 a REG-4) | A solicitação agendada vira realizada quando o agendamento fica `ATENDIDO` (ao ler); a falta e o cancelamento a devolvem | A regra continua (a "realizada" da regulação é a chegada, não o `realized_at`); desfazer a chegada recusa quando ela já concluiu (`REGULACAO_REALIZADA`); a chegada tardia recusa o agendamento que a falta devolveu à solicitação; `pacienteDaUnidade` deixa de contar o atendimento cancelado (API-ATENDIMENTO); escondida da UNIRG pela chave `regulacaoEnabled` |
| e-SUS APS (UBS) | Fichas de atendimento pelos registros assinados, com o autor como o profissional; cadastro individual de quem teve atendimento na unidade | O registro validado do acadêmico chega com o preceptor como autor (as fichas não mudam); o cadastro individual deixa de contar o atendimento cancelado (`esus-fontes.ts`, API-ATENDIMENTO) |
| Faturamento e BPA | Produção lançada na assinatura (a consulta pelo papel), sem a chave estrangeira do atendimento | Os procedimentos do registro e a consulta pelo CBO, com `note_id`, `origin`, a chave do atendimento e a competência do lançamento; a crítica e a exportação não mudam; o cancelamento recusa o atendimento com produção exportada ou individualizada |
| RNDS (RAC) | Na assinatura do SOAP, pelo autor e o CBO do registro | Também na validação (a mesma função); o autor já é o preceptor |
| Assinatura com certificado | Só o autor assina | O preceptor é o autor do registro validado; o PDF diz quem escreveu (`signatures.service.ts`, API-ATENDIMENTO) |
| Vigilância (notificação compulsória) | Ao assinar o registro e ao encerrar com CID ou com óbito | Também na validação; a enfermagem, o acadêmico e quem fecha o dia não encerram com óbito |
| Pesquisa de satisfação | Ao encerrar com alta ou encaminhamento, para o autor do último registro | Sem mudança (o autor do registro validado é o preceptor) |
| Internação e alta (leitos) | Muda o atendimento de origem para internação ou o encerra; a alta encerra o atendimento da internação, qualquer que seja a situação dele | O gatilho calcula o realizado também aí; o cancelamento recusa o que virou internação; o encerramento e a evasão pelo atendimento ficam com quem tem `prontuario.encerrar` (quem fecha o dia, a enfermagem e o acadêmico recebem 422 `INTERNACAO_ATIVA`), e o Fechar o dia não mostra nem conta a internação. A internação em outra unidade encerra o atendimento de origem em nome de quem internou (`ended_by`); a alta encerra o atendimento ainda aberto em nome de quem a deu. O que o médico já encerrou ou de que marcou a evasão pelo atendimento (pergunta 13) não muda na alta: a situação, o desfecho, a hora, quem encerrou e o realizado ficam, e a alta só encerra a internação e as prescrições, libera o leito e manda o sumário (com o desfecho escolhido nela). Antes, a alta reescrevia esse atendimento: a evasão virava alta realizada, com a hora da alta e o médico como quem a deu. As duas travam o atendimento e releem (seção 5.8); `beds.service.ts`, terceira correção. A internação trava antes a pessoa, com ou sem atendimento de origem, e relê a internação ativa: a segunda da mesma pessoa ao mesmo tempo recebe 409 `CONFLITO`. A alta e a transferência de leito travam o atendimento e a internação e releem o leito: a transferência depois da alta recebe 422 `INTERNACAO_ENCERRADA` sem ocupar o leito de destino, e a alta depois da transferência libera o leito novo. Antes, as duas ao mesmo tempo respondiam 200, e o leito de destino ficava `OCUPADO` sem ninguém (seção 5.8; quarta correção) |
| Óbito (`registrarObito`) | Cancela os agendamentos a partir da data, suspende as mensagens e a lista de espera | Sem mudança; os abertos da pessoa ficam no fechamento do dia e na lista até o profissional encerrar; o encaminhamento interno não oferece Agendar; a data passada só antes do dia do óbito |
| Unificação de pessoas | Move os atendimentos, a produção, a regulação e o resto para o cadastro que fica | Move também os encaminhamentos (`patients.service.ts`, API-FLUXOS); se os dois cadastros tinham atendimento aberto, ficam os dois, e a lista e o fechamento do dia mostram |
| Gestão, produtividade e indicadores | Pelos atendimentos encerrados, pelo responsável e pelo autor dos registros; os abertos há mais de 12 horas | Sem mudança (o cancelado não é encerrado; o autor do validado é o preceptor) |
| App do cidadão e Meu SUS Digital | As unidades em que a pessoa esteve; os registros dela | As unidades deixam de contar o atendimento cancelado (`citizen.service.ts`, API-ATENDIMENTO); o Meu SUS Digital continua listando tudo (é o acesso da pessoa aos dados dela) |
| Tempo real (`/rt`) | Toda sessão com unidade entra na sala da unidade e na do tenant (as filas, a senha chamada com o primeiro nome, o alerta da classificação vermelha com a queixa, o censo e a regulação por id) | O acadêmico conecta sem entrar nas salas (`core/realtime.gateway.ts`, API-ATENDIMENTO); a lista dele atualiza ao voltar à aba e a cada 30 s. Os outros papéis, sem mudança |
| BI (`bi.atendimentos`) e relatórios | A visão da `0002` | Sem mudança aqui; a entrega 4 usa a seção 11 |
| Importação da agenda (entrega 2) | O agendamento com atendimento ou com evento de outro canal mudou no OmniSaúde | Sem mudança: a chegada desfeita é um evento da equipe e conta como mudança |

### 5.8 Concorrência, fuso e competência

- **Ordem das travas** (`READ COMMITTED`, como a agenda): **pessoa → agendamento → atendimento → registro**. A pessoa:
  `FOR NO KEY UPDATE` em quem abre, liga ou cancela atendimento (a chegada, o lote, a chegada tardia, o acolhimento, a
  data passada, cancelar e desfazer a chegada) e na internação, com ou sem atendimento de origem, para que dois pedidos
  da mesma pessoa não leiam os abertos (ou a internação ativa) ao mesmo tempo; `FOR SHARE` em quem só marca (a agenda e
  o encaminhamento interno, que espera a abertura terminar). O agendamento: `FOR NO KEY UPDATE` em ordem de id
  (`travarAgendamentos`). A linha do dia da agenda só na marcação, depois da pessoa, como na agenda; ninguém trava o
  atendimento depois dela. O atendimento: `FOR NO KEY UPDATE` em toda escrita nele e nos registros dele (também a
  prescrição e os pedidos de exame, a classificação de risco, a internação, no atendimento de origem, e a alta e a
  transferência de leito, no da internação); `FOR SHARE` no encaminhamento. O registro: `FOR UPDATE`. Nos leitos, a
  ordem segue **pessoa → atendimento → internação → leitos**: a internação trava a pessoa e o atendimento de origem e só
  então ocupa o leito (a gravação condicional, que só ocupa o leito vago ou o reservado para a solicitação); a alta e a
  transferência travam o atendimento da internação e a internação (`admissions`, `FOR NO KEY UPDATE`) e só então mexem
  nos leitos, com o leito e a alta lidos de novo; a trilha de auditoria (a trava consultiva da cadeia) fica no fim de
  cada uma. Depois de cada trava, a situação é lida de novo. O impasse (`40P01`), a serialização (`40001`) e a transação
  que venceu esperando a vez numa trava (o P2028 do Prisma com o prazo vencido, acusado no comando seguinte, quando a
  trava sai) respondem 409 `OPERACAO_SIMULTANEA`, como na agenda. A internação, a transferência, a alta e a
  classificação têm o prazo de transação da recepção e da agenda (`OPCOES_TX`: 60 s, contra os 5 s do padrão do Prisma).
- **Os casos**: o lote e a chegada pela recepção do mesmo agendamento (a trava do agendamento: o segundo vê "já tinha
  chegado"); o lote e o fechamento do dia (a baixa relê a situação depois da trava: quem chegou não vira falta; quem
  virou falta tem a chegada recusada, e a tela oferece a chegada tardia); o acolhimento sem agendamento e a chegada da
  mesma pessoa (a trava da pessoa: um abre, o outro liga ou recusa); dois preceptores ou o duplo clique validando (o
  segundo recebe 409 `REGISTRO_NAO_ENVIADO`, uma produção só); a validação e o encerramento (o gatilho trava o
  atendimento: o realizado sai certo em qualquer ordem); fechar o dia duas vezes ao mesmo tempo (as faltas uma vez só;
  `runs` soma as duas); o encaminhamento interno e a recepção pela última vaga (a trava do dia da agenda: um marca, o
  outro recebe 409 `VAGA_OCUPADA` ou 422 `SEM_VAGA` sem gravar nada); o cancelamento e a prescrição ou o pedido de exame
  no mesmo atendimento (a trava do atendimento: o que chega depois do cancelamento recebe 422 `ATENDIMENTO_ENCERRADO`; a
  prescrição que chegou antes faz o cancelamento recusar, e o pedido pendente é cancelado junto); a alta do leito e o
  encerramento (ou a evasão) pelo médico (a alta relê o atendimento depois da trava: o que o médico gravou fica, e a
  alta só libera o leito e encerra a internação; duas altas da mesma internação, a segunda recebe 422
  `INTERNACAO_ENCERRADA`); a internação a partir de um atendimento e o encerramento dele (a internação recusa o
  encerrado com 422 `ATENDIMENTO_ENCERRADO`, sem ocupar o leito); a alta e a transferência de leito da mesma internação
  (a que chega depois espera a primeira: a transferência depois da alta recebe 422 `INTERNACAO_ENCERRADA`, e o leito de
  destino continua vago; a alta depois da transferência libera o leito novo, e os dois leitos vão para a higienização);
  duas transferências da mesma internação (a segunda sai do leito da primeira, que vai para a higienização); duas
  internações da mesma pessoa ao mesmo tempo (a trava da pessoa, com ou sem atendimento de origem: a segunda espera a
  primeira e recebe 409 `CONFLITO` "Paciente já está internado", ou 422 `ATENDIMENTO_ENCERRADO` se a primeira encerrou a
  origem dela, sem ocupar o leito nem abrir atendimento); a classificação de risco e a internação, o encerramento ou a
  evasão do mesmo atendimento (a trava do atendimento: a classificação que chega depois recebe 422
  `ATENDIMENTO_ENCERRADO`, sem classificação nem produção; a que chegou antes fica, e a internação encerra a origem como
  sempre).
- **Fuso**: as datas civis são do fuso da instituição (`America/Araguaina` na UNIRG, sem horário de verão) e "hoje" é o
  do relógio do servidor nesse fuso, a cada pedido (`VagasService.hoje`): o lote preparado antes da meia-noite e enviado
  depois recusa cada item com `CHEGADA_FORA_DO_DIA` (a tela recarrega o dia). O dia local vira, nas consultas, o
  intervalo das 00:00 às 24:00 do fuso em UTC (o índice `encounters (unit_id, started_at)` atende; nada de função sobre
  a coluna). O protocolo do encaminhamento leva o ano local da emissão (às 22:00 de 31/12 em Araguaína, ainda o ano que
  termina). A data do atendimento nas listas e nos relatórios é a do `started_at` no fuso.
- **Competência**: a do lançamento sai do `started_at` no fuso (`competenciaDoLancamento`): o atendimento de 31/12
  assinado em 01/01 fica em dezembro, se dezembro ainda não foi exportado; o registro com data passada cuja competência
  já foi exportada no BPA vai para a próxima aberta, com o `performed_at` do dia verdadeiro. O lançamento gravado enquanto
  a exportação da mesma competência roda é o risco de hoje para toda produção (pendência).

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
responsável (`podeValidarRegistro`). `prontuario.encerrar_proprio` (a enfermagem e o acadêmico) encerra só o atendimento
de que é o responsável (o acadêmico, o que conduz), com os desfechos administrativos (alta, encaminhamento e evasão:
`desfechoPermitido`); internação, transferência e óbito ficam com `prontuario.encerrar` (o médico e a equipe
multiprofissional; pergunta 11). Quem só fecha o dia (`atendimento.gerar`) encerra com os mesmos desfechos e só o
atendimento com registro assinado ou enviado ao preceptor (`conferirEncerramento`). O atendimento que virou internação
só quem tem `prontuario.encerrar` encerra ou marca a evasão (`encerraInternacao`); a enfermagem, o acadêmico e quem
fecha o dia, não (a alta é pelo leito, em Leitos, com `leitos.gerir` ou `prontuario.encerrar`). A rota de agendar o interno que
aguarda vaga e a dos horários do destino aceitam `agenda.marcar`: a recepção, que lê os encaminhamentos, agenda por ali;
o serviço social marca na agenda, mas não lê os encaminhamentos e não chega a eles. O acadêmico passa só nas rotas com
`@PermiteAcademico` e nas da sessão (`ROTAS_DA_SESSAO_DO_ACADEMICO`: os dados da sessão, a senha, o segundo fator, o
diretório, a acessibilidade e a validação de documento).

## 7. Menu por módulo

Na UNIRG (módulos da Fase 1, `MODULOS_FASE_1`):

| Item | Caminho | Módulo (`moduloDoMenu`) | Aparece com |
|---|---|---|---|
| Atendimentos (existe) | `/atendimentos` | `atendimento` | `prontuario.evoluir` |
| Gerar atendimentos (novo) | `/atendimentos/gerar` | `atendimento` | `atendimento.gerar` |
| Encaminhamentos (novo) | `/encaminhamentos` | `regulacao` ("Encaminhamentos e regulação") | `encaminhamento.ler` ou `encaminhamento.registrar` |
| Regulação (existe) | `/regulacao` | `regulacao` | `regulacao.ler` e a chave `regulacaoEnabled` ligada (ausente = ligada) |

A fila do preceptor (`/atendimentos/validacao`) é uma aba de Atendimentos, sem item próprio. Ao ser criada, a UNIRG
recebe `regulacaoEnabled: false` (`PATCH /platform/tenants/:id`, no roteiro de criação): some o item Regulação e o painel de solicitação à
regulação no atendimento; a demonstração continua com tudo.

## 8. Telas

Todas no design system (`components/ui`: `badge`, `button`, `card`, `dialog`, `input` com `Field`, `misc`, `table`,
`tabs`, `toast`; o shell em `components/shell`), em português, com: a busca no alto; os filtros rápidos em chips com a
contagem; a validação enquanto digita, com a mensagem no próprio campo (`Field` com `error`, ligado por
`aria-describedby`); o botão de cada ação só quando ela vale (pelas `acoes` da API) e, quando não vale, desabilitado com
o motivo na dica; os estados **carregando** (esqueleto da tabela ou do cartão), **vazio** (frase do que fazer) e
**erro** (a mensagem da API e "Tentar de novo"); foco visível, teclado em tudo (diálogos com `Esc`, foco no primeiro
campo e de volta no botão que abriu), contraste de 4,5:1; os avisos (`toast`, desde a entrega 7): o erro fica até a
pessoa fechar (× ou `Esc`) e é anunciado uma vez, com prioridade, e o sucesso e a informação ficam 5 s, com pausa; o ×
e o `Esc` do aviso não fecham o diálogo nem a gaveta; a pilha sobe acima das barras fixas do Gerar atendimentos e da
Validação, e do rodapé do diálogo ou da gaveta, quando passaria por cima dos botões deles (`--folga-do-rodape`); no
Gerar atendimentos, o Registrar chegada do lote e o Chegada da linha ficam ocupados sem desabilitar enquanto a API
responde (`BotaoOcupavel`, em `components/ui/button.tsx`), e o foco fica no botão durante o pedido e depois da recusa;
quando o último aviso sai com o foco nele, o foco volta a quem o tinha antes (o botão que enviou, se continua
habilitado; senão, o conteúdo); e os avisos saem na saída, no 401 e na troca de lotação; no **celular**, as tabelas
viram cartões, a barra de ações fica presa embaixo e os diálogos ocupam a tela. Os campos do legado que faltarem (sem
prints) entram como colunas e filtros a mais nestas mesmas telas, sem mudar as rotas.

### 8.1 Atendimento (`/atendimento?id=`, TELAS-ATENDIMENTO)

- **Cabeçalho** (`PainelAtendimento`): a pessoa (nome, idade, sexo, CNS), "Atendimento nº <código>", o tipo, a
  situação exibida (badge), o agendamento ("07:00 · Clínica médica · Dra. Carla"), o responsável e, com acadêmico,
  "Acadêmico: <nome> · Preceptor: <nome>"; as marcas "Registrado depois" (dica: o motivo, quem e quando registrou),
  "Importado do sistema anterior", uma "Preceptor trocado" por troca (dica: quando, quem trocou, de quem para quem e o
  motivo; `trocasDePreceptor`) e, no cancelado, a faixa com quando, quem e o motivo. O motivo da troca, no diálogo
  Trocar preceptor, avisa que fica no histórico do atendimento.
- **Ações** (das `acoes`): Assumir (não aparece no atendimento que um acadêmico conduz: o preceptor muda pela troca);
  Assumir como acadêmico (diálogo com os elegíveis e o sugerido marcado); Encerrar (os desfechos de `desfechoPermitido`:
  a enfermagem, o acadêmico e quem fecha o dia veem só alta, encaminhamento e evasão; o motivo de `motivos.encerrar`
  quando não vale; o campo do CID principal só para quem o informa, `podeInformarCidPrincipal`, pré-preenchido com o
  CID principal já gravado, o da internação, ou com o do registro que daria o motivo do encaminhamento,
  `cidParaEncaminhar`: nunca o de um SOAP substituído, de outro autor em rascunho ou do acadêmico ainda não validado;
  o Atestado usa o mesmo); Evasão; Imprimir (diálogo Documentos: cada um com Imprimir, o motivo do que não vale, os itens fora
  da receita, o PDF assinado quando houver e as impressões já feitas); Mais: Cancelar atendimento e Desfazer chegada
  (diálogo com o motivo e o que vai acontecer: "N rascunhos seus descartados, N pedidos de exame cancelados, a
  classificação de risco fica, o agendamento volta para Agendado"; desabilitado com o motivo quando há rascunho de outro
  profissional, com o nome de quem escreveu, ou quando a regulação já deu o agendamento como realizado), Trocar
  preceptor.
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
- **O que o acadêmico vê**: Atendimentos mostra só os dele e os aguardando da profissão dele (`visivelAoAcademico`),
  sem CNS nem prontuário, com a busca por nome ou código, e atualiza ao voltar à aba e a cada 30 s (ele não recebe o
  tempo real); o aguardando abre só o cabeçalho do painel, com Assumir como acadêmico (o conteúdo clínico,
  `GET /clinical/encounters/:id`, vem depois de assumir); no que conduz, a Evolução e os procedimentos, "Enviar ao
  preceptor" no lugar de Assinar, a faixa do comentário quando foi devolvido, a pessoa sem CPF nem CNS; sem Prescrição,
  Exames, Encaminhamentos, Imprimir, busca de pessoas, histórico da pessoa, IA, ditado e comando de voz (a tela só chama
  as rotas com "acadêmico: sim" e as de `ROTAS_DA_SESSAO_DO_ACADEMICO`; o menu dele tem só Atendimentos e os POPs).
- **Enfermagem**: Encerrar no atendimento dela (alta, encaminhamento ou evasão, sem o CID principal), a aba Exames com
  Solicitar, o pedido de exames e o comprovante.
- **Atalhos**: `Ctrl+Enter` assina (o acadêmico envia ao preceptor); `Alt+1` a `Alt+4` trocam de aba.

### 8.2 Atendimentos (`/atendimentos`) e a fila do preceptor (`/atendimentos/validacao`, TELAS-ATENDIMENTO)

- **Atendimentos** (`GET /atendimento/lista`): a data (hoje) e "Abertos de dias anteriores"; os filtros rápidos pela
  situação exibida (Aguardando, Em atendimento, Aguardando o preceptor, Realizados, Encerrados sem registro, Cancelados,
  Evasão) com a contagem; "Meus"; a busca (nome, CNS, CPF ou código; o acadêmico, nome ou código); cada linha com a
  hora e o código, a pessoa, o agendamento, a cor da classificação, o responsável e o acadêmico, a situação e as marcas;
  Assumir (fora do que um acadêmico conduz) ou Abrir. Abas Atendimentos e Validação (com `prontuario.validar`, com o
  número que aguarda).
- **Validação**: aguardando (o mais antigo primeiro) e devolvidos; ao abrir um, o registro editável (os campos do SOAP e
  os procedimentos com a crítica), Devolver (diálogo com o comentário) e Validar e assinar; depois de cada ação, o
  próximo. O que outro preceptor validou ou devolveu no meio (409 `REGISTRO_NAO_ENVIADO`) sai da fila com o aviso "Este
  registro já foi conferido" e a tela passa ao próximo. Sem a lotação habilitada (`preceptorHabilitado: false`): "Você não está habilitado como preceptor nesta
  unidade. A gestão habilita em Administração > Preceptoria". Atalhos: `J` e `K` (próximo e anterior), `Ctrl+Enter`
  (validar e assinar), `D` (devolver). Sem próximo (a fila acabou) ou em "Voltar à fila" no celular, o foco vai para o
  item que estava aberto, se ainda está na fila (o voltar à fila), ou para o título "Aguardando" (`focoDaFila`, pela fila
  de depois da saída, aplicado depois de a tela mostrar a lista nova: o registro validado ou devolvido não recebe o foco).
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
  não registradas com o motivo); os recusados continuam marcados; na recusa `ATENDIMENTO_ABERTO`, o código do
  atendimento que impede, com o link. Com 10 ou mais selecionados, confirma antes ("Registrar a chegada de 23 pessoas?
  Cada uma abre um atendimento", `Enter` confirma): desfazer é um a um, com o motivo. Com o dia virado na tela (aberta
  antes da meia-noite), as recusas `CHEGADA_FORA_DO_DIA` recarregam o dia. Por linha: Chegada, Chegada tardia (o motivo),
  Comprovante (o comprovante de comparecimento de quem chegou, para quem emite a senha: `fila.emitir`; a gestão, sem
  ela, não imprime) e Desfazer chegada (o motivo; rota da API-ATENDIMENTO).
- O foco depois das ações (`alvoDoFoco`), aplicado depois de a tela mostrar a lista nova: depois do lote, no título do
  resultado; depois de uma ação da linha (a chegada, a chegada tardia, desfazer a chegada), no primeiro botão que a linha
  ainda tem ou, se ela saiu do filtro, no título da lista.
- **Fechar o dia**: a prévia (faltas a lançar, ainda no horário, abertos do dia e pendentes de antes) e a lista dos
  abertos (`GET /atendimento/lista?abertos=true&semInternacao=true&data=`: a internação fica fora, como na prévia e no
  resumo), cada um com as ações de `acoesDoFechamento` (Encerrar, com o desfecho; Cancelar, com o motivo; Evasão;
  Deixar aberto), feitas ali mesmo pelas rotas de cada uma; depois, "Lançar as
  faltas e fechar o dia" e o resumo (`ResumoFechamento`: as faltas do dia e quantas foram lançadas agora). O dia
  fechado mostra "Fechado às 18:02 por <nome>" (e quantas vezes); fechar de novo só lança o que faltar.
- Atalhos: `/` vai à busca; `Espaço` marca a linha em foco; `Alt+A` seleciona os a chegar; `Ctrl+Enter` registra a
  chegada dos selecionados.
- **Recepção, aba Comprovantes** (`fila.emitir` e `atendimento.gerar`; `ComprovantesDeHoje`): a busca nos atendimentos
  de hoje da unidade (nome, CNS, CPF ou número; `GET /atendimento/lista?data=`), com a hora, o número, o agendamento ou
  "Sem agendamento" e a situação, e o botão Comprovante em quem ele vale (`acoes.comprovante`), que abre o diálogo
  Documentos (com o acompanhante). Serve a quem chegou sem agendamento (acolhido pela Recepção) e a quem já chegou por
  outra tela; a recepção não abre o atendimento (sem `prontuario.ler`).

### 8.4 Encaminhamentos (`/encaminhamentos` e a aba do atendimento, TELAS-FLUXOS)

- **Do atendimento** (`EncaminhamentosDoAtendimento`, propriedades fixas no contrato): os encaminhamentos do atendimento
  (`GET /encaminhamentos?atendimentoId=`) e Encaminhar (com `podeEncaminhar`): o destino (agrupado em Interno e
  Externo, com os critérios e os exames do protocolo), o motivo (pré-preenchido com a avaliação e o plano do último
  SOAP ou evolução assinado ou do rascunho de quem encaminha, `resumoParaEncaminhar`; o atestado não entra), a
  prioridade, o CID (`CidBusca`, pré-preenchido com o primeiro CID-10 do mesmo registro, `cidParaEncaminhar`, ou, sem
  ele, com o CID principal da internação; o de outro registro não acompanha o motivo, e a guia leva o que ficar), e, no
  interno, os próximos horários do destino (escolher um, "o
  próximo livre" ou "deixar aguardando vaga"); no externo, Imprimir a guia logo depois. O horário que outro pedido
  levou no meio (409 `VAGA_OCUPADA` ou 422 `SEM_VAGA`) mostra "Esse horário acabou de ser ocupado", recarrega os
  horários e deixa o formulário como estava. Com a chave `regulacaoEnabled`
  ligada e `regulacao.solicitar`, continua ali a solicitação à regulação própria (o `RegulationPanel` de hoje).
- **Lista** (abas Enviados, Recebidos e Destinos): a busca (protocolo, nome ou CNS), o período (últimos 30 dias), os
  filtros rápidos pela situação exibida com a contagem, a via, o destino e a prioridade; paginada; cada linha com o
  protocolo, a data, a pessoa, o destino, a via, a prioridade, a situação e o agendamento ou a marcação fora. O detalhe
  (painel lateral; tela cheia no celular): o motivo, o CID, os critérios, as pendências do protocolo, o agendamento, o
  histórico e as ações de `acoesDoEncaminhamento` (Agendar, com os horários, que não aparece para a pessoa falecida;
  Imprimir guia; Registrar acompanhamento, com os campos da ação escolhida; Cancelar, com o motivo).
- **Destinos** (`encaminhamento.destinos`): o catálogo com o código, o nome, o tipo, a via, o CBO, a unidade, o tipo de
  vaga, o protocolo e "N agendas ativas" (zero em âmbar: o encaminhamento fica aguardando vaga); Novo e Editar
  (`validarDestino` enquanto digita; o código sugerido por `codigoDoDestino`), Desativar e Reativar.
- Atalhos: `/` vai à busca; `Enter` abre a linha em foco.

## 9. Divisão em etapas

Quatro etapas em paralelo, só com este contrato. Cada arquivo tem um dono só. **Arquivos do contrato, congelados
durante as quatro**: `packages/shared/src/atendimento.ts` e o teste dele, `atendimento-api.ts`, `roles.ts`, `agenda.ts`,
`modulos.ts` e `index.ts`; `packages/database/prisma/tenant/schema.prisma` e a `0038`; `packages/database/src/settings.ts`
e o teste dele; a carga de demonstração (`packages/database/src/seed`); `apps/api/src/app.module.ts` (os três módulos
desta entrega já estão registrados nele; os arquivos dos módulos, hoje vazios, são das etapas da API); `README.md`; e
`docs/` inteiro, com este documento. O que precisar mudar neles vai como pendência no resultado da etapa (quem junta
aplica), e também a linha de cada ideia fora do escopo para `docs/BACKLOG-FASE-2.md` (seção "Atendimento e
encaminhamentos"): nenhuma etapa escreve em `docs/`. O que uma etapa precisar da outra (um método, um campo) sai do
contrato; o que faltar nele vai como pendência, sem mexer no arquivo da outra. Os testes, novos e alterados, são da
etapa que os lista.

### 9.1 API-ATENDIMENTO

Novos em `apps/api/src/modules/atendimento/` (os nomes de dentro são da etapa): `atendimento.schemas.ts`,
`atendimento.controller.ts` e `atendimento.service.ts` (lista, painel, cancelar, desfazer a chegada, chegada tardia,
data passada), `procedimentos.service.ts` (SIGTAP, crítica e a produção do registro, exportado para o clínico),
`cid.service.ts` (busca e carga do DATASUS, com o `zip.ts` do faturamento), `documentos.service.ts` (os PDFs com
`renderDocument`), `preceptoria.controller.ts` e `preceptoria.service.ts`, `apresentacao.ts`; o
`atendimento.module.ts` já existe, vazio e registrado: a etapa o completa (importa o `AgendaModule`). E
`apps/api/src/core/academico.ts` (`PermiteAcademico`).

Alterados: `core/auth.guard.ts` (a recusa do acadêmico); `core/realtime.gateway.ts` (o acadêmico conecta sem entrar nas
salas); `core/production.ts`; `modules/clinical/clinical.controller.ts`,
`clinical.service.ts` e `clinical.module.ts` (as rotas da seção 5.3, na unidade da sessão e com as travas da seção
5.8); `modules/agenda/agendamentos.service.ts` (a chegada, com a trava da pessoa, a chegada tardia e desfazer a
chegada; os métodos públicos que a API-FLUXOS usa não mudam de assinatura; o `AgendaModule` continua exportando o
`AgendamentosService` e o `VagasService`) e, se precisar, `modules/agenda/vagas.service.ts` (a trava da pessoa de quem
abre); `modules/reception/reception.service.ts` (o acolhimento: a trava da pessoa e a decisão da chegada);
`modules/pops/pops.controller.ts`, `modules/auth/auth.controller.ts`, `modules/auth/directory.controller.ts`,
`modules/accessibility/accessibility.module.ts` e `modules/signatures/signatures.controller.ts` (`@PermiteAcademico`
nas rotas de `ROTAS_DA_SESSAO_DO_ACADEMICO` e nos POPs); `modules/signatures/signatures.service.ts` (o PDF do registro
validado diz quem escreveu); `modules/regulation/regulation.service.ts` (`pacienteDaUnidade` sem o atendimento
cancelado), `modules/esus/esus-fontes.ts` (o cadastro individual sem o atendimento cancelado) e
`modules/citizen/citizen.service.ts` (a unidade de referência sem o atendimento cancelado).

Testes: novos `apps/api/test/atendimento.test.ts` (os controladores conferem com `ROTAS_ATENDIMENTO` da etapa,
`ROTAS_ALTERADAS` e `ROTAS_DA_SESSAO_DO_ACADEMICO`; cancelar e desfazer, com o prazo e cada recusa, inclusive o
rascunho de outro e a regulação realizada; a chegada com aberto (ligar e recusar) e o tipo pela agenda; a chegada e o
acolhimento simultâneos da mesma pessoa abrem um atendimento só; duas chegadas da mesma pessoa não ligam o mesmo avulso;
a pessoa falecida e a unificada não chegam; a chegada tardia, também a do agendamento devolvido à regulação; o
realizado pelo encerramento, pela validação e pelo fechamento, e a validação e o encerramento simultâneos; o acadêmico
recusado fora das rotas dele e fora do atendimento que conduz, sem o aguardando de outra profissão e sem o CNS, com a
leitura clínica só do que conduz e a pessoa sem CPF nem CNS, e fora das salas do tempo real (o evento da unidade não
chega a ele); a leitura do atendimento sem os campos da ficha que a tela não usa; o profissional não assume o que o
acadêmico conduz; iniciar, o registro novo, a prescrição e o pedido de exame recusam a evasão e o cancelado, e o
pedido de exame que chega durante o cancelamento não fica no cancelado; o fluxo enviar, devolver, corrigir, validar, com o preceptor como
autor (o e-SUS e a RNDS leem o autor) e dois preceptores validando com uma produção só; a produção em nome do
preceptor; a enfermagem encerra só o dela, sem óbito, e pede exame; as rotas do clínico noutra unidade dão 404;
procedimentos, crítica e bloqueio; consulta automática pelo CBO; data passada com a competência seguinte; documentos
com as vias, os itens fora e a auditoria; carga e busca da CID-10 com um zip sintético de poucos códigos oficiais; o
atendimento cancelado fora de `pacienteDaUnidade`) e `apps/api/test/migracao-0038.test.ts` (o roteiro da seção
3.12). Alterados, se precisar: `clinical.test.ts`, `agenda-agendamentos.test.ts`, `reception-triage.test.ts`,
`regulation.test.ts`, `esus.test.ts`, `citizen.test.ts`, `signatures.test.ts`, `auth.test.ts` e `pops.test.ts`.

### 9.2 API-FLUXOS

Novos em `apps/api/src/modules/gerar-atendimentos/`: `dia.schemas.ts`, `dia.controller.ts` e `dia.service.ts` (o dia,
a chegada em lote e o fechamento). Novos em `apps/api/src/modules/encaminhamentos/`: `encaminhamentos.schemas.ts`,
`destinos.controller.ts` e `destinos.service.ts`, `encaminhamentos.controller.ts` e `encaminhamentos.service.ts`
(encaminhar, agendar, acompanhar, cancelar, lista e detalhe), `guia.ts` (o PDF), `apresentacao.ts`. Os dois módulos
(`gerar-atendimentos.module.ts` e `encaminhamentos.module.ts`) já existem, vazios e registrados: a etapa os completa
(importam o `AgendaModule`). Dois controladores com o prefixo `atendimento` convivem (o da API-ATENDIMENTO não tem rota
`/atendimento/:id` de um segmento só). Da agenda, só os métodos públicos que já existem, sem mudar `modules/agenda/`
(é da API-ATENDIMENTO): `AgendamentosService.chegada`, `baixaDeFaltas`, `emTransacao`, `marcarNaTransacao`, `depois`
(depois do commit da marcação), `cancelar`, `proximosHorarios` e `agendasComProximas`, e `VagasService.travarPessoa` e
`hoje`; a auditoria `agenda.marcar` do interno é gravada pela etapa com o `AuditService`, na transação.

Alterados: `modules/auth/auth.service.ts` (`features.regulacaoEnabled`); `modules/platform/platform.controller.ts` (a
chave no `PATCH`); `modules/patients/patients.service.ts` (a unificação leva os encaminhamentos: `moved.referrals`);
`packages/shared/src/regulacao.ts` (em `ESPECIALIDADES`, o CBO da nefrologia passa a 225109 e o da dermatologia a
225135, os do catálogo da `0038`: hoje estão 225135 e 225140, o dermatologista e o médico do trabalho; nada usa esse
CBO para decidir, só o catálogo da regulação o mostra).

Testes: novos `apps/api/test/gerar-atendimentos.test.ts` (os controladores conferem com a etapa; o dia com as situações
e as ações; o lote com registrada, já registrada e recusada sem perder as outras; duas chegadas em lote simultâneas do
mesmo agendamento dão um atendimento; o lote e o fechamento simultâneos (quem chegou não vira falta; quem virou falta
tem a chegada recusada); o fechamento lança só as vencidas, é idempotente, grava o resumo com as faltas do dia e as
lançadas, e dois fechamentos simultâneos lançam uma vez e somam `runs`; o fuso, com o lote preparado antes da
meia-noite e enviado depois; 404 noutra unidade) e `apps/api/test/encaminhamentos.test.ts` (o catálogo, com o CBO dos
13 destinos da `0038` igual ao de `ESPECIALIDADES`; o interno no próximo horário, no escolhido e aguardando vaga; a
última vaga disputada com a recepção (um marca, o outro recebe 409 ou 422 sem nada gravado) e o próximo livre que passa
ao seguinte; o canal e o solicitante no histórico do agendamento, a auditoria `agenda.marcar` e a confirmação agendada
como na marcação pela recepção; a situação exibida pelo agendamento, inclusive
remarcado; o externo com a guia e o acompanhamento; cancelar desmarca; a pessoa falecida não se agenda; a unificação
leva os encaminhamentos; o detalhe audita `encaminhamento.visualizar`; o protocolo no ano local às 22:00 de 31/12; a
busca por pessoa, protocolo e período, paginada; `regulacaoEnabled` no `/auth/me`). A recusa `ATENDIMENTO_ABERTO` no
lote vem da chegada da API-ATENDIMENTO: o teste dela é da API-ATENDIMENTO, e o lote a herda na junção. Alterados, se
precisar: `platform.test.ts` e `patients.test.ts`.

### 9.3 TELAS-ATENDIMENTO

Alterados: `apps/web/src/app/(app)/atendimento/page.tsx`, reescrito `app/(app)/atendimentos/page.tsx`; novo
`app/(app)/atendimentos/validacao/page.tsx`; novos `components/atendimento/*` (os nomes são da etapa) e a busca de
verdade em `components/atendimento/cid-busca.tsx` (as propriedades de `CidBuscaProps` não mudam); alterados
`components/clinical/soap-editor.tsx`, `close-dialog.tsx`, `certificate-dialog.tsx`, `codes-input.tsx`,
`exams-panel.tsx`, `prescription-editor.tsx` e `types.ts`; `app/(app)/administracao/page.tsx` (as duas abas) e novos
`components/admin/preceptoria.tsx` e `components/admin/tabela-cid.tsx`; `app/(app)/configuracoes/page.tsx` (sem o
cartão do certificado para o acadêmico). Para o acadêmico, `atendimento/page.tsx` lê primeiro o painel e só chama
`GET /clinical/encounters/:id` no atendimento que ele conduz, sem o comando de voz, o ditado e o histórico; a lista dele
atualiza ao voltar à aba e a cada 30 s (o tempo real não chega a ele). Teste novo: `apps/web/test/atendimento-telas.test.ts`.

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

## 10. Importação do histórico (feita)

Feita na etapa da migração da entrega 3; o que vale para quem importa (os modelos, as colunas, as recusas, os avisos, a
reimportação e a conferência) está em [`MIGRACAO.md`](MIGRACAO.md), seções Atendimentos e Encaminhamentos, e os testes
em `apps/api/test/migracao-atendimento.test.ts` e `apps/web/test/migracao-atendimento-telas.test.ts`. Abaixo, o
desenho, conferido com o que foi feito.

O motor é o da entrega 1 ([`MIGRACAO.md`](MIGRACAO.md)) e o molde, as entidades da entrega 2 ([`AGENDA.md`](AGENDA.md),
seção 12). Ordem: PESSOAS, AGENDAS, COTAS_DIA (se houver), AGENDAMENTOS, **ATENDIMENTOS**, **ENCAMINHAMENTOS**.
Arquivos: `packages/shared/src/migracao.ts` (as colunas dos modelos) e `apps/api/src/modules/migracao/`
(`atendimentos.ts`, `encaminhamentos.ts`, `conferencia-atendimento.ts` e o registro em `entidades.ts`).

**De-para**: a pessoa pelo código do legado (o vínculo `PESSOAS`; sem ele, recusa `PESSOA_NAO_IMPORTADA`); o
profissional pelo CPF (`users.cpf`; sem ele, recusa `PROFISSIONAL_NAO_ENCONTRADO`, e o profissional se cadastra
inativo); a unidade pelo CNES ou pelo código (`UNIDADE_NAO_ENCONTRADA`); o agendamento pelo código do legado (o
vínculo `AGENDAMENTOS`); a situação do atendimento por uma tabela de de-para na prévia (padrão: "Atendido", "Realizado"
ou "Executado" → encerrado e realizado; "Cancelado" → cancelado com o motivo "Cancelado no sistema anterior"; "Faltou",
"Ausente" ou "Não compareceu" → não compareceu, que entra cancelado com o motivo "Não compareceu (sistema anterior)" e
só guarda o agendamento (`former_appointment_id`); "Evadiu" ou "Evasão" → evasão (`EVADIU`, não realizado); o
resto → encerrado sem registro, trocável na tela; a situação original fica em `legacy_data`); o destino do
encaminhamento pelo nome, por uma tabela de de-para na prévia para os destinos do catálogo (o que não houver, a gestão
cadastra antes).

**ATENDIMENTOS** (uma linha por atendimento): código (a chave), código da pessoa, unidade, CPF do profissional, CBO,
data e hora de início, data e hora do fim, situação, código do agendamento (opcional), tipo (opcional; padrão
ambulatorial) e CID principal (opcional). Grava `encounters` com `legacy_source`, `legacy_code`, `legacy_data`,
`created_at` = o início, `code` = o código do legado quando é número e está livre (e acerta a sequência no fim de
cada lote, como a agenda), `realized_at` pela situação (o banco não recalcula o importado), sem registro clínico. Com o
código do agendamento, liga `appointment_id` (o agendamento importado vira `ATENDIDO` se estava agendado ou
confirmado no passado, com o evento `IMPORTADO`; o que já tem outro atendimento vira aviso): é o que faz o AG09 do
passado mostrar o "Código do Atendimento" e o AG07 contar os executados. O atendimento cancelado no legado não liga o
agendamento: guarda-o em `former_appointment_id` (o agendamento fica como o legado o deixou e o AG09 não o conta como
comparecimento). Sem produção (o BPA do passado já foi entregue pelo legado).

**ENCAMINHAMENTOS** (uma linha por encaminhamento): código (a chave), data, código da pessoa, unidade, CPF de quem
pediu (opcional), código do atendimento (opcional), destino, via (padrão externo), prioridade (padrão azul), motivo,
CID, situação e as datas do acompanhamento que houver (marcado, realizado, contrarreferência). Grava `referrals` com o
protocolo `ENC-AAAA-NNNNNN` novo (o código do legado em `legacy_code`) e o evento `IMPORTADO`.

**Idempotência**: a chave é `(legacy_source, legacy_code)` (única nas duas tabelas); reimportar a mesma linha não muda
nada; a situação que mudou no legado atualiza e grava o aviso; o que o OmniSaúde gravou depois (registro, validação,
acompanhamento) vale (aviso `MUDOU_NO_OMNISAUDE`). **Conferência de totais**: atendimentos por mês e profissional
(e realizados), encaminhamentos por mês e destino, o arquivo contra o banco, e os números que o usuário digita do
relatório do legado; os números reais não vão para o repositório.

## 11. Impacto nos relatórios (feito na entrega 4)

A entrega 4 (13/12/2026) ajustou o catálogo e as visões dos relatórios com estas origens, na migração
`0039_relatorios_ag` (só views; a seção 13 de [`AGENDA.md`](AGENDA.md) continua valendo para o resto; o desenho final de
cada AG está em [`RELATORIOS.md`](RELATORIOS.md), "Os AG do legado"). A entrega 3 não mexeu nas visões `bi.rel_*` nem
no catálogo.

> **A `0039` foi para o ar em 13/12/2026**, antes da importação do histórico dos atendimentos e do primeiro acadêmico (a
> UNIRG ainda não existia em produção). Até ela, as visões da `0037` (`bi.rel_agendamentos` e `bi.rel_conferencia`)
> contavam como executado o atendimento **encerrado** (`encounters.status = 'ENCERRADO'`), não o realizado. A `0039`
> passou ao realizado (`realized_at`), tirou o atendimento cancelado de toda contagem e expôs o código e o resultado do
> atendimento no catálogo (sem campo pendente).

| Conceito | Origem no modelo novo |
|---|---|
| Executados (AG07) | Agendamento com atendimento **realizado**: `encounters.appointment_id = appointments.id AND encounters.realized_at IS NOT NULL` (substitui o "atendimento encerrado" que a entrega 2 deixou pendente). O importado traz o realizado do legado |
| Não Executados (AG07) | `appointments.status = 'FALTOU'` (a falta lançada pela baixa ou pelo fechamento do dia); a entrega 4 mostra as faltas lançadas, sem repetir o zero do legado (que vinha de ninguém lançar a falta) |
| A diferença no AG07 | Agendamento `ATENDIDO` cujo atendimento não é realizado (aberto, aguardando o preceptor, encerrado sem registro, evasão), o agendado sem chegada nem falta e o cancelado (que a "Qtde Agendamentos" conta, como o legado: resposta da rodada 6): nem executado nem não executado, como no legado |
| Não Compareceram (AG09) | O agendado que não virou atendimento **realizado** (resposta da rodada 4, lida como o PDF do legado: "Total Não Compareceram" 24 = 19 "Não Atendido" + 5 sem atendimento): agendamento do dia, fora `CANCELADO` e `REMARCADO`, sem atendimento ligado com o realizado (`NOT EXISTS (SELECT 1 FROM encounters e WHERE e.appointment_id = a.id AND e.realized_at IS NOT NULL)`). Conta a falta lançada, o agendado sem baixa, a chegada desfeita (o vínculo vai para `former_appointment_id`) e o atendimento que existe e não foi realizado: o aberto, o do acadêmico aguardando o preceptor, o encerrado sem registro (também o "Não Atendido" importado) e a evasão |
| Sem Agenda (AG09) | Atendimento sem agendamento (`appointment_id IS NULL`) no dia (`started_at` no fuso), na unidade e do profissional (`responsible_id`), de todo tipo, fora o `CANCELADO`; inclui o registro com data passada sem agendamento e o avulso. O sem responsável (a evasão que a recepção marca no avulso que ninguém assumiu) conta no grupo "Sem profissional" da unidade e do dia, para o total da unidade ser o de todo atendimento sem agendamento (o legado não tinha esse caso) |
| Código do Atendimento (AG09) | `encounters.code`; vazio no agendado sem atendimento (o legado imprimia 0; decisão 53 de [`RELATORIOS.md`](RELATORIOS.md)) |
| Situação (AG09) | Como o legado: "Atendido" (atendimento realizado), "Não Atendido" (o atendimento existe e não foi realizado) ou em branco (sem atendimento). A tela do atendimento continua com `situacaoExibidaDoAtendimento` e os rótulos de `SITUACOES_EXIBIDAS_ATENDIMENTO` |
| Cancelado | `encounters.status = 'CANCELADO'` (com `cancel_reason`): fica fora de toda contagem de atendimento e de comparecimento |
| Evasão | `encounters.status = 'EVADIU'`: atendimento que existiu e não foi realizado |
| Data do atendimento | `encounters.started_at` (no fuso da instituição); `created_at` é quando foi registrado e `realized_at` quando passou a contar (a assinatura ou a validação): os relatórios por período usam `started_at` |
| Registrado com data passada | `encounters.late_entry_reason IS NOT NULL` (o motivo), com `created_at` |
| Acadêmico e preceptor | `encounters.academic_id` (quem atendeu) e `responsible_id` (o preceptor); no registro, `clinical_notes.academic_id` (quem escreveu) e `author_id` = `validated_by` (o preceptor que validou e assinou; antes da validação, `author_id` é o acadêmico). Os relatórios por profissional contam o preceptor, como a produção |
| Profissional do agendamento e do atendimento | O do agendamento continua `schedules.professional_id`; o do atendimento sem agenda, `encounters.responsible_id` |
| Produção do atendimento | `production_records.encounter_id` (com chave estrangeira), `note_id` e `origin`; a competência pode ser a seguinte à do atendimento (registro atrasado) |
| Fechamento do dia | `day_closings.summary` por unidade e dia (quem fechou, quantas vezes) |
| Encaminhamentos | `referrals` e `referral_events`; a situação exibida do interno vem do agendamento no fim da cadeia das remarcações e do `realized_at` do atendimento dele |

As visões de BI de hoje (`bi.atendimentos` da `0002`) não mostram as colunas novas; o construtor e os AG leem as
visões `bi.rel_*` refeitas na `0039`, e a do BI ficou como está. Na entrega 5 (`0040_construtor`), o construtor ganhou
a fonte dos encaminhamentos (`bi.rel_referencias`, com a situação exibida pela mesma regra) e, nos atendimentos, a
situação da lista, o acadêmico, a revisão do preceptor, o lançado com data passada e os procedimentos
([`RELATORIOS.md`](RELATORIOS.md)).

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

Da revisão do desenho (10/12/2026):

- O registro validado do acadêmico passa a ser do preceptor (`author_id`, `role` e `cbo`), com `academic_id` guardando
  quem escreveu: o e-SUS APS, a RNDS, a assinatura com certificado, a satisfação, a produtividade e os indicadores
  continuam lendo o autor, sem mudar, e nenhum manda o aluno como o profissional.
- A ordem das travas é pessoa → agendamento → atendimento → registro; toda abertura ou ligação de atendimento trava a
  pessoa; o gatilho do registro trava o atendimento antes de calcular o realizado.
- O cancelamento não apaga o rascunho de outro profissional e não desfaz a chegada que a regulação já deu como
  realizada; a chegada tardia não passa por cima da regulação.
- A enfermagem, o acadêmico e quem fecha o dia encerram só com alta, encaminhamento ou evasão.
- O acadêmico vê só o que conduz e os aguardando da profissão dele, sem CNS, prontuário nem código do legado; o
  profissional não assume o atendimento que um acadêmico conduz; a sessão dele tem só as rotas de
  `ROTAS_DA_SESSAO_DO_ACADEMICO`.
- As rotas do clínico que esta entrega muda agem só na unidade da sessão.
- O atendimento cancelado não conta como passagem da pessoa pela unidade (regulação, e-SUS, aplicativo do cidadão) nem
  como comparecimento (AG09).
- A unificação de pessoas leva os encaminhamentos; a pessoa falecida não é agendada pelo encaminhamento.
- O encaminhamento interno marca na mesma transação; a vaga disputada desfaz tudo e a tela recarrega os horários.
- O fechamento grava por `INSERT ... ON CONFLICT`; o resumo é a fotografia do dia, com as faltas do dia e as lançadas
  na execução.
- O detalhe do encaminhamento (o motivo e o CID) é auditado.
- A chegada em lote de 10 ou mais pede confirmação.
- Os três módulos da API já estão registrados no `app.module.ts`, que fica congelado com os documentos: nenhum arquivo
  tem dois donos.
- O acadêmico lê o conteúdo clínico só do atendimento que conduz (o aguardando, só o cabeçalho do painel, para
  assumir) e não entra nas salas do tempo real; a leitura do atendimento traz da pessoa só o que a tela usa, para todos
  (antes ia a ficha inteira: endereço, telefones, filiação, documentos).
- O encaminhamento interno faz o que a marcação da recepção faz: a auditoria `agenda.marcar` na transação e, depois do
  commit, a confirmação pelo WhatsApp e o aviso às telas da agenda (`AgendamentosService.depois`); as novas tentativas
  do "próximo livre" só depois da recusa da aplicação.
- Iniciar, o registro novo, a prescrição e o pedido de exame só no atendimento aberto (a evasão e o cancelado recusam),
  com a trava do atendimento: o cancelamento e o pedido de exame ao mesmo tempo não deixam pedido num cancelado.

Da verificação e da correção (12/12/2026; os achados e as provas ficam nos testes regulares de cada área):

- O CID principal do encerramento é do médico e da equipe multiprofissional (`podeInformarCidPrincipal`): a recepção e
  a gestão que fecham o dia, a enfermagem e o acadêmico encerram sem ele (403 `PROIBIDO`, antes de gravar; a tela não
  mostra o campo). O diagnóstico fica no registro: o do acadêmico notifica a vigilância na validação, em nome do
  preceptor. O código vai sem ponto e conferido (400 `VALIDACAO` no campo).
- Quem não lê o prontuário (a recepção) recebe na lista dos documentos só os tipos que imprime (o comprovante), sem o
  nome dos exames e dos remédios.
- A recepção imprime o comprovante de comparecimento na linha de Gerar atendimentos e na aba Comprovantes da Recepção
  (os atendimentos de hoje), sem abrir o atendimento; a gestão, sem `fila.emitir`, não imprime, como diz a decisão (h).
- O motivo do encaminhamento vem do último SOAP ou evolução (assinado, ou o rascunho de quem encaminha), não do último
  registro: o atestado ou o sumário de alta não entram.
- O atendimento registrado com data passada leva "Registrado depois (em <quando>, por <quem>)" no rodapé dos PDFs, sem
  o motivo.
- A guia de referência sai com o texto compacto (opção `compacto` do `renderDocument`, que só ela usa): os dados da
  pessoa em duas linhas, o CID com o motivo, os exames e as pendências do protocolo num título só; cabe numa folha com
  a assinatura e o rodapé nos casos comuns. A guia longa (o motivo comprido, os critérios e os exames) não separa a
  assinatura do fim (opção `assinaturaComORodape`, que também só ela liga; PENDENCIAS-153): antes da última seção, a
  conta mede a assinatura, o espaço, a faixa de sem assinatura digital e o rodapé, e, se não cabem no que sobra da
  folha, os quatro passam juntos para a seguinte. O desenho do fim não mudou: com a opção desligada (os outros
  documentos), o conteúdo de cada folha sai igual ao de antes, byte a byte (`encaminhamentos-guia.test.ts`).
- O foco depois das ações vai para onde a pessoa continua: no Gerar atendimentos, o título do resultado (lote) ou o
  primeiro botão que a linha ainda tem (ações da linha), aplicado depois de a lista nova aparecer; na Validação, sem
  próximo, o item que estava aberto ou o título "Aguardando".
- As visões `bi.rel_*` e o catálogo dos relatórios ficam com a entrega 4 (fora desta entrega): a seção 11 diz a regra
  (o executado é o realizado; o "Não Compareceram" do AG09 é o agendado sem atendimento realizado, como o legado) e o
  risco até lá. A contrarreferência do especialista interno fica no backlog (pergunta em
  [`PENDENCIAS.md`](PENDENCIAS.md)). O motivo da troca de preceptor, antes só conferido, fica gravado desde a entrega 7
  (seção 3.13).

Da reverificação e da segunda correção (12/12/2026; os cenários ficam nos testes regulares de cada área):

- O CID sugerido acompanha o motivo: ao encaminhar (e na guia), o primeiro CID-10 do mesmo registro que dá o motivo
  (`cidParaEncaminhar`, ao lado de `resumoParaEncaminhar`), ou, sem ele, o CID principal da internação; ao encerrar e no
  atestado, o CID principal já gravado ou o desse registro. Antes era o primeiro CID-10 de qualquer registro: o SOAP
  substituído (a pneumonia saía na guia como resfriado) ou o rascunho do acadêmico ainda não validado.
- A internação não se encerra pelo Fechar o dia: quem só fecha o dia (a recepção e a gestão), a enfermagem e o
  acadêmico não encerram nem marcam a evasão do atendimento que virou internação (`encerraInternacao`; 422
  `INTERNACAO_ATIVA`, sem gravar), e ela fica fora da lista dos abertos (`semInternacao`), da prévia e do resumo do dia.
  Antes, a gestão marcava a evasão do paciente no leito: o leito ficava ocupado, a internação ativa e a evolução da
  médica era recusada. O médico e a equipe multiprofissional continuam encerrando pelo atendimento, como antes desta
  entrega (o óbito aciona a vigilância por aí; a alta do leito, não): pergunta 13.
- Na Validação, validado ou devolvido o último da fila, o foco vai para o título "Aguardando" depois de a lista nova
  aparecer (`focoDaFila`); antes ia para o item que acabava de sair e caía no começo da página.

Da segunda reverificação e da terceira correção (12/12/2026; os cenários ficam em `apps/api/test/beds.test.ts`):

- A alta do leito não reescreve o atendimento que o médico encerrou ou de que marcou a evasão pelo atendimento
  (pergunta 13): a situação, o desfecho, a hora, quem encerrou e o realizado ficam, e a alta só encerra a internação e
  as prescrições, libera o leito e manda o sumário. Antes, a evasão virava alta realizada, com a hora da alta e o médico
  como quem a deu.
- Quem encerrou (`ended_by`) também na alta do leito (o atendimento ainda aberto, em nome de quem deu a alta) e na
  internação em outra unidade (o atendimento de origem, em nome de quem internou); antes, os dois ficavam sem autor.
- A internação e a alta travam o atendimento e releem, como o encerramento: o encerramento gravado no meio fica (a
  internação recusa a origem encerrada, sem ocupar o leito), e a segunda alta ao mesmo tempo recusa.

Da verificação da alta e da quarta correção (13/12/2026; os cenários ficam em `apps/api/test/beds.test.ts` e
`apps/api/test/reception-triage.test.ts`):

- A alta e a transferência de leito travam o atendimento da internação e a internação, e releem o leito: a transferência
  depois da alta recebe 422 `INTERNACAO_ENCERRADA` sem ocupar o leito de destino, e a alta depois da transferência
  libera o leito novo. Antes, as duas respondiam 200, e o leito de destino ficava `OCUPADO` sem ninguém, sem saída pela
  tela (o leito ocupado só sai pela alta ou pela transferência).
- A internação trava a pessoa antes da origem, com ou sem atendimento de origem, e relê a internação ativa: a segunda da
  mesma pessoa ao mesmo tempo recebe 409 `CONFLITO`. Antes, as duas sem origem abriam duas internações ativas, em dois
  leitos.
- A classificação de risco trava o atendimento e relê: a que chega depois da internação, do encerramento ou da evasão
  recebe 422 `ATENDIMENTO_ENCERRADO`, e só o `ABERTO` passa a `TRIADO`. Antes, ela devolvia a `TRIADO` a origem que a
  internação em outra unidade tinha encerrado.
- A transação que vence esperando uma trava (P2028) responde 409 `OPERACAO_SIMULTANEA`, como o impasse; a internação, a
  transferência, a alta e a classificação têm o prazo de 60 s da recepção (`OPCOES_TX`). Antes, a espera de mais de 5 s
  respondia 500.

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
5. **O AG09 imprime "Atendido" para o realizado?** E o AG07 repete o zero de "Não Executados"? _Decidido na entrega 4
   (13/12/2026): a Situação do AG09 é "Atendido", "Não Atendido" ou em branco, como o legado; o AG07 mostra as faltas
   lançadas, sem repetir o zero._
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
11. **A enfermagem encerra com transferência, internação ou óbito?** Padrão: não; ela encerra com alta, encaminhamento
    ou evasão, e o médico (ou a equipe multiprofissional) encerra os outros desfechos.
12. **O rascunho esquecido de quem não volta** (o profissional que saiu da instituição) impede cancelar e encerrar o
    atendimento? Padrão: sim; o atendimento fica nos pendentes do fechamento e em "Abertos de dias anteriores" até
    quem escreveu assinar ou descartar. A resposta pode dar à gestão o descarte com motivo, auditado.
13. **O médico encerra a internação pelo atendimento** (Encerrar ou Evasão, sem a alta do leito)? Padrão: sim, como
    antes desta entrega: o óbito por esse caminho aciona a vigilância (a alta do leito não aciona) e a alta do leito não
    tem evasão; o leito e a internação continuam até a alta em Leitos, que ainda os libera. Essa alta não mexe no
    atendimento que o médico encerrou ou de que marcou a evasão (a situação, o desfecho, a hora, quem encerrou e o
    realizado ficam): só encerra a internação e as prescrições, libera o leito e manda o sumário, com o desfecho
    escolhido nela. A resposta "não" pede antes a vigilância no óbito da alta do leito e a evasão na alta (backlog).
