# Virada para o uso real na UNIRG

Plano da troca do módulo "Gestão da Saúde" do Assessor Público pelo OmniSaúde no Ambulatório de Saúde Comunitária da
Fundação UNIRG. Este documento diz o que a instituição precisa decidir e entregar, mostra a linha do tempo até o
primeiro dia de uso real (o Dia D) e detalha o próprio Dia D. Também traz os critérios para ir ou não ir, a
contingência, a volta ao legado e o acompanhamento das primeiras semanas.

Os dias contam em dias de funcionamento do ambulatório: D-1 é o último dia de funcionamento antes do Dia D, e D+1 é o
primeiro depois. O treinamento segue o mesmo calendário ([TREINAMENTO.md](TREINAMENTO.md)). O passo a passo das telas
fica nas guias listadas no [README.md](README.md). A importação segue o [MIGRACAO.md](../MIGRACAO.md) e é ensaiada
antes pelo [ENSAIO-IMPORTACAO.md](ENSAIO-IMPORTACAO.md). A rodada de homologação segue o
[caderno de homologação](homologacao/README.md). As minutas da LGPD vão ao encarregado de dados à parte (não ficam
neste repositório público).

> **Nenhum dado real entra no OmniSaúde antes de o encarregado de dados ser nomeado e dar o aval.** Isso vale para os
> dados dos pacientes e também para os da equipe (o nome e o CPF de cada conta).

Este plano fala só de papéis: gestão, administração da instituição, encarregado de dados, procuradoria, TI, operação da
plataforma, recepção, profissionais, acadêmicos, preceptores, coordenação dos estágios, coordenação clínica, quem
conhece o legado, equipe do OmniSaúde, o condutor do treinamento e os multiplicadores (TREINAMENTO.md, seção 5). Os
nomes e os contatos de quem ocupa cada papel ficam numa escala da instituição, fora deste repositório.

Os horários sugeridos dependem de uma decisão da instituição. O que está marcado "(a confirmar)" depende dela ou de
uma informação que ainda falta: do legado, da operação da plataforma ou da equipe do OmniSaúde.

## 1. Decisões e insumos da instituição

Itens de [PENDENCIAS.md](../PENDENCIAS.md) que valem para a UNIRG nesta fase (Fase 1 e itens gerais). Os prazos estão
na mesma escala da linha do tempo (seção 2).

| # | Decisão ou insumo | Quem decide ou entrega | Até | Sem isso, o que fica travado | Onde está |
|---|---|---|---|---|---|
| 1 | Nomear o encarregado de dados e revisar com ele o tratamento dos dados | gestão e procuradoria | D-30 | Nenhum dado real entra: nem as contas da equipe, nem a importação, nem o uso | PENDENCIAS.md, Transversal (LGPD): "Nomear o encarregado de dados"; a pauta do encarregado está nas minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público) |
| 2 | Data do Dia D, horário do ambulatório, hora do congelamento do legado e limite para a volta | gestão | D-30 | Nenhum prazo deste plano anda | Seções 3.1 e 5.2 |
| 3 | Custo mensal e tamanho da instância do servidor | gestão (orçamento) | D-30 | A operação da plataforma não sabe que instância usar. Acima de cerca de 200 mil linhas numa importação, convém a instância maior | PENDENCIAS.md, Publicação: "Aprovar o custo mensal"; MIGRACAO.md, "Limites e pendências" |
| 4 | Dados oficiais da UNIRG (nome, sigla, tipo da instituição, CNPJ, código IBGE, UF, fuso, a unidade inicial com nome, tipo e CNES, e o primeiro gestor com nome e CPF) e a criação da instituição em produção | gestão entrega os dados, depois do aval do encarregado para os dados da equipe; operação da plataforma cria a instituição | D-20 | Sem a instituição, não há contas, cadastros nem importação. Depois da criação, a plataforma só muda a situação e as chaves: a sigla, o nome, o CNPJ e o fuso ficam como foram criados. O tipo da unidade decide se o atendimento mostra os procedimentos (fora de "UBS", mostra; item 18) | PENDENCIAS.md, Publicação: "Enviar os dados oficiais da instituição real"; PUBLICACAO.md, seção "Nova instituição e recuperação do acesso do gestor" |
| 5 | Chaves desligadas: a regulação própria e a IA dos relatórios | operação da plataforma, na criação; ligar a IA um dia depende da gestão, do encarregado e da procuradoria | D-20 | Com a regulação ligada, a UNIRG vê o item "Regulação" e o painel de solicitação no atendimento. A IA já nasce desligada | PENDENCIAS.md, entrega 3: "Desligar na publicação a regulação própria"; entrega 6: "Decidir se liga a IA dos relatórios" |
| 6 | Exportação do legado: o leiaute (colunas, formato das datas, separador, codificação), o que ela traz (CNES das unidades, CPF dos profissionais, situações, cotas do dia do AG04) e quanto tempo leva | gestão, com quem conhece o legado e a TI | D-20 (leiaute); D-1 (exportação final) | Sem o leiaute, não há mapeamento nem ensaio. Sem o CNES da unidade na exportação, as agendas são recusadas (UNIDADE_NAO_ENCONTRADA): o código da unidade no legado só passa a valer depois que ela casou pelo CNES numa importação. Sem o CPF do profissional, também (PROFISSIONAL_NAO_ENCONTRADO) | PENDENCIAS.md, entrega 2: "Na importação: dizer se o legado exporta as cotas do dia"; MIGRACAO.md, "Limites e pendências" |
| 7 | Teste de restauração do backup de um banco de instituição | TI | D-16 | Sem o teste, não há garantia de recuperar os registros num incidente | PENDENCIAS.md, Publicação: o item do backup e do teste de restauração |
| 8 | Unidades com o CNES certo; especialidade e CBO de cada agenda | gestão, com o responsável pelo CNES; a equipe do OmniSaúde completa a tabela de CBO, que muda no código e precisa de uma publicação antes do Dia D | D-15 | A unidade com o CNES pendente (0000000) não casa na importação (UNIDADE_NAO_ENCONTRADA). Com um CBO fora das 27 sugestões, os relatórios mostram o código no lugar do nome | PENDENCIAS.md, entrega 2: "Completar a tabela de ocupações"; entrega 4: "Mostrar o nome da especialidade" |
| 9 | Agendas: feriados de Tocantins, de Gurupi e pontos facultativos; papéis da agenda (a gestão marca? a enfermagem vê?); encaixe; prazo de 7 dias para desfazer a falta; urgência de quem tem agendamento; prontuário por unidade ou por pessoa | gestão, com a recepção | D-15 (os feriados, antes da primeira marcação) | Sem os feriados, a agenda só fecha nos nacionais. Sem as outras decisões, vale o que está no sistema hoje | PENDENCIAS.md, entrega 2 (feriados, papéis da agenda, encaixe, urgência, prontuário) |
| 10 | Contas e papéis: unidades, profissionais e lotações (unidade, papel e CBO), os acadêmicos com o CBO do curso e quem já saiu mas tem agenda no legado (cadastrado e desativado) | gestão e RH; a administração da instituição cadastra | D-8 | Sem lotação, ninguém entra. Sem o profissional, achado pelo CPF, a agenda dele é recusada (PROFISSIONAL_NAO_ENCONTRADO) | PENDENCIAS.md: "Cadastrar a rede real"; MIGRACAO.md, "De-para" |
| 11 | Destinos dos encaminhamentos: os internos (com o CBO e o tipo de vaga) e os externos que a UNIRG usa | gestão | D-8 | O encaminhamento do legado para um destino fora do catálogo não entra; o profissional não acha o destino no "Encaminhar" | MIGRACAO.md, de-para dos atendimentos e encaminhamentos |
| 12 | Papéis com verificação em duas etapas | gestão, com a TI | D-8 (decidir); marcar só depois do primeiro acesso, em D-3 | Enquanto nada for marcado, ninguém é obrigado. Quem for precisa de um aplicativo autenticador no celular | PENDENCIAS.md: "Decidir quais papéis exigem 2FA" |
| 13 | Preceptores e o preceptor padrão de cada acadêmico | gestão, com a coordenação dos estágios | D-4 | O atendimento do acadêmico fica "Aguardando o preceptor" e não conta como realizado | PENDENCIAS.md, entrega 3: "Dizer quem é preceptor no Ambulatório" |
| 14 | Tabela CID-10 oficial (arquivo CID10CSV.ZIP do DATASUS) | gestão ou TI | D-4 | A busca do CID pelo nome não acha nada | PENDENCIAS.md, entrega 3: "Carregar a CID-10 oficial" |
| 15 | Prazos de guarda: do que fica depois da importação, do histórico dos relatórios, dos arquivos exportados do legado e das folhas de contingência; e se os exemplos da importação escondem também o nome e os dados de saúde | encarregado de dados, com a equipe do OmniSaúde | D-4 (antes da importação) | Sem a decisão, nada é apagado: a prévia nominal e as listas da importação ficam guardadas sem prazo | PENDENCIAS.md, entrega 7: "Decidir o prazo de guarda do que fica depois da importação"; motor de relatórios (entrega 4): "Decidir o prazo de guarda do histórico dos relatórios"; a pauta do encarregado, nas minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público) |
| 16 | Logotipo da UNIRG (PNG ou JPEG, até 300 KB e até 600 pixels no lado maior) | gestão, em "Administração" > "Instituição" | D-4 (desejável) | O PDF dos relatórios sai só com o nome da instituição | PENDENCIAS.md, entrega 7: "Enviar o logotipo da UNIRG" |
| 17 | Revisão das linhas de cuidado e dos exames sugeridos | coordenação clínica | D-4 (desejável) | Os protocolos são semente de desenvolvimento: sugerem exames sem revisão clínica | PENDENCIAS.md: "Pedir à coordenação clínica que revise as linhas de cuidado" |
| 18 | Tabela SIGTAP da competência, renovada todo mês, se a unidade não for do tipo "UBS" | gestão decide quem faz; TI ou operação da plataforma (a carga pela tela é do papel Faturamento, fora do menu da UNIRG; a renovação automática pede a configuração SIGTAP_ZIP_URL) | D-4 (a confirmar) | O atendimento mostra o aviso "A tabela SIGTAP não foi carregada nesta instituição" e os procedimentos não podem ser escolhidos. A assinatura do registro não trava | PENDENCIAS.md, entrega 3: "Carregar a tabela SIGTAP da competência antes do primeiro atendimento com procedimento" |
| 19 | Regras do atendimento: o atendimento esquecido aberto e o prazo de 7 dias (registro com data passada, desfazer a chegada, fechar um dia que passou); o rascunho esquecido de quem sai; se o acadêmico vê o histórico; o atestado do dentista e do psicólogo; os exames e os desfechos da enfermagem | gestão, com as coordenações e a direção técnica | D-15 | Sem as decisões, vale o que está no sistema hoje. O rascunho de outra pessoa impede encerrar e cancelar o atendimento: só quem escreveu assina ou descarta | PENDENCIAS.md, entrega 3: os itens "Decidir ..." do atendimento |

