# Publicação 100% na Cloudflare: https://mm.api.br/omnisaude

Tudo roda na sua conta da Cloudflare, sem servidor, sem túnel e sem Docker no seu computador:

```
navegador ──HTTPS──► Cloudflare: Worker "repo-claude" (rota mm.api.br/omnisaude*)
                      ├─ /omnisaude/*                          → telas (arquivos estáticos do Next.js)
                      └─ /omnisaude/api, /omnisaude/socket.io  → API NestJS no Cloudflare Containers
                                                                   ├──TLS──► PostgreSQL (PlanetScale)
                                                                   └───────► R2 (documentos)
Cron Triggers do Worker (a cada 5 min, de hora em hora e 1x por dia) → jobs de WhatsApp, RNDS, vigilância, agenda,
                                                                       migração do legado e SIGTAP
```

A configuração está em `wrangler.jsonc` (na pasta `omnisaude`) e o código do Worker em `apps/cloudflare`. O restante de
`mm.api.br` não é afetado: o Worker só recebe o que começa com `/omnisaude`.

> **Atenção:** com `SEED_DEMO=true` (padrão) sobe a instituição de demonstração `demo`, com dados fictícios e
> a senha pública `OmniSaude2026` (que está no README). Qualquer pessoa com o endereço consegue entrar. Não
> cadastre pacientes reais nela. Para uso real, crie a instituição própria e siga `docs/PENDENCIAS.md`.

## O que é preciso

- Conta da Cloudflare com o plano **Workers Paid** (o Cloudflare Containers exige) e o domínio `mm.api.br`
  nela.
- Acesso ao repositório `mmr-filho/repo-claude` no GitHub (a Cloudflare constrói tudo a partir dele).
- Só o navegador e o PowerShell do Windows. Docker é opcional (veja "Alternativa: publicar do seu computador").

## Passo 1: banco PostgreSQL no PlanetScale (cobrado pela Cloudflare)

1. No painel da Cloudflare: **Storage & databases → Postgres & MySQL (Hyperdrive)** e escolha criar um banco
   do **PlanetScale**. Autorize a organização; você é levado ao PlanetScale.
2. No PlanetScale: nome `omnisaude`, motor **Postgres**, a região mais próxima dos usuários (São Paulo, se
   houver) e o tamanho do cluster. Clusters com réplica permitem que os relatórios leiam da réplica; num cluster sem
   réplica, ajuste `PG_USE_REPLICA` (passo 4).
3. Quando o PlanetScale oferecer configurar o Hyperdrive, pode pular: o Hyperdrive serve a código que roda no
   próprio Worker; a API do OmniSaúde roda num container e conecta direto no banco.
4. No banco, abra **Connect** e gere a senha do papel padrão (`postgres`). Anote:
   - **host** (algo como `aws-sa-east-1-1.pg.psdb.cloud`);
   - **usuário**, no formato `postgres.<id do branch>`;
   - **senha** (aparece uma vez só).

Esse papel padrão só é usado para criar o que o OmniSaúde precisa: na primeira partida a API cria os papéis
`omni_app` (aplicação) e `omni_bi_reader` (somente leitura, usado pelos relatórios), o banco `master_auth_db`
e um banco por instituição (`tenant_db_<sigla>`). Use sempre a porta **5432** (as migrações usam travas que
não passam pelo PgBouncer da porta 6432).

## Passo 2: R2 para os documentos

O disco do container é apagado a cada reinício. Sem o R2, documentos enviados (fotos de documentos, anexos)
se perdem.

1. No painel: **R2 Object Storage → Create bucket**, nome `omnisaude-documentos`.
2. Na página do R2, copie o **Account ID**.
3. **Manage API tokens → Create API token**, permissão **Object Read & Write** só nesse bucket. Anote o
   **Access Key ID** e o **Secret Access Key** (aparece uma vez só).

## Passo 3: gerar os segredos (PowerShell)

Cole no PowerShell. Ele só mostra valores aleatórios na tela; nada é enviado a lugar nenhum.

```powershell
function Segredo($bytes) { $b = New-Object byte[] $bytes; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) }
"JWT_SECRET              = $(Segredo 48)"
"DATA_KEY                = $(Segredo 32)"
"JOBS_SECRET             = $((Segredo 32) -replace '[+/=]', '')"
"APP_DB_PASSWORD         = $((Segredo 24) -replace '[+/=]', '')"
"BI_DB_PASSWORD          = $((Segredo 24) -replace '[+/=]', '')"
"PLATFORM_ADMIN_PASSWORD = Op$((Segredo 18) -replace '[+/=]', '')7"
```

