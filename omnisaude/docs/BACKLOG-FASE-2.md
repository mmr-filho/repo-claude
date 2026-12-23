# Backlog da Fase 2

Tudo o que está aqui fica **congelado** enquanto durar a Fase 1 (o OmniSaúde no lugar do módulo "Gestão da Saúde" do
Assessor Público na Fundação UNIRG; ver [`FASE-1.md`](FASE-1.md)). Nada daqui é desenvolvido até o fim da Fase 1.
Ideias novas de outras frentes que surgirem durante a Fase 1 entram neste arquivo.

## Cronograma interrompido

- Semana 28 (VIG-3b): ovitrampas, laboratório de entomologia e pontos estratégicos, com envio ao Conta Ovos.
- Semana 29 (VIG-4a): raiva, observação do animal, rumores e epizootias.
- Semana 30 (VIG-2a): vigilância sanitária orientada a risco.
- Ondas 5 e 6 do [`ROADMAP.md`](ROADMAP.md) (hospital e faturamento completo; diagnóstico, farmácia estendida e gestão)
  e os itens contínuos (certificação SBIS/CFM, LGPD, modo offline, APIs públicas, operação).
- NUC-2/3b: ler o arquivo "XML e-SUS AB" do CNES (profissionais e equipes oficiais).

## Pendências técnicas que ficaram da semana 27

- Recriar a demonstração publicada com os dados de exemplo da semana 27 (apaga o que foi feito na demonstração atual;
  precisa de autorização).
- Defeito antigo da APS-2: o fim do puerpério é calculado com a data em UTC, e o teste dos indicadores falha das 21h à
  meia-noite de Brasília.
- A carga da demonstração feita das 21h às 5h de Brasília grava algumas datas um dia adiantadas (`daysAgo` em UTC).
- Riscos da semana 27 a validar com a vigilância: o agravo fora dos que sustentam o estágio não segura a descida do plano
  de contingência (regra "k−1 de n" proposta); demais limites em [`PENDENCIAS.md`](PENDENCIAS.md) e na seção da semana 27
  de [`VIGILANCIA.md`](VIGILANCIA.md).
- Telas que tratam qualquer 409 como conflito do domínio: `servico-social/page.tsx` e `surto-sugestoes.tsx`.
- Nomes acessíveis repetidos no cadastro de unidades quando há unidades de mesmo nome (`units-admin.tsx`).
- Regra da família na unificação de cadastros: quem fica vira responsável da família do duplicado sem ser membro dela
  (NUC-1; decisão do usuário). Entra na Fase 1 só se a migração do legado exigir.
- Fixar a versão do prettier no `package.json`.
- `fileParallelism: false` do projeto api é ignorado pelo Vitest 3.2.7.
- Apagar o branch de backup `claude/busy-cray-f9aqxw-semana27` quando não servir mais.

## Agenda (ideias do desenho da entrega 2, [`AGENDA.md`](AGENDA.md))

- Bloqueio de horário repetido em vários dias (hoje cada bloqueio é um período contínuo: das 13h às 17h de segunda a
  sexta são cinco bloqueios).
- Encaixe autorizado por outra pessoa (pedido e aprovação do supervisor); hoje quem faz o encaixe é quem autoriza.
- Aviso automático pelo WhatsApp no remanejamento e no cancelamento em lote (exige modelo de mensagem aprovado na
  Meta); hoje a tela dá os telefones e o texto pronto.
- Numeração automática do prontuário pela unidade; hoje o número vem só da importação do legado.
- Transformar a unidade externa (só solicitante) em unidade da rede, com lotação e agenda.
- Exceção ao feriado: abrir uma agenda num feriado (mutirão, plantão); hoje o feriado nacional e o cadastrado sempre
  fecham.
- Rever com a instituição o que a confirmação do WhatsApp diz da consulta: hoje leva o nome da agenda (a especialidade
  e o profissional), e o celular pode ser de outra pessoa da família; o aviso do lote já vai sem eles.
