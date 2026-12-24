# Arquitetura do OmniSaúde

Este documento explica as decisões de arquitetura e onde cada parte da especificação está implementada.

## Visão geral

```
                 ┌──────────────── Web (Next.js 16) ────────────────┐
 Navegador  ───► │ telas por papel · Socket.IO · VLibras · WebRTC     │ ◄── App Android (Capacitor 8)
                 └──────────────────────────┬────────────────────────┘       mesmo front-end exportado
                                            │ HTTPS (Bearer) + WebSocket       + câmera, leitor ML Kit,
                                            ▼                                  ditado e voz nativos
 ┌────────────────────────────── API (NestJS 11) ──────────────────────────────┐
 │ guarda global (nega por padrão) → contexto Tenant + Unidade + Papel          │
 │ módulos: pacientes · agenda · recepção · triagem · clínico · farmácia ·      │
 │ leitos · POPs · faturamento · gestão · serviço social · integrações ·        │
 │ acessibilidade · plataforma · relatórios                                     │
 │ trilha de auditoria SHA-256 encadeada · outbox RNDS · eventos em tempo real  │
 └──────┬──────────────────┬──────────────────────┬─────────────────┬──────────┘
        │                  │                      │                 │
  master_auth_db     tenant_db_<id> (OLTP)   tenant_db_<id>     Redis + BullMQ ── worker
  (roteamento,       um banco por tenant     _readonly           (WhatsApp, RNDS, SIGTAP)
   licenças,         prontuário único        réplica dos
   integrações)      da rede                 relatórios
```

## Multitenancy: um banco por contratante

- **`master_auth_db`** (`packages/database/prisma/master/schema.prisma`): tenants, licenças, integrações
  (configuração + referência ao segredo) e o **catálogo de roteamento** (`tenant_databases`: host do
  primário, host da réplica, nome do banco, conjunto de credenciais). Senhas de banco não ficam no
  catálogo: `credentialsRef` aponta para variáveis do cofre/ambiente.
- **`tenant_db_<slug>`** (`prisma/tenant/schema.prisma`, 153 tabelas): todos os dados assistenciais,
  operacionais e de faturamento do contratante. Cada banco tem backup, restauração e expurgo próprios.
- **Réplica de leitura** (`tenant_db_<slug>_readonly` no catálogo): a mesma base replicada por streaming. Os
  relatórios só usam a réplica, com o papel `omni_bi_reader` (grupo `omni_bi`), que enxerga apenas as views do schema
  `bi`; os relatórios leem as `bi.rel_*`, e as views antigas do BI conversacional, que saiu na entrega 6, ficam sem uso
  (sem migração; a saída delas está no [backlog](BACKLOG-FASE-2.md)). O pool define `search_path=bi`,
  `default_transaction_read_only=on` e `statement_timeout`.
- **Roteamento dinâmico** (`packages/database/src/tenancy.ts`): `TenantConnectionManager` resolve o tenant
  no catálogo (cache de 60 s por instância, pelo slug e pelo id), abre um `PrismaClient` com o adaptador `pg` por
  banco (LRU com limite de tenants abertos) e confere o status a cada uso: um tenant suspenso perde o acesso mesmo
  com conexões abertas. `invalidate()` sobe um contador de geração, e cada chave guarda a geração da última
  invalidação: a leitura do catálogo que atravessou uma invalidação da chave lida, da outra chave (slug ou id) ou do
  catálogo inteiro devolve a quem pediu o que leu, mas não vai para o cache. O que vira dado durável a partir das
  configurações (o atesto da notificação negativa) e a tela de parâmetros da vigilância leem o banco mestre na hora;
  as outras leituras usam o cache.
- **Configurações do tenant** (`tenants.settings`, no mestre): a plataforma (`PATCH /platform/tenants/:id`) e a
  vigilância (`PATCH /vigilancia/configuracoes`) leem, mesclam o que veio sobre o que leram e gravam numa transação
  do mestre, com a linha do tenant travada (`SELECT … FOR UPDATE`); a auditoria da plataforma vai na mesma
  transação. A política de MFA grava só a chave dela, num UPDATE atômico (`jsonb_set`). Salvamentos simultâneos
  entram em fila e não se perdem; depois da gravação, o cache do catálogo é invalidado pelo slug e pelo id.
- **Criação da instituição** (`packages/database/src/provision.ts`, pela plataforma em `POST /platform/tenants` ou por
  `cli.js tenant:create`): numa só operação, cria o banco, aplica as migrações e, numa transação do banco novo com
  trava consultiva, a **unidade inicial** (com o IBGE da instituição; sem CNES, nasce com `CNES_PENDENTE` = 0000000) e
  o **primeiro gestor** (papel GESTOR lotado nela, CBO 131205 por padrão) com uma senha provisória de troca obrigatória
  no primeiro acesso. A instituição só passa a ATIVO depois disso, e o provisionamento só libera a que estava
  PROVISIONANDO (não reativa a suspensa ou encerrada). A senha aparece só na resposta (ou na saída da CLI) e não fica
  guardada. Repetir com a mesma sigla e o mesmo CNPJ completa a criação interrompida e, enquanto ninguém entrou e o
  gestor é o mesmo CPF, gera outra senha (`situacao: "senha_refeita"`); as recusas são 409 `SIGLA_EM_USO`,
  `CNPJ_EM_USO`, `INSTITUICAO_EM_USO` (alguém já entrou) e `GESTOR_DIFERENTE`. Trilhas: `tenant.criar` e
  `tenant.criar_recusado` na auditoria da plataforma (com o IP e o CPF do gestor mascarado, nunca a senha) e
  `plataforma.unidade_inicial`, `plataforma.gestor_inicial` e `plataforma.gestor_inicial_senha` na trilha encadeada da
  instituição. A instituição nova nasce com a IA (`aiEnabled`, `assistantEnabled`), a IA dos relatórios (`iaRelatoriosEnabled`), o
  simulador e o ditado clínico (`ditadoEnabled`) desligados.
- **Unidade com o CNES pendente** (`CNES_PENDENTE` = 0000000; no máximo uma, porque `units.cnes` é único): não produz.
  A geração do BPA, a exportação do e-SUS (gerar, reprocessar, baixar e enviar o lote) e o envio à RNDS (inclusive o
  teste da conexão, que consulta o CNES da unidade da sessão) recusam com 422 `CNES_PENDENTE` e a mensagem "A unidade
  <nome> está sem CNES: informe o número em Administração > Unidades ou importe do CNES." (`cnesPendente` em
  `core/errors.ts`). No envio em lote da RNDS (outbox), o documento da unidade pendente não sai: fica em ERRO com o
  motivo em `lastError` (visível em `GET /integrations/outbox` e na aba Envio à RNDS da regulação), volta a ser tentado
  depois de uma hora sem contar tentativa nem ser descartado, e sai na primeira rodada depois que o número chega; os das
  outras unidades seguem. O número entra em Administração > Unidades ou pela importação do CNES
  (`modules/admin/cnes.service.ts`): a prévia dos estabelecimentos devolve `pendente` (`{id, nome, tipo}` da unidade
  ativa sem CNES) e marca `sugestao` nas linhas ativas e sem unidade cujo nome, sem acento e em maiúsculas, tem uma
  palavra de 3+ letras em comum com o dela (sem as partículas DAS, DOS, NAS, NOS, COM e PARA); a sugestão não vem
  pré-marcada para virar unidade nova, e a unidade pendente sai da lista das que não constam no CNES. Na aplicação,
  `completarPendente` (o CNES de uma linha ativa da prévia) faz essa linha completar a unidade em vez de criar outra:
  número e dados do CNES; endereço, telefone, e-mail e horário só onde estão vazios; o nome só com `updateNames`; o tipo
  fica; o id é o mesmo, então gestor, lotações e agendas continuam. A unidade é presa (`FOR UPDATE`) e conferida na
  transação: 409 `UNIDADE_NAO_PENDENTE` se não estiver mais ativa e sem CNES, 409 `CNES_EM_USO` se o CNES escolhido já
  for de outra unidade (nada é aplicado e a prévia continua aberta); 422 para a escolha fora das linhas ativas da prévia
  ou na prévia sem unidade pendente. A unidade completada fica no resumo da importação (`unidadeCompletada`,
  `aplicado.completadas`) e na trilha (`cnes.estabelecimentos`, com `completada`). Sem `completarPendente`, a aplicação
  é a de antes.
- **Planilhas do CNES** (a prévia dos profissionais e a das equipes, lidas por `modules/admin/csv.ts`): cada registro
  vai até 65.536 caracteres (a linha, ou as linhas de um valor entre aspas com quebra) e a planilha até 30.000 linhas
  com valor (o cabeçalho conta), conferidos antes de montar os valores; acima disso, 422 `PLANILHA_INVALIDA`, com a
  linha em que o registro começa. A planilha com caractere de controle (menos TAB, CR e LF) também é recusada antes,
  com o número da linha. Depois do cabeçalho, só as células das colunas conhecidas viram texto, e a prévia lê a
  planilha uma linha por vez. As linhas da prévia vão para o armazenamento (`cnes/<slug>/importacoes/<id>.linhas`; a
  importação guarda só o marcador), e a resposta sai em bytes, com o mesmo JSON de antes; a prévia gravada antes, com
  as linhas na importação, continua aplicável até 30.000 linhas, lidas do banco em páginas (acima disso, 422
  `PREVIA_VENCIDA`, para separar a planilha em arquivos menores e fazer a prévia de novo). A prévia e a aplicação
  tomam a vez do processo ("Cargas do processo", abaixo). No teto aceito (29.999 linhas, com o nome acentuado, até
  perto dos 15 MB do corpo, também com muitas colunas por linha), medido na API compilada, com o heap de 512 MB da
  produção e três instituições conectadas, a prévia usa até uns 50 MB acima da base, e a aplicação de 29.999 linhas
  válidas uns 110; quase nada fica preso depois. Pela rota, com o heap maior dos testes, a prévia usa até uns 60 MB,
  duas ao mesmo tempo, de instituições diferentes, de uns 75 a 90, e a aplicação, com uns 40 a 50 MB vivos, deixa o heap
  subir a uns 160 a 175 antes da coleta completa.
