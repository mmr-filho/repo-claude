# OmniSaúde

Sistema integrado de gestão para redes públicas de saúde municipais e consórcios intermunicipais: da
Atenção Primária (UBS) à urgência (UPA) e ao hospital, com farmácia rastreável do fornecedor ao leito,
faturamento SUS, interoperabilidade com a RNDS, WhatsApp e uma camada de IA (visão, voz, copiloto clínico
e a montagem de relatórios a partir de um pedido em português).

> Nome inicial do projeto. A especificação de origem é o documento "SIGS-SUS + AI".

## O que já funciona

- **Multitenancy de verdade**: um banco PostgreSQL por contratante, catálogo de roteamento no
  `master_auth_db`, réplica de leitura para os relatórios e provisionamento de novos tenants por linha de comando ou API.
- **Acesso por contexto**: login por CPF, 2FA (TOTP), escolha de unidade + papel, 15 papéis e 87 permissões,
  negação por padrão em toda rota.
- **Trilha de auditoria imutável** com hash SHA-256 encadeado (conteúdo + instante UTC + IP + 2FA).
- **Recepção**: OCR de documentos (via Claude), CADSUS pela RNDS, duplicidade, senhas e painel de chamada
  com voz, pulseira com QR.
- **Classificação de risco (ACCR)** com mapa de dor e fila por gravidade.
- **Prontuário SOAP** com ditado, assinatura e prescrição com **copiloto clínico** (interações, alergias,
  função renal, gestação...), linhas de cuidado com exames SIGTAP e atestado.
- **Agenda** com cotas, bloqueios, lista de espera e **confirmação por WhatsApp** 48h antes, respeitando a
  janela de silêncio (22h–06h).
- **Farmácia**: NF-e com `<rastro>`, De-Para, transferências com dupla conferência, unitarização com
  Datamatrix GS1, dispensação (Portaria 344) e **administração beira-leito com os 5 certos**.
- **Regulação** ambulatorial com fila única, protocolos, prestadores e cotas ([`docs/REGULACAO.md`](docs/REGULACAO.md));
  **TFD** e **transporte sanitário** com frota, rotas, viagens e roteiro do dia ([`docs/TFD-TRANSPORTE.md`](docs/TFD-TRANSPORTE.md));
  **central de leitos** da rede com NEWS2, reserva de leito e **AIH** ([`docs/REGULACAO-LEITOS.md`](docs/REGULACAO-LEITOS.md));
  envio da regulação à **RNDS** (Portaria 6.656/2025, guia RIRA/MIRA) com conferência e reenvio ([`docs/RNDS.md`](docs/RNDS.md)).
- **App do cidadão** em `/cidadao`: acesso por CPF, nascimento e código (WhatsApp ou recepção), agenda com confirmação e
  cancelamento, exames, cartão de vacinas, remédios, fila da regulação, TFD e senha do dia ([`docs/CIDADAO.md`](docs/CIDADAO.md)).
- **Assistente no WhatsApp** que responde o cidadão 24 h com dados reais (agenda por conversa, exames, vacinas, remédios,
  fila, unidades), triagem com sinais de alerta e passagem para a equipe ([`docs/ASSISTENTE-WHATSAPP.md`](docs/ASSISTENTE-WHATSAPP.md)).
- **Ouvidoria** com protocolo e prazo legal, **pesquisa de satisfação** após o atendimento e **Meu SUS Digital** (o que já foi
  enviado à RNDS no CPF do cidadão) ([`docs/OUVIDORIA.md`](docs/OUVIDORIA.md)).
- **Vigilância em saúde**: notificação compulsória aberta sozinha ao assinar o atendimento, no óbito, na internação
  (inclusive Srag) e no resultado positivo de exame, com a lista nacional vigente (e listas locais), prazos de 24 h e 7 dias,
  ciência e repasse da vigilância e sigilo dos agravos sensíveis; fila de digitação para o sistema oficial de cada agravo
  (Sinan Net, Sinan Online, e-SUS Sinan, e-SUS Notifica, Sivep-Gripe) com o número oficial, espelho e PDF da ficha,
  encerramento, REL de covid-19 e mpox à RNDS e comunicação policial na violência contra a mulher
  ([`docs/VIGILANCIA.md`](docs/VIGILANCIA.md)).