Guarde esses valores num cofre de senhas. A `DATA_KEY` cifra segredos guardados no banco (os certificados A1 dos profissionais, o 2FA dos
usuários): se ela mudar, quem ativou o 2FA precisa configurá-lo de novo. As senhas `APP_DB_PASSWORD` e
`BI_DB_PASSWORD` são aplicadas aos papéis do banco a cada partida da API; trocá-las depois é seguro. A
`PLATFORM_ADMIN_PASSWORD` é a senha da conta de operação da plataforma, que cria e suspende instituições: ela
substitui a senha pública da demonstração nessa conta.

## Passo 4: criar o Worker a partir do GitHub

1. No painel: **Workers & Pages → Create → Import a repository**, conecte o GitHub e escolha
   `mmr-filho/repo-claude`.
2. Configure o build:

   | Campo | Valor |
   |---|---|
   | Project name | `repo-claude` (igual ao `name` de `wrangler.jsonc`; se usar outro nome, mude lá também) |
   | Production branch | `claude/busy-cray-f9aqxw` (não deixe o padrão: o branch padrão do repositório é o do Sigilo, sem a pasta `omnisaude`) |
   | Root directory | `omnisaude` (sem barra) |
   | Build command | `npm ci && npm run build:web -w @omnisaude/cloudflare` |
   | Deploy command | `npx wrangler deploy` (o padrão) |
   | Variável de build | `NODE_VERSION` = `22` |

3. Salve. O primeiro build leva alguns minutos: gera as telas, constrói a imagem da API a partir do
   `Dockerfile` e publica o Worker com a rota `mm.api.br/omnisaude*`.