- **Recuperação do acesso do gestor** (`POST /platform/tenants/:slug/gestores/senha`, com o token da plataforma e
  `{cpf}`): o usuário ativo com papel GESTOR (lotação ativa) e esse CPF recebe uma nova senha provisória (o mesmo
  gerador da criação, troca obrigatória), o bloqueio por senhas erradas é zerado e as sessões abertas dele são
  encerradas (`users.sessions_valid_from`, abaixo). A senha vem só na resposta. 404 `NAO_ENCONTRADO` quando a instituição
  ou o gestor não existe, sem dizer qual; 400 para CPF inválido; 403 `TENANT_INDISPONIVEL` para a instituição suspensa
  ou encerrada. Trilhas: `tenant.gestor_senha` e `tenant.gestor_senha_recusada` na auditoria da plataforma (IP e CPF
  mascarado, sem a senha) e `plataforma.gestor_senha` na trilha encadeada da instituição.
- **Módulos por instituição** (`tenants.settings.modulos`; chaves estáveis em `packages/shared/src/modulos.ts`): a lista
  dos módulos ligados; ausente ou nula quer dizer todos (a demonstração e as instituições anteriores à Fase 1).
  `MODULO_INFO` diz que itens do menu cada módulo cobre; Início, Validar documento e Minha conta ficam sempre (só pela
  permissão). `GET /auth/me` devolve `modulos` (a lista resolvida) e a web mostra o item do menu, o cartão do Início e o
  botão de POPs só com a permissão do papel e o módulo ligado (`itensDoMenu` em `apps/web/src/lib/nav.ts`; um teste
  confere que todo item do menu está num módulo ou na lista dos sempre visíveis). Na API, os relatórios recusam com o
  módulo desligado (`core/modulo.guard.ts`, 403 `MODULO_DESLIGADO`, depois da conferência da permissão); os demais
  módulos só saem do menu. A chave `bi` continua aceita, sem efeito: o BI conversacional, que aceitava SQL, saiu na
  entrega 6, e as rotas `/bi/*` não existem mais (404). O conjunto da Fase 1 (`MODULOS_FASE_1`, ou
  `--modules fase1`) é pessoas, recepção, agenda, atendimento, regulação, relatórios e administração. A plataforma
  define a lista na criação e no `PATCH /platform/tenants/:id` (`{"settings": {"modulos": [...]}}`; null volta a todos).
- **Simulador por instituição** (`tenants.settings.simulador`, padrão false): só a instituição com o indicador ligado
  usa o simulador do container (`MOCKS_URL`) nas integrações sem configuração própria. Ver *Integrações*.
- **Prontuário único na rede**: unidades (UBS, UPA, hospital, policlínica, CEO, farmácia central,
  almoxarifado) são linhas do mesmo banco; a linha do tempo do paciente (`GET /patients/:id/timeline`)
  junta atendimentos, prescrições, dispensações, exames, vacinas e agendamentos de todas as unidades.
- **Migrações**: SQL versionado gerado pelo Prisma (`0001_init`) mais scripts manuais
  (`0002_bi_e_auditoria`). O executor próprio (`src/migrate.ts`) aplica o pendente em cada banco com
  advisory lock e confere o checksum (migração aplicada não pode mudar). `cli.js migrate` percorre todos os
  tenants; `tenant:create` provisiona um banco novo, com a unidade inicial e o primeiro gestor (`--unit-name`,
  `--unit-type`, `--manager-name` e `--manager-cpf` obrigatórios; `--unit-cnes`, `--manager-email` e `--modules`
  opcionais). Cada migração vai numa transação, e o executor para na primeira que falha: as anteriores ficam, a que
  falhou volta na próxima partida, e o mestre só avança a versão do banco (`schemaVersion`) quando todas as pendentes
  entram (na partida, o log diz que o tenant segue na versão anterior). As publicadas ficam travadas pelo sha256 em
  `prisma/migracoes-publicadas.json` (o teste `migracoes-publicadas.test.ts` recusa a mudança). Por isso a entrega 7
  da Fase 1 tem duas migrações: a `0042_pendencias_da_equipe`, só com tabelas novas, que a API já usa, e a
  `0043_chave_do_nome`, que trava `patients` (até 30 s de espera) para recalcular as chaves do nome; se a `0043`
  falhar, a `0042` fica e a API funciona (a plataforma mostra a versão anterior até a `0043` entrar).

## Segurança, acesso e auditoria

- **Login por etapas** (`apps/api/src/modules/auth`): instituição + CPF + senha (scrypt nativo), 2FA TOTP
  opcional (segredo cifrado com AES-256-GCM), e escolha do **contexto ativo** (unidade + papel). O token de
  acesso carrega `tid`, unidade, papel e CBO; o banco aberto vem sempre do token, nunca do cliente. Conta
  bloqueada por 15 min após 5 senhas erradas.
- **Sessões encerradas** (`users.sessions_valid_from`, migração 0034, nula por padrão): o token guarda o segundo da
  emissão (`iat`), e o token emitido antes desse instante é recusado pela guarda (401), pela troca de contexto
  (`/auth/context`, 401 `SESSAO_ENCERRADA`), pela conferência do 2FA e pelo cadastro do 2FA pendente. Hoje só a
  recuperação do acesso do gestor pela plataforma grava o instante (truncado no segundo, como o `iat`). O WebSocket do
  tempo real não confere o usuário (como antes).
- **RBAC híbrido** (`packages/shared/src/roles.ts`): 16 papéis × 108 permissões. A guarda global nega por
  padrão: toda rota declara `@Public`, `@Authenticated` ou `@RequirePermission`. O papel `ACADEMICO` (estágio
  supervisionado) é recusado em toda rota sem `@PermiteAcademico` (`core/academico.ts`, 403 `PROIBIDO`), e nas que o
  têm o serviço só deixa o atendimento que ele conduz (`docs/ATENDIMENTO.md`). A troca de unidade/papel emite um novo
  token sem novo login.
- **Trilha de auditoria imutável** (`packages/database/src/audit.ts`): cada registro clínico ou ação
  relevante gera uma entrada com `hash = SHA-256(hash anterior | SHA-256 do conteúdo canônico | instante UTC |
  IP | operador | 2FA | ação | entidade)`. Um advisory lock transacional mantém a cadeia linear; gatilhos no
  banco bloqueiam UPDATE/DELETE/TRUNCATE da trilha e qualquer alteração de nota clínica já assinada.
  `GET /audit/verify` recalcula a cadeia e aponta a primeira entrada adulterada.
- **LGPD**: visualização de prontuário, de documentos e cada execução e exportação de relatório ficam registradas;
  recursos que enviam dados pessoais a um provedor de IA (OCR de documento, ditado estruturado) só funcionam com
  `aiEnabled` no tenant. A IA dos relatórios tem chave própria (`iaRelatoriosEnabled`, padrão false; a demonstração
  liga) e não envia linha de dado: vão o catálogo de campos de quem pede, as unidades (nome, CNES e código do sistema
  anterior) e os tipos de vaga e o pedido com CPF, CNS, telefone e e-mail mascarados (o nome digitado não é
  mascarado; a tela avisa para não escrever nomes de pacientes). O ditado clínico e o comando de voz têm chave própria
  (`ditadoEnabled`, padrão false; a carga da demonstração grava true e liga a demonstração existente sem a chave),
  porque o reconhecimento de voz do navegador envia o áudio a terceiros: `GET /auth/me` devolve
  `features.ditadoEnabled`; sem a chave, a web não mostra o botão, a dica de voz nem o aviso de indisponível (editor
  SOAP, comando de voz e o texto do Início) e `POST /clinical/soap-from-transcript` responde 403 `FUNCAO_DESLIGADA`. A
  plataforma liga no `PATCH /platform/tenants/:id`; não depende de `aiEnabled`.
- **POPs** (`modules/pops`): *hard gates* com checklist obrigatório e dupla checagem por credencial de outro
  profissional (alta vigilância, hemoderivados, antimicrobianos restritos), consumidos uma única vez pela
  administração; *soft gates* com leitura auditada.

## Fluxos clínicos

- **Recepção** (`modules/reception`, `modules/integrations/documents.service.ts`): OCR do documento (modelo
  multimodal ou texto lido no aparelho) com validação dos dígitos de CPF/CNS, cruzamento com o CADSUS (via
  RNDS) e com a base local (duplicidade por CPF/CNS ou nome + nascimento), senhas diárias com prioridade
  legal, painel de chamada por Socket.IO com texto para síntese de voz, pulseira com QR. O acolhimento de quem
  tem agendamento hoje na unidade é a chegada desse agendamento (`AgendamentosService.chegada`, `docs/AGENDA.md`).