- Recalcular as linhas dos dias (o retrato do AG04) das agendas do profissional na hora em que a Administração o
  desativa ou encerra a lotação dele, com o aviso aos afetados; hoje a tarefa `agenda`, de hora em hora, grava o
  fechamento nas linhas (a marcação, as vagas e a lista de afetados já fecham na hora).
- Marcação regulada numa transação só com a passagem da solicitação a AGENDADA (hoje são duas: se a segunda falhar, o
  agendamento fica feito e a solicitação continua autorizada).
- Instante do histórico do agendamento pelo relógio do banco (hoje é o da API na hora da gravação: com várias instâncias
  da API, uma com o relógio adiantado pode inverter a ordem de duas ações seguidas no mesmo agendamento).

## Migração do legado da agenda (ideias da entrega 2, [`MIGRACAO.md`](MIGRACAO.md))

- Guardar com a importação os números digitados dos relatórios do legado na conferência (hoje a tela compara na hora,
  sem guardar), para a conferência assinada ficar no histórico.
- Importar profissionais e unidades do legado como entidades próprias (hoje o profissional precisa estar cadastrado
  como usuário, achado pelo CPF, e a unidade realizadora, na Administração).

## Relatórios (ideias da integração com a agenda, [`RELATORIOS.md`](RELATORIOS.md))

- Guardar a categoria do fechamento do dia numa coluna própria de `schedule_days`: hoje a agenda e os relatórios a tiram
  do começo do texto de `closed_reason`, e o feriado e o ponto facultativo saem juntos ("Feriado ou ponto facultativo").
- Medir com o volume real um índice de `appointments (date)` para os relatórios da rede por mês (no volume sintético da
  integração, o resumo dos agendamentos do mês na rede levou 0,14 s sem ele).
- Carregar o validador das especificações (zod) só quando o construtor ou o formulário abre (import dinâmico): a lista
  dos relatórios, os modelos e o histórico abririam sem o pedaço de 670 KB (hoje ele vem com a rota `/relatorios`).
- Ideias de fonte do construtor que ficaram fora da entrega 5 (só entrou a dos encaminhamentos do atendimento):
  - **Procedimentos registrados**, um por linha (o código SIGTAP, a quantidade, o CID e o atendimento): hoje a fonte
    Atendimentos traz só a soma das quantidades; a produção (BPA) tem o que foi lançado, mas não o informado no
    registro.
  - Na fonte Pessoas, o resto do cadastro (os campos codificados, como etnia, nacionalidade, escolaridade, situação no
    mercado de trabalho, ocupação e situação de rua, entraram na correção da entrega 5): o responsável legal (nome, CPF
    e vínculo: dado de outra pessoa), o endereço completo (logradouro, número, complemento e CEP), os outros documentos
    e contatos (NIS, RG, nome do pai, município de nascimento, e-mail, contato do recado) e quem inativou ou reativou o
    cadastro. O ponto de referência é texto livre e não entra. A UNIRG não pediu nenhum.
  - O protocolo do encaminhamento nas fontes da agenda (Agendamentos e Remarcações): o agendamento remarcado a partir
    do marcado pelo encaminhamento pede andar a cadeia para trás ou ler o histórico do agendamento (sem índice); hoje
    o protocolo e o código do agendamento no fim da cadeia estão na fonte Encaminhamentos, e o agendamento feito pelo
    encaminhamento tem o canal "Encaminhamento interno".