Depois do Dia D, a gestão ainda confere os relatórios AG com quem os usa, o AG08 em especial, e diz o que falta nos
relatórios (PENDENCIAS.md, entregas 4 e 5). A IA dos relatórios continua desligada até uma decisão própria da gestão,
do encarregado e da procuradoria.

## 2. Linha do tempo

Cada item tem o responsável e como conferir que foi feito. Marque o quadrado quando estiver feito.

### D-30 (de D-30 a D-16): decidir e pedir

- [ ] Escolher a data do Dia D, a hora do congelamento do legado e o limite para a volta (seções 3.1 e 5.2).
  *Quem:* gestão. *Conferir:* as datas estão na ata e foram avisadas à TI e à operação da plataforma.
- [ ] Nomear o encarregado de dados e marcar a revisão do tratamento com a pauta do encarregado (item seguinte).
  *Quem:* gestão e procuradoria. *Conferir:* o ato de nomeação existe e a reunião tem data.
- [ ] Revisar as minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público), na
  ordem de revisão que elas trazem: a pauta, o relatório de impacto, o registro das operações, o termo de
  confidencialidade, o aviso de privacidade e o plano de resposta a incidentes. A procuradoria confere também a
  situação dos operadores. *Quem:* encarregado de dados, procuradoria, gestão e TI. *Conferir:* o termo aprovado e
  assinado pelo primeiro gestor antes da criação da UNIRG, que já cria a conta dele (seção 1, item 4); as outras
  minutas aprovadas antes do aval para a importação (D-7).
- [ ] Obter o aval do encarregado para os dados da equipe, antes de enviar os dados oficiais: o nome e o CPF do
  primeiro gestor vão na criação da instituição. *Quem:* encarregado de dados. *Conferir:* aval por escrito.
- [ ] Aprovar o custo mensal e o tamanho da instância. *Quem:* gestão. *Conferir:* a aprovação está registrada e a
  operação da plataforma confirmou.
- [ ] Testar a restauração do backup de um banco de instituição. *Quem:* TI. *Conferir:* o relatório do teste.
- [ ] Enviar os dados oficiais da UNIRG à operação da plataforma. *Quem:* gestão. *Conferir:* a operação da
  plataforma confirma o recebimento e a sigla.
- [ ] Criar a UNIRG em produção, depois do aval do encarregado para os dados da equipe, pela seção "Nova instituição
  e recuperação do acesso do gestor" do [PUBLICACAO.md](../PUBLICACAO.md): módulos da Fase 1, fuso de Tocantins e
  regulação própria desligada (a instituição nova nasce com ela ligada; seção 1, item 5). Entregar em mãos a senha
  provisória do primeiro gestor. *Quem:* operação da plataforma. *Conferir:* o primeiro gestor entra, troca a senha e
  vê 13 itens no menu, sem "Regulação"; em "Relatórios", aba "Relatórios Personalizados", o "Novo relatório" abre sem
  o painel "Montar com a IA".
- [ ] Criar e preparar a instituição de treino (TREINAMENTO.md, seção 2). *Quem:* operação da plataforma e condutor
  do treinamento. *Conferir:* o condutor entra na instituição de treino e as contas estão criadas.