- **Território georreferenciado**: localidade, bairro, quarteirão e imóvel únicos para ACS, ACE e vigilância;
  importação da malha (GeoJSON ou shapefile), editor de quarteirões, geocodificação local com nível de precisão,
  raio do bloqueio e mapa de casos só para a vigilância ([`docs/TERRITORIO.md`](docs/TERRITORIO.md)).
- **Agente de combate às endemias e bloqueio de transmissão**: app de campo do ACE sem internet (depósitos A1 a E,
  focos, tubitos, larvicida com baixa por lote, pendências, imóvel novo) com sincronização que não duplica; ordem de
  bloqueio aberta pelas notificações de dengue, chikungunya e Zika, com casos próximos numa ordem só sobre os
  quarteirões no raio de 150 m; zonas, supervisão, larvicidas, índices larvários e a ficha de visita do e-SUS
  ([`docs/ENDEMIAS.md`](docs/ENDEMIAS.md)).
- **Leitos/NIR**, **POPs** (hard e soft gates), **faturamento** (SIGTAP, crítica pré-glosa, BPA-I/BPA-C),
  **relatórios** (os prontos, o construtor e a IA que monta a especificação do construtor a partir de um pedido em
  português, sem SQL vindo de fora, com o logotipo da instituição no PDF; [`docs/RELATORIOS.md`](docs/RELATORIOS.md)),
  **gestão** (produtividade, SLAs, pautas) e **busca ativa**. O BI conversacional, que aceitava SQL, saiu na entrega 6
  da Fase 1.
- **Acessibilidade**: VLibras e chamada de intérprete de Libras por vídeo (WebRTC).

O que está parcial ou pendente está listado em [`docs/STATUS.md`](docs/STATUS.md); o que depende da instituição
(insumos, decisões, contas, certificados, credenciamentos e homologações), fase por fase, em
[`docs/PENDENCIAS.md`](docs/PENDENCIAS.md). A arquitetura está em
[`docs/ARQUITETURA.md`](docs/ARQUITETURA.md). A publicação em `https://mm.api.br/omnisaude`, 100% na Cloudflare
(Workers, Containers, PlanetScale e R2), está em [`docs/PUBLICACAO.md`](docs/PUBLICACAO.md); num servidor
próprio com Docker Compose, em [`docs/PUBLICACAO-SERVIDOR.md`](docs/PUBLICACAO-SERVIDOR.md). A comparação com os
sistemas do mercado (Celk, Inovadora, MV) e o plano de melhorias por ondas estão em
[`docs/ROADMAP.md`](docs/ROADMAP.md).

## Estrutura

```
apps/api               NestJS: REST, WebSockets (Socket.IO), filas BullMQ e worker
apps/web               Next.js 16: desktop, tablet e mobile web (também exportado para o app); tela do ACS funciona sem internet; app do cidadão em /cidadao
apps/mobile            Capacitor 8: app Android (smartphones e tablets)
apps/cloudflare        publicação na Cloudflare: Worker (telas estáticas, rota da API, jobs) e container da API
packages/shared        papéis/permissões, CPF/CNS, ACCR, GS1, datas, indicadores e programas da APS, calendário vacinal, campo do ACS, protocolos de regulação
packages/database      esquemas Prisma (master e tenant), migrações, roteamento, auditoria, carga demo
packages/ai-engine     OCR, Speech-to-SOAP, copiloto clínico, protocolos, IA dos relatórios e o validador de SQL por AST
packages/messaging     WhatsApp Business (Cloud API) com regras de horário
packages/fhir          FHIR R4 para a RNDS, cliente mTLS e CADSUS
packages/accessibility VLibras e WebRTC para intérpretes de Libras
infra/mocks            RNDS/CADSUS, SEFAZ e WhatsApp simulados
docker/, deploy/       Postgres com réplica, Docker Compose (desenvolvimento e produção) e manifestos Kubernetes
```