- O que as telas das entregas 1 a 3 mostram e ficou fora do construtor na conferência da correção da entrega 5 (o
  motivo de cada um está na fonte, em [`RELATORIOS.md`](RELATORIOS.md)); entra se a gestão pedir:
  - **Lista de espera** (`waitlist_entries`: a pessoa, a especialidade, a prioridade e a situação), numa fonte nova.
  - **Histórico do agendamento** (`appointment_events`): a falta desfeita, quem registrou a chegada e o papel e a
    unidade de quem marcou, como a fonte Remarcações lê os eventos da remarcação; e quem autorizou o encaixe
    (`extra_authorized_by`), que cabe na fonte Agendamentos.
  - **Grade da agenda** (`schedule_versions`): a vigência, o modo (hora marcada ou fichas) e as versões, numa fonte
    nova (a fonte Vagas é por dia, com a grade que valeu); e, da Manutenção, os feriados cadastrados e se o dia do
    agendamento fechou depois de marcado (os afetados).
  - **Fechamento do dia** (`day_closings`): quem fechou o dia e quantas vezes, da Gerar Atendimentos, numa fonte nova.
  - Na fonte Atendimentos, desde quando o registro aguarda o preceptor (`submitted_at`) e quem devolveu, que são de cada
    registro (uma fonte dos registros, como a dos procedimentos); e os documentos impressos (atestado, declaração,
    comprovante), numa fonte nova.
  - Na fonte Encaminhamentos, a data do atendimento de origem, a marca de pessoa falecida (está na fonte Pessoas) e o
    histórico do encaminhamento (`referral_events`: quem agendou, quem registrou o acompanhamento e quando); e o
    **catálogo dos destinos** (a unidade, o tipo de vaga, o protocolo e as agendas ativas), numa fonte nova.
- Mostrar inteiro no PDF o rótulo longo de enumeração e o código comprido (o protocolo com 10 colunas): a largura
  mínima da coluna pelo maior rótulo e por uma amostra do código, com o cuidado de não mudar a página dos AG validada
  com o legado ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 5).

## IA de relatórios e o fim do BI conversacional (entrega 6, [`RELATORIOS.md`](RELATORIOS.md))

- **Ajuste por conversa** ("agora só a UBS Centro", "tire o telefone"): a IA recebe a especificação atual e o pedido de
  ajuste e devolve a especificação mudada. Hoje cada pedido monta do zero, e o ajuste é feito no construtor.
- **As views antigas do BI** (`bi.unidades`, `bi.pacientes`, `bi.condicoes`, `bi.atendimentos`,
  `bi.classificacoes_risco`, `bi.agendamentos`, `bi.dispensacoes`, `bi.prescricoes`, `bi.exames`, `bi.estoque`,
  `bi.leitos`, `bi.internacoes`, `bi.producao` e `bi.busca_ativa`, da `0002_bi_e_auditoria`): sem uso desde que o BI
  conversacional saiu da API. Saem numa migração própria (com o grant ao `omni_bi`), e o que a gestão pedir delas
  (estoque, dispensações, leitos, produção) vira fonte do construtor, com o escopo e as permissões dos relatórios.
- **A chave `bi` dos módulos** (`MODULOS` e `MODULO_INFO` em `packages/shared/src/modulos.ts`): continua aceita, sem
  efeito, porque a plataforma recusa a lista de módulos com chave desconhecida (400) e uma lista gravada ou enviada com
  ela deixaria de valer; sai junto com a limpeza das listas gravadas que a tenham (e com o endereço `/bi` da web, que
  hoje abre os Relatórios Personalizados).
- **A permissão `bi.consultar`** (do GESTOR): sem efeito desde a entrega 6; sai na revisão dos perfis (ou vira a
  permissão de um painel de indicadores, se houver).
- **A tabela do histórico do BI** (`bi_query_logs`, da `0001_init`, com o SQL e a pergunta de cada consulta antiga):
  fica como está, sem migração na Fase 1; decidir com a instituição se o conteúdo é guardado (exportado) ou apagado, e
  então tirar a tabela do `schema.prisma` numa migração.
- **Tokens do cache** na IA de relatórios: o cliente da Anthropic devolve só os tokens de entrada fora do cache, e o
  registro (`report_ai_requests`) e o script de avaliação somam esses; contar também os lidos e os gravados no cache dá
  o custo de verdade de cada pedido.

Da correção da entrega 6 (13/12/2026):