- [ ] Planejar a rodada de homologação: responder os "(a confirmar)" dos casos, escolher onde ela roda (a instituição
  de treino ou uma só para a homologação, que a operação da plataforma cria) e marcar os dias com o condutor do
  treinamento ([homologacao/README.md](homologacao/README.md), "Onde executar" e "Quando executar"). *Quem:* gestão,
  com o condutor do treinamento. *Conferir:* os dias da rodada estão marcados e cada "(a confirmar)" dos casos tem
  resposta escrita.
- [ ] Pedir o leiaute da exportação do legado, sem dados de pacientes, e responder às perguntas da importação
  (seção 1, item 6). *Quem:* gestão, com quem conhece o legado. *Conferir:* o leiaute chegou e as perguntas têm
  resposta escrita.
- [ ] Turmas de administração (D-21) e de gestão (D-20) e o treino dos multiplicadores (D-18). *Quem:* condutor do
  treinamento. *Conferir:* lista de presença e listas de conferência preenchidas.
- [ ] Num dia sem turma, de D-19 a D-15, rodar na instituição de treino os casos de acesso e de pessoa do caderno de
  homologação (HOM-PES-01 a 37, cerca de 3 horas) e anotar cada resultado no registro de resultados. *Quem:* gestão
  e condutor do treinamento, com uma pessoa de cada papel, cada uma com a própria conta de treino. *Conferir:* cada
  caso com resultado no registro.

### D-15 (de D-15 a D-8): configurar a UNIRG e treinar a equipe

- [ ] Cadastrar as unidades com o CNES certo, em "Administração" > "Importar do CNES" ou "Unidades". *Quem:*
  administração da instituição, com o responsável pelo CNES. *Conferir:* nenhuma unidade da UNIRG com o CNES pendente
  (0000000).
- [ ] Colher o termo de confidencialidade assinado de cada pessoa antes de cadastrar a conta dela. O termo é uma das
  minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público). Quem já saiu e só
  entra desativado não recebe conta para usar. *Quem:* gestão. *Conferir:* um termo assinado para cada conta ativa
  criada.
- [ ] Cadastrar os profissionais com CPF e lotação (unidade, papel e CBO), os acadêmicos com o CBO do curso e quem já
  saiu mas tem agenda no legado (cadastrar e usar "Desativar"). *Quem:* administração da instituição, com a lista da
  gestão e do RH. *Conferir:* a contagem de contas por papel bate com a lista; nenhuma conta sem lotação.
- [ ] Completar a tabela de CBO com as especialidades que faltarem. A tabela fica no código: o que entrar só aparece
  depois de uma publicação, que precisa acontecer antes do Dia D. *Quem:* equipe do OmniSaúde, com a lista da gestão.
  *Conferir:* cada CBO das agendas está nas sugestões ou anotado como pendência.
- [ ] Cadastrar os feriados de Tocantins, de Gurupi e os pontos facultativos dos próximos 12 meses e tomar as decisões
  da agenda (seção 1, item 9). *Quem:* gestão. *Conferir:* "Manutenção da agenda" > "Feriados" mostra os feriados; as
  decisões estão na ata.
- [ ] Ajustar o catálogo de destinos: os internos, com o CBO e o tipo de vaga; os externos que a UNIRG usa; desativar
  os outros. *Quem:* gestão. *Conferir:* "Encaminhamentos" > "Destinos" mostra só os destinos combinados.
- [ ] Decidir os papéis com verificação em duas etapas. Não marque ainda: quem tem uma lotação só num papel marcado
  e ainda não ativou o aplicativo não consegue entrar ([PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md), seção 2). A
  marcação fica para depois do primeiro acesso (D-3). *Quem:* gestão, com a TI. *Conferir:* a decisão está na ata.
- [ ] Ensaiar a importação com arquivos fictícios no leiaute do legado, medindo o tempo de cada etapa
  ([ENSAIO-IMPORTACAO.md](ENSAIO-IMPORTACAO.md)). Nunca use dado fictício na UNIRG. A instituição de treino está com
  as turmas até o ensaio geral, e as 25 mil pessoas fictícias ficariam nas buscas: ensaie numa instituição só para o
  ensaio (ENSAIO-IMPORTACAO.md, seção 12.2; a confirmar com a operação da plataforma). Decidir aqui se a carga será
  antecipada (seção 3.4). *Quem:* gestão (quem vai importar), com a TI e a equipe do OmniSaúde. *Conferir:* o
  relatório do ensaio tem o tempo de cada etapa e o resultado de cada conferência.
- [ ] No ensaio da importação, rodar o HOM-PES-38 do caderno de homologação (a conferência das pessoas importadas),
  na instituição do ensaio. *Quem:* gestão, com a TI e a equipe do OmniSaúde. *Conferir:* o resultado do caso no
  registro de resultados.
- [ ] Turmas de recepção (D-14 e D-13), de profissionais (D-12), de acadêmicos e preceptores (D-11) e a repescagem
  (D-9). *Quem:* condutor do treinamento e multiplicadores. *Conferir:* todas as pessoas da escala do Dia D treinadas.
- [ ] Depois das turmas de recepção (D-13), rodar os cadernos de agenda, de atendimento e de relatórios (HOM-REL-01 a
  24), cada caderno em dias só dele: na instituição de treino, só nos dias sem turma; na só para a homologação, sem
  disputar os dias com as turmas ([homologacao/README.md](homologacao/README.md), "Quando executar"). *Quem:* gestão,
  com o condutor do treinamento e a equipe de cada papel. *Conferir:* cada caso rodado com resultado no registro; as
  falhas enviadas à equipe do OmniSaúde.

### D-7 (de D-7 a D-4): ensaiar e fechar as pendências

- [ ] Ensaio geral (TREINAMENTO.md, seção 6). *Quem:* condutor do treinamento, com toda a equipe. *Conferir:* os
  critérios da seção 6.4 do TREINAMENTO.md.
- [ ] Terminar a parte A da rodada de homologação nos dias sem turma (no exemplo do caderno, de D-6 a D-2, com D-3
  combinado com o condutor) e repetir até a véspera, depois da correção, os casos que falharam
  ([homologacao/README.md](homologacao/README.md), "Quando executar" e "Quando um caso falha"). *Quem:* gestão, com o
  condutor do treinamento e a equipe de cada papel. *Conferir:* na véspera, nenhum caso da parte A sem resultado no
  registro e cada falha repetida com "passou" ou aceita por escrito pela gestão, como diz o caderno (seção 4,
  critério 15).
- [ ] Habilitar os preceptores e escolher o preceptor padrão de cada acadêmico. *Quem:* administração da instituição,
  com a lista da gestão e da coordenação dos estágios. *Conferir:* em "Administração" > "Preceptoria", filtro
  "Acadêmicos", todos têm "Preceptor padrão".
- [ ] Carregar a CID-10. *Quem:* gestão ou TI. *Conferir:* a aba "CID-10" mostra "Tabela carregada".
- [ ] Carregar a tabela SIGTAP da competência, se a unidade não for do tipo "UBS", ou anotar na ata que a UNIRG fica
  sem os procedimentos por enquanto (seção 1, item 18). *Quem:* TI ou operação da plataforma. *Conferir:* se a
  plataforma ligou o módulo "Faturamento SUS", a aba "SIGTAP" (papel "Faturamento e Auditoria SUS") mostra no
  "Histórico de cargas" a competência com a situação "CONCLUIDA". Com a carga automática e o módulo desligado, essa
  tela não fica no menu da UNIRG: como conferir, a confirmar com a operação da plataforma. Ou a decisão está na ata.