## Como rodar

### Com Docker (tudo de uma vez)

```bash
cd omnisaude
docker compose up --build
```

Sobe Postgres master, Postgres dos tenants com réplica por streaming, Redis, mocks, a migração com o tenant
de demonstração, a API (`:3001`), o worker e a web (`:3000`). Abra http://localhost:3000.

### Sem Docker (desenvolvimento)

Requisitos: Node 22.12+, PostgreSQL 15+ e (opcional) Redis.

```bash
cd omnisaude
npm install
psql -U postgres -f docker/postgres/01-roles.sql
psql -U postgres -c "CREATE DATABASE master_auth_db OWNER omni_app"
cp apps/api/.env.example apps/api/.env   # ajuste host/porta do Postgres
npm run build:libs
npx tsc -b apps/api infra/mocks
set -a && . apps/api/.env && set +a
node packages/database/dist/cli.js seed  # migrações + tenant "demo"
node infra/mocks/dist/index.js &         # simulador (:4010, MOCKS_URL): só a instituição com o simulador ligado (a demo) o usa
node apps/api/dist/main.js &             # API (:3001)
npm run dev -w @omnisaude/web            # web (:3000)
```

### Acesso de demonstração

Instituição **`demo`**, senha **`OmniSaude2026`** para todos:

| Papel | CPF | Lotação |
|---|---|---|
| Recepção | 100.000.001-08 | UBS Centro, UPA 24h Norte |
| Enfermagem | 100.000.002-80 | UPA, Hospital, UBS |
| Técnica de enfermagem (dupla checagem) | 100.000.010-90 | Hospital |
| Médica | 100.000.003-61 | UBS, UPA, Hospital |
| Médico cardiologista | 100.000.012-52 | Policlínica Municipal |
| Médica oftalmologista | 100.000.013-33 | Policlínica Municipal |
| Cirurgião-dentista | 100.000.004-42 | CEO |
| Serviço social | 100.000.005-23 | UBS, Hospital |
| NIR | 100.000.006-04 | Hospital, Policlínica Municipal |
| Farmácia | 100.000.007-95 | Farmácia Central, Hospital, Almoxarifado, UPA |
| Faturamento | 100.000.008-76 | UBS, UPA, Hospital |
| Gestão | 100.000.009-57 | UBS, UPA, Hospital, Farmácia Central |
| Agente comunitário de saúde (ACS) | 100.000.011-71 | UBS Centro |
| Vigilância epidemiológica | 100.000.014-14 | Vigilância em Saúde |
| Núcleo de vigilância hospitalar | 100.000.015-03 | Hospital |
| Agente de combate às endemias (ACE) | 100.000.016-86 | Vigilância em Saúde |
| Supervisora de campo de endemias | 100.000.017-67 | Vigilância em Saúde |
| Coordenador de endemias | 100.000.018-48 | Vigilância em Saúde |
| Acadêmica de medicina (estágio supervisionado; preceptora: a médica) | 100.000.019-29 | UBS Centro |

O cidadão entra no app (`/cidadao`) com `demo`, o CPF e a data de nascimento, mais um código de 6 dígitos enviado
pelo WhatsApp ou emitido pela recepção na ficha do paciente ("Código do app"); não há senha.

Operação da plataforma: `plataforma@omnisaude.dev` (mesma senha), em `POST /api/platform/login`.

Todos os dados de demonstração são fictícios (CNES iniciados por 9, CPFs/CNS gerados com dígitos válidos).

## Testes

```bash
cd omnisaude
npx vitest run --project packages   # bibliotecas
npx vitest run --project api        # API contra Postgres real (OMNI_TEST_PG, padrão 127.0.0.1:54329)
npx vitest run --project web        # lógica da web (app de campo sem internet, com IndexedDB simulado)
npm run test:navegador              # telas no Chromium: acessibilidade (axe), foco e avisos (~6 min)
```

Os testes da API criam bancos próprios por arquivo e exigem os papéis de `docker/postgres/01-roles.sql`.