- **Escolher a pessoa citada pelo nome num passo seguro**: hoje o filtro por profissional, agenda ou usuário citado pelo
  nome volta como pendência (as listas deles não vão ao modelo, e o id que não veio da mensagem volta à correção). A
  API, sem o modelo, poderia procurar o nome do pedido nas opções que o usuário já pode ver (a mesma rota de opções do
  construtor) e oferecer a escolha na própria pendência ("2 profissionais com esse nome"), sem mandar nome nenhum ao
  provedor.
- **Mostrar o período que a IA supôs**: quando o pedido não diz o período (o mês atual, os últimos 24 meses da fila) ou
  diz o mês sem o ano, a explicação conta a suposição; a tela poderia destacá-la junto do período do construtor, com um
  atalho para trocar.
- **Máscara com o contexto**: o par de números de 4 dígitos ligados por hífen, com ou sem espaços, e começando por 2 a
  5 ("agendas 3001-3010", "3001 - 3010") sai como telefone. Separar um fixo de um intervalo de códigos pelo contexto (a
  palavra antes, o "a" ou o "até" entre os números) ou deixar a pessoa desfazer, no aviso da tela, um marcador que não é
  dado pessoal.
- **Cancelar no servidor**: "Cancelar" no painel só para de esperar, e o pedido segue na API até o fim. Uma rota de
  cancelamento pararia o laço (o prazo já usa um `AbortController`) e fecharia o pedido com uma situação própria.
- **Fechar o pedido "em andamento" depois de uma queda**: uma varredura que fecha como `FALHOU`, com a trilha, a linha
  `EM_ANDAMENTO` mais velha que o prazo do pedido (90 s), em vez de deixá-la contando no limite até sair da janela.
- **Aviso de nome no pedido**: a tela avisa sempre para não escrever nomes de pacientes; um aviso enquanto a pessoa
  digita, quando o pedido parece ter um nome próprio (as maiúsculas, um "do paciente", "da paciente"), reforçaria sem
  mascarar (nome não se reconhece com segurança).

## Atendimento e encaminhamentos (ideias do desenho da entrega 3, [`ATENDIMENTO.md`](ATENDIMENTO.md))

- Atendimento odontológico no fluxo novo (odontograma, procedimentos por dente e face, a produção da odontologia); na
  entrega 3, o tipo odontológico da agenda só faz o atendimento nascer certo.
- Lista de exames e prescrição de enfermagem por protocolo (hoje a enfermagem pede qualquer exame do catálogo;
  pergunta 9 de `ATENDIMENTO.md`).
- Encerramento automático do atendimento esquecido aberto (hoje ele aparece no fechamento do dia e na lista até alguém
  encerrar, cancelar ou marcar a evasão; pergunta 1).
- Histórico da pessoa para o acadêmico, liberado pelo preceptor (hoje ele vê só o atendimento que conduz; pergunta 3).
- Retificação: mover um registro, a triagem ou um pedido para outro atendimento da mesma pessoa (hoje cancela o que
  ainda não aconteceu e registra de novo).
- Marcar no cadastro de produtos todo antimicrobiano (RDC Anvisa 471/2021), para a receita comum sair em duas vias só
  quando tiver antimicrobiano (hoje toda receita comum sai em duas vias).
- Guia de referência no modelo do município e envio integrado ao SISREG (hoje a guia é impressa e o retorno da regulação
  é digitado no acompanhamento; pergunta 6).
- Contrarreferência estruturada do encaminhamento interno: o especialista da UNIRG devolve ao profissional que
  encaminhou o que achou e a conduta, ligado ao encaminhamento (hoje o interno acompanha só pelo agendamento, e o
  registro do especialista fica no atendimento dele; a contrarreferência do acompanhamento é só do externo). Pergunta em
  [`PENDENCIAS.md`](PENDENCIAS.md) (Entrega 3).
- Alta do leito com óbito acionando a vigilância, como o encerramento do atendimento, e evasão como desfecho da alta
  (hoje a alta tem só alta, óbito e transferência, sem a vigilância): a condição para encerrar a internação só pela alta
  do leito, tirando o Encerrar e a Evasão do médico na internação (pergunta 13).