- [ ] Afixar na recepção o aviso de privacidade aprovado, com o canal do titular preenchido, e deixar cópias do texto
  completo. O aviso é uma das minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório
  público). *Quem:* gestão e recepção. *Conferir:* o cartaz na recepção e as cópias no balcão.
- [ ] Aprovar o plano de resposta a incidentes, uma das minutas da LGPD, que vão ao encarregado de dados à parte (não
  ficam neste repositório público), e preencher a lista de quem é acionado. A lista, com nomes e contatos, também fica
  fora deste repositório. *Quem:* encarregado de dados, TI e gestão. *Conferir:* plano aprovado e lista guardada.
- [ ] Obter o aval do encarregado para a importação dos dados dos pacientes, com os prazos de guarda decididos ou com
  a regra provisória anotada, e com a lista "Antes dos primeiros dados reais" cumprida. A lista está no índice das
  minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público). *Quem:* encarregado
  de dados. *Conferir:* aval por escrito.
- [ ] Enviar o logotipo (desejável). *Quem:* gestão. *Conferir:* um AG02 em PDF sai com o logotipo.
- [ ] Revisar as linhas de cuidado e os exames sugeridos (desejável). *Quem:* coordenação clínica. *Conferir:* a
  revisão está registrada.
- [ ] Testar cada posto: computador, navegador, impressora e rede. Abrir a tela de entrada da UNIRG e imprimir uma
  página de teste. *Quem:* TI. *Conferir:* lista de postos toda marcada.
- [ ] Montar a escala de D a D+5 (multiplicadores por turno, TI no local, operação da plataforma de sobreaviso) e
  definir o canal de dúvidas e o registro de dúvidas (seção 6.2). *Quem:* gestão. *Conferir:* escala entregue à
  equipe.
- [ ] Preparar a folha de contingência e a folha de pendências da virada e deixar cópias em cada posto (seções 3.2 e
  5.1). *Quem:* gestão. *Conferir:* um pacote de folhas em cada posto.
- [ ] Avisar a equipe da data e do que muda. Combinar o que a recepção diz a quem ligar durante o congelamento.
  *Quem:* gestão. *Conferir:* aviso enviado.

### D-3 (D-3 e D-2): primeiro acesso e carga antecipada

- [ ] Entregar em mãos as senhas provisórias da UNIRG. A senha que aparece na criação da conta (D-15 a D-8) é mostrada
  uma vez só e não deve ficar guardada: na hora da entrega, a administração gera uma nova com o botão "Senha", na
  linha da conta, em "Administração" > "Profissionais". Cada pessoa da escala entra, troca a senha e, se o papel dela
  vai exigir a verificação em duas etapas, ativa o aplicativo em "Minha conta" (PRIMEIROS-PASSOS.md, seção 4). Se
  quiser, confere se o menu é o do papel dela, como nos HOM-PES-11 a 15 do caderno de homologação. Depois sai, sem
  registrar nada. *Quem:* administração da instituição e cada pessoa da equipe. *Conferir:* em
  "Administração" > "Profissionais", ninguém da escala com o selo "Senha provisória" ou "Nunca acessou".
- [ ] Marcar os papéis com verificação em duas etapas decididos em D-15, só depois que cada pessoa desses papéis
  ativou o aplicativo. *Quem:* administração da instituição. *Conferir:* a aba "Segurança" mostra os papéis marcados;
  em "Profissionais", cada conta desses papéis tem o selo "2FA".
- [ ] Se a carga antecipada foi decidida: exportar o legado, ainda em uso, e importar tudo na ordem (seção 3.4).
  *Quem:* gestão, com quem conhece o legado e a TI. *Conferir:* cada importação com o selo "Aplicada", a conferência
  com "Confere: a diferença está toda explicada" e as recusas lidas (seção 3.5).
- [ ] Segundo ensaio curto ou repescagem, se preciso (TREINAMENTO.md, seção 7). Se a rodada de homologação usar D-3
  na instituição de treino, como no exemplo do caderno, eles não fecham o dia da unidade de treino nem marcam nada
  para D-2 ([homologacao/README.md](homologacao/README.md), "Quando executar"). *Quem:* condutor do treinamento.
  *Conferir:* lista de presença.
- [ ] Marcar na lista da seção 4 tudo o que já dá para marcar. *Quem:* gestão. *Conferir:* só faltam os itens da
  importação final e da véspera.

### D-1 (véspera: o último dia de funcionamento antes do Dia D)

- [ ] Imprimir no legado a agenda do Dia D e a do dia seguinte, por agenda. É a cópia em papel para a contingência e a
  base da conferência. *Quem:* recepção. *Conferir:* cópias na recepção e com a gestão.
- [ ] Tirar no legado os relatórios da conferência: o AG07, o AG04 e o AG09 de cada mês do período importado e o total
  de pessoas cadastradas (a confirmar qual relatório do legado dá esse total). *Quem:* gestão, com quem conhece o
  legado. *Conferir:* relatórios guardados no local combinado com o encarregado.
- [ ] 17h00 (a confirmar): a recepção para de marcar no legado. *Quem:* recepção. *Conferir:* a folha de pendências da
  virada está aberta na recepção.
- [ ] 18h00: congelar o legado para escrita. *Quem:* TI. *Conferir:* um usuário de teste tenta marcar e não consegue.
- [ ] 18h15: exportar os arquivos. *Quem:* TI, com quem conhece o legado. *Conferir:* o número de linhas de cada
  arquivo está anotado.
- [ ] 19h00: importar na ordem (seção 3.4). *Quem:* gestão (quem tem a permissão da migração), com a TI. *Conferir:*
  cada importação aparece com o selo "Aplicada" no histórico da "Migração do legado".
- [ ] Ao terminar: conferir os totais e anotar as diferenças (seção 3.5). *Quem:* gestão. *Conferir:* a nota da
  conferência está pronta para a decisão.
- [ ] Depois da importação, rodar na UNIRG os casos essenciais da parte B do caderno de homologação (HOM-REL-25, 27 e
  29), que só leem os dados importados e comparam com o legado. Com a carga antecipada, os meses fechados podem ir em
  D-3 e D-2 ([homologacao/README.md](homologacao/README.md), "Quando executar"). *Quem:* gestão, com a recepção e
  quem conhece o legado. *Conferir:* o resultado de cada um no registro, antes das 6h15 do Dia D.

### D (o primeiro dia de uso real)

- [ ] 5h30: conferência final (seção 3.5). *Quem:* gestão, com a TI. *Conferir:* nenhuma importação em andamento ou
  parada; a nota da conferência está fechada.
- [ ] 6h15: decidir se vai ou não vai (seção 4). Antes, a gestão confere o registro de resultados do caderno de
  homologação e completa e assina o termo de aceite (critério 15). *Quem:* gestão, ouvindo a TI, o condutor do
  treinamento e a operação da plataforma. *Conferir:* a decisão e a hora estão na ata.