4. Em **repo-claude → Settings → Variables and Secrets**, adicione como **Secret** (não como texto):

   | Nome | Valor |
   |---|---|
   | `PG_HOST` | host do passo 1 |
   | `PG_ADMIN_USER` | usuário do passo 1 (`postgres.<id>`) |
   | `PG_ADMIN_PASSWORD` | senha do passo 1 |
   | `APP_DB_PASSWORD`, `BI_DB_PASSWORD` | passo 3 |
   | `JWT_SECRET`, `DATA_KEY`, `JOBS_SECRET`, `PLATFORM_ADMIN_PASSWORD` | passo 3 |
   | `PLATFORM_ADMIN_EMAIL` | opcional: seu e-mail como login da plataforma (padrão `plataforma@omnisaude.dev`) |
   | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | passo 2 |
   | `R2_BUCKET` | `omnisaude-documentos` |
   | `ANTHROPIC_API_KEY` | opcional (OCR de documentos, ditado estruturado e IA dos relatórios), mas não cadastre agora: a chave vale para o servidor inteiro, e a demonstração, que tem a senha pública, nasce com as duas IAs ligadas. Cadastre depois do primeiro acesso, como em [IA dos relatórios](#ia-dos-relatórios) |

   Use **Secret** para tudo isso: segredos sobrevivem aos deploys. As variáveis de texto do `wrangler.jsonc`
   (`vars`) são regravadas a cada deploy, e uma variável criada no painel com o mesmo nome seria apagada.

O banco não tem réplica? Em `wrangler.jsonc`, troque `"PG_USE_REPLICA": "true"` por `"false"`
e faça commit (o build roda de novo sozinho).

## Passo 5: domínio

A rota só funciona se `mm.api.br` passar pelo proxy da Cloudflare:

- Em **DNS → Records**, o registro de `mm.api.br` precisa estar **Proxied** (nuvem laranja). Se o endereço já
  atende outro sistema pela Cloudflare, nada muda para ele: o Worker só recebe `/omnisaude*`.
- Se ainda não existe registro para `mm.api.br`, crie um `AAAA` com nome `mm.api.br`, conteúdo `100::` e
  **Proxied** (endereço reservado para "só Workers").
- Se o domínio aparece na Cloudflare com outro nome de zona (por exemplo `api.br`), ajuste `zone_name` em
  `wrangler.jsonc`.

## Passo 6: primeiro acesso

1. Abra https://mm.api.br/omnisaude. A tela de login aparece na hora (são arquivos estáticos).
2. No primeiro login a API sobe e prepara o banco: papéis, `master_auth_db`, a instituição `demo` e as
   migrações. Isso pode levar alguns minutos; enquanto isso a tela mostra "O OmniSaúde está iniciando". Tente
   de novo em instantes.
3. Entre com a instituição `demo`, um CPF da tabela do README e a senha `OmniSaude2026`.

Para conferir: **Workers & Pages → repo-claude → Logs** mostra o Worker e os jobs; em **Containers** ficam a
instância e o log da API (a partida escreve "Papéis e banco master conferidos" e o estado das migrações de
cada instituição).

## Se o login mostrar "O OmniSaúde não conseguiu subir"

Quando a preparação do banco ou a própria API falham, o container não cai mais em silêncio. A tela de login (e
`https://mm.api.br/omnisaude/api/health`) mostra a etapa e o motivo, sem senhas, sem o endereço e sem os
usuários do banco. Depois de 3 minutos a partida é refeita sozinha. Corrija o que a mensagem aponta em
**repo-claude → Settings → Variables and Secrets**: o Worker reinicia a API com os valores novos na requisição
seguinte.

| Etapa na mensagem | O que conferir |
|---|---|
| papéis e banco master (conexão com PG_ADMIN_USER) | `PG_HOST`, `PG_ADMIN_USER` e `PG_ADMIN_PASSWORD` (passo 1). Código 28P01: a senha foi recusada. ENOTFOUND: o endereço não existe. 42501: o papel do provedor não pode criar papéis ou bancos. |
| migrações do banco master (conexão com o usuário da aplicação) | `APP_DB_PASSWORD` (passo 3) e o sufixo do branch em `PG_ADMIN_USER` (`postgres.<id>`): o usuário da aplicação usa o mesmo sufixo. |
| instituição de demonstração | A carga da demonstração (`SEED_DEMO`). O detalhe vem na mensagem; o log do container tem o resto. |
| conta da plataforma (PLATFORM_ADMIN_PASSWORD) | A senha precisa de pelo menos 10 caracteres, com letras e números. |
| API | Formato dos segredos: `JWT_SECRET` com 32 caracteres ou mais, `DATA_KEY` com exatamente 32 bytes em base64 e `JOBS_SECRET` com 24 caracteres ou mais. Gere de novo pelo passo 3 e cole só o valor, sem o nome nem os espaços. |

Em qualquer etapa, "A migração X foi alterada depois de aplicada" ou "Falha ao aplicar" vêm da versão publicada, não
da configuração: não mexa no banco, a correção vem numa versão nova. Migração publicada não muda mais (o SHA-256 de
cada uma fica em `packages/database/prisma/migracoes-publicadas.json`, conferido pelos testes); correção vai numa
migração nova.

Se a mensagem disser "a API parou na partida (código N)", o container foi encerrado antes de responder. O código
137 indica falta de memória: troque `instance_type` para `"standard-1"` em `wrangler.jsonc`. Para outros códigos,
veja o log em **repo-claude → Containers**.

## Se aparecer "Não encontrado — mm.api.br" (404)

Essa página é do outro sistema que atende `mm.api.br`, não do OmniSaúde: a Cloudflare só manda `/omnisaude`
para o OmniSaúde quando o Worker `repo-claude` está publicado com a rota. Confira, nesta ordem:

1. **Workers & Pages** lista o Worker `repo-claude`? Se não, faça o passo 4.
   O build parou em `Failed: root directory not found`? A Cloudflare clonou um branch sem a pasta
   `omnisaude`: em **repo-claude → Settings → Build → Branch control**, troque o branch de produção para
   `claude/busy-cray-f9aqxw` e confira se o **Root directory** é `omnisaude`. Depois disso, **Retry build** não
   resolve: ele refaz o mesmo commit do branch antigo. O build novo começa com o próximo commit no branch
   `claude/busy-cray-f9aqxw`.
2. Em **repo-claude → Deployments** (ou **Builds**), o último build terminou com sucesso? Se falhou, abra o log:
   a mensagem de erro aparece no fim. Erros comuns:
   - `Containers` não disponível: a conta precisa do plano **Workers Paid**;
   - nome diferente ("Atualize omnisaude/wrangler.jsonc..."): o `name` de `wrangler.jsonc` precisa ser igual ao
     nome do Worker no painel;
   - zona não encontrada: ajuste `zone_name` (passo 5);
   - `429 Too Many Requests` ao baixar uma imagem: limite de downloads anônimos do Docker Hub. Desde 13/12/2026, o
     `Dockerfile` usa a imagem oficial do Node pelo espelho público da AWS (`public.ecr.aws/docker/library`), sem
     esse limite; se acontecer com outra imagem, **Retry build** refaz o mesmo commit;
   - falha sem erro do código, que passa na tentativa seguinte: em 13/12/2026, os dois builds da publicação da
     entrega 4 falharam na primeira tentativa e passaram na segunda, sem mudança. Antes de mexer no código, confira o
     log e tente **Retry build**.
3. Em **repo-claude → Settings → Domains & Routes** aparece a rota `mm.api.br/omnisaude*`? Se não, o deploy não
   chegou ao fim.

Quando o Worker está no ar, https://mm.api.br/omnisaude mostra a tela de login do OmniSaúde, mesmo antes de
configurar o banco; sem os segredos, só o login falha, com uma mensagem dizendo o que falta configurar.

## Atualizações e operação

- **Demonstração:** a carga completa da instituição `demo` só roda quando ela está vazia. Nas partidas seguintes, a API
  cria as unidades, os profissionais e as lotações da demonstração que faltarem (a tabela de acessos do README cresce ao
  longo das semanas), sem mexer em nome, senha ou lotação de quem já existe. Os dados de demonstração das semanas novas
  (território, endemias, vigilância) só aparecem numa instituição `demo` recriada.
- **Nova versão:** commit no branch de produção. A Cloudflare refaz as telas e a imagem, troca o container e
  a API aplica as migrações pendentes ao subir. Se a migração de uma instituição falhar, as demais continuam
  no ar e o erro fica no log do container. Cada migração vai numa transação: a que falha não leva junto as
  anteriores da mesma partida e volta na partida seguinte (uma troca de segredo ou uma versão nova); até lá, a
  plataforma mostra a versão anterior do banco da instituição.
- **Antes de publicar (desde a entrega 7 da Fase 1):** rode `npm run test:navegador` na máquina de quem publica, no
  código que vai para o branch de produção (precisa do PostgreSQL dos testes e do Chromium, como diz o `README.md`, em
  "Testes"; leva cerca de 6 minutos). Ela gera as telas, sobe a API com a carga de demonstração e dados sintéticos e
  confere as telas no Chromium (acessibilidade, foco e avisos), e tem de passar inteira. Sem o PostgreSQL dos testes,
  ela falha logo no início de cada arquivo, com a mensagem de falha do ambiente; não pula os testes. Publicar sem ela,
  só numa correção urgente ou com o ambiente falhando (o Chromium ou o banco dos testes fora do ar, ou o feriado
  nacional, em que a suíte para de propósito). Nesse caso, registre no pedido da publicação (ou na mensagem do commit) o
  motivo e o que foi conferido à mão nas telas que mudaram, rode a suíte assim que der (no feriado, no primeiro dia
  útil) e registre o resultado no mesmo lugar. Não rode a suíte ao mesmo tempo que o `npm run cloudflare:deploy` da
  publicação pelo computador: os dois refazem `apps/cloudflare/public`.
- **Publicação da entrega 7 da Fase 1:** confira no log da partida que cada instituição aplicou a
  `0042_pendencias_da_equipe` e a `0043_chave_do_nome`. A `0043` espera até 30 s pela trava da tabela de pessoas e pode
  falhar pela espera (55P03) ou por um impasse com a unificação de pessoas (40P01). Nesse caso, a `0042` já entrou e a
  API funciona: o log diz que a instituição segue na versão anterior, e a próxima partida (uma troca de segredo ou uma
  versão nova) aplica a `0043`. Desde a publicação (23/12/2026), as duas estão em
  `packages/database/prisma/migracoes-publicadas.json`. A instituição criada depois aplica as duas num banco vazio.
- **Publicação da correção 7.1 (memória das prévias do território e do CNES):** não tem migração. As prévias do CNEFE e
  das planilhas do CNES feitas a partir dela ficam no armazenamento num formato que a versão anterior não lê (do CNEFE,
  o arquivo enviado; das planilhas, as linhas da prévia, e na importação delas fica só um marcador). Se a publicação for
  desfeita (voltar ao commit anterior), a aplicação dessas prévias responde com erro interno (500) e não muda nada (a do
  CNEFE marca a importação como em aplicação e logo a devolve à prévia, sem tocar na base do município): envie o arquivo
  de novo e refaça a prévia. No sentido contrário, a prévia do CNEFE feita antes da correção recebe 422 `PREVIA_VENCIDA`
  e pede o arquivo de novo; a das planilhas do CNES continua aplicável até 30.000 linhas (acima disso, também 422
  `PREVIA_VENCIDA`, para separar a planilha e refazer a prévia). A planilha nova que passa de 30.000 linhas, contando o
  cabeçalho, também é recusada (antes, de 50.000), com a mensagem que pede arquivos menores.
- **Troca de segredo:** salve no painel. Na próxima requisição o Worker percebe a mudança e reinicia a API com
  os valores novos.
- **Jobs:** os Cron Triggers chamam a API a cada 5 minutos (confirmações do WhatsApp, envio à RNDS e
  vigilância: escalonamento ao plantão, prazo vencido e recuperação do gatilho), de hora em hora (a agenda, que
  garante e recalcula as vagas dos dias até o horizonte, e, desde a entrega 7 da Fase 1, a migração do legado, que
  expira a importação recebida ou com a prévia parada há mais de 7 dias) e às 09:00 UTC (SIGTAP, que só sincroniza
  no primeiro dia útil do mês). Isso mantém a instância sempre ligada;
  conte com o custo de uma instância `basic` em tempo integral, além do PlanetScale e do R2 (preços atuais
  nas páginas de preço de cada produto).
- **Mais fôlego:** em `wrangler.jsonc`, `instance_type` `"standard-1"` dobra a CPU e quadruplica a memória.
- **Backup:** o PlanetScale faz backups automáticos do cluster; cada instituição tem um banco próprio, o que
  permite restaurar ou exportar uma sem tocar nas outras.
- **Nova instituição e acesso do gestor:** pela plataforma, na seção seguinte.

## Nova instituição e recuperação do acesso do gestor

As rotas da plataforma usam o login da plataforma: `POST /omnisaude/api/platform/login` com
`{"email": "<PLATFORM_ADMIN_EMAIL>", "password": "<PLATFORM_ADMIN_PASSWORD>"}` devolve o `token`, que vai no cabeçalho
`Authorization: Bearer <token>` das chamadas abaixo.

**Criar a instituição:** `POST /omnisaude/api/platform/tenants`. A instituição já nasce com a unidade inicial e o
primeiro gestor (papel Gestor, lotado nela): `unidade` e `gestor` são obrigatórios.

```json
{
  "slug": "sigla-da-instituicao",
  "name": "Nome oficial da instituição",
  "kind": "PREFEITURA",
  "cnpj": "<CNPJ, 14 dígitos>",
  "ibgeCode": "<código IBGE do município, 7 dígitos>",
  "uf": "TO",
  "timeZone": "America/Araguaina",
  "unidade": { "nome": "Nome da unidade", "tipo": "POLICLINICA", "cnes": "<CNES, 7 dígitos, ou null>" },
  "gestor": { "nome": "Nome completo do gestor", "cpf": "<CPF>", "email": "<e-mail, opcional>" },
  "modulos": ["pessoas", "recepcao", "agenda", "atendimento", "regulacao", "relatorios", "administracao"]
}
```

- `timeZone` (opcional): o fuso IANA da instituição; sem ele, `America/Sao_Paulo`. No Tocantins, `America/Araguaina`.
  Um nome que não existe (com acento, por exemplo) é recusado com 400 no campo.
- `kind`: `PREFEITURA`, `CONSORCIO`, `ESTADO` ou `OUTRO`. `unidade.tipo`: `UBS`, `UPA`, `POLICLINICA`, `HOSPITAL`,
  `CEO`, `SAMU`, `CAPS`, `FARMACIA_CENTRAL`, `ALMOXARIFADO`, `LABORATORIO` ou `VIGILANCIA_SAUDE`.
- Sem o `cnes`, a unidade nasce com o CNES pendente (0000000). Até o número chegar, ela não gera BPA nem fichas do
  e-SUS e não envia à RNDS (422 `CNES_PENDENTE`, com a mensagem de onde informar). O número entra em Administração >
  Unidades ou pela importação do CNES: na prévia, a tela pergunta qual estabelecimento do CNES é a unidade sem CNES (os de
  nome parecido primeiro), e o escolhido completa a unidade em vez de criar outra.
- `modulos` (opcional): os módulos ligados; sem a lista, todos. A lista acima é o conjunto da Fase 1. A instituição nova
  nasce com a IA, o assistente, a IA dos relatórios, o simulador e o ditado clínico desligados; a plataforma liga depois, em
  `PATCH /omnisaude/api/platform/tenants/<id>` (`{"settings": {"modulos": [...], "ditadoEnabled": true}}`, por
  exemplo).
- O logotipo dos PDFs dos relatórios não vem na criação: o gestor o envia em Administração > Instituição (PNG ou JPEG,
  até 300 KB e 600 pixels no lado maior; desde a entrega 7 da Fase 1). Sem ele, o PDF sai como antes, só com o nome da
  instituição no cabeçalho.
- A resposta traz `tenantId`, a `unidade`, o `gestor` e a **`senhaProvisoria`, mostrada uma única vez**: ela não fica
  guardada nem vai para trilha nenhuma. Entregue-a ao gestor por um canal seguro; no primeiro acesso ele troca a senha.
- Repetir a mesma chamada (mesma sigla e mesmo CNPJ) completa uma criação interrompida e, enquanto ninguém entrou,
  gera outra senha provisória para o mesmo gestor (`situacao: "senha_refeita"`). Depois do primeiro acesso, a
  repetição é recusada (409 `INSTITUICAO_EM_USO`): o acesso dos profissionais passa a ser feito pela Administração da
  instituição.

**Recuperar o acesso do gestor** (por exemplo, a instituição perdeu a senha do único gestor):
`POST /omnisaude/api/platform/tenants/<sigla>/gestores/senha` com `{"cpf": "<CPF do gestor>"}`.

- O usuário ativo com papel Gestor (lotação ativa) e esse CPF recebe uma nova senha provisória, que vem só na
  resposta (`senhaProvisoria`). No acesso seguinte ele troca a senha.
- As sessões abertas dele são encerradas (inclusive nos outros aparelhos) e o bloqueio por senhas erradas é zerado.
- 404 `NAO_ENCONTRADO` ("Instituição ou gestor não encontrado") quando a sigla não existe ou o CPF não é de um gestor
  ativo dela, sem dizer qual dos dois; 400 para CPF inválido; 401 sem o login da plataforma; 403 `TENANT_INDISPONIVEL`
  para a instituição suspensa ou encerrada.
- Fica registrado na trilha da plataforma (`tenant.gestor_senha`, e `tenant.gestor_senha_recusada` nas recusas, com o
  IP e o CPF mascarado) e na trilha encadeada da instituição (`plataforma.gestor_senha`). A senha não vai para trilha
  nenhuma.
- Os demais profissionais recuperam o acesso pela Administração da instituição.

## IA dos relatórios

O painel "Montar com a IA" dos Relatórios Personalizados (o pedido em português vira a especificação do construtor,
que a pessoa revisa antes de gerar) depende da chave do provedor no servidor e do interruptor de cada instituição. Ao
modelo vão o catálogo de campos de quem pede, as unidades e os tipos de vaga que ela pode usar e o pedido com CPF, CNS,
telefone e e-mail mascarados, nunca uma linha de dado; só quem tem a permissão de personalizar relatórios (o Gestor) vê
o painel, com até 20 pedidos por pessoa por hora e 300 por instituição por dia, e cada pedido fica registrado
(`report_ai_requests` e a trilha `relatorio.ia_montar`). Detalhes em [`RELATORIOS.md`](RELATORIOS.md) ("IA que monta a
especificação").

Antes dos passos, a instituição decide quem contrata a chave do provedor (a prefeitura abre a conta e entrega a chave,
ou autoriza o uso da nossa com custo combinado) e o encarregado de dados (LGPD) aprova o envio do catálogo e do pedido
mascarado ([`PENDENCIAS.md`](PENDENCIAS.md), entrega 6 e linha Transversal). Na UNIRG, o interruptor começa desligado.

1. **A chave:** em **repo-claude → Settings → Variables and Secrets**, o segredo `ANTHROPIC_API_KEY`, sempre como
   **Secret** no painel da Cloudflare (ou `wrangler secret put`) e **nunca no `wrangler.jsonc`**, que está no
   repositório e é regravado a cada deploy. O Worker reinicia a API com a chave. O modelo é o padrão da API; o segredo
   `OMNI_AI_MODEL` troca. Sem a chave, o painel aparece desativado ("A IA de relatórios não está configurada neste
   servidor. Monte o relatório pelos campos.") e a rota responde 503 `IA_INDISPONIVEL`. A chave vale para o servidor
   inteiro: antes de cadastrá-la, desligue as duas IAs da demonstração, que tem a senha pública
   (`PATCH /omnisaude/api/platform/tenants/<id da demo>` com
   `{"settings": {"aiEnabled": false, "iaRelatoriosEnabled": false}}`; a partida não as religa, mas a instituição `demo`
   criada de novo nasce com as duas ligadas: com a chave no servidor, desligue-as de novo logo que ela subir).
2. **Antes de ligar na UNIRG, a avaliação:** com o aval do encarregado de dados da instituição, rode do seu computador
   o script de avaliação contra o modelo de verdade, com a chave só no terminal, e leia o relatório (as divergências
   mostram, caso a caso, o que o modelo montou) com quem vai usar. Na pasta `omnisaude`, com as dependências instaladas
   (`npm ci`), no PowerShell:

   ```powershell
   $env:ANTHROPIC_API_KEY = "<a chave>"
   npx tsx --tsconfig apps/api/scripts/tsconfig.json apps/api/scripts/avaliar-ia-relatorios.ts --saida "$env:TEMP\avaliacao-ia"
   Remove-Item Env:ANTHROPIC_API_KEY
   ```

   O relatório (markdown) e os dados (JSON) ficam na pasta de `--saida`; o caminho sai no fim. A rodada faz 72 pedidos
   (36 casos no jeito da UNIRG, com o catálogo da gestão e o da recepção), cada um com uns 25 mil tokens de prompt de
   sistema, a maior parte lida do cache do provedor. Sem a chave, o script não chama nada e explica como rodar; com
   `--simulado`, confere só o script ([`RELATORIOS.md`](RELATORIOS.md), "Avaliação").
3. **Ligar na instituição:** com o login da plataforma (seção anterior),
   `PATCH /omnisaude/api/platform/tenants/<id>` com `{"settings": {"iaRelatoriosEnabled": true}}`; desligar é o mesmo
   com `false`. O interruptor é só dos relatórios: não depende do `aiEnabled` (OCR, ditado estruturado e assistente) nem
   o liga. A instituição nova nasce com ele desligado; a demonstração, ligado (a partida liga a demonstração que nunca
   teve o interruptor gravado e não muda o valor gravado, nem o desligado pela plataforma).

## Sair do modo demonstração

Em `wrangler.jsonc`, troque `SEED_DEMO` e `DEMO_MOCKS` para `"false"` e configure as
integrações reais como segredos: `WHATSAPP_*`, `RNDS_*`, `SEFAZ_URL`, `SIGTAP_ZIP_URL`. O certificado
ICP-Brasil da RNDS (arquivo `.pfx`) vai para o bucket do R2 (botão **Upload**, por exemplo em
`certificados/rnds.pfx`), com o segredo `RNDS_CERT_PFX` = `r2:certificados/rnds.pfx` e a senha em
`RNDS_CERT_PASSPHRASE`. A instituição `demo` continua no banco: suspenda-a com
`PATCH /omnisaude/api/platform/tenants/<id>` (corpo `{"status": "SUSPENSO"}`).

## Alternativa: publicar do seu computador

Precisa do Node 22 e do **Docker Desktop aberto** (a imagem da API é construída na sua máquina e enviada
para a Cloudflare). Na pasta `omnisaude` do repositório, no PowerShell:

```powershell
npm ci
npx wrangler login
npm run cloudflare:deploy
```

Depois cadastre os segredos do passo 4, um de cada vez:

```powershell
npx wrangler secret put PG_HOST
```

## Limites desta publicação

- A API roda numa instância só: o Socket.IO (painel de chamada, censo de leitos) e a central de intérpretes
  de Libras guardam estado em memória.
- Sem Redis: os jobs rodam pelos Cron Triggers em vez da fila BullMQ.
- Chamadas de vídeo em Libras entre redes diferentes precisam de um servidor TURN (`TURN_URL`,
  `TURN_USERNAME`, `TURN_CREDENTIAL`).
- Para rodar num servidor próprio com Docker Compose, veja [`PUBLICACAO-SERVIDOR.md`](PUBLICACAO-SERVIDOR.md).