- Na alta do leito, avisar que o atendimento da internação já foi encerrado pelo médico (ou teve a evasão marcada) e
  sugerir o mesmo desfecho para o sumário de alta (hoje a alta só libera o leito e encerra a internação, sem mexer no
  atendimento, e o sumário vai com o desfecho escolhido nela).

## Pendências da equipe (o que ficou da entrega 7, 22/12/2026, [`PENDENCIAS.md`](PENDENCIAS.md))

O que as frentes da entrega 7 deixaram para depois. O que é risco a acompanhar ou decisão da instituição está em
[`PENDENCIAS.md`](PENDENCIAS.md) (entrega 7) e não se repete aqui.

Banco e busca de pessoas ([`PESSOA.md`](PESSOA.md)):

- **Transliterar as letras sem decomposição** (ł para L, đ para D, ø para O, æ para AE, œ para OE, ð para D, þ para
  TH) em `personNameKey` e em `omni_chave_nome` ao mesmo tempo, numa migração que recalcule `name_key`,
  `social_name_key` e `mother_name_key`. Hoje o nome com essas letras só é achado pela grafia exata, como desde a
  entrega 1.
- **Registrar no mestre o progresso parcial das migrações** de uma instituição: quando uma migração falha depois de
  outras entrarem na mesma partida, `schemaVersion` fica na versão de antes (`migrateAllTenants`, em
  `packages/database/src/provision.ts`) e a mensagem da partida ("segue na versão anterior", em
  `packages/database/src/cli.ts`) fica inexata.

Importação do legado e leitura de zip ([`MIGRACAO.md`](MIGRACAO.md)):

- **Leitor da malha territorial** (`apps/api/src/modules/territorio/leitor-malha.ts`): ainda usa o `unzipSync` do
  fflate com um filtro que soma o tamanho declarado; a entrada que declara pouco é descompactada inteira e cortada em
  silêncio no declarado, e o zip64 é lido como 4 GiB. Passar a usar o `readZip` de `billing/zip.ts`, com o teto da
  soma (150 MB), ou o leitor da migração.
- **Um leitor de zip só na API**: hoje são três, o da migração (`migracao/leitura/zip.ts`: zip64, nome em UTF-8 e
  leitura aos pedaços), o comum (`billing/zip.ts`) e o `unzipSync` da malha territorial.
- **Baixar o teto da quantidade de textos da planilha** (`MAX_COMPARTILHADAS`, em `migracao/leitura/xlsx.ts`), se
  virar problema: a planilha com 4.194.304 textos curtos distintos e o cabeçalho usando os últimos é aceita em 3,3 s,
  com 91 MB a mais.
- **Recusar já no envio o defeito no fim da folha** (o fluxo cortado depois dos 200 exemplos), que hoje aparece na
  prévia (422 `ARQUIVO_RECUSADO`): pede uma passada completa no envio, uns 2,3 s numa folha de 400 mil linhas.
- **Testar com duas instituições o isolamento do erro da tarefa `migracao`** (hoje coberto só pelo `runForAllTenants`
  comum a todas as tarefas).

Relatórios ([`RELATORIOS.md`](RELATORIOS.md), decisões 101 a 104):

- **Exportação em segundo plano**, ou uma fila com aviso, para os PDFs grandes (decisão 21): o maior PDF aceito leva de
  12 a 14 s, e os PDFs esperam um ao outro no processo. Entra se a espera aparecer com o uso (o risco está em
  [`PENDENCIAS.md`](PENDENCIAS.md), entrega 7).
- **No máximo 1 PDF por instituição na fila do processo** (a fila de `execucao.ts` não tem limite de tamanho), junto
  com a decisão de onde o PDF toma a vez do processo, se a equipe não a fizer ainda na Fase 1
  ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 7).
- **Cortar também o `arquivo()` do PDF pelo prazo de 60 s**: o desenho depois da última consulta e o save não são
  cortados (já era assim).