- [ ] 6h30: liberar o acesso (seção 3.6). *Quem:* gestão. *Conferir:* aviso enviado no canal de dúvidas; cada posto
  entra na UNIRG.
- [ ] 7h00 (a confirmar com o horário do ambulatório): abertura, com a primeira hora acompanhada (seção 3.7). A
  recepção digita a folha de pendências da virada. *Quem:* recepção, profissionais e multiplicadores. *Conferir:* a
  folha de pendências toda digitada até as 9h00.
- [ ] 8h00 e 12h00: pontos de controle de 10 minutos (o que travou, avisos de erro, dúvidas). *Quem:* gestão,
  multiplicadores e TI. *Conferir:* registro de dúvidas atualizado.
- [ ] Depois do último atendimento (cerca de 16h30, a confirmar): com todo o papel digitado, lançar as faltas e fechar
  o dia em "Gerar atendimentos" > "Fechar o dia". *Quem:* recepção ou gestão. *Conferir:* a aba mostra "Fechar o dia
  (fechado)" e o resumo do dia.
- [ ] Imprimir a agenda do dia seguinte: em "Relatórios", o AG02 com "Dt. Agendamento" em "Amanhã", em PDF. *Quem:*
  recepção. *Conferir:* cópia impressa na recepção.
- [ ] 17h15: reunião de 15 minutos (seção 6.1). *Quem:* gestão, multiplicadores e condutor do treinamento.
  *Conferir:* os números do dia estão anotados.

### D+1 a D+30: acompanhar

- [ ] Todo dia: fechar o dia e imprimir a agenda do dia seguinte (AG02 em "Amanhã"). *Quem:* recepção. *Conferir:* a
  aba "Fechar o dia (fechado)" e a cópia impressa.
- [ ] Todo dia: conferir e validar os registros dos acadêmicos na aba "Validação". *Quem:* preceptores. *Conferir:*
  nenhum atendimento "Aguardando o preceptor" há mais de um dia de funcionamento.
- [ ] D+1 a D+5: multiplicadores em todos os turnos e reunião diária. *Quem:* gestão. *Conferir:* escala cumprida e
  números anotados.
- [ ] D+1: resolver a lista "Com conflito" e os avisos da importação dos agendamentos da semana. *Quem:* gestão.
  *Conferir:* nenhum agendamento com conflito sem decisão na semana.
- [ ] Fim de D+2: confirmar que não há volta ao legado (seção 5.2). *Quem:* gestão. *Conferir:* decisão na ata.
- [ ] D+3: apagar ou guardar os arquivos exportados e os relatórios do legado, como o encarregado decidiu. *Quem:* TI,
  com o encarregado de dados. *Conferir:* registro do que foi feito.
- [ ] D+5: decidir se os multiplicadores passam a ficar em um turno só. *Quem:* gestão. *Conferir:* escala nova.
- [ ] D+7: turma de reforço (TREINAMENTO.md, seção 7). *Quem:* condutor do treinamento. *Conferir:* lista de presença.
- [ ] D+7 e D+15: conferir os relatórios AG07, AG08 e AG09 com quem os usa e comparar com os meses do legado. Nas
  mesmas datas, rodar os casos importantes da parte B do caderno de homologação (HOM-REL-26, 28 e 30 a 33, entre
  eles o AG08 e o AG09) e o HOM-REL-29 (o AG07) de novo, anotado em "Retestes". *Quem:* gestão, com a recepção e a
  coordenação das agendas. *Conferir:* as diferenças estão anotadas e foram enviadas à equipe do OmniSaúde; cada
  caso com resultado no registro.
- [ ] D+15: decidir por quanto tempo o legado fica aberto só para consulta. *Quem:* gestão, com a TI e o encarregado
  de dados. *Conferir:* decisão na ata.
- [ ] D+15: enviar à equipe do OmniSaúde os avisos de erro e as dúvidas que parecem problema do sistema, sem dados de
  pacientes. *Quem:* condutor do treinamento. *Conferir:* lista enviada.
- [ ] D+30: dizer o que falta nos relatórios e encerrar o acompanhamento, se os critérios da seção 6.4 forem
  cumpridos. *Quem:* gestão. *Conferir:* ata de encerramento.
- [ ] D+30: decidir se a instituição de treino continua (TREINAMENTO.md, seção 1.2). *Quem:* gestão, com a operação
  da plataforma. *Conferir:* decisão na ata.

## 3. O Dia D em detalhe

### 3.1 Escolher a data

- Prefira um Dia D logo depois de um ou mais dias sem atendimento: por exemplo, uma segunda-feira, com o legado
  congelado na sexta-feira à tarde. Assim, a importação e a conferência têm folga, e um problema pode ser resolvido
  antes da abertura.
- Se o ensaio da importação mostrar que tudo cabe em poucas horas, a noite de um dia de funcionamento também serve.
- Evite a semana de um feriado, a primeira e a última semana do semestre dos acadêmicos, os dias de mais movimento e
  os dias em que a TI ou a operação da plataforma não estejam disponíveis.
- Até a gestão decidir, a data, o horário do ambulatório e as horas desta seção ficam (a confirmar).

### 3.2 Congelar o legado para escrita

1. Na véspera, às 17h00 (a confirmar), a recepção para de marcar no legado.
2. Quem pedir algo depois disso (marcar, remarcar, cancelar) é anotado na folha de pendências da virada: a pessoa, o
   que pediu e quando. A recepção digita essa folha no OmniSaúde no Dia D, logo depois da liberação.
3. Às 18h00, a TI deixa o módulo "Gestão da Saúde" do legado só para consulta (a confirmar como fazer isso no legado).
4. A TI confere com um usuário de teste: ele tenta marcar e o legado não deixa.
5. O legado continua aberto para consulta. As anotações clínicas e os CIDs secundários do legado não são importados
   ([MIGRACAO.md](../MIGRACAO.md), "Limites e pendências"), e a equipe ainda vai consultar o histórico antigo lá.

### 3.3 Exportar

1. A TI exporta os arquivos no mesmo leiaute do ensaio: pessoas, agendas, cotas do dia (se o legado exportar),
   agendamentos, atendimentos e encaminhamentos.
2. A TI anota quantas linhas tem cada arquivo.
3. Os arquivos ficam no local combinado com o encarregado de dados. Nunca em computador pessoal, pendrive sem controle
   ou e-mail.
4. A gestão já tirou do legado os relatórios da conferência (seção 2, etapa D-1).

### 3.4 Importar na ordem do MIGRACAO.md

Antes da importação, a UNIRG já precisa ter: as unidades com o CNES certo, os profissionais com CPF (também os que já
saíram), o catálogo de destinos e os feriados (seção 2, etapa D-15).

Cada importação exige que aquela de que ela depende já esteja aplicada (a tela mostra "Depois de:"): as agendas exigem
as pessoas; as cotas do dia e os agendamentos, as agendas; os atendimentos, os agendamentos; os encaminhamentos, os
atendimentos. Siga a ordem do MIGRACAO.md:

1. Pessoas.
2. Agendas.
3. Cotas do dia (só se o legado exportar).
4. Agendamentos.
5. Atendimentos.
6. Encaminhamentos.

Para cada arquivo, em "Administração" > "Migração do legado" (passo a passo em GUIA-ADMINISTRACAO.md):