A suíte no navegador fica fora do `npm test` e roda antes de cada publicação
([`docs/PUBLICACAO.md`](docs/PUBLICACAO.md)). Ela gera as telas (o `build:web` da Cloudflare), sobe a API no próprio
processo, com bancos próprios por arquivo no mesmo PostgreSQL dos testes da API (`OMNI_TEST_PG`, com os mesmos papéis),
e abre o Chromium de `CHROMIUM_PATH` (sem a variável, o de `/opt/pw-browsers/chromium`; sem ele, o do playwright-core:
`npx playwright-core install chromium`). Sem o PostgreSQL dos testes, ela falha em vez de pular; em feriado nacional,
para com uma mensagem (a agenda fecha o dia). Em 22/12/2026, levou 366 s. Um arquivo só, sem gerar as telas de novo:
`npx vitest run --config vitest.navegador.config.ts apps/web/test-navegador/<arquivo>`.

## Configuração principal

| Variável | Uso |
|---|---|
| `MASTER_DATABASE_URL` | master_auth_db |
| `TENANT_DB_HOST/PORT`, `TENANT_REPLICA_HOST/PORT` | primário e réplica dos bancos de tenant |
| `TENANT_DB_*`, `TENANT_ADMIN_*`, `TENANT_BI_*` | credenciais da aplicação, do provisionamento e da leitura dos relatórios (papel `omni_bi`) |
| `DB_SSL`, `DB_POOL_SIZE` | TLS com o banco (bancos gerenciados) e conexões por banco de tenant |
| `PLATFORM_ADMIN_EMAIL/PASSWORD` | conta de operação da plataforma criada na partida (`cli.js boot`/`seed`) |
| `PEC_URL`, `PEC_USUARIO`, `PEC_SENHA` | PEC e-SUS APS do município e credencial de integração para o envio das fichas (`docs/ESUS.md`) |
| `JWT_SECRET`, `DATA_KEY` | assinatura das sessões e chave AES-256 de segredos guardados (2FA, certificados A1 dos profissionais) |
| `REDIS_URL`, `RUN_JOBS` | filas BullMQ e jobs em segundo plano |
| `JOBS_SECRET` | disparo externo dos jobs (`POST /api/jobs/tick`), usado pelos Cron Triggers da Cloudflare |
| `ANTHROPIC_API_KEY`, `OMNI_AI_MODEL` | IA (OCR, ditado estruturado, IA dos relatórios); padrão `claude-opus-5-5` |
| `R2_*` | Cloudflare R2 (documentos); sem isso, pasta local |
| `RNDS_*` | ambiente (`homologacao`/`producao`) e UF, ou URLs manuais; certificado e-CNPJ (PFX: caminho ou `r2:<chave>`) e CNS do solicitante (`docs/RNDS.md`) |
| `WHATSAPP_*` | Cloud API (número, token, segredo do app, token de verificação) |
| `SIGTAP_ZIP_URL` | origem do pacote mensal da SIGTAP (`{competencia}` é substituído) |
| `MOCKS_URL` | endereço do simulador (`infra/mocks`: RNDS/CADSUS, PEC do e-SUS, SEFAZ e WhatsApp) em desenvolvimento e na demonstração. Vale só para a instituição com o simulador ligado (`simulador` nas preferências, definido pela plataforma; a demonstração nasce com ele ligado, as instituições novas sem): para ela, as URLs e credenciais reais do container não valem; as demais nunca chamam o simulador e usam a configuração real ou respondem que a integração não está configurada |

Integrações também podem ser configuradas por tenant em `tenant_integrations` (master), com o segredo
referenciado pelo nome da variável de ambiente.

## Antes de usar em produção

- Validar com as fontes oficiais: perfis FHIR da RNDS, layout BPA do DATASUS, mapeamento de instrumentos da
  SIGTAP e a base de conhecimento do copiloto clínico (semente de desenvolvimento, sem revisão da comissão
  de farmácia e terapêutica).
- Aprovar na Meta os templates de WhatsApp e obter o credenciamento na RNDS com certificado ICP-Brasil.
- Revisar o tratamento de dados com o encarregado (LGPD), sobretudo o uso de IA externa em documentos e
  transcrições.