- **Os outros PDFs da API** (`apps/api/src/modules/signatures/pdf.ts`: as guias e os documentos) usam o `drawText` do
  pdf-lib, que cria uma chave de fonte a cada texto e guarda os operadores até o save; hoje são pequenos. Se crescerem,
  usar as chaves fixas e a folha compactada de `relatorios/exportacao/pdf.ts`.
- **Buscar os nomes dos escolhidos pelo id**: a rota de opções aceita a busca e o limite de até 200, e, numa lista
  maior, o escolhido além deles aparece como "Item fora da sua lista" (no formulário repetido do histórico, com o aviso
  à toa; no construtor, já era assim).
- **Declarar o esbuild** no `package.json` de quem o usa: os testes de memória (o do PDF dos relatórios e os dois da
  vigilância) o importam, e ele chega só pelo vitest.
- **O logotipo nos documentos clínicos** (a guia, a receita e o atestado, `signatures/pdf.ts`), com a mesma tabela
  `institution_logo` e a mesma leitura (decisão 104).
- **Rotas da plataforma para o logotipo** (`PUT` e `DELETE /platform/tenants/:id/logo`, com a mesma conferência), se a
  equipe precisar enviá-lo por uma instituição; foi a opção menor da crítica, descartada como caminho único na decisão
  104.
- **Reduzir no navegador a imagem maior que 600 pixels** antes de enviar o logotipo, em vez de recusar com a mensagem.
- **O JPEG com a orientação EXIF diferente de 1**: recusar com mensagem própria (salvar de novo sem girar) ou girá-lo no
  PDF, se o uso pedir; hoje o PDF põe a imagem como veio, e a prévia mostra o mesmo. A orientação teria de ser lida no
  envio: desde a revisão do conjunto da entrega 7, o JPEG é gravado sem o EXIF (`jpegLimpo`).
- **Rever as regras da conferência do PNG** (`pedacosPng`, em `apps/api/src/modules/admin/logotipo.ts`) ao atualizar o
  pdf-lib: o teste do laço sem fim falha se a versão nova deixar de travar.
- **O endereço `/bi`** baixa de início o pedaço do zod (143 KB com gzip), porque importa `ENDERECO_IA_RELATORIOS` de
  `apps/web/src/components/relatorios/ia-regras.ts`, que importa `@omnisaude/shared/relatorios` (da entrega 6); mover a
  constante para um arquivo sem o zod resolve.

Atendimento e encaminhamentos ([`ATENDIMENTO.md`](ATENDIMENTO.md)):

- **A assinatura com o rodapé nos outros documentos** (a receita, o pedido de exames, o atestado, o comprovante e os
  documentos dos módulos fora da Fase 1): ligar `assinaturaComORodape` neles pede medir também o campo da assinatura
  digital (o espaço do certificado ICP), que hoje fica fora da medida.
- **Um teste do caminho de recusa da guarda do roteiro da demonstração**
  (`packages/database/src/seed/encaminhamentos.ts`): pede poder injetar um roteiro com a data antes da emissão.
- **Uma lista "Histórico do atendimento"** com os eventos de `encounter_events`, quando houver mais tipos além da troca
  de preceptor (cada tipo novo pede migração para o CHECK `encounter_events_tipo`).

Telas: os avisos e a lista de espera ([`AGENDA.md`](AGENDA.md)):

- **Agendar a partir da vaga oferecida**: o Agendar da lista de espera abrir o Marcar com a vaga oferecida já escolhida
  (hoje a recepção escolhe o horário de novo).
- **A tela de entrada dizer "Sua sessão terminou: entre de novo" quando vem do 401**: desde a entrega 7, o 401 limpa os
  avisos e nenhum aviso entra na tela de entrada.
- **Levar a folga do rodapé** (`useFolgaDoRodape` e a variável `--folga-do-rodape`) **para `lib/`**: hoje fica em
  `components/agenda/hooks.ts`, e o diálogo, o aviso e as barras fixas dos outros módulos a importam de lá.