1. Percorra as etapas "Entidade", "Modelo" e "Arquivo" e clique em "Enviar e ler o arquivo".
2. Em "Mapeamento", confira as colunas e o de-para dos valores.
3. Clique em "Gerar a prévia" e leia as recusas e os avisos.
4. Clique em "Aplicar". A aplicação pode continuar em segundo plano: acompanhe na tela até aparecer a "Conferência".
   O sistema faz uma importação por vez em cada instituição.
5. Passe para o próximo arquivo só depois da conferência.

O mapeamento e o de-para ficam guardados na instituição em que foram feitos. Os do ensaio ficam na instituição em que
ele foi feito (a só para o ensaio, seção 2, etapa D-15). Na UNIRG, a primeira importação refaz essas escolhas: leve
anotadas as do ensaio.

**Carga antecipada (opcional).** Se o ensaio mostrar que a importação inteira não cabe na janela, faça uma carga
completa em D-3, com o legado ainda em uso. Na véspera, exporte tudo de novo e importe os mesmos tipos de arquivo,
na mesma ordem. Pelo MIGRACAO.md, a linha que não mudou não muda nada, a que mudou é atualizada e nada é apagado. Assim,
a janela da véspera só aplica as mudanças, e o mapeamento já está guardado na UNIRG. Atenção: o que for excluído no
legado entre as duas exportações, em vez de cancelado, continua no OmniSaúde (a confirmar se o legado deixa excluir).
A comparação do AG02 com a cópia impressa (seção 3.5, passo 3) mostra o que sobrou: cancele no OmniSaúde antes de
abrir.

### 3.5 Conferir os totais

1. Em cada importação, a "Conferência" precisa mostrar "Confere: a diferença está toda explicada". Isso quer dizer
   que cada linha que não entrou está contada como recusada, duplicada ou unificada, e não que todas entraram. Leia
   sempre as recusas (com o motivo, no CSV das pendências): o que foi recusado não está no OmniSaúde. Se aparecer
   "Não confere: N sem explicação", anote e chame a equipe do OmniSaúde: cada uma dessas linhas precisa de explicação
   escrita.
2. Nas importações de agendamentos, de cotas do dia e de atendimentos, a conferência traz tabelas por mês. Digite no
   campo ao lado de cada mês o número do relatório do legado: o AG07 nos agendamentos ("Agendamentos (AG07)"), o AG04
   nas cotas e, nos atendimentos, o AG07 ("Executados (AG07)") e o AG09 ("Sem Agenda (AG09)"). A diferença precisa
   ser zero ou explicada. O número digitado não fica gravado: copie cada comparação para a nota da conferência.
3. Tire no OmniSaúde o AG02 do Dia D e o do dia seguinte e compare, agenda por agenda, com a cópia impressa do legado.
4. Veja os avisos da importação das agendas. A agenda de profissional sem lotação ativa entra, mas não oferece vagas
   até a lotação ser acertada: acerte a lotação antes de abrir.
5. Veja a lista "Com conflito" da prévia dos agendamentos e os avisos da aplicação, que também estão no CSV das
   pendências. A gestão decide cada caso do Dia D e do dia seguinte antes da abertura; os outros, até D+1.
6. Escreva a nota da conferência: uma página com os números e as explicações, sem nomes de pacientes. Ela vai para a
   decisão das 6h15.

Os CSVs da conferência e das pendências têm dados de pacientes: guarde onde o encarregado combinou.

### 3.6 Liberar o acesso

1. Com a decisão de ir (seção 4), a gestão avisa no canal de dúvidas, às 6h30, que o OmniSaúde está valendo.
2. Os multiplicadores vão para os postos.
3. Cada pessoa entra com o próprio CPF e a senha que definiu em D-3.
4. O legado continua só para consulta.

### 3.7 Primeira hora acompanhada

- Das 6h45 às 8h00, cada multiplicador fica no posto do seu setor.
- A recepção começa pela folha de pendências da virada e pelas primeiras chegadas, em "Gerar atendimentos" >
  "Chegadas" ou em "Agendamentos".
- Os profissionais abrem os primeiros atendimentos com o multiplicador por perto.
- Dúvida: primeiro o multiplicador; depois a gestão; depois a TI. A TI chama a operação da plataforma quando o
  problema é do sistema.
- Aviso de erro: a pessoa anota o texto e a tela, sem dados do paciente, e avisa o multiplicador. O aviso de erro fica
  na tela até ser fechado no "×" ou com a tecla Esc.
- Às 8h00, o primeiro ponto de controle.

## 4. Ir ou não ir

A gestão decide às 6h15 do Dia D, ouvindo a TI, o condutor do treinamento e a operação da plataforma. Com a janela no
fim de semana, a conferência pode terminar antes, mas a decisão final é tomada no Dia D, com a UNIRG aberta nos
computadores do ambulatório. A decisão e a hora vão para a ata.

**Obrigatórios: todos precisam estar "sim" para ir.**

| # | Critério | Como conferir | Quem confere |
|---|---|---|---|
| 1 | Encarregado de dados nomeado, com aval por escrito para os dados dos pacientes | O documento do aval | gestão |
| 2 | As seis importações (ou cinco, sem as cotas do dia) aplicadas, na ordem, sem nenhuma em andamento ou parada | Histórico da "Migração do legado": todas com o selo "Aplicada" (ou "Aplicada: conferência com diferença", com a diferença explicada na nota); nenhuma em "Aplicando", "Aplicação interrompida" ou "Aplicação encerrada no meio" | gestão |
| 3 | Cada conferência mostra "Confere: a diferença está toda explicada", ou cada linha "sem explicação" está explicada por escrito; as recusas foram lidas | A nota da conferência e o CSV das pendências | gestão |
| 4 | As tabelas por mês batem com o AG07, o AG04 e o AG09 do legado, ou a diferença está explicada | A nota da conferência (o número digitado ao lado de cada mês não fica gravado) | gestão |
| 5 | Os agendamentos do Dia D e do dia seguinte batem, agenda por agenda, com a cópia impressa do legado | AG02 do OmniSaúde ao lado da cópia | gestão e recepção |
| 6 | Nenhuma agenda sem vagas por falta de lotação do profissional | Avisos da importação das agendas; "Agendamentos" do Dia D | gestão |
| 7 | Nenhum caso da lista "Com conflito" sem decisão para o Dia D e o dia seguinte | Lista "Com conflito" da prévia e avisos da aplicação (CSV das pendências) | gestão |
| 8 | Todas as pessoas da escala do Dia D fizeram o primeiro acesso | "Profissionais": nenhum selo "Senha provisória" ou "Nunca acessou" na escala | administração da instituição |
| 9 | Preceptoria completa: cada acadêmico da escala com "Preceptor padrão" | "Preceptoria", filtro "Acadêmicos" | administração da instituição |
| 10 | CID-10 carregada | Aba "CID-10": "Tabela carregada" | gestão |
| 11 | Chaves certas: sem "Regulação" no menu e sem o painel "Montar com a IA" no "Novo relatório" | Olhar a tela com uma conta de gestão | gestão |
| 12 | Feriados dos próximos 12 meses cadastrados | "Manutenção da agenda" > "Feriados" | gestão |
| 13 | Postos testados, cópia impressa da agenda do Dia D na recepção e folhas de contingência em cada posto | Lista de postos da TI | TI e recepção |
| 14 | TI no local e operação da plataforma de sobreaviso | A escala do Dia D | gestão |
| 15 | Caderno de homologação: todos os casos essenciais com "passou" e o termo de aceite assinado, ou as reprovações aceitas por escrito pela gestão, com o plano de correção | O [homologacao/REGISTRO-DE-RESULTADOS.md](homologacao/REGISTRO-DE-RESULTADOS.md) preenchido e o [homologacao/TERMO-DE-ACEITE.md](homologacao/TERMO-DE-ACEITE.md) assinado; ou o aceite escrito da gestão para cada essencial reprovado, com o plano de correção ([homologacao/README.md](homologacao/README.md), "Quando um caso falha") | gestão |