- **ACCR** (`modules/triage`): sinais vitais, mapa topográfico da dor (frente/costas, 0–10), discriminadores,
  sugestão de cor (`suggestRiskColor`) e justificativa obrigatória quando a enfermagem classifica abaixo do
  sugerido; fila ordenada por cor e chegada com tempo-alvo por cor (sobrescrevível por tenant).
- **Prontuário** (`modules/clinical`): SOAP/evolução/odontograma em rascunho → assinatura (hash na trilha,
  produção BPA na atenção especializada, RAC no outbox da RNDS); prescrição com o copiloto clínico
  (`@omnisaude/ai-engine`: interações, alergia cruzada, função renal por CKD-EPI 2021, potássio, gestação,
  duplicidade, dose máxima) e justificativa obrigatória para alerta GRAVE; linhas de cuidado por CID-10/
  CIAP-2 com exames SIGTAP; ditado estruturado em SOAP; comandos de voz; atestado.
- **Assinatura ICP-Brasil** (`modules/signatures`): certificado A1 do profissional (PKCS#12) conferido
  (CPF do campo 2.16.76.1.3.1 igual ao da conta, validade, uso de chave, cadeia até as raízes da ICP-Brasil
  embarcadas) e guardado cifrado com a `DATA_KEY`; a senha é pedida a cada assinatura. O documento (registro
  do prontuário, receita, atestado) vira PDF (pdf-lib) e recebe uma assinatura PAdES (CMS/CAdES-BES com
  signing-certificate-v2, SHA-256/RSA) montada em ASN.1 puro; o PDF vai para o R2 e fica em `signed_documents`
  (hash SHA-256). O validador lê qualquer PDF: resumo, assinatura, certificado declarado, cadeia e se a
  assinatura cobre o arquivo todo; não consulta LCR/OCSP (revogação fica para o validador do ITI).
- **Farmácia** (`modules/pharmacy`): NF-e com De-Para e bloco `<rastro>` obrigatório, transferências com
  dupla conferência, unitarização com Datamatrix GS1, dispensação FEFO e controlados da Portaria 344,
  administração beira-leito com os 5 certos (baixa definitiva do estoque no ato), logística reversa.
- **Leitos/NIR** (`modules/beds`): censo em tempo real, internação com isolamento compatível,
  transferência e alta com sumário enviado à RNDS.

## Integrações

**Simulador por instituição** (`modules/integrations/integration-config.service.ts`): a configuração de cada
integração vem de `tenant_integrations` (no mestre, com o segredo referenciado por nome de variável) e, sem ela, dos
padrões do container. Com `tenants.settings.simulador` ligado (só a demonstração: a carga grava `true` ao criá-la e liga
a demonstração já existente que não tem a chave), os padrões são o simulador do container (`MOCKS_URL`) para RNDS e
CADSUS, WhatsApp, PEC do e-SUS e SEFAZ, e as URLs e credenciais reais do container não valem para ela: a demonstração
nunca fala com o serviço real. Com o indicador desligado (as instituições novas), valem a configuração própria ou as
variáveis reais do container, e o simulador nunca é chamado; sem nenhuma, a integração diz que não está configurada
(CADSUS 503 `CADSUS_INDISPONIVEL`, consulta à SEFAZ 503 `SEFAZ_NAO_CONFIGURADA` com o upload do XML como
contingência, RNDS e PEC com `configured: false`, webhook do WhatsApp 404 `WEBHOOK_NAO_CONFIGURADO`). A troca pela
plataforma (`PATCH /platform/tenants/:id` com `{"settings": {"simulador": true|false}}`) vale sem reiniciar a API: na
mesma instância na hora, nas outras em até 60 s (cache do catálogo).

| Integração | Onde | Como |
|---|---|---|
| RNDS (HL7 FHIR R4) | `packages/fhir`, `modules/integrations/rnds.service.ts` | Outbox transacional; o job monta o Bundle (RAC, imunização, dispensação, sumário de alta), valida e envia com mTLS (certificado e-CNPJ do estabelecimento), backoff exponencial e descarte de erros permanentes; o documento da unidade com o CNES pendente espera o número, com o motivo no erro do envio (ver *Unidade com o CNES pendente*). Token em `GET /api/token`, cabeçalhos `X-Authorization-Server` (token) e `Authorization` (CNS do solicitante), endereços oficiais por ambiente e UF (`rndsEndpoints`); teste de conexão e situação em Administração > Integrações (`docs/RNDS.md`) |
| CADSUS | `packages/fhir/src/cadsus.ts` | Consulta `Patient` na RNDS por CPF/CNS |
| WhatsApp Business (Cloud API) | `packages/messaging`, `modules/integrations/messaging.service.ts` | Confirmação 48h antes com botões; lembretes de adesão; janela de silêncio 22h–06h (adiado para 06h01); webhook com HMAC |
| SEFAZ (NF-e) | `modules/pharmacy` | Consulta de notas destinadas (mock REST em desenvolvimento) e upload de XML como contingência |
| e-SUS APS (LEDI 8.7.0, Thrift) | `packages/esus`, `modules/esus` | Esquema gerado dos `.thrift` oficiais, TBinaryProtocol próprio (sem dependência em produção), montagem das fichas a partir dos registros, validação prévia com as regras do dicionário, lotes com `.esus` em zip e envio pela API do PEC; a unidade com o CNES pendente não gera, não reprocessa, não baixa nem envia (`docs/ESUS.md`) |
| Indicadores da APS (componente de qualidade) | `packages/shared/src/aps-indicadores.ts`, `modules/indicators` | Fichas dos 15 indicadores, pesos, faixas e valores em código compartilhado; apuração mensal por equipe a partir de registros assinados, classificação de risco, exames, vacinas, produção e condições; lista nominal auditada; projeção do repasse (`docs/INDICADORES-APS.md`) |
| Programas da APS e estratificações | `packages/shared/src/aps-programas.ts`, `modules/programs` | Programas com ações programáticas, calendário vacinal e agenda de puericultura, intervalos do pré-natal, vigências do Bolsa Família, previsão de alta de TB/hanseníase; instrumentos (risco gestacional, pé diabético, M-CHAT-R) com pontuação em código compartilhado; listas auditadas ligadas à busca ativa (`docs/PROGRAMAS-APS.md`) |
| Vacinas | `packages/shared/src/vacinas.ts`, `modules/vaccines` | Calendário Nacional por grupo e estratégia com aprazamento em código compartilhado; sala de vacina com baixa do lote (estoque da farmácia), RIA para a RNDS com os códigos do e-SUS, certificado em PDF (assinável pelo módulo de assinaturas), faltosos e agenda (`docs/VACINAS.md`) |
| App do ACS | `packages/shared/src/acs.ts`, `modules/acs`, `apps/web/src/lib/acs-store.ts` | Papel ACS; território por equipe/microárea; operações de campo (pessoa, domicílio, visita) com `clientId` e sincronização idempotente (`field_sync_ops`, `home_visits`); fila e cache no IndexedDB, service worker das telas, mapa Leaflet; produtividade; ficha de visita domiciliar no e-SUS; visitas nos indicadores e programas (`docs/ACS.md`) |
| Regulação ambulatorial | `packages/shared/src/regulacao.ts`, `modules/regulation` | Protocolos de encaminhamento por especialidade e procedimentos regulados em código compartilhado; solicitação a partir do atendimento com verificação do protocolo, prioridade e prazo-meta; fila única ordenada; decisão do regulador com histórico, anexos, tempo real e devolutiva ao cidadão por WhatsApp; prestadores com contrato e tetos, PPI/cotas consumidas na autorização; agendamento regulado na agenda do executante (pelo `AgendamentosService` de `modules/agenda`, canal `REGULACAO`, com confirmação e remarcação pelo WhatsApp) e tempos médios (`docs/REGULACAO.md`) |
| TFD e transporte sanitário | `packages/shared/src/tfd.ts`, `modules/tfd`, `modules/transport` | Processo de TFD com laudo, protocolo, transições com eventos e auditoria, ajuda de custo calculada em código compartilhado, PDFs (`signatures/pdf`), devolutiva WhatsApp (`integrations/messaging`); frota, motoristas, rotas, viagens e passageiros com regras de lotação, acessibilidade e CNH, roteiro do dia e indicadores; a reserva do TFD reaproveita `TransportService.adicionarPassageiro` (`docs/TFD-TRANSPORTE.md`) |
| Central de leitos e AIH | `packages/shared/src/leitos.ts`, `modules/bed-regulation` | Solicitação de vaga com NEWS2 e prioridade sugerida em código compartilhado; fila, análise, segunda avaliação, autorização com reserva de leito (`BedsService.reservar`/`liberarReserva`), transferência e internação pelo fluxo do censo (`BedsService.admit` com `bedRequestId`); mapa da rede a partir do censo de cada unidade; eventos em tempo real por unidade e por tenant; AIH com faixas numéricas, dígito verificador e número gravado na internação para o espelho do faturamento; PDFs via `signatures/pdf` (`docs/REGULACAO-LEITOS.md`) |
| Regulação na RNDS | `packages/shared/src/rnds-regulacao.ts`, `packages/fhir/src/builders/regulation.ts`, `modules/integrations/rnds-regulacao.ts`, `modules/regulation/regulation-rnds.service.ts` | Mapeamento das situações para o MIRA e invariantes em código compartilhado; construtor do RIRA (Composition RA + Appointment + ServiceRequest + Condition) no pacote FHIR, conferido com o guia oficial; outbox `RNDS_REGULACAO` gravado nas transições da regulação ambulatorial, da central de leitos e da internação pelo censo; documento montado no envio pelo `RndsService`, com `relatesTo replaces` do anterior; conferência (painel, documentos, prévia validada, reenvio, carga inicial) na aba Envio à RNDS (`docs/RNDS.md` §6) |
| App do cidadão | `packages/shared/src/cidadao.ts`, `modules/citizen`, `apps/web/src/app/cidadao`, `apps/web/src/components/citizen` | Token com estágio `citizen` (sub = paciente) emitido após código de uso único (hash em `citizen_access_codes`; WhatsApp 10 min ou recepção 24 h); guard global só libera rotas `@CitizenRoute()` para esse token e nega os demais; leitura dos mesmos registros da rede (agenda, exames, vacinas, farmácia, regulação, TFD, fila) com nomes e máscaras pensados para o cidadão; confirmação e cancelamento pelo `AgendamentosService` (canal `APLICATIVO`; a vaga volta à lista de espera); telas fora do grupo `(app)` com armazenamento e cliente HTTP próprios (`docs/CIDADAO.md`) |
| Assistente do WhatsApp | `packages/ai-engine/src/assistant.ts`, `modules/assistant`, `apps/web/src/app/(app)/assistente` | Webhook do WhatsApp entrega textos e botões `ASSIST:*` ao `AssistantService`; identificação pelo telefone só com WhatsApp autorizado; leitura por regras (menu e palavras-chave) sempre, modelo com saída estruturada (zod) quando a IA está ativa; sinais de alerta por regra prevalecem (emergência); dados e transações vêm do `CitizenService` e do `AgendamentosService` (canal `WHATSAPP`; mesmas regras de cota, confirmação e cancelamento); conversas e mensagens em tabelas próprias; passagem para atendente com aviso em tempo real e resposta humana pelo mesmo número (`docs/ASSISTENTE-WHATSAPP.md`) |
| Ouvidoria, satisfação e Meu SUS Digital | `packages/shared/src/ouvidoria.ts`, `modules/ombudsman`, `modules/integrations/meu-sus-digital.ts` | Manifestação com protocolo e prazo legal (30 dias, prorrogação única) em código compartilhado; tramitação com eventos e auditoria; identidade oculta nas anônimas; canais app, WhatsApp (assistente) e balcão; aviso ao cidadão por modelo de WhatsApp; pesquisa de satisfação criada no encerramento do atendimento e respondida por botão do WhatsApp (assistente) ou pelo app; resumo do Meu SUS Digital calculado do outbox da RNDS por pessoa (`docs/OUVIDORIA.md`) |
| Vigilância: notificação compulsória | `packages/shared/src/vigilancia`, `scripts/vigilancia`, `modules/vigilancia` | Catálogo da LNNC gerado do compilado oficial (extrator de tabela HTML + curadoria) e gravado por instituição com versões nacional, estadual e municipal e retrato na data; de-para CID-10/CIAP-2 por prefixo mais longo; semana epidemiológica e prazos (24 h, 7 dias, repasse 24 h) em código compartilhado; gatilho depois do commit em `ClinicalService.signNote`/`close` e `BedsService.admit`, protegido (falha auditada) e recuperado pela tarefa `vigilancia` a cada 5 minutos, que também escala ao plantão por modelo de WhatsApp sem dado pessoal e marca prazo vencido; idempotência por índice único parcial (atendimento, agravo); ficha FIN do Sinan Net v5 como retrato JSON; sigilo por agravo com auditoria de leitura; plantão nas configurações do tenant (banco mestre) (`docs/VIGILANCIA.md`) |
| Vigilância: saída para os sistemas oficiais e REL | `packages/shared/src/vigilancia/{sistemas,srag,exames}.ts`, `modules/vigilancia/{saida,catalogo}.service.ts`, `packages/fhir/src/builders/rel.ts` | Rotas agravo → sistema em tabela com vigência (semeada das notas técnicas, nova vigência fecha a anterior); fila de digitação como estado da notificação (`entry_status`), número oficial com índice único parcial por sistema (exceto Sinan Net, conferido na aplicação pela chave número + data + município + agravo, sob advisory lock); espelho, PDF e CSV gerados de uma única lista de linhas na ordem da FIN v5; encerramento validado em código compartilhado com a numeração do sistema de destino; resultado de exame qualitativo dispara a notificação depois do commit e o REL pelo outbox `RNDS_REL` (Bundle document REL 3.2.1 validado antes do envio); comunicação policial com PDF sem cabeçalho do paciente salvo modelo que o peça (`docs/VIGILANCIA.md`) |
| Território georreferenciado | `packages/shared/src/territorio/{geo,regras}.ts`, `modules/territorio`, `modules/vigilancia/mapa.service.ts`, `components/territorio` | Geometria em TypeScript (ponto no polígono com buracos, distância à borda em metros pela latitude local, área, sobreposição) porque o PostGIS exige superusuário no PlanetScale; contorno GeoJSON normalizado em `jsonb` com caixa envolvente e centro indexados para a busca por caixa; vínculo imóvel → quarteirão com tolerância de 15 m e índice em grade no lote; leitura de shapefile com `shapefile` + `fflate` e reprojeção com `proj4` (SIRGAS 2000 graus e UTM; SAD69 recusado); prévia guardada no armazenamento e aplicada com estado (`PREVIA` → `APLICANDO` → `APLICADA`); geocodificação só local pelo CNEFE com precisão ordenada que nunca piora; configuração (numeração, raio) nas configurações do tenant; mapa de casos com escopo e sigilo da notificação e auditoria (`docs/TERRITORIO.md`) |
| Endemias: ACE em campo e bloqueio | `packages/shared/src/endemias.ts`, `modules/endemias`, `lib/ace-store.ts`, `components/endemias`, `app/(app)/campo-ace` | A notificação avisa um ouvinte depois do commit (`NotificacaoService.aoMudarNotificacao`, sem dependência circular; as mudanças que não mexem na ordem não avisam) e o `BloqueioService` compara o retrato do caso e só então decide sob trava consultiva (`pg_try_advisory_xact_lock` com poucas tentativas curtas fora da transação; ocupada, desiste e a varredura liga depois), relendo a notificação dentro da trava: o caso entra numa ordem ativa (até 2× o raio e 7 dias, sem cadeia) ou abre outra, e ordens que passam a agrupar são unidas inteiras (`mergedIntoId`). O recálculo trava a linha da ordem (`FOR UPDATE`) e só muda a situação entre aguardando e aberta. O território expõe um registro de ouvintes de posição (`TerritorioService.aoMudarPosicaoImovel`/`imoveisPosicionados`), chamado ao posicionar, geocodificar, religar a malha e no GPS das visitas do ACS e do ACE, que reavalia os casos na hora; varredura a cada 5 min (job `endemias`) recupera falhas. O evento `endemias:ordem` vai só para a sala das endemias no WebSocket. O app do ACE tem banco próprio no IndexedDB (`omnisaude-campo-ace`: fila presa ao usuário e à lotação, pacote, histórico, tubitos), em que ler e regravar a fila, o histórico e o pacote é sempre uma transação só (`BancoLocal.atualizarVarios`); cada registro da fila tem a versão (sobe a cada correção) e a versão enviada sem resposta (`semResposta`, posta antes do POST), para que a DUPLICADA de outra versão seja tomada como da que o servidor gravou; a sincronização valida cada operação sozinha (`campo.schema.ts`), grava a entidade, o `field_sync_ops` e a baixa do larvicida numa transação (saldos travados na ordem dos lotes, `client_id` único e índice parcial único no movimento de estoque, então o reenvio simultâneo volta como DUPLICADA), repete no servidor as falhas passageiras (`erros-banco.ts`) e devolve TENTAR_DE_NOVO se continuarem; a baixa sem saldo não aborta a transação (`tryDebit`) e fica pendente. Produção e pendências são somadas no banco. A visita vira a ficha de visita do e-SUS (tipo 8) por agente, CBO e dia, e `esus_record_items` registra em que ficha foi cada registro para nenhum sair em dois lotes (`docs/ENDEMIAS.md`, `docs/ESUS.md`) |
| Vigilância: consolidação e detecção de surto | `packages/shared/src/vigilancia/{agravos-sinan,diagrama,contingencia,surto,negativa,api-*}.ts`, `modules/vigilancia/{importacao,conciliacao,consolidado,diagrama,populacao,contingencia,surto,negativa}.*`, `modules/vigilancia/importacao/`, `components/consolidacao` | Migração 0031 (SQL à mão) com 17 tabelas. Importação: `official_imports` (o envio: situação PROCESSANDO, PREVIA, APLICADA, DESCARTADA, FALHOU ou SUBSTITUIDA, com CHECKs de coerência; arquivos detectados, com o CNES do arquivo do e-SUS de um estabelecimento só (o mesmo critério da cobertura dos ausentes, arquivo por arquivo), contagens, prévia e payload normalizado em linhas com gzip, gravado em fatias, que some ao aplicar, descartar ou expirar; etapa e sinal de vida do trabalho em segundo plano, erro e resultado da aplicação, com a cobertura dos ausentes que ela usou (`apply_result.cobertura`, uma entrada por arquivo, com o tipo do arquivo: a substituição do mesmo arquivo a consulta para saber se outra aplicação confirma um ausente, e a base consolidada e a conciliação leem dela o que cada arquivo cobre, com `files[]` só na aplicação gravada sem ela; a API não a mostra); índice único parcial no SHA-256 e no período declarado, só na APLICADA: o mesmo arquivo aplicado de novo com outro período substitui a aplicação anterior, que vira SUBSTITUIDA, com `superseded_by` apontando a nova), `official_records` (registro oficial único por sistema, tipo e chave natural; mescla campo a campo guiada por `data._fontes`; ausente marcado com `absent_since` e a importação que o marcou (`absent_import_id`, com índice parcial; a CHECK `official_records_ausencia` exige os dois juntos), em vez de apagar; uma notificação casa com um registro só, por índice único parcial; índices na última importação, em sistema + tipo + data e no número sem zeros, com a mesma expressão da conciliação) e `official_record_rejections` ("não é o mesmo caso"). Diagrama: `population_estimates` (ano, nível, território, fonte e versão; chave única com COALESCE no território), `diagram_settings` (receita por agravo como dado) e `control_channels` (canal congelado com versão; um ativo por agravo, território e ano). Contingência: `contingency_plans` (definição em jsonb; um vigente por escopo; versão única no escopo; a mesma trava consultiva do escopo na criação, na edição e na vigência; CHECK de vigência), `contingency_activations` (um aberto por plano e território; CHECK de vigência), `contingency_inputs` e `contingency_action_items`. Surto: `outbreaks` (numeração AAAA/NNNN com trava do ano), `outbreak_cases`, `outbreak_events` e `outbreak_dismissals`. Negativa: `notifying_units` (um período aberto por unidade; semeado na migração; `next_removed_at` marca o último período quando a desativação apagou o planejado), `notifying_unit_responsibles` e `negative_reports` (um ATESTADA por unidade e semana; o prazo usado no atesto em `deadline_at`, obrigatório). Regras puras em código compartilhado (funções do Excel em precisão total, avaliação do plano, aglomerados, grade); leitura em fluxo (zip pelo diretório central, com teto de 1.000 entradas conferido antes de montar a lista e tamanho real e CRC conferidos; uma parte por tipo de arquivo em cada registro; CSV e DBF em pedaços, com o código de página do DBF pelo byte 29 e o caractere de controle das células, dos campos e dos nomes do zip trocado por espaço, com aviso; registros normalizados num arquivo temporário; tetos de 150 MB descompactados e 400 mil registros por envio); detecção do tipo pelo conteúdo; uma prévia ou aplicação por vez no processo, em segundo plano depois de 20 s (202 e acompanhamento sem a prévia nominal, sinal de vida a cada 15 s com `FOR NO KEY UPDATE SKIP LOCKED`, que não espera a trava das chaves estrangeiras dos registros gravados, trabalho interrompido reconhecido pelo sinal parado); antes de ler o corpo cru (abaixo), 409 IMPORTACAO_OCUPADA quando o tenant tem outra importação viva e IMPORTACAO_SERVIDOR_OCUPADO quando a vez do processo está com a importação de outro tenant (conferida de novo depois do corpo), o tenant já tem um arquivo na memória ou o processo já tem 2 (as cargas do processo, abaixo); gravação por SQL com parâmetro JSON (inserção e UPDATE em lote por `jsonb_to_recordset`), porque o runtime do Prisma 7 guarda os argumentos das últimas 100 chamadas; conciliação, listas e resumo em SQL paginado; base consolidada agregada no banco (GROUP BY) com a cobertura por SE e os quarteirões localizados em lote (`LocalizadorService.quarteiroesDosPontos`: duas consultas e ponto no polígono em memória, com os mesmos 200 candidatos, na mesma ordem, e o mesmo resultado da consulta de um ponto, `docs/TERRITORIO.md`); aplicação numa transação com as travas consultivas da importação e da conciliação, nessa ordem (a cadeia completa está abaixo); a confirmação da notificação e a tarefa `vigilancia` reconciliam os atestos e expiram as prévias, e a tarefa roda a conciliação automática (trava tentada, sem espera) (`ModuleRef`, sem dependência circular) (`docs/VIGILANCIA.md`) |
| DATASUS SIGTAP / BPA | `modules/billing` | Leitura do pacote oficial (zip + layouts), sincronização no primeiro dia útil, crítica pré-glosa, BPA-I/BPA-C no layout oficial de exportação (`bpa-layout.ts`, com CPF do indivíduo e situação de rua; recusa a unidade com o CNES pendente) e conferência de arquivos BPA (`validateBpaFile`) |
| Claude (Anthropic) | `packages/ai-engine/src/llm` | Saídas estruturadas (zod), fallback em recusas, modelo configurável |
| Cloudflare R2 | `apps/api/src/core/storage.service.ts` | API S3; SHA-256 conferido na leitura |
| VLibras / WebRTC | `packages/accessibility`, `modules/accessibility` | Widget oficial; central de intérpretes e sinalização WebRTC por Socket.IO |
| Pessoas: cadastro, busca, óbito e situação (Fase 1) | `packages/shared/src/pessoa.ts`, `modules/patients`, `app/(app)/pessoas`, `components/patients`, `components/shell/busca-global.tsx` | Migração 0032 (SQL à mão, só colunas novas em `patients`): situação com motivo, óbito com fonte e autor, responsável legal, código do sistema anterior único por origem, telefones fixo e de recado, ponto de referência e as chaves de busca do nome social e da mãe calculadas por gatilho (`omni_chave_nome`; desde a `0043_chave_do_nome`, com a regra de `personNameKey`, a decomposição Unicode, que exige o banco em UTF8). Regras e mensagens em código compartilhado (as mesmas na API, 400 com o campo, e na tela); busca rápida de até 20 e lista paginada; o registro do óbito cancela agendamentos, mensagens agendadas e lista de espera na mesma transação, e a agenda recusa a pessoa falecida (`PACIENTE_FALECIDO`) (`docs/PESSOA.md`) |
| Migração do legado (Fase 1) | `packages/shared/src/migracao.ts`, `modules/migracao`, `components/migracao` | Migração 0033 (SQL à mão): `legacy_imports` (arquivo com gzip em fatias até a aplicação, estrutura, mapeamento, contagens, prévia, progresso, resultado e conferência, com CHECKs de coerência e uma APLICANDO por entidade e sistema por índice único parcial), `legacy_links` (vínculo origem → destino com o hash e os valores da última importação) e `legacy_import_mappings`. Leitura de CSV e XLSX pela interface `TabelaLida`; prévia e aplicação em segundo plano depois de 15 s, com sinal de vida; lotes de 250 linhas numa transação cada, com cursor (retomável) e INSERT por parâmetro JSON; conferência origem × destino; permissão `migracao.importar`. Desde a entrega 7: o XLSX passa por um leitor de zip próprio (`leitura/zip.ts`: cada parte descompacta só até o tamanho que declara, e a soma declarada vai até 400 MB) e por uma leitura com tetos (linhas, colunas, tamanho da linha e do texto, e as strings compartilhadas guardadas fora do heap; 422 `ARQUIVO_RECUSADO`); os exemplos e os cabeçalhos escondem o CPF e o CNS (`esconderDocumentos`) e os exemplos são apagados no fim da importação; cada leitura do detalhe vai para a trilha; e a tarefa periódica `migracao` expira de hora em hora a importação parada há mais de 7 dias (`docs/MIGRACAO.md`) |
| Agenda: Gerar Agenda, Manutenção e Agendamentos (Fase 1) | `packages/shared/src/agenda.ts`, `packages/shared/src/agenda-api.ts`, `modules/agenda`, `modules/reception`, `app/(app)/agenda`, `components/agenda` | Migração 0036 (SQL à mão): 10 tabelas novas (`slot_types`, `schedule_versions`, `schedule_rule_quotas`, `schedule_rule_requesters`, `schedule_days`, `schedule_day_requesters`, `holidays`, `schedule_block_events`, `appointment_events`, `patient_records`) e colunas novas em `units` (unidade externa, CNES provisório), `schedules`, `schedule_rules`, `schedule_blocks`, `appointments` e `encounters` (um atendimento por agendamento), com a conversão do que existia sem perda. Grade versionada com vigência, turnos de hora marcada ou fichas, cotas por tipo e reservas por solicitante; linha do dia materializada (`schedule_days`), que é o retrato do AG04 e a trava da marcação (`FOR UPDATE`, na ordem agenda, pessoa, agendamentos, dias, lista de espera, com a agenda e a grade relidas depois da trava; índice único parcial da posição como última defesa); feriados nacionais calculados e cadastrados, bloqueios e ausências com histórico; afetados calculados na hora, com remanejamento e cancelamento em lote; histórico do agendamento (`appointment_events`, base do AG08) com usuário, papel, unidade, canal e motivo (CHECK). 50 rotas no catálogo `ROTAS_AGENDA` (48 em `/api/agenda`, em quatro controladores, e 2 em `/api/regulacao/solicitacoes/:id`), conferidas contra os controladores nos testes; permissões `agenda.ler`, `agenda.marcar`, `agenda.gerir` e `agenda.encaixar`; toda rota age na unidade da sessão. Regulação, assistente do WhatsApp e aplicativo passam pelo `AgendamentosService`, e o óbito e a importação, pela trava e pelo registro de eventos do módulo (`VagasService`, `agenda/eventos.ts`); o acolhimento da recepção (`POST /api/reception/check-in`) é a chegada do agendamento de hoje (409 `AGENDADOS_HOJE` quando a recepção precisa escolher). Tarefa `agenda` de hora em hora (BullMQ, temporizador local e Cron Trigger do Cloudflare pelo `tick`); comprovante impresso ou em PDF (`pdf-lib`); importação do legado (agendas, cotas do dia, agendamentos) pelo motor da migração (`docs/AGENDA.md`) |
| Atendimento e Encaminhamentos (Fase 1) | `packages/shared/src/atendimento.ts`, `packages/shared/src/atendimento-api.ts`, `modules/atendimento`, `modules/gerar-atendimentos`, `modules/encaminhamentos`, `modules/clinical`, `app/(app)/atendimento`, `app/(app)/atendimentos`, `app/(app)/encaminhamentos`, `components/atendimento`, `components/gerar-atendimentos`, `components/encaminhamentos` | Migração 0038 (SQL à mão; a 0035 fica sem uso): 5 tabelas novas (`cid10`, `day_closings`, `referral_destinations`, `referrals`, `referral_events`) e colunas novas em `user_assignments` (preceptor habilitado e preceptor padrão), `encounters` (código de exibição, registro, realizado, quem encerrou, cancelamento, chegada desfeita, acadêmico, motivo da data passada e código do legado), `clinical_notes` (acadêmico, envio, devolução e validação), `production_records` (chave estrangeira do atendimento, registro de origem e origem do lançamento) e `sigtap_procedures` (chave de busca gerada, `omni_chave_busca`), com o evento `CHEGADA_ANULADA` e o canal `ENCAMINHADO` nos CHECKs da agenda e o catálogo de destinos já com as 13 especialidades que têm protocolo, como destinos externos. O realizado (`realized_at`: encerrado com registro assinado e nada com o preceptor) é mantido por gatilhos do banco em todo caminho (`omni_realizado_em`); o código do atendimento (`encounters.code`) é o "Código do Atendimento" do AG09. Papel `ACADEMICO`: só o atendimento que conduz (LGPD, art. 6º, III), sem busca de pessoas, linha do tempo nem prontuário fora dele; o registro vai ao preceptor habilitado na lotação, que confere, devolve ou valida e assina (passa a ser o autor), e o atendimento só conta como realizado depois disso. Gerar atendimentos: chegada em lote dos agendados do dia (cada uma na sua transação, pela chegada da agenda) e fechamento do dia (as faltas; idempotente, em `day_closings`). Encaminhamento interno marca na agenda de outra especialidade da instituição (canal `ENCAMINHADO`); o externo sai com a guia de referência para a regulação municipal (PDF compacto, `encaminhamentos/guia.ts`) e fica para o acompanhamento; a regulação própria (REG-1 a REG-4) continua, e a chave `regulacaoEnabled` a tira do menu e do atendimento. Documentos em PDF sem certificado (receita, pedido de exames, atestado e comprovante de comparecimento, `atendimento/documentos.service.ts`; a recepção vê e imprime só o comprovante; o registro com data passada leva "Registrado depois" no rodapé); CID-10 carregada do arquivo oficial do DATASUS; CID principal do encerramento só do médico e da equipe multiprofissional. 39 rotas no catálogo `ROTAS_ATENDIMENTO` (28 em `/api/atendimento`, em três controladores, e 11 em `/api/encaminhamentos`, em dois) e 16 rotas existentes que mudam (`ROTAS_ALTERADAS`), conferidas contra os controladores nos testes; 9 permissões novas (`atendimento.gerar`, `atendimento.cancelar`, `atendimento.data_passada`, `prontuario.encerrar_proprio`, `prontuario.validar`, `encaminhamento.ler`, `encaminhamento.registrar`, `encaminhamento.acompanhar` e `encaminhamento.destinos`); toda rota age na unidade da sessão. Importação do histórico (atendimentos e encaminhamentos) pelo motor da migração (`docs/MIGRACAO.md`); desenho, regras, telas e impacto nos relatórios em `docs/ATENDIMENTO.md`. Desde a entrega 7: a migração `0042` cria o histórico do atendimento (`encounter_events`, por ora só a troca de preceptor, com o motivo, na mesma transação da troca); a guia de referência liga a opção `assinaturaComORodape` do `renderDocument` (a assinatura não se separa do rodapé); o acompanhamento do encaminhamento externo recusa as datas antes do dia da emissão; e a carga da CID-10 lê o zip com teto (16 MB na soma declarada, até 100.000 linhas por planilha) |

- **Corpo cru dos envios** (`apps/api/src/core/raw-body.ts`): o zip da SIGTAP enviado cru (até 60 MB) e as
  exportações oficiais da vigilância (até 95 MB) são lidos fora dos parsers JSON e texto do `main.ts`. Com
  Content-Length, o tamanho acima do limite dá 413 antes de ler qualquer byte, e o Buffer é alocado uma vez, no
  tamanho declarado; mais bytes que o declarado dão 400 ENVIO_INVALIDO, e o fim antes do declarado (ou o cliente que
  cai) dá 400 ENVIO_INCOMPLETO ("O envio chegou incompleto. Envie o arquivo de novo."). Sem Content-Length (envio em
  pedaços), os pedaços são juntados até o limite (acima dele, 413). Sem pedaço novo por 30 s, 408 ENVIO_PARADO ("O
  envio parou de chegar. Envie o arquivo de novo."). Nos erros com o corpo pela metade, a resposta sai com
  `Connection: close`, o resto do corpo não é lido e a conexão é derrubada em até 5 s. O webhook do WhatsApp continua
  com o `rawBody` do Nest, para conferir a assinatura (HMAC). O ingress do k8s aceita corpos de até 100 MB.
- **Cargas do processo** (`CargasDoProcesso`, no mesmo arquivo): um contador só, dividido entre a importação da
  vigilância, a carga da SIGTAP (o upload e a sincronização, também a da tarefa mensal), a carga da CID-10, a
  importação do legado (o envio, a prévia e a aplicação) e as prévias e aplicações do território (CNEFE, GeoJSON e
  shapefile) e das planilhas do CNES (profissionais e equipes), com no máximo 2 cargas na memória do processo, de
  qualquer tenant, e 1 por tenant, contando todas. Quem lê um arquivo de corpo cru reserva a carga antes de ler o
  corpo (a sincronização da SIGTAP, antes de baixar); no teto, 409 IMPORTACAO_SERVIDOR_OCUPADO sem ler o corpo (o Node
  descarta o resto), com "O servidor está
  recebendo ou processando outros envios agora. Tente de novo em instantes." (processo) ou "Outro envio da sua
  instituição está sendo recebido agora. Tente de novo quando ele terminar." (tenant, também quando a outra carga é uma
  sincronização). No `POST /api/billing/sigtap/import`, a ordem é o 413 pelo Content-Length acima de 60 MB e depois a
  reserva (também no envio em JSON, `{ fileBase64 }`), que fica presa até a carga das tabelas acabar e sai em qualquer
  resposta; a tela do faturamento mostra a mensagem da API. Na sincronização, a reserva fica no serviço (vale também
  para a tarefa mensal) e sai no fim, com a carga feita ou não; recusada, fica o ERRO "Não iniciada: …" no histórico (a
  tarefa mensal só sincroniza no primeiro dia útil; se ela não concluir, a carga do mês fica para a tela). O download
  tem o mesmo teto de 60 MB (`SIGTAP_ZIP_MAX_BYTES`), pelo Content-Length ou pedaço a pedaço, em até 120 s. A leitura do
  pacote tem tetos (`billing/sigtap-parser.ts`): só as partes que a leitura usa são descompactadas, com o tamanho
  declarado de cada uma e da soma conferido antes e sem entradas que dividem bytes; as linhas de cada tabela são
  contadas antes de virar texto, cada linha e a soma das larguras do layout vão até 4.096 caracteres, e as linhas ×
  colunas do layout também têm teto. Fora deles, 422 SIGTAP_INVALIDA, antes do banco, tanto no upload quanto na
  sincronização. A gravação lê os pares em lotes de 2.500; no pior caso aceito, a carga inteira fica em uns 146 MB de
  heap acima da base. Na importação da vigilância, a carga fica presa enquanto o arquivo está na memória (o corpo e a
  leitura em segundo plano). Assim, duas cargas do mesmo tenant (a carga da SIGTAP e a importação da vigilância, por
  exemplo) não correm ao mesmo tempo. O território e as planilhas do CNES tomam a vez durante o serviço e a soltam no
  fim, com qualquer resposta; duas dessas cargas, de instituições diferentes (as aplicações das planilhas, de prévias
  feitas depois da correção 7.1), cabem junto com o orçamento do PDF ([`RELATORIOS.md`](RELATORIOS.md), "A conta do
  teto").
- **Filtro global de erros** (`apps/api/src/core/errors.ts`): o `DomainError` responde com o status, o código e a
  mensagem dele, e a `HttpException` com o status e a mensagem; o P2002 do Prisma, 409 DUPLICADO "Registro duplicado";
  o P2025, 404 NAO_ENCONTRADO. O impasse (40P01) e a falha de serialização (40001) do Postgres respondem 409
  OPERACAO_SIMULTANEA "Outra operação alterou os mesmos dados ao mesmo tempo. Tente de novo em instantes.", sem
  `details`: o banco desfez a transação, e repetir resolve. O código é lido em cada forma em que o erro chega: o
  Prisma 7 com o adaptador do pg (P2010 na consulta crua, P2034 na do modelo, com o código em
  `meta.driverAdapterError.cause.originalCode` e o tipo `TransactionWriteConflict`), o P2010 do motor antigo
  (`meta.code`), o erro do adaptador solto e o do pg puro (`code`). A transação interativa que vence esperando a vez
  numa trava (o P2028 do Prisma com o prazo e o tempo gasto em `meta`, acusado no comando seguinte, quando a trava sai)
  responde o mesmo 409; o P2028 sem eles (a transação que não começou no prazo, a já encerrada) continua 500. O impasse
  não sai como erro no log, e sim como aviso ("Operação desfeita pelo banco (40P01): <pilha>"). O texto com o caractere
  nulo que o Postgres recusa (22021 num `text`, 22P05 num `jsonb`; P2010 na consulta crua, P2039 na do modelo) responde
  400 VALIDACAO "O pedido tem texto com caractere inválido (como o caractere nulo, U+0000). Corrija e envie de novo.". O
  resto responde 500 "Erro interno", com a pilha no log. Os campos de busca e de nome curto validados com
  `textoSemControle` (`apps/api/src/core/zod.ts`: sem os espaços das pontas, até o tamanho máximo e sem caractere de
  controle, U+0000 a U+001F e U+007F a U+009F) recusam antes, com o 400 VALIDACAO do zod e o campo em `details`; o
  filtro cobre o caractere nulo que chega ao banco por outro caminho.
- **Travas consultivas da vigilância** (`pg_advisory_xact_lock` e `pg_try_advisory_xact_lock` sobre o `hashtext` da
  chave), numa ordem só: `vigilancia:importacao`, depois `vigilancia:conciliacao`, depois `surto-caso:<id>` em ordem
  crescente de uuid. A aplicação da importação pega as duas primeiras, esperando, no início da transação; a
  conciliação automática, dentro dela, pega a da conciliação de novo (é reentrante). A tarefa `vigilancia` tenta as
  duas sem esperar e pula a rodada se alguma estiver ocupada. Vincular, desvincular, rejeitar e a conferência de antes
  de preencher o número oficial tentam a da conciliação em transações curtas; sem ela, esperam 100 ms fora da
  transação (a conexão volta ao pool) e tentam de novo por até 3 s, e então respondem 409 CONCILIACAO_OCUPADA. O
  vincular, já com a da conciliação, pega as `surto-caso` dos surtos que têm a notificação ou o registro. A inclusão
  de caso no surto segura só a `surto-caso` do surto e nunca pede as outras duas; o vínculo automático não pega
  `surto-caso` e confere o par na própria gravação. Fora dessa cadeia, cada trava é pedida sozinha:
  `contingencia-plano:<escopo>` (criar, editar e pôr em vigor o plano), `surto-numero:<tenant>:<ano>` (número do
  surto) e a da negativa, que segue a sua ordem: `negativa-responsavel:<unidade>`, a linha da unidade (só na
  desativação no cadastro), as linhas de `notifying_units` com `FOR UPDATE` ou as das designações, as linhas da
  unidade e do usuário que a gravação pede pelas chaves estrangeiras e, por último, a trilha de auditoria. A designação
  de responsável grava a auditoria no fim, depois da designação nova (como o encerramento da unidade notificante):
  assim, o cadastro que troca o CNES da unidade, ou o CPF ou o CNS do usuário, e só depois audita, espera a designação
  na linha, sem fechar ciclo com a trava da trilha. O impasse que sobrar em outro caminho responde 409
  OPERACAO_SIMULTANEA.

O servidor `infra/mocks` simula RNDS/CADSUS, SEFAZ e WhatsApp para desenvolvimento e testes. Os testes da API rodam
contra PostgreSQL real (`apps/api/test/harness.ts`). O `fileParallelism: false` do projeto api em `vitest.config.ts`
é ignorado pelo Vitest 3.2.7, porque o pool de forks lê a opção da raiz da configuração. Por isso a suíte da API roda
3 arquivos ao mesmo tempo (o padrão do Vitest, CPUs − 1, numa máquina de 4 CPUs), cada um com os seus bancos
(`omni_test_master_<arquivo>` e `tenant_db_t_<arquivo>`).

A suíte no navegador (`npm run test:navegador`, desde a entrega 7 da Fase 1) confere as telas no Chromium: a
acessibilidade com o axe-core (as regras dele até a WCAG 2.2, níveis A e AA, numa matriz de estados e tamanhos), o foco
depois de cada ação e os avisos. Fica fora do `npm test`, porque precisa das telas geradas (o `build:web` da Cloudflare,
que o comando roda antes), do Chromium e de uns 6 minutos: tem configuração própria (`vitest.navegador.config.ts`, que
só inclui `apps/web/test-navegador/**/*.navegador.ts`), e os projetos do `vitest.config.ts` não a incluem (o da web só
lê `test/**/*.test.ts`). Cada arquivo sobe o seu ambiente (`apps/web/test-navegador/navegador.ts`): os bancos
`omni_test_master_nav<arquivo>` e `tenant_db_t_nav<arquivo>`, com a carga de demonstração; a API no próprio processo,
pelo harness dos testes da API (`startTestApp`); um servidor das telas em 127.0.0.1 (`servidor.ts`), que serve
`apps/cloudflare/public` em `/omnisaude` e repassa `/omnisaude/api` e `/omnisaude/socket.io` (também o WebSocket) para a
API, como o Worker na publicação; e o Chromium do playwright-core, com o axe-core posto na página. O relógio da agenda
(`AgendasService.agora`) e o do navegador ficam em hoje às 13:00 no fuso da instituição, e o feriado nacional para a
suíte com uma mensagem. Aqui o `fileParallelism: false` fica na raiz da configuração e vale: um arquivo por vez. Não há
nova tentativa automática, e, sem o PostgreSQL dos testes, cada arquivo falha na subida, e o comando sai com erro. As
exceções do axe ficam em `excecoes.ts` (hoje, nenhuma); as decisões, em [`DECISOES-FASE-1.md`](DECISOES-FASE-1.md)
(entrega 7), e o passo da publicação, em [`PUBLICACAO.md`](PUBLICACAO.md).

## IA de relatórios: especificação, nunca SQL

Nenhuma rota recebe SQL, nem do navegador nem da IA: o BI conversacional, que aceitava SQL, saiu na entrega 6.

1. O modelo recebe só o catálogo de campos de quem pede (chaves, rótulos, tipos e operadores), as unidades e os tipos de
   vaga que a pessoa pode usar e o pedido com CPF, CNS, telefone e e-mail mascarados: nenhuma linha de dado, resultado
   ou lista de pessoas (o nome digitado no pedido não é mascarado, e a tela avisa para não escrever nomes de pacientes).
2. Ele devolve a especificação do construtor (JSON), que passa pela mesma validação do construtor
   (`validarEspecificacao` com o catálogo e as permissões de quem pede), e o filtro por id só passa com um id das listas
   que foram na mensagem; com erro, os erros voltam ao modelo, até 3 tentativas. A pessoa revisa no construtor antes de
   executar, e o escopo (a unidade da sessão ou a rede) entra na execução, como em todo relatório.
3. Na execução de sempre, o compilador escreve o SQL a partir do catálogo, com os valores como parâmetros, e o validador
   de AST (`packages/ai-engine/src/sql-guard.ts`, parser real do PostgreSQL via WASM) confere de novo: uma única
   instrução `SELECT`, sem `INTO`, sem `FOR UPDATE`, sem CTE de escrita, relações só das views dos relatórios, funções
   só da allowlist (nada de `pg_sleep`, `dblink`, `pg_read_file`, `set_config`...), catálogos do sistema bloqueados.
4. Executa na réplica, em transação somente leitura, com `statement_timeout` e paginação; mesmo que algo escape do
   validador, o papel `omni_bi` não lê tabelas nem escreve.

O contrato e os limites estão em [`RELATORIOS.md`](RELATORIOS.md) ("IA que monta a especificação").

## Motor de relatórios

Base dos relatórios prontos, do construtor e da IA de relatórios (critérios C4, C5 e C6 da Fase 1). O contrato, o
catálogo, o compilador, a exportação e as decisões estão em [`RELATORIOS.md`](RELATORIOS.md).

- **Especificação, não SQL** (`packages/shared/src/relatorios.ts`): o pedido é um JSON versionado (`v: 1`) com fonte,
  colunas, filtros, período, agrupamentos (até 4 níveis), totalizadores (contagem, condicional, soma, média, mínimo,
  máximo, derivados), ordenação e limite, validado pelo mesmo esquema zod na tela e na API. O catálogo é lista fechada:
  7 fontes (`pessoas`, `agendamentos`, `remarcacoes`, `vagas`, `atendimentos`, `encaminhamentos`, `conferencia`), com
  rótulo, tipo, operadores e sensibilidade de cada campo. O SQL de cada campo fica só na API (`modules/relatorios/catalogo`), e o
  compilador (`compilador.ts`) monta o SQL com os valores como parâmetros (`$n`), sobre as views `bi.rel_*`.
- **Escopo e permissões**: a fonte e o campo seguem as permissões das telas equivalentes (o campo pessoal pede
  `paciente.ler`; o clínico, `prontuario.ler`), e a recusa (403) vai para a trilha como `relatorio.recusado`. Sem
  `relatorios.rede` (ou a permissão da fonte que já abre a rede, como `regulacao.regular` nos encaminhamentos), o
  relatório vê só a unidade da sessão, e o filtro do pedido não abre outra; as pessoas são o cadastro da rede. Cinco
  permissões novas: `relatorios.ler`, `relatorios.exportar`, `relatorios.personalizar`, `relatorios.compartilhar` e
  `relatorios.rede`; a recepção tem as duas primeiras, a gestão as cinco.
- **Execução** (`execucao.ts`): na réplica, no pool só de leitura do papel `omni_bi`, numa transação
  `REPEATABLE READ READ ONLY` (a contagem, os grupos, os totais, a página e o cursor da exportação veem o mesmo retrato
  do banco), com `statement_timeout` de 15 s na tela e 60 s na exportação e no máximo 2 relatórios por instituição ao
  mesmo tempo. Todo SQL gerado passa de novo pelo `validateBiQuery`, com a lista das views dos relatórios, os
  parâmetros (`allowParams`) e tetos próprios de tamanho (200.000 caracteres) e de nós (20.000). Desde a entrega 7, o
  PDF também espera a vez no processo inteiro (um por vez, de todas as instituições: `PDFS_SIMULTANEOS`), tomada antes
  da exportação e solta depois de o arquivo ficar pronto, com o prazo de 60 s contando a espera; a exportação cede o
  laço de eventos a cada 100 linhas, grupos ou folhas.
- **Saídas**: a tela lê páginas de 200 linhas (até 50 páginas, o teto de 10.000 linhas), com os totais de todas as
  linhas; a exportação lê em lotes de 1.000 (cursor) e escreve PDF (pdf-lib), XLSX (fflate) ou CSV, até 30.000,
  100.000 e 200.000 linhas, e recusa acima do teto (422 `LINHAS_DEMAIS`), sem cortar o arquivo. No PDF, cada coluna tem
  pelo menos a largura do valor de formato fixo (data e hora, hora, número, máscaras) e do título em até duas linhas.
  Desde a entrega 7, o PDF, que fica na memória até o fim, tem também o teto do peso (`TETO_PESO_PDF`, 200.000: cada
  linha com os textos dela mais um e cada grupo com 18 ou 3, para caber em 150 MB; acima, o mesmo 422 com o motivo
  `peso` ou `paginas`), e cada folha pronta vira os bytes já comprimidos, com as chaves fixas das fontes. Com o
  logotipo da instituição (`institution_logo`, da `0042`, enviado em Administração > Instituição), toda folha o leva
  no canto de cima à esquerda, em até 110 × 32 pt.
- **Registro**: cada execução (inclusive a troca de página) e cada exportação, com sucesso ou não, grava uma linha em
  `report_runs` e uma entrada na trilha encadeada (`relatorio.executar`, `relatorio.exportar`), no primário e na mesma
  transação; se o registro falha, o resultado não sai. A trilha não leva os valores dos filtros pessoais e clínicos; a
  especificação inteira fica em `report_runs`, que só o próprio usuário vê (no histórico).
- **Modelos e relatórios prontos**: os modelos salvos ficam em `report_models` (dono, compartilhamento com a
  instituição e versão otimista; trilha `relatorio.modelo.*`); os relatórios prontos (os AG do legado) são definições
  em código registradas na entrega 4.
- **Banco** (migração `0037_relatorios`, depois da `0036_agenda`): 2 tabelas (`report_models` e `report_runs`, com um
  índice cada), 8 views sobre o modelo da agenda da `0036` (`bi.rel_pessoas`, `bi.rel_agendamentos`,
  `bi.rel_remarcacoes`, `bi.rel_agenda_dias`, `bi.rel_agenda_bloqueios`, `bi.rel_atendimentos`,
  `bi.rel_encaminhamentos` e `bi.rel_conferencia`) com grant explícito ao `omni_bi` e 3 índices em tabelas existentes
  (o vínculo do agendamento com a regulação; a unidade com o período pelo instante em agendamentos, para a conferência,
  e em atendimentos). O vínculo do atendimento com o agendamento usa o índice único da `0036`. A `0038_atendimento`
  não mexe nas views: até a entrega 4 refazê-las, o executado delas é o atendimento encerrado, não o realizado
  (`encounters.realized_at`), e o código do atendimento fica indisponível (`docs/ATENDIMENTO.md`, seção 11).
- **API e tela**: 18 rotas em `/api/relatorios` (catálogo, opções, executar, exportar, modelos, relatórios prontos e
  histórico), todas com o módulo `relatorios` ligado (403 `MODULO_DESLIGADO`); a tela `/relatorios` tem as abas
  "Relatórios" e "Relatórios Personalizados", cada uma com busca, o construtor e o histórico. O contrato com o zod vem
  pelo subcaminho `@omnisaude/shared/relatorios`, que só essa rota importa, e o link dela no menu vai sem `prefetch`:
  as outras páginas não baixam o validador.

## Tempo real e jobs

- Socket.IO `/rt`: sala por unidade (`senha.chamada`, `fila.atualizada`, `censo`, `alerta.emergencia`).
  O painel de TV usa um token próprio, somente leitura, válido por 30 dias.
- Socket.IO `/libras`: sinalização WebRTC do teleatendimento em Libras.
- Jobs (BullMQ): disparo de WhatsApp (30 s), outbox RNDS (60 s), SIGTAP (diário nos primeiros dias do mês;
  só sincroniza no primeiro dia útil), `agenda` (de hora em hora: as linhas do dia de hoje até o horizonte) e
  `migracao` (na mesma hora, desde a entrega 7 da Fase 1: expira a importação do legado recebida ou com a prévia parada
  há mais de 7 dias). O banco é a fonte da verdade, então repetir um job não duplica envio.
  Sem Redis, um temporizador local faz o mesmo (desenvolvimento). Na Cloudflare, os Cron Triggers do Worker
  chamam `POST /api/jobs/tick` (protegido por `JOBS_SECRET` e fechado ao público pelo Worker).

## Front-end e app Android

- Next.js 16 (App Router) + Tailwind 4 + componentes próprios sobre Radix. Telas são componentes de cliente
  e rotas usam `?id=`, para que o mesmo código seja exportado como site estático (`OMNI_STATIC_EXPORT=1`) e
  empacotado pelo Capacitor no Android.
- `src/lib/native.ts` escolhe entre plugin nativo (ML Kit para Datamatrix/QR, câmera, reconhecimento de fala
  do Android, TTS) e a API do navegador (BarcodeDetector, `getUserMedia`, Web Speech, `speechSynthesis`).
- Menu (`src/lib/nav.ts`): cada item aparece pela permissão do papel e pelo módulo ligado na instituição
  (`itensDoMenu`); com a senha provisória, só "Minha conta". A busca global do cabeçalho (Ctrl+K,
  `components/shell/busca-global.tsx`) procura pessoas e as telas desse mesmo menu ([`PESSOA.md`](PESSOA.md)).

## Publicação

- **Cloudflare** (`apps/cloudflare`, guia em `docs/PUBLICACAO.md`): um Worker atende `mm.api.br/omnisaude*`.
  As telas são a exportação estática do Next.js servida pelo Workers Static Assets; `/omnisaude/api` e
  `/omnisaude/socket.io` vão para a API no Cloudflare Containers (classe `OmniApi`, instância única), com o
  prefixo retirado e o IP real do cliente em `X-Forwarded-For`. Na partida o container roda
  `cli.js boot`: cria papéis e o `master_auth_db` no PostgreSQL do PlanetScale com o papel administrador do
  provedor, aplica migrações e, na demonstração, cria o tenant `demo`. O usuário de conexão do PlanetScale
  (`papel.branch`, com `|replica` para o papel só de leitura dos relatórios) é traduzido para o nome do papel nos comandos SQL
  (`roleName`). Quando variáveis ou segredos do Worker mudam, o Worker reinicia a API com os valores novos.
- **Servidor próprio** (`deploy/producao`, guia em `docs/PUBLICACAO-SERVIDOR.md`): Docker Compose com Caddy
  (HTTPS automático), PostgreSQL com réplica por streaming, Redis e worker separado.

## Escalabilidade e limites conhecidos

- Várias réplicas da API exigem afinidade de sessão para o Socket.IO (ou o adaptador Redis do Socket.IO) e
  uma central de intérpretes compartilhada (hoje em memória, por instância).
- O cache do catálogo de roteamento tem 60 s: uma suspensão ou uma configuração salva leva até isso para valer em
  outras instâncias (por exemplo, nas telas da grade e do responsável da notificação negativa). O atesto da negativa
  e a tela de parâmetros da vigilância leem o banco mestre na hora.
- Veja `docs/STATUS.md` para o que está completo, parcial ou pendente em relação à especificação.