Suíte no navegador ([`ARQUITETURA.md`](ARQUITETURA.md), [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md), entrega 7):

- **Rodar a suíte numa verificação automática antes da publicação**: hoje ela é um passo manual
  (`npm run test:navegador`, na máquina de quem publica, [`PUBLICACAO.md`](PUBLICACAO.md)), e o repositório não tem
  verificação automática que a rode.
- **O aviso que chega depois de abrir o Marcar, pelo caminho real do conflito** (`VAGA_OCUPADA`, `COTA_ESGOTADA`): na
  suíte, os avisos do Marcar são de antes de abrir o diálogo; o aviso que chega com a camada aberta é conferido nas
  outras camadas.
- **O controle negativo da sessão dos avisos** (a saída e o 401) **por sabotagem**: provar que o teste falha quando a
  sessão não termina pede mexer no código do `useToast`.

Tipos dos testes:

- **Conferir os tipos dos testes no `npm run typecheck`**: o da raiz confere só o código (`apps/web/tsconfig.json` e
  `apps/api/tsconfig.json` incluem `src`), e o vitest tira os tipos sem conferir, então um erro de tipo num teste não
  aparece. A revisão do conjunto da entrega 7 achou 23 erros da entrega nos testes da web, já corrigidos; ficam 22
  antigos em 9 arquivos de `apps/web/test` e 40 em 21 arquivos de `apps/api/test` (fora os que vêm só de compilar os
  testes como CommonJS), em 23/12/2026. Corrigidos os antigos, criar o `tsconfig` dos testes de cada app (o da web
  estende `apps/web/tsconfig.json` e inclui `test` e `test-navegador`) e acrescentá-los ao `typecheck` da raiz.

Carga da SIGTAP (faturamento, fora do escopo da fase; [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md), entrega 7):

- **Ler o pacote sem parar o laço de eventos**: a descompactação e a contagem das linhas são síncronas; na frente, antes
  da correção da revisão, a leitura parava o laço por até uns 4 s no pior caso aceito e de 0,35 a 1,4 s no pacote real,
  e isso não foi medido de novo depois que os pares passaram a ser lidos em lotes, entre as gravações. Opção: ler num
  worker thread ou ceder a vez entre as tabelas.
- **Soltar cada parte descompactada depois de lida**: as partes lidas do zip (até 96 MiB na soma, fora do heap) ficam na
  memória até o fim da carga, e o contêiner basic tem 1 GiB. Opção: descompactar cada tabela só na vez dela, o que muda
  o contrato do `readZip`, que a carga da CID-10 também usa.
- **A mensagem do 409 de cada instituição para todas as cargas do processo**: "Outro envio da sua instituição está sendo
  recebido agora" aparece também quando a outra carga é a sincronização da SIGTAP, a carga da CID-10 ou a importação do
  legado.

## Fora do escopo da Fase 1, apontado no inventário

- App Android (Capacitor): o APK nunca foi compilado; ícone, abertura, assinatura e distribuição. Na Fase 1, tablet e
  celular são atendidos pela web responsiva.
- IA das outras frentes: auditoria das chamadas de OCR, ditado e assistente na trilha; cache do prompt do assistente do
  WhatsApp (a data e a hora no início do prompt impedem o cache); limites de uso por pessoa e por instituição.
- Ditado no navegador pela Web Speech API (no Chrome, o reconhecimento roda em servidor do Google): registrar na tabela
  LGPD ou trocar por reconhecimento local.
- Perfis configuráveis por instituição (hoje os papéis são fixos no código).
- Menu com grupos (Agenda, Atendimento, Relatórios, Administração). Na Fase 1 o menu da UNIRG ficou sem grupos: são 13
  itens para a gestão, 10 para a recepção e menos para os outros papéis ([`DECISOES-FASE-1.md`](DECISOES-FASE-1.md),
  fechamento da fase). Entra se a gestão pedir ou se o menu crescer.
- Credenciamento real na RNDS (CADSUS de verdade), que depende do e-CNPJ e do IP de saída da instituição.