**Desejáveis: não impedem, mas entram na ata.**

- Logotipo enviado.
- Linhas de cuidado revisadas pela coordenação clínica.
- Papéis com verificação em duas etapas decididos e marcados.
- Ensaio geral aprovado na primeira tentativa.

**Se a decisão for não ir:**

1. A gestão avisa a equipe às 6h30.
2. A TI reabre o legado para escrita até as 6h45.
3. A recepção trabalha no legado e digita lá a folha de pendências da virada.
4. Os dados importados ficam na UNIRG, sem uso. Ninguém registra nada no OmniSaúde.
5. A gestão marca uma nova data. Na nova tentativa, a importação é refeita a partir de uma nova exportação: a linha que
   não mudou fica igual, a que mudou é atualizada, e nada se apaga. O que for excluído no legado até lá, em vez de
   cancelado, continua no OmniSaúde: confira como na carga antecipada (seção 3.4).

## 5. Contingência e volta ao legado

### 5.1 Sistema fora do ar

**Quando vale.** O OmniSaúde não abre ou não salva por mais de 15 minutos (a confirmar), ou a internet do ambulatório
cai. Quem declara é a gestão ou, na ausência dela, o multiplicador da recepção do turno. A TI vê se o problema é local
(internet, computador) ou do sistema; se for do sistema, chama a operação da plataforma.

**O que já está pronto.** A agenda do dia, impressa na véspera: no Dia D, a cópia do legado; dali em diante, o AG02 em
"Amanhã" do dia anterior. E as folhas de contingência em cada posto. Proposta de campos da folha, a ajustar pela
gestão e pelo encarregado: data; hora da chegada; nome completo e data de nascimento da pessoa; agenda e profissional;
com ou sem agendamento; o que foi feito; desfecho; encaminhamento; assinatura do profissional e, no caso do acadêmico,
do preceptor.

**Durante a queda.**

1. A recepção recebe as pessoas pela agenda impressa e anota a chegada na folha.
2. O profissional atende e escreve na folha.
3. Ninguém fecha o dia no sistema enquanto houver folha sem digitar: quem veio levaria falta.

**Quando o sistema volta no mesmo dia.**

1. A recepção registra as chegadas da folha, em "Gerar atendimentos" ou em "Agendamentos", e acolhe quem veio sem
   agendamento.
2. O profissional abre o atendimento e registra o que está na folha. Escreva no texto a hora real do atendimento (por
   exemplo, "Atendido às 9h10, durante a queda do sistema"): no próprio dia, o sistema não marca "Registrado depois".
3. Só depois disso, a recepção ou a gestão fecha o dia.

**Quando o sistema volta em outro dia.**

1. O profissional usa "Registrar atendimento de outro dia", em "Atendimentos", com a data, a hora e o motivo (por
   exemplo, "Sistema fora do ar em <data>"). Se a pessoa tinha agendamento naquele dia, ele escolhe o agendamento: a
   falta, se já foi lançada, é desfeita. O atendimento fica marcado como "Registrado depois".
2. O sistema aceita até 7 dias corridos atrás. Prazo sugerido para a UNIRG: até 2 dias de funcionamento depois da
   volta (a confirmar com a gestão).
3. O acadêmico não tem esse botão. A folha do acadêmico é registrada pelo preceptor, em nome do preceptor (a confirmar
   com a coordenação dos estágios).
4. A recepção não registra a chegada de um dia que passou: o registro do profissional já liga o agendamento. O dia que
   passou pode ser consultado e fechado em "Gerar atendimentos".

**Depois.** As folhas de papel têm dados de pacientes. Elas são guardadas e descartadas como o encarregado de dados
decidir, pelas minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público).

### 5.2 Voltar ao legado

**Até quando.** Até o fim de D+2 (a confirmar com a gestão). Depois disso, o volume para digitar de novo no legado
torna a volta pior do que corrigir o problema no OmniSaúde.

**Quando.** Só para um problema que bloqueia o trabalho e não tem contorno: por exemplo, não dá para registrar chegadas
ou atendimentos por mais de meio turno, ou a importação trouxe dados errados que afetam a agenda. E só se a operação da
plataforma e a equipe do OmniSaúde não conseguirem resolver até a manhã seguinte.

**Quem decide.** A gestão, ouvindo a TI, o condutor do treinamento e a operação da plataforma.

**Como.**

1. A gestão decide e avisa a equipe no canal de dúvidas, com a hora da volta.
2. A TI reabre o legado para escrita.
3. A recepção volta a marcar no legado, usando a agenda impressa do dia.
4. A gestão e a recepção listam tudo o que foi registrado no OmniSaúde desde o Dia D, para digitar no legado:
   - agendamentos marcados no OmniSaúde: o AG02 com "Dt. Digitação" desde o Dia D e o campo "Situação" vazio (sem
     escolha, vêm todas as situações; o padrão traz só "Agendado" e "Confirmado");
   - cancelamentos e faltas: o AG02 com "Dt. Agendamento" desde o Dia D e "Situação" "Cancelado" ou "Faltou",
     comparado com o legado. O cancelamento de um agendamento que veio do legado não aparece pela "Dt. Digitação",
     que é a da marcação, e o AG02 não filtra pela data do cancelamento nem pela da falta. Para a lista pela data em
     que cada um foi feito, monte no construtor um relatório da fonte "Agendamentos" com a "Data usada no período" em
     "Cancelado em" (ou em "Falta lançada em"), do Dia D até hoje;
   - remarcações: o AG08, "Relatório de Reagendamento de Pacientes";
   - chegadas e atendimentos: a lista de "Atendimentos" de cada dia e o AG09, "Relatório de Conferência de Agendamentos
     e Atendimentos - Analítico";
   - pessoas cadastradas desde o Dia D: um relatório montado no construtor, da fonte "Pessoas", com o período em
     "Cadastrado em", do Dia D até hoje, e um filtro com o campo "Sistema de origem" e a condição "está vazio" (a
     pessoa importada traz o sistema anterior nesse campo);
   - encaminhamentos: "Encaminhamentos", aba "Enviados".
5. Os profissionais passam para o legado o registro clínico feito no OmniSaúde.
6. A UNIRG continua existindo no OmniSaúde. Só depois dos passos 4 e 5, e se a gestão pedir, a operação da plataforma
   suspende a instituição para ninguém usar por engano (o mesmo caminho do PUBLICACAO.md, seção "Sair do modo
   demonstração").

**O que se perde.**

- O tempo de digitar tudo de novo no legado. O que não for digitado fica fora dos relatórios do legado.
- No legado, não ficam a trilha de auditoria do OmniSaúde, a marca de quem fez cada coisa nem a validação do
  preceptor feita no OmniSaúde. Elas continuam guardadas no OmniSaúde.
- Na nova tentativa, o OmniSaúde ainda guarda o que foi registrado nele. Na reimportação, o que mudou no OmniSaúde
  depois da importação não é trocado pelo legado (aviso MUDOU_NO_OMNISAUDE): a gestão revê cada caso. Os atendimentos
  digitados no legado podem virar uma segunda cópia dos que ficaram no OmniSaúde (a confirmar com a equipe do
  OmniSaúde como evitar).

## 6. Primeiras semanas

### 6.1 Reunião diária

- De D a D+5: todo dia, 15 minutos no fim do expediente. De D+6 a D+15: três vezes por semana. De D+16 a D+30: uma
  vez por semana.
- Quem participa: gestão, multiplicadores e condutor do treinamento; a TI, quando houver erro do sistema.
- Pauta: os números do dia (seção 6.3), os avisos de erro, as dúvidas repetidas e o que avisar à equipe na manhã
  seguinte.

### 6.2 Canal de dúvidas

- Um canal só, escolhido pela instituição (por exemplo, um grupo da equipe ou um ramal), com os multiplicadores e a
  gestão.
- Nunca escreva no canal nome, CPF, CNS ou dado de saúde de paciente. Descreva a tela, o botão e o texto do aviso.
- O condutor do treinamento mantém o registro de dúvidas: data, hora, papel, tela, texto do aviso, o que foi feito e
  se foi resolvido. Sem dados de pacientes.

### 6.3 O que medir

| O quê | Onde ver | Quem anota | Sinal de alerta |
|---|---|---|---|
| Agendamentos do dia | Resumo do "Fechar o dia": "Agendados"; o AG02 | recepção | Muito diferente da média do legado (a confirmar a média) |
| Chegadas e faltas | Resumo do "Fechar o dia": "Chegadas" e "Faltas do dia" | recepção | Faltas acima do normal: pode ser chegada não registrada |
| Atendimentos realizados | Resumo do "Fechar o dia": "Realizados" | gestão | Queda forte em relação ao legado |
| Registros de acadêmicos à espera | Resumo do "Fechar o dia": "Aguardando o preceptor"; aba "Validação" | preceptores | Qualquer registro com mais de um dia de funcionamento |
| Encerrados sem registro | Resumo do "Fechar o dia": "Encerrados sem registro" | gestão | Mais que zero sem explicação |
| Registros feitos depois | Marca "Registrado depois" na lista de "Atendimentos" | gestão | Aparecer fora de um dia de contingência |
| Avisos de erro relatados | Registro de dúvidas | condutor do treinamento | Qualquer erro que bloqueia: avisar a TI no mesmo dia |
| Dúvidas por papel | Registro de dúvidas | condutor do treinamento | A mesma dúvida mais de duas vezes: levar à turma de reforço |

Uma vez por semana, a gestão tira o AG07 ("Relatório de Agendas Marcadas x Realizadas - Analítico") e o AG09 e compara
com os mesmos meses do legado.

### 6.4 Quando encerrar o acompanhamento

O acompanhamento acaba quando tudo isto for verdade, e no máximo em D+30:

- 5 dias de funcionamento seguidos sem erro que bloqueie o trabalho;
- as dúvidas novas caíram para poucas por dia e nenhuma ficou sem resposta;
- nenhum registro "Aguardando o preceptor" com mais de um dia de funcionamento;
- os relatórios AG foram conferidos com quem os usa, o AG08 em especial;
- o legado ficou só para consulta, por decisão da gestão.

Depois disso, as dúvidas seguem pelo canal normal de suporte da instituição.

## 7. Quem faz o quê

| Papel | Antes do Dia D | No Dia D | Nas primeiras semanas |
|---|---|---|---|
| Gestão | Decide a data, o custo e as regras da agenda; envia os dados oficiais; colhe os termos de confidencialidade antes das contas; ajusta feriados e destinos; importa e confere | Faz a conferência final, decide se vai, libera o acesso, conduz os pontos de controle | Conduz a reunião diária; resolve os conflitos; confere os AG; decide a volta (até D+2) e o fim do acompanhamento |
| Administração da instituição | Cadastra unidades, profissionais, lotações e preceptoria; entrega as senhas provisórias | Confere os primeiros acessos; gera senha nova para quem precisar | Cadastra quem chega; desativa quem sai |
| Encarregado de dados | Revisa o tratamento; dá o aval para os dados da equipe e dos pacientes; decide os prazos de guarda | Fica de sobreaviso para incidentes com dados | Decide o destino dos arquivos exportados e das folhas de papel |
| Procuradoria | Nomeia o encarregado com a gestão; revisa as minutas da LGPD, que vão ao encarregado de dados à parte (não ficam neste repositório público) | Não tem tarefa | Ajuda nas decisões de dados, se o encarregado pedir |
| TI | Testa o backup e os postos; congela e exporta o legado | Fica no local; trata problemas locais; chama a operação da plataforma | Reabre o legado se houver volta; cuida dos arquivos exportados |
| Operação da plataforma | Cria a UNIRG, a instituição de treino, a do ensaio da importação e, se a gestão decidir, a só para a homologação; desliga a regulação própria | Fica de sobreaviso; trata problemas do sistema | Suspende a UNIRG se houver volta e a gestão pedir |
| Quem conhece o legado | Entrega o leiaute; responde às perguntas da importação; tira os relatórios da conferência | Ajuda a explicar as diferenças da conferência | Ajuda a comparar os AG com o legado |
| Condutor do treinamento | Prepara a instituição de treino; dá as turmas e o ensaio geral | Acompanha os setores; mantém o registro de dúvidas | Dá a turma de reforço; leva os problemas à equipe do OmniSaúde |
| Multiplicadores | Fazem o treino antes; ajudam nas turmas e no ensaio | Ficam nos postos na primeira hora | Ficam em todos os turnos até D+5; respondem no canal |
| Recepção | Faz as turmas; afixa o aviso de privacidade; imprime a agenda do legado na véspera; para de marcar no legado na hora combinada | Digita a folha de pendências; registra chegadas; fecha o dia; imprime a agenda do dia seguinte | Fecha o dia e imprime a agenda todo dia; anota faltas e chegadas |
| Profissionais | Fazem as turmas e o primeiro acesso | Atendem e registram no OmniSaúde | Registram no dia; usam o registro de outro dia só na contingência |
| Acadêmicos e preceptores | Fazem as turmas e o primeiro acesso | Acadêmicos enviam ao preceptor; preceptores validam | Preceptores esvaziam a "Validação" todo dia |
| Coordenação dos estágios e coordenação clínica | Dizem quem é preceptor; revisam as linhas de cuidado | Não têm tarefa | Acompanham a validação dos acadêmicos |
| Equipe do OmniSaúde | Completa a tabela de CBO; responde às dúvidas do ensaio | Fica de sobreaviso com a operação da plataforma | Corrige os problemas relatados; ajuda a conferir os AG |
