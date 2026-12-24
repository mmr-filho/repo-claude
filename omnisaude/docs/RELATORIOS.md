# Relatórios (motor de relatórios da Fase 1)

Motor único para os relatórios do OmniSaúde: **relatórios prontos** (os AG do sistema anterior entram como definições
registradas), **modelos salvos** pelos usuários, o **construtor** para quem pode montar o próprio relatório e, depois, a
**IA** que monta a especificação a partir de uma pergunta. Substitui os relatórios do "Gestão da Saúde" do Assessor
Público ([Fase 1](FASE-1.md)).

Este documento é o **contrato** do motor: especificação, catálogo, escopo, rotas, permissões, auditoria, exportação,
relatórios fixos, modelos salvos e a migração `0037_relatorios`. O código do contrato está em
`packages/shared/src/relatorios.ts` (tipos, esquemas zod e regras puras, com testes). A etapa da API implementou o motor
em `apps/api/src/modules/relatorios` (catálogo SQL, compilador, execução, escopo, auditoria, histórico, exportação,
modelos e o registro dos fixos), a migração `0037_relatorios` e os testes `apps/api/test/relatorios-*`; as seções
marcadas "(etapa da API)" descrevem o que está no código. A tela é da etapa da web. Na integração com a agenda (entrega
2, 09/12/2026), as views e o catálogo passaram a ler o modelo da `0036_agenda` (decisões 33 a 41, no fim; a correção da
integração, em 10/12/2026, decidiu de 42 a 49). Na entrega 4 (13/12/2026), as views passaram a ler o atendimento da
entrega 3 (migração `0039_relatorios_ag`) e o motor ganhou o que os AG pediam: os filtros do detalhe, o texto do grupo
sem valor, o padrão de lista com vários valores e a data da linha sem horário (decisões 50 a 60); as definições dos sete
AG estão nas decisões 61 a 66, e a correção da entrega 4 (a página dos grupos vazios na tela, os dias de agenda do AG04,
as linhas a pedido da conferência e os títulos dos totais nos arquivos), de 67 a 72. Na entrega 5 (construtor dinâmico,
13/12/2026), o catálogo ganhou a fonte dos encaminhamentos feitos no atendimento (`referencias`), os campos da entrega 3
nos atendimentos e nas pessoas (migração `0040_construtor`), a chave da regulação (as Solicitações à regulação saem com
a regulação própria desligada) e a medida das colunas no PDF para o aviso do construtor (decisões 73 a 80); a tela, os
filtros do detalhe, o aviso do PDF e o "hoje" que vira o dia (81); e a correção, os campos que as telas mostram e as
fontes não tinham e o foco do botão ocupado (82 e 83). Na entrega 6 (IA para saída de dados, 13/12/2026), a IA monta a
especificação do construtor a partir do pedido em português ("IA que monta a especificação", abaixo, e a tabela dos
pedidos da migração `0041_relatorios_ia`; decisões 86 a 95, e as correções, 96 a 100). O BI conversacional (`/bi`), que
aceitava SQL, saiu na mesma entrega: a API não tem mais as rotas `/bi/*` (404), e o endereço `/bi` da web abre os
Relatórios Personalizados; ficam o pool só de leitura e o `validateBiQuery`, que o motor já usava.

> **Nada de dado real aqui.** Os PDFs do legado têm dados de pacientes: não entram no repositório (que é público), nem
> trechos deles. As seções dos AG abaixo descrevem só a estrutura. Os testes usam dados sintéticos (CPF com dígitos
> calculados, nomes e ids inventados).

| Parte                                                                                                                      | Onde                                                                                            | Etapa     |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------- |
| Contrato: especificação, catálogo, validação, layout, fixos, formatação, CSV, erros, rotas, tipos das respostas, auditoria | `packages/shared/src/relatorios.ts` (subcaminho `@omnisaude/shared/relatorios`, fora do barril) | contrato  |
| Permissões `relatorios.*`                                                                                                  | `packages/shared/src/roles.ts`                                                                  | contrato  |
| Testes do contrato e dos sete AG                                                                                           | `packages/shared/test/relatorios.test.ts`                                                       | contrato  |
| Banco: tabelas `report_models` e `report_runs`, views `bi.rel_*`, grants e índices                                         | migração `0037_relatorios` e `schema.prisma`                                                    | API       |
| Banco: as views de agendamentos, atendimentos e conferência sobre o atendimento da entrega 3; o dia de agenda do AG04      | migração `0039_relatorios_ag`                                                                   | entrega 4 |
| Banco: a view dos encaminhamentos do atendimento (`bi.rel_referencias`) e as colunas novas de atendimentos e pessoas       | migração `0040_construtor`                                                                      | entrega 5 |
| Medida do texto no PDF (Helvetica, WinAnsi) e o encaixe das colunas (`colunasNoPdf`, `avisoDasColunasNoPdf`)               | `packages/shared/src/relatorios-pdf.ts` e `packages/shared/src/relatorios.ts`                   | entrega 5 |
| Demonstração: destinos e encaminhamentos sintéticos nas oito situações (na carga do zero e na complementação da partida)   | `packages/database/src/seed/encaminhamentos.ts`, `completar.ts` e `partida-demo.ts`             | entrega 5 |
| API: catálogo SQL, compilador, execução, exportação, modelos, histórico                                                    | `apps/api/src/modules/relatorios`                                                               | API       |
| Testes da API (segurança, permissões, escopo, totais, fuso, exportações, modelos, registro dos fixos, os sete AG, motor)   | `apps/api/test/relatorios-*.test.ts` e `apps/api/test/helpers/relatorios.ts`                    | API       |
| Tela: abas Relatórios e Relatórios Personalizados (com busca), construtor, resultado, histórico                            | `apps/web/src/app/(app)/relatorios` e `apps/web/src/components/relatorios`                      | web       |
| Definições dos AG02 a AG09                                                                                                 | `packages/shared/src/relatorios-ag.ts`, em `RELATORIOS_FIXOS`                                   | entrega 4 |
| IA: contrato (formato da resposta, máscara, conversão, tipos da rota), prompt, laço de correção e modelo simulado          | `packages/shared/src/relatorios-ia.ts` e `packages/ai-engine/src/relatorios-ia*.ts`             | entrega 6 |
| IA: rota, provedor, limites, registro e trilha; a tabela dos pedidos (`report_ai_requests`)                                | `apps/api/src/modules/relatorios/ia`, migração `0041_relatorios_ia` e `schema.prisma`           | entrega 6 |
| Logotipo no PDF: a tabela `institution_logo`, a conferência do arquivo e as rotas `/admin/logo`                            | migração `0042_pendencias_da_equipe` e `apps/api/src/modules/admin` (`logotipo.ts`)             | entrega 7 |
| Logotipo no PDF: a aba Instituição da Administração (o envio, a prévia e a remoção)                                        | `apps/web/src/components/admin/logotipo-admin.tsx`                                              | entrega 7 |
| Testes do logotipo, com imagens sintéticas montadas byte a byte                                                            | `apps/{api,web}/test/admin-logotipo.test.ts` e `apps/api/test/helpers/imagens.ts`               | entrega 7 |

## Visão geral

```
especificação (JSON v1) ──► validarEspecificacao(spec, catalogoPermitido(permissões, { chaves }), { hoje, chaves })
                              │  erros com código e caminho (400/403) ─► tela mostra no campo; IA corrige
                              ▼
                       especificação normalizada ──► compilador (API): SQL parametrizado, só com o SQL do catálogo
                                                        │  + filtro de escopo (unidade da sessão ou rede)
                                                        ▼
                     pool só de leitura (omni_bi, réplica) ─ REPEATABLE READ READ ONLY ─ statement_timeout ─ teto de linhas
                                                        ▼
                     ResultadoRelatorio (página, grupos, subtotais, total geral)  ou  arquivo (PDF, XLSX, CSV)
                                                        ▼
                     report_runs (histórico) + trilha de auditoria encadeada (mesma transação, no primário)
```

- A **especificação** diz o quê (fonte, colunas, filtros, período, grupos, totais, ordenação). Nunca leva SQL, nome de
  tabela ou expressão: só chaves do catálogo e valores.
- O **catálogo** (lista fechada) diz o que existe: fontes e campos, com tipo, operadores, permissões e sensibilidade. No
  servidor, cada campo tem o SQL fixo dele; a especificação só escolhe entre eles.
- A mesma validação roda na tela (em tempo real, no campo), na API (antes de compilar) e no laço da IA (entrega 6).

## Especificação (versão 1)

Esquema zod `especificacaoSchema` (tipo `EspecificacaoRelatorio`). Profundidade fixa, sem recursão, todo objeto
fechado (`strictObject`) e os opcionais aceitam `null`, para servir de saída estruturada da IA
(`betaZodOutputFormat(especificacaoSchema)` funciona: as enumerações vão para a descrição, o período sai como `anyOf` e
o filtro, que se repete em `filtros` e nas `condicoes`, vira `$defs` com `$ref`, sem recursão).

```json
{
  "v": 1,
  "fonte": "agendamentos",
  "modo": "analitico",
  "colunas": [{ "campo": "hora_inicial" }, { "campo": "paciente" }, { "campo": "situacao", "rotulo": "Situação" }],
  "filtros": [
    { "campo": "situacao", "operador": "igual", "valores": ["AGENDADO", "CONFIRMADO"] },
    { "campo": "especialidade", "operador": "igual", "valores": ["225125"] }
  ],
  "periodo": { "tipo": "relativo", "campo": "data_agendada", "unidade": "mes", "de": -1, "ate": -1 },
  "agrupamentos": [
    { "campo": "unidade_realizadora", "exibir": ["unidade_realizadora_cnes"] },
    { "campo": "data_agendada", "granularidade": "dia" }
  ],
  "totalizadores": [
    { "id": "agendamentos", "funcao": "contagem" },
    { "id": "faltas", "funcao": "contagem", "condicoes": [{ "campo": "nao_compareceu", "operador": "igual", "valores": [true] }] },
    { "id": "pct_faltas", "funcao": "derivado", "operacao": "percentual", "operandos": ["faltas", "agendamentos"], "casasDecimais": 1 }
  ],
  "subtotais": true,
  "totalGeral": true,
  "ordenacao": [{ "campo": "hora_inicial", "direcao": "asc" }],
  "limite": null
}
```

| Propriedade               | Regra                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`                       | Sempre `1` (`VERSAO_ESPECIFICACAO`). Uma mudança incompatível cria a `v: 2` com conversão dos modelos salvos; a `v: 1` nunca muda de sentido.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `fonte`                   | Chave de `FONTES_RELATORIO`: `pessoas`, `agendamentos`, `remarcacoes`, `vagas`, `atendimentos`, `referencias`, `encaminhamentos`, `conferencia`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `modo`                    | `analitico` (padrão: uma linha por registro, com colunas) ou `sintetico` (uma linha por grupo do último nível; as colunas não entram e, sem totalizador, entra a contagem `quantidade`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `colunas`                 | Até 40, sem repetir; `rotulo` troca o título (até 80). Obrigatório no analítico.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `filtros`                 | Até 20. **E** entre filtros; **OU** entre os valores do mesmo filtro (até 50). `diferente` e `nao_contem` = nenhum dos valores.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `filtrosDoDetalhe`        | Até 20, com as regras dos filtros, só no analítico sem `limite` (`DETALHE_INVALIDO`). A linha que não passa neles **conta** nos grupos, nos subtotais e no total geral, e só não aparece no detalhe (a página da tela e as linhas dos arquivos). É o AG09: o atendimento sem agendamento e o dia de agenda contam no rodapé, e só os agendados são listados. O cabeçalho descreve cada um com "No detalhe: " na frente.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `periodo`                 | Absoluto (`de` e `ate` AAAA-MM-DD, inclusive) ou relativo (`unidade` dia, semana, mês ou ano; `de` e `ate` deslocamentos inclusive: mês passado = `mes`, -1, -1; últimos 7 dias = `dia`, -6, 0; a semana vai de segunda a domingo). `campo`: um de `camposPeriodo` da fonte (padrão `campoPeriodo`). Obrigatório nas fontes com `periodoObrigatorio`. Até 2 anos (732 dias). Datas no fuso da instituição.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `agrupamentos`            | Até 4 níveis, campos com `agrupa`, sem repetir. `granularidade` (dia, mês, ano) só em data. `exibir` (até 4): campos mostrados junto no cabeçalho (`<código> <nome>`), que também entram no agrupamento. `incluirVazios`: só no grupo pela data do período (todos os dias, meses ou anos do período, mesmo sem linha). `rotulo` troca o nome do nível.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `totalizadores`           | Até 12, com `id` próprio (minúsculas sem acento, números e `_`, começando por letra, até 40; não pode ser chave de campo). Funções: `contagem` (sem campo), `contagem_distinta`, `soma`, `media`, `minimo`, `maximo` (conforme `FUNCOES_POR_TIPO`) e `derivado` (`operacao` subtracao, adicao, divisao ou percentual entre dois totalizadores simples). `condicoes` (até 4, E entre elas, mesmas regras dos filtros) fazem a contagem condicional. Valem em cada grupo (subtotal), no total geral e, no sintético, em cada linha. Mínimo e máximo de data, data e hora ou hora dão a data ou a hora (`tipoDoTotalizador`), não número, e não entram no `derivado`, que só usa totais numéricos. `rotulo` (até 80) troca o nome; sem ele, `rotuloTotalizador` diz a função, o campo e as condições (`Quantidade (Não compareceu é Sim)`), e o padrão repetido leva o número da vez (`Quantidade (2)`). |
| `subtotais`, `totalGeral` | Padrão `true` (sem grupo, `subtotais` vira `false`). No sintético sem grupo, o resultado é só o total geral: `totalGeral: false` é recusado (`SEM_COLUNAS`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `ordenacao`               | Até 6. Analítico: campos com `ordena` (não totalizador); sem ordenação, as linhas saem pela data do período, crescente. Sintético: campos de grupo ou ids de totalizador. O desempate final é sempre a identificação da linha (estável).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `limite`                  | 1 a 200.000: só as N primeiras linhas na ordenação (no sintético, as N primeiras linhas do último nível). Os totais são das linhas que entram.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

**Normalização** (`normalizarEspecificacao`, idempotente; é o que o modelo salvo, o histórico e o compilador guardam e
recebem, tipo `EspecificacaoNormalizada`): todas as propriedades presentes, rótulos sem espaço sobrando (vazio vira
`null`), valores de lista sem repetição, máscara tirada dos números (CPF, CNS, telefone, CEP), período com o campo,
granularidade `dia` por padrão nas datas, `quantidade` no sintético sem totalizador, colunas vazias no sintético.
`filtrosDoDetalhe` só entra quando tem filtro (vazio ou nulo, a propriedade some), para a normalizada e o hash dos
modelos salvos e do histórico de antes da entrega 4 não mudarem.

**Validação** (`validarEspecificacao(entrada, fontes, { hoje })`): devolve a normalizada e avisos, ou **todos** os erros
(`ErroEspecificacao { codigo, caminho, mensagem }`), com o caminho do item (`filtros.1.valores.0`) para a tela marcar o
campo e a IA corrigir. Códigos (`CODIGOS_ERRO_ESPECIFICACAO`): `ESQUEMA`, `FONTE_DESCONHECIDA`, `FONTE_NAO_PERMITIDA`,
`CAMPO_DESCONHECIDO`, `CAMPO_NAO_PERMITIDO` (existe, o papel não vê), `CAMPO_INDISPONIVEL` (pendente de entrega),
`CAMPO_REPETIDO`, `OPERADOR_INVALIDO`, `VALOR_INVALIDO`, `QUANTIDADE_VALORES`, `QUANTIDADE_EXCEDIDA`, `ENTRE_INVERTIDO`,
`PERIODO_OBRIGATORIO`, `PERIODO_INVALIDO`, `PERIODO_LONGO`, `CAMPO_NAO_AGRUPA`, `GRANULARIDADE_INVALIDA`,
`VAZIOS_NAO_SUPORTADOS`, `TOTALIZADOR_INVALIDO`, `TOTALIZADOR_REPETIDO`, `ORDENACAO_INVALIDA`, `SEM_COLUNAS`,
`LIMITE_INVALIDO`, `ROTULO_INVALIDO`, `LAYOUT_INVALIDO`, `DEFINICAO_INVALIDA`, `DETALHE_INVALIDO` (filtros do detalhe no
sintético ou com limite). `erroDaValidacao` diz como a API
responde: falta de acesso vira 403 (`FONTE_NAO_PERMITIDA` ou `CAMPO_NAO_PERMITIDO`), o resto 400
`ESPECIFICACAO_INVALIDA`, sempre com a lista nos detalhes.

Limites em `LIMITES_RELATORIO`; período resolvido por `resolverPeriodo(periodo, hoje)`; atalhos da tela em
`PERIODOS_RAPIDOS` (hoje, ontem, amanhã, últimos 7 e 30 dias, esta semana, semana passada, próxima semana, este mês, mês
passado, próximo mês, últimos 12 meses, este ano, ano passado); descrição em português por `descreverPeriodo` e
`descreverFiltros` (vai no cabeçalho do PDF e da tela; os filtros do detalhe saem com "No detalhe: " na frente).

## Catálogo

Lista fechada (`CATALOGO_RELATORIOS`). Cada fonte (`FonteCatalogo`) tem rótulo, descrição, as permissões da tela
equivalente (`permissoes`, qualquer uma), a tela equivalente, os campos que limitam o escopo (`escopoUnidade`), as
permissões que também abrem a rede (`redeTambemCom`), os campos de período e os campos. Cada campo (`CampoCatalogo`):
chave estável (gravada nos modelos: não se renomeia), rótulo, descrição (para a tela e para a IA), tipo, sensibilidade,
permissões a mais, operadores aceitos, se agrupa, totaliza e ordena, valores da enumeração (com rótulo; `valoresAbertos`
quando o valor pode estar fora da lista, como o CBO), a lista de opções da referência, máscara, casas decimais, unidade
de medida, se entra por padrão no construtor e a pendência.

O catálogo do usuário é `catalogoPermitido(permissões)`: só as fontes que as permissões abrem, cada uma com os campos que
ele pode ver e o escopo (`rede` ou `unidade`). A tela e a IA recebem esse, nunca o inteiro. **Nunca há SQL no catálogo
compartilhado**: o SQL de cada campo fica na API (`catalogo-sql.ts`, mapa chave → expressões; forma no
[Compilador](#compilador-etapa-da-api)), e o teste da API confere que o mapa cobre exatamente os campos não pendentes de
cada fonte.

**Chaves da instituição** (`CHAVES_DO_CATALOGO`, entrega 5, decisão 75): a fonte com `exigeChave` só entra no catálogo
do usuário com a chave ligada (`catalogoPermitido(permissões, { chaves })`; a chave ausente conta como ligada). Hoje há
uma: `regulacao`, lida de `settings.regulacaoEnabled` da instituição (`chavesDoCatalogo(ctx)` na API), exigida pelas
Solicitações à regulação (`encaminhamentos`). Com a chave desligada, o motor trata a fonte como sem permissão: a
validação recusa com `FONTE_NAO_PERMITIDA` (403, caminho `fonte`, auditado como `relatorio.recusado`) e a mensagem
`mensagemDaFonteDesligada` ("A fonte Solicitações à regulação não está disponível: a regulação própria está desligada
na instituição."), antes de olhar a permissão; o modelo salvo da fonte continua na lista, indisponível
(`impedimento: 'acesso'`, `motivo` com a mesma mensagem); o relatório fixo dela fica invisível (`situacaoDoFixo` com
`chaves`). `GET /relatorios/catalogo` devolve `chaves` (o estado de cada chave) e `fontesDesligadas`
(`fontesDesligadas(permissões, chaves)`: `{ chave, rotulo, motivo }` das fontes que o papel abriria e a chave tirou), para
a tela marcar os modelos salvos e o histórico dessas fontes e validar com `validarEspecificacao(spec, catalogo.fontes,
{ hoje, chaves: catalogo.chaves })`. Ligada de novo, tudo volta como era (o modelo e o histórico não mudam).

| Tipo (`TIPOS_CAMPO`) | Operadores (`OPERADORES_POR_TIPO`; o campo pode restringir mais)                                | Agrupa por padrão   | Funções além da contagem (`FUNCOES_POR_TIPO`)  |
| -------------------- | ----------------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------- |
| `texto`              | igual, diferente, contém, não contém, começa com, vazio, não vazio                              | não                 | contagem distinta                              |
| `numero`             | igual, diferente, maior, maior ou igual, menor, menor ou igual, entre, vazio, não vazio         | não                 | contagem distinta, soma, média, mínimo, máximo |
| `data`, `data_hora`  | os de número (rótulos "depois de", "a partir de", "antes de", "até"); valores sempre AAAA-MM-DD | sim (dia, mês, ano) | contagem distinta, mínimo, máximo              |
| `hora`               | os de número, menos "diferente"; valores HH:MM                                                  | não                 | contagem distinta, mínimo, máximo              |
| `booleano`           | igual, vazio, não vazio                                                                         | sim                 | contagem distinta                              |
| `enumeracao`         | igual, diferente, vazio, não vazio                                                              | sim                 | contagem distinta                              |
| `referencia`         | igual, diferente, vazio, não vazio (valor = id da lista de opções)                              | sim                 | contagem distinta                              |
| `codigo`             | igual, diferente, começa com, vazio, não vazio (CPF e CNS: só igual e vazio)                    | não                 | contagem distinta                              |

A função só vale em campo com `totaliza` (por padrão, `TOTALIZA_POR_TIPO`: número, data, data e hora, hora e
referência; e `paciente`, para contar pacientes sem repetir). Contagem, contagem distinta e soma de grupo sem linhas dão
0; média, mínimo e máximo dão vazio. Mínimo e máximo de data e hora dão a data ou a hora ("primeira data agendada"), no
formato da célula; a contagem distinta conta pela identificação (o paciente pelo id, não pelo nome).

**Sensibilidade**: `administrativo`; `pessoal` (identificação, contato, endereço; pede `paciente.ler`, que os papéis com
relatório têm, e marca o dado pessoal na auditoria); `clinico` (pede `prontuario.ler`). Nenhum texto clínico livre entra
em fonte nenhuma (resumo clínico, critérios, justificativas, queixa, evolução, observações do agendamento).

**Campos pendentes**: existem no contrato (para os AG e para os modelos não mudarem de forma depois), mas o modelo atual
ainda não tem o dado. Ficam fora do catálogo do usuário (`CAMPO_INDISPONIVEL` diz o motivo e a entrega) e entram quando
a entrega trouxer o dado: basta tirar a `pendencia` do campo e pôr o SQL no mapa da API. Desde a entrega 4 (`0039`),
nenhum campo está pendente (o último era o código do atendimento); o mecanismo continua para as próximas entregas.

### Campos de unidade, profissional, agenda, especialidade e paciente

Repetidos em várias fontes, com a mesma forma. Os códigos de exibição seguem a [agenda](AGENDA.md) (seção 13): o da
unidade e o do profissional são os do sistema anterior; o da agenda e o do agendamento, os sequenciais do OmniSaúde.

| Campos                                                                                              | Tipo                                                                                                                                            | Sensível | Origem                                                                                                                          |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `<unidade>` (`unidade`, `unidade_realizadora`, `unidade_solicitante`, `unidade_executante`)         | referência (lista `unidades`, as em operação, sem a externa; a solicitante da agenda, lista `unidades_solicitantes`, com as externas, marcadas) | —        | `units.id` (filtro e grupo), `units.name` (exibição e ordem)                                                                    |
| `<unidade>_cnes`                                                                                    | código (agrupa)                                                                                                                                 | —        | `units.cnes`                                                                                                                    |
| `<unidade>_codigo`                                                                                  | código                                                                                                                                          | —        | `coalesce(units.legacy_code, units.cnes)`: o código do sistema anterior (o de-para da importação) ou, sem ele, o CNES           |
| `profissional` (e `profissional_solicitante`, `profissional_agendamento`)                           | referência (lista `profissionais`)                                                                                                              | —        | `users.id`; exibição `coalesce(users.social_name, users.name)`                                                                  |
| `profissional_codigo` (e `profissional_solicitante_codigo`, `profissional_agendamento_codigo`)      | código                                                                                                                                          | —        | `legacy_links.legacy_code` do vínculo `PROFISSIONAL` (o mais antigo), gravado pela importação das agendas; vazio sem importação |
| `agenda`, `agenda_codigo` (fontes da agenda; desde a `0040`, também atendimentos e encaminhamentos) | referência (lista `agendas`), código                                                                                                            | —        | `schedules.id` e `name`; `schedules.code` (sequencial na instituição: filtra como texto e ordena pelo número)                   |
| `especialidade`                                                                                     | enumeração aberta (sugestões `CBO_SUGESTOES`)                                                                                                   | —        | CBO de 6 dígitos (o rótulo vem do catálogo; fora da lista, o código)                                                            |
| `cbo`                                                                                               | código                                                                                                                                          | —        | o mesmo CBO                                                                                                                     |
| `paciente`                                                                                          | texto (totaliza: contagem distinta)                                                                                                             | pessoal  | `coalesce(patients.social_name, patients.name)`; busca por `name_key` ou `social_name_key`                                      |
| `paciente_codigo`                                                                                   | código                                                                                                                                          | pessoal  | `patients.legacy_code` (vazio no cadastro feito no OmniSaúde)                                                                   |
| `prontuario` (só agendamentos)                                                                      | código                                                                                                                                          | pessoal  | `patient_records.number` da pessoa na unidade realizadora (o mais antigo, como a agenda mostra; vazio sem prontuário)           |
| `paciente_cpf`, `paciente_cns`                                                                      | código (máscara)                                                                                                                                | pessoal  | `patients.cpf`, `patients.cns`                                                                                                  |
| `paciente_sexo`, `paciente_data_nascimento`                                                         | enumeração, data                                                                                                                                | pessoal  | `patients.sex`, `patients.birth_date`                                                                                           |
| `paciente_idade`, `paciente_faixa_etaria`                                                           | número (anos), enumeração (`FAIXAS_ETARIAS`)                                                                                                    | pessoal  | idade completa na data do registro (data local do agendamento, da remarcação, do atendimento ou da solicitação)                 |
| `paciente_telefone`, `paciente_telefone_fixo` (agendamentos e remarcações)                          | texto (máscara)                                                                                                                                 | pessoal  | `patients.phone`, `patients.landline_phone`                                                                                     |
| `paciente_municipio`, `paciente_uf`                                                                 | texto, código (agrupam)                                                                                                                         | pessoal  | `patients.city`, `patients.uf`                                                                                                  |

### Fonte `pessoas` (Pessoas)

- Permissão: `paciente.cadastrar`, `paciente.unificar` ou `prontuario.ler` (as da lista de Pessoas,
  `GET /patients/lista`). Escopo: **rede** (cadastro da rede, como a tela). Tela equivalente: Pessoas (`/pessoas`).
- Período opcional: `cadastrado_em` (padrão), `atualizado_em`, `data_obito`, `situacao_alterada_em` (entrega 5).
- View `bi.rel_pessoas`: `patients` sem os unificados (`merged_into_id is null`). Desde a `0040`, também a fonte do óbito,
  quando a situação do cadastro mudou e os campos codificados que o cadastro pede (etnia, nacionalidade, escolaridade,
  situação no mercado de trabalho, ocupação e situação de rua, na correção da entrega 5); as observações do óbito e o
  motivo da situação (texto livre) não entram.

| Campo                                          | Tipo                                | Sensível | Origem (`patients`)                                                                                |
| ---------------------------------------------- | ----------------------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `codigo`                                       | código                              | —        | `legacy_code`                                                                                      |
| `nome`, `nome_civil`, `nome_social`            | texto                               | pessoal  | `coalesce(social_name, name)`, `name`, `social_name` (busca por `name_key`, `social_name_key`)     |
| `cpf`, `cns`                                   | código (máscara)                    | pessoal  | `cpf`, `cns`                                                                                       |
| `data_nascimento`, `idade`, `faixa_etaria`     | data, número, enumeração            | pessoal  | `birth_date`; idade completa hoje (fuso da instituição)                                            |
| `sexo`, `raca_cor`                             | enumeração                          | pessoal  | `sex`, `raca_cor` (`RACA_COR`)                                                                     |
| `etnia`                                        | código (agrupa)                     | pessoal  | `etnia` (4 dígitos, quando a raça/cor é indígena; `0040`)                                          |
| `nacionalidade`                                | enumeração aberta                   | pessoal  | `nationality` (010 "Brasileira"; a estrangeira sai pelo código de 3 dígitos; `0040`)               |
| `nome_mae`                                     | texto                               | pessoal  | `mother_name` (busca por `mother_name_key`)                                                        |
| `telefone`, `telefone_fixo`, `telefone_recado` | texto (máscara; contém, começa com) | pessoal  | `phone`, `landline_phone`, `message_phone`                                                         |
| `municipio`, `uf`, `municipio_ibge`, `bairro`  | texto, código (agrupam)             | pessoal  | `city`, `uf`, `ibge_code`, `district`                                                              |
| `situacao_rua` ("Em situação de rua")          | booleano                            | pessoal  | `homeless` (`0040`)                                                                                |
| `escolaridade`, `situacao_trabalho`            | enumeração                          | pessoal  | `education` (`ESCOLARIDADE`), `work_situation` (`SITUACAO_TRABALHO`), as tabelas do e-SUS (`0040`) |
| `ocupacao` ("Ocupação (CBO)")                  | código (agrupa)                     | pessoal  | `occupation_cbo` (CBO 2002, 6 dígitos; `0040`)                                                     |
| `situacao_cadastro`                            | enumeração                          | —        | `status`                                                                                           |
| `situacao_alterada_em`                         | data e hora                         | —        | `status_changed_at` (a última inativação ou reativação; vazio se nunca mudou; `0040`)              |
| `falecido`, `data_obito`                       | booleano, data                      | pessoal  | `deceased_at is not null`, `deceased_at::date` (guardada à 00:00 UTC)                              |
| `fonte_obito`                                  | enumeração (`FONTE_OBITO`)          | pessoal  | `deceased_source` (`0040`)                                                                         |
| `bolsa_familia`                                | booleano                            | pessoal  | `bolsa_familia`                                                                                    |
| `sistema_origem`                               | enumeração (`SISTEMA_LEGADO`)       | —        | `legacy_source`                                                                                    |
| `cadastrado_em`, `atualizado_em`               | data e hora                         | —        | `created_at`, `updated_at`                                                                         |

Conferido contra o cadastro na correção da entrega 5, ficam de fora: o responsável legal (nome, CPF e vínculo: dado de
outra pessoa, que nenhum relatório da gestão pediu), o ponto de referência (texto livre), o endereço completo
(logradouro, número, complemento e CEP: o bairro e o município bastam para agrupar), os outros documentos e contatos
(NIS, RG, nome do pai, município de nascimento, e-mail e o contato do recado: a fonte já identifica pelo CPF, pelo CNS e
pelos telefones) e quem inativou ou reativou (está na tela da pessoa e na trilha, `paciente.situacao`). Entram com campo
novo na view, se a gestão pedir ([BACKLOG-FASE-2.md](BACKLOG-FASE-2.md)).

### Fonte `agendamentos` (Agendamentos)

- Permissão: `agenda.ler`. Escopo: `unidade_realizadora` (a unidade da agenda, `appointments.unit_id`), como a lista da
  agenda: a unidade solicitante não vê no relatório o que pediu a outra unidade. Tela equivalente: Agenda (`/agenda`).
- Período obrigatório: `data_agendada` (padrão), `marcado_em` (data de digitação), `confirmado_em`, `cancelado_em`,
  `falta_em`, `chegada_em`.
- View `bi.rel_agendamentos`: `appointments` com `schedules`, `units` (realizadora e solicitante), `slot_types`, `users`
  (profissional e quem marcou, confirmou, cancelou e lançou a falta), `patients`, o prontuário (`patient_records`), o
  agendamento anterior (`rescheduled_from_id`), o atendimento ligado (`encounters.appointment_id`, único desde a `0036`;
  desde a `0039`, o cancelado não entra) e a solicitação da regulação atendida (`regulation_requests.appointment_id`, a mais recente). Sem
  `appointments.notes`, `extra_reason` e `legacy_data` (dele, só o nome e o CPF do usuário do sistema anterior, em quem
  marcou).

| Campo                                                            | Tipo                                                    | Sensível                                                                                | Origem                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data_agendada`                                                  | data (civil)                                            | —                                                                                       | `date` (a data do agendamento no fuso da instituição, gravada pela agenda)                                                                                                                                                                                                 |
| `hora_inicial`, `hora_final`, `data_hora_agendada`, `dia_semana` | hora, hora, data e hora, enumeração                     | —                                                                                       | `starts_at`, `ends_at` no fuso da instituição                                                                                                                                                                                                                              |
| `situacao`                                                       | enumeração                                              | —                                                                                       | `status` (`ATENDIDO` aparece como "Chegou", como na agenda)                                                                                                                                                                                                                |
| `tipo`, `tipo_nome`                                              | enumeração aberta (lista `tipos_vaga`), texto           | —                                                                                       | `kind`: o tipo de vaga (`slot_types`; primeira consulta e retorno com rótulo no catálogo; os da instituição pela lista e, no resultado, pelo nome do cadastro: a API junta os tipos da instituição aos valores da coluna e aos nomes dos filtros); `slot_types.label`      |
| `canal`                                                          | enumeração (`CANAIS_AGENDAMENTO`)                       | —                                                                                       | `channel` (o canal da marcação)                                                                                                                                                                                                                                            |
| `encaixe`, `posicao`, `ficha`                                    | booleano, número, número                                | —                                                                                       | `extra`, `seat` (vazia no encaixe), `ticket`                                                                                                                                                                                                                               |
| `unidade_realizadora`, `_cnes`, `_codigo`                        | referência, código                                      | —                                                                                       | `unit_id`                                                                                                                                                                                                                                                                  |
| `unidade_solicitante`, `_cnes`, `_codigo`                        | referência (lista `unidades_solicitantes`), código      | —                                                                                       | `requesting_unit_id` (própria ou externa)                                                                                                                                                                                                                                  |
| `profissional`, `profissional_codigo`                            | referência, código                                      | —                                                                                       | `professional_id`                                                                                                                                                                                                                                                          |
| `especialidade`, `cbo`                                           | enumeração aberta, código                               | —                                                                                       | `schedules.cbo`                                                                                                                                                                                                                                                            |
| `agenda`, `agenda_codigo`                                        | referência (lista `agendas`), código                    | —                                                                                       | `schedule_id`, `schedules.code`                                                                                                                                                                                                                                            |
| `agendamento_codigo`, `agendamento_codigo_legado`                | código                                                  | —                                                                                       | `code` (sequencial; ordena pelo número), `legacy_code` (o código no sistema anterior, no importado)                                                                                                                                                                        |
| campos do paciente (com os telefones e o prontuário)             |                                                         | pessoal                                                                                 | `patient_id`                                                                                                                                                                                                                                                               |
| `marcado_por`                                                    | referência (lista `usuarios`)                           | —                                                                                       | `created_by`; sem usuário, o nome do usuário do sistema anterior (`legacy_data`, na importação) ou o canal ("WhatsApp", "Aplicativo do cidadão", "Importação do sistema anterior")                                                                                         |
| `marcado_por_cpf`                                                | código (máscara)                                        | pessoal; pede `auditoria.ler` ou `cadastros.profissionais` (no lugar de `paciente.ler`) | `users.cpf` de `created_by` (ou o CPF do usuário do sistema anterior)                                                                                                                                                                                                      |
| `marcado_em` ("Data de digitação")                               | data e hora                                             | —                                                                                       | `created_at`                                                                                                                                                                                                                                                               |
| `confirmado_em`, `confirmado_por`, `canal_confirmacao`           | data e hora, referência (lista `usuarios`), enumeração  | —                                                                                       | `confirmed_at`, `confirmed_by`, `confirmation_channel`                                                                                                                                                                                                                     |
| `cancelado_em`, `cancelado_por`, `canal_cancelamento`            | data e hora, referência (lista `usuarios`), enumeração  | —                                                                                       | `cancelled_at`, `cancelled_by`, `cancel_channel`                                                                                                                                                                                                                           |
| `motivo_cancelamento`                                            | texto                                                   | pessoal                                                                                 | `cancel_reason`                                                                                                                                                                                                                                                            |
| `falta_em`, `falta_por`, `chegada_em`                            | data e hora, referência (lista `usuarios`), data e hora | —                                                                                       | `no_show_at`, `no_show_by`, `arrived_at`                                                                                                                                                                                                                                   |
| `remarcacao`, `remarcado_de`                                     | booleano, data e hora                                   | —                                                                                       | `rescheduled_from_id is not null`; `starts_at` do anterior, só se ele é da mesma unidade (a remarcação importada entre unidades fica sem a data da outra)                                                                                                                  |
| `chegada_registrada`                                             | booleano                                                | —                                                                                       | chegada registrada (`arrived_at`), atendimento ligado ou `status = 'ATENDIDO'`                                                                                                                                                                                             |
| `atendimento_situacao`                                           | enumeração                                              | —                                                                                       | `encounters.status` do atendimento ligado                                                                                                                                                                                                                                  |
| `atendimento_codigo`                                             | código                                                  | —                                                                                       | `encounters.code` do atendimento ligado (filtra como texto, ordena pelo número; vazio sem atendimento)                                                                                                                                                                     |
| `resultado_atendimento`                                          | enumeração (`ROTULOS_RESULTADO_ATENDIMENTO`)            | —                                                                                       | "Atendido" (o atendimento realizado), "Não Atendido" (o atendimento existe e não foi realizado) ou vazio (sem atendimento): a Situação do AG09 do legado                                                                                                                   |
| `executado`                                                      | booleano                                                | —                                                                                       | atendimento ligado realizado (`realized_at`, mantido pelo banco desde a `0038`; o importado traz o do sistema anterior). A chegada (`ATENDIDO`) não é execução                                                                                                             |
| `nao_compareceu` ("Falta lançada")                               | booleano                                                | —                                                                                       | `status = 'FALTOU'` (o "Não Executados" do AG07)                                                                                                                                                                                                                           |
| `nao_compareceu_sem_atendimento` ("Não compareceu")              | booleano                                                | —                                                                                       | o agendado (fora o cancelado e o remarcado) sem atendimento realizado: a falta, o agendado sem baixa, a chegada desfeita e o atendimento que existe e não foi realizado (aberto, só com atestado, do acadêmico sem validação, evadido). O "Total Não Compareceram" do AG09 |
| `veio_da_regulacao`, `protocolo_regulacao`                       | booleano, código                                        | —                                                                                       | solicitação com `appointment_id` deste agendamento                                                                                                                                                                                                                         |

Os três campos da remarcação que eram pendentes (`remarcado_por`, `motivo_remarcacao`, `canal_remarcacao`) saíram desta
fonte: a remarcação tem fonte própria, abaixo (o modelo salvo que os usava abre com o aviso de ajuste; ver "Modelos
salvos").

Conferido contra a agenda na correção da entrega 5, ficam de fora ([BACKLOG-FASE-2.md](BACKLOG-FASE-2.md)): quem
autorizou o encaixe (`extra_authorized_by`; o motivo é texto livre); o resto do histórico do agendamento (a falta
desfeita, quem registrou a chegada, o papel e a unidade de quem marcou), que pede ler `appointment_events` como a fonte
Remarcações; a lista de espera (`waitlist_entries`), que é outro registro e pede fonte nova; e, da Manutenção, se o dia
do agendamento fechou depois de marcado (os afetados) e os feriados cadastrados (a fonte Vagas tem a categoria do dia
fechado). Da Gerar Agenda, a vigência, o modo (hora marcada ou fichas) e as versões da grade (`schedule_versions`)
também ficam para depois: a fonte Vagas é por dia, com a grade que valeu.

### Fonte `remarcacoes` (Remarcações)

- Permissão: `agenda.ler`. Escopo: `unidade_realizadora` (a unidade da agenda do agendamento que saiu). Tela
  equivalente: Agenda (o histórico do agendamento).
- Período obrigatório: `remarcado_em` (padrão), `data_hora_anterior`, `nova_data_hora`.
- View `bi.rel_remarcacoes`: uma linha por evento `REMARCADO` ou `REMANEJADO` do histórico do agendamento
  (`appointment_events`): a remarcação da tela, o remanejamento em lote, a importada e a reconstruída pela `0036` (essa
  com o motivo "Remarcado antes da migração 0036 (sem motivo registrado)" e sem o papel e a unidade de quem remarcou). O
  agendamento novo é o de `data.para`, só se ele é da mesma unidade realizadora: a remarcação importada entre unidades
  não mostra à unidade o agendamento da outra (o escopo é a realizadora), e a nova data e hora sai do próprio evento
  (`data.novoInicio`).

| Campo                                                                                                             | Tipo                                                                  | Sensível | Origem                                                                                       |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------- |
| `remarcado_em` ("Data do reagendamento")                                                                          | data e hora                                                           | —        | `appointment_events.at`                                                                      |
| `tipo`                                                                                                            | enumeração (`REMARCADO`, `REMANEJADO`)                                | —        | `kind`                                                                                       |
| `data_hora_anterior`, `nova_data_hora`                                                                            | data e hora                                                           | —        | `starts_at` do agendamento que saiu e do novo (o de outra unidade: o `novoInicio` do evento) |
| `motivo`                                                                                                          | texto                                                                 | pessoal  | `reason`                                                                                     |
| `canal`                                                                                                           | enumeração (`CANAIS_AGENDAMENTO`)                                     | —        | `channel`                                                                                    |
| `remarcado_por`, `remarcado_por_papel`, `remarcado_na_unidade`                                                    | referência (lista `usuarios`), enumeração aberta (papéis), referência | —        | `user_id`, `role` e `unit_id` do evento (vazios quando foi o cidadão, o sistema ou a `0036`) |
| `agendamento_codigo`, `situacao`                                                                                  | código, enumeração                                                    | —        | o agendamento que saiu                                                                       |
| `novo_agendamento_codigo`, `nova_situacao`, `nova_agenda`                                                         | código, enumeração, referência (lista `agendas`)                      | —        | o agendamento novo da mesma unidade (vazios quando ele é de outra)                           |
| `unidade_realizadora`, `unidade_solicitante` (com `_cnes` e `_codigo`), `profissional`, `especialidade`, `agenda` |                                                                       | —        | do agendamento que saiu, com os códigos                                                      |
| campos do paciente (com os telefones)                                                                             |                                                                       | pessoal  | a idade é a da data do reagendamento                                                         |

### Fonte `vagas` (Vagas e cotas)

- Permissão: `agenda.ler`. Escopo: `unidade` (`schedules.unit_id`). Tela equivalente: Agenda, aba Agendas (as vagas do
  dia).
- Período obrigatório: `data` (data civil).
- Uma linha por **agenda e dia**: view `bi.rel_agenda_dias`, da linha do dia que a agenda grava (`schedule_days`: o
  retrato do dia, que não muda depois que ele passa; o dia que a agenda ainda não gerou não aparece). A agenda grava a
  linha de **todo** dia do horizonte (`VagasService.garantirDias`), com 0 vaga no fim de semana e no dia fora do turno:
  `dia_de_agenda` (desde a `0039`) separa o dia com turno na grade ou com agendado que ocupa vaga, e o AG04 lista só
  esses. As utilizadas seguem a regra da agenda: os agendamentos da agenda e da data nas situações que ocupam a vaga
  (`AGENDADO`, `CONFIRMADO`, `ATENDIDO`, `FALTOU`), sem os encaixes, que saem à parte.

| Campo                                                         | Tipo                         | Origem                                                                                                                                                                                                              |
| ------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`, `dia_semana`                                          | data (civil), enumeração     | `schedule_days.date`                                                                                                                                                                                                |
| `unidade`, `_cnes`, `_codigo`                                 | referência, código           | `schedules.unit_id`                                                                                                                                                                                                 |
| `agenda`, `agenda_codigo`, `agenda_ativa`                     | referência, código, booleano | `schedules.id`, `name`, `code`, `active`                                                                                                                                                                            |
| `profissional`, `profissional_codigo`, `especialidade`, `cbo` |                              | `schedules.professional_id`, `schedules.cbo`                                                                                                                                                                        |
| `vagas` ("Vagas da grade"), `vagas_fechadas`, `cotas`         | número                       | `capacity`, `blocked`, `offered` (as oferecidas: a grade menos as fechadas)                                                                                                                                         |
| `utilizadas`, `encaixes`                                      | número                       | os agendamentos que ocupam a vaga, sem o encaixe; os encaixes nas mesmas situações                                                                                                                                  |
| `restante`                                                    | número                       | `cotas − utilizadas` (negativo quando um fechamento ou uma grade nova deixou agendados acima das cotas)                                                                                                             |
| `dia_fechado`, `motivo_fechamento`                            | booleano, enumeração         | `closed_reason` preenchido; a categoria do fechamento do dia inteiro (feriado ou ponto facultativo, ausência, bloqueio, agenda encerrada, profissional desativado), sem o motivo digitado do bloqueio e da ausência |
| `dia_de_agenda` ("Dia de agenda")                             | booleano                     | `capacity > 0` (turno na grade, mesmo que o dia tenha fechado depois) ou agendado que ocupa vaga no dia (o que ficou de uma grade antiga); o fim de semana e o dia fora da grade, sem agendado, ficam com Não       |
| `unidades_solicitantes`, `vagas_reservadas`                   | texto, número                | `schedule_day_requesters`: `<código>-<nome> (<vagas>)` de cada unidade, separados por vírgula (vazio: o dia é aberto a qualquer solicitante); a soma das reservas                                                   |
| `origem`                                                      | enumeração                   | `source` (`GRADE`, `LEGADO` ou `MIGRACAO`)                                                                                                                                                                          |

Todos administrativos. Identificação da linha (desempate): o número da agenda e a linha do dia. Os campos do turno e da
cota por tipo (`turno`, `hora_inicial`, `hora_final`, `horarios`, `bloqueado`, `cotas_primeira`, `cotas_retorno`,
`utilizadas_primeira`, `utilizadas_retorno`) saíram: a agenda guarda o dia, não o turno, e uma cota só por dia (o tipo
de vaga fica no agendamento). A view `bi.rel_agenda_bloqueios` (os bloqueios e as ausências que valem, sem o motivo)
não é lida por fonte nenhuma: a linha do dia já desconta os bloqueios; fica para a lista dos fechamentos (entrega 4).

### Fonte `atendimentos` (Atendimentos)

- Permissão: `agenda.ler` ou `prontuario.ler`. Escopo: `unidade` (`encounters.unit_id`). Tela equivalente: Agenda
  (chegada) e Atendimentos. Sem `prontuario.ler`, só os campos administrativos (o desfecho, o CID e a classificação de
  risco somem); nenhum texto clínico em caso nenhum (nem o motivo da data passada, o comentário da devolução e o motivo
  do cancelamento).
- Período obrigatório: `data` (início, padrão), `fim`, `realizado_em` ou `lancado_em` (os dois últimos desde a `0040`).
- View `bi.rel_atendimentos`: `encounters` com `units`, `patients`, o responsável (`users`), quem abriu, o agendamento e a
  agenda (quando veio da chegada, pelo vínculo único da `0036`), a lotação do responsável na unidade
  (`user_assignments`, para o CBO sem agenda) e a última classificação de risco (`triages.risk_color`). Desde a `0039`,
  sem o atendimento cancelado (aberto por engano: não conta em nada); a situação continua com o valor Cancelado na
  lista, para o modelo salvo que o usa continuar válido (não traz linha). Desde a `0040` (entrega 5, decisão 76), os
  campos da entrega 3: a situação que a lista de atendimentos mostra, quando ficou realizado, quem encerrou, o acadêmico,
  a revisão do preceptor, quem validou e quando, o lançamento (e se foi com data passada) e a soma dos procedimentos; e,
  na correção da entrega, a agenda do agendamento e o importado do sistema anterior, que o painel do atendimento mostra.

| Campo                                                     | Tipo                                    | Sensível    | Origem (`encounters`)                                                          |
| --------------------------------------------------------- | --------------------------------------- | ----------- | ------------------------------------------------------------------------------ |
| `data`, `hora`, `inicio`, `fim`, `duracao_min`            | data, hora, data e hora, número (min)   | —           | `started_at`, `ended_at` no fuso                                               |
| `encerrado_por`                                           | referência (usuários)                   | —           | `ended_by`                                                                     |
| `unidade`, `_cnes`, `_codigo`                             |                                         | —           | `unit_id`                                                                      |
| `tipo`, `situacao`                                        | enumeração                              | —           | `kind`, `status`                                                               |
| `situacao_tela`                                           | enumeração                              | —           | a da lista (`situacaoExibidaDoAtendimento`), abaixo                            |
| `realizado_em`                                            | data e hora                             | —           | `realized_at` (o encerramento ou a última assinatura, o que vier depois)       |
| `profissional`, `profissional_codigo`                     |                                         | —           | `responsible_id`                                                               |
| `academico`                                               | referência (profissionais)              | —           | `academic_id`                                                                  |
| `revisao_preceptor`                                       | enumeração                              | —           | os registros do acadêmico (`clinical_notes.academic_id`), abaixo               |
| `validado_por`, `validado_em`                             | referência (profissionais), data e hora | —           | `validated_by` e `signed_at` da última validação                               |
| `especialidade`, `cbo`                                    |                                         | —           | `schedules.cbo` (agendado) ou `user_assignments.cbo` do responsável na unidade |
| `agendado`, `agendamento_data_hora`, `agendamento_codigo` | booleano, data e hora, código           | —           | `appointment_id`, `appointments.starts_at`, `appointments.code`                |
| `agenda`, `agenda_codigo`                                 | referência (lista `agendas`), código    | —           | `appointments.schedule_id`, `schedules.code` (vazios sem agendamento; `0040`)  |
| campos do paciente (sem telefones)                        |                                         | pessoal     | `patient_id`                                                                   |
| `registrado_por`                                          | referência                              | —           | `created_by`                                                                   |
| `lancado_em`, `data_passada`                              | data e hora, booleano                   | —           | `created_at`, `late_entry_reason is not null` (o motivo não sai)               |
| `atendimento_codigo`                                      | código                                  | —           | `code` (sequencial; filtra como texto, ordena pelo número)                     |
| `importado` ("Importado do sistema anterior")             | booleano                                | —           | `legacy_source is not null` (a importação dos atendimentos; `0040`)            |
| `realizado`                                               | booleano                                | —           | `realized_at` (encerrado com registro assinado que não é só o atestado)        |
| `procedimentos`                                           | número (soma)                           | —           | `clinical_notes.data.procedimentos` dos registros assinados, abaixo            |
| `desfecho`, `cid_principal`, `classificacao_risco`        | enumeração, código, enumeração          | **clínico** | `outcome`, `main_cid`, `triages.risk_color` (a última)                         |

- **Situação na tela** (`situacao_tela`, `ROTULOS_SITUACAO_TELA_ATENDIMENTO`, na ordem): Aguardando (`ABERTO`),
  Classificado (`TRIADO`), Em atendimento, Realizado, Aguardando o preceptor, Encerrado sem registro e Evasão
  (`EVADIU`). O que não está encerrado mostra a situação gravada; o encerrado é Realizado (`realized_at`), senão
  Aguardando o preceptor (algum registro rascunho enviado, `submitted_at`, como o filtro da lista), senão Encerrado sem
  registro.
- **Revisão do preceptor** (`revisao_preceptor`, `ROTULOS_REVISAO_PRECEPTOR`): Sem acadêmico, Com o acadêmico,
  Aguardando o preceptor, Devolvido para correção e Validado pelo preceptor. Sobre os registros do acadêmico, como a
  fila do preceptor (`situacaoDoRegistro`): algum enviado e não devolvido depois (aguardando); senão algum devolvido;
  senão algum rascunho; senão algum validado. Sem registro do acadêmico, Com o acadêmico se o atendimento tem acadêmico,
  senão Sem acadêmico.
- **Procedimentos registrados** (`procedimentos`): a soma das quantidades dos itens com código em
  `data.procedimentos` dos registros assinados (o do acadêmico só depois da validação); a quantidade que não é inteiro
  de 1 a 999 (o limite da tela, `LIMITES_PROCEDIMENTOS`) conta 1, como a vazia ou zero em `procedimentosDe`. A consulta
  que a assinatura lança sozinha na produção não está no registro e não entra; o atendimento sem registro dá 0.
- Ficam de fora (conferido contra as telas na correção da entrega 5; [BACKLOG-FASE-2.md](BACKLOG-FASE-2.md)): desde
  quando o registro aguarda o preceptor (`submitted_at`) e quem devolveu, que são de cada registro (a revisão do preceptor
  resume o atendimento); os documentos impressos (atestado, declaração, comprovante), que pedem fonte própria; e, da
  Gerar Atendimentos, quem fechou o dia e quantas vezes (`day_closings`), que também pede fonte própria.

### Fonte `referencias` (Encaminhamentos)

Os encaminhamentos feitos no atendimento (entrega 3), desde a `0040` (entrega 5, decisões 73 e 74). A chave é nova
(`referencias`) porque `encaminhamentos` já era a regulação, com modelos salvos e histórico gravados.

- Permissão: `encaminhamento.ler` ou `encaminhamento.registrar` (as da tela de Encaminhamentos). Escopo: a unidade
  solicitante **ou** a de destino (`escopoUnidade: ['unidade_solicitante', 'unidade_destino']`, um OU no compilador),
  como a tela: os enviados pela unidade (`referrals.unit_id`) e os recebidos nela (o interno marcado nas agendas dela:
  a unidade do agendamento gravado no encaminhamento, `referrals.appointment_id`, como o filtro dos recebidos de
  `GET /encaminhamentos`). Só `relatorios.rede` abre a rede. Tela equivalente: Encaminhamentos (`/encaminhamentos`).
- Período obrigatório: `encaminhado_em` (padrão), `agendado_para`, `realizado_em`, `contrarreferencia_em`,
  `cancelado_em`.
- View `bi.rel_referencias`: `referrals` com `referral_destinations`, `units` (solicitante e a do agendamento),
  `users` (solicitante, quem registrou e quem cancelou), `patients`, o atendimento de origem e, no interno agendado, o
  agendamento no fim da cadeia das remarcações (`LATERAL` com `WITH RECURSIVE`: a cada passo, o filho mais novo por
  `created_at`, até 50 passos, como `finsDaCadeia` da tela) com o atendimento, a agenda e o profissional dele (estes
  dois na correção da entrega, como a lista e o detalhe mostram). **Sem** `reason`, `criteria`,
  `protocol_issues` (só se há pendência), `counter_referral`, `cancel_reason`, as orientações do destino e o código do
  sistema anterior.

| Campo                                                       | Tipo                                       | Sensível    | Origem (`referrals`)                                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------ |
| `protocolo`                                                 | código                                     | —           | `protocol` (ENC-AAAA-NNNNNN; ordena pelo `code`)                                                                         |
| `encaminhado_em`                                            | data e hora                                | —           | `created_at`                                                                                                             |
| `destino`, `destino_codigo`, `tipo_destino`                 | texto (agrupa), código, enumeração         | —           | `destination_name` (o nome na emissão), `referral_destinations.code`, `.kind` (`ROTULOS_TIPO_DESTINO`)                   |
| `via`                                                       | enumeração                                 | —           | `route` (`ROTULOS_VIA_ENCAMINHAMENTO`: Interno, Externo)                                                                 |
| `especialidade`, `cbo` ("CBO do destino")                   |                                            | —           | `cbo` (o do destino, gravado na emissão; o rótulo diz de quem é, ao lado do CBO do solicitante)                          |
| `unidade_destino` (+ `_cnes`, `_codigo`)                    |                                            | —           | a unidade do agendamento gravado (`appointments.unit_id`; vazio no externo e no que aguarda vaga)                        |
| `prioridade`                                                | enumeração                                 | —           | `priority` (`PRIORIDADES_REGULACAO`, os rótulos e a ordem da tela)                                                       |
| `situacao`                                                  | enumeração                                 | —           | a situação exibida (`situacaoExibidaDoEncaminhamento`), abaixo                                                           |
| `unidade_solicitante` (+ `_cnes`, `_codigo`)                |                                            | —           | `unit_id`                                                                                                                |
| `profissional_solicitante` (+ `_codigo`), `cbo_solicitante` |                                            | —           | `requester_id`, `requester_cbo`                                                                                          |
| campos do paciente (sem telefones)                          |                                            | pessoal     | `patient_id` (a idade na data do encaminhamento)                                                                         |
| `cid`                                                       | código                                     | **clínico** | `cid`                                                                                                                    |
| `agendado_para`                                             | data e hora                                | —           | interno: `starts_at` do agendamento no fim da cadeia; externo: `external_scheduled_at`                                   |
| `local_externo`, `codigo_externo`                           | texto (agrupa), código                     | —           | `external_place`, `external_code`                                                                                        |
| `agendamento_codigo`, `atendimento_origem_codigo`           | código                                     | —           | o código do agendamento no fim da cadeia; o do atendimento de origem (`encounter_id`)                                    |
| `agenda`, `agenda_codigo`                                   | referência (lista `agendas`), código       | —           | a agenda do agendamento no fim da cadeia (`schedule_id`, `schedules.code`; vazios no externo e no que aguarda vaga)      |
| `profissional_agendamento` (+ `_codigo`)                    | referência (lista `profissionais`), código | —           | o profissional do agendamento no fim da cadeia (`professional_id`, com o código do sistema anterior)                     |
| `realizado_em`                                              | data e hora                                | —           | `performed_at` (externo e importado) ou, no interno agendado e atendido, o `realized_at` do atendimento no fim da cadeia |
| `contrarreferencia_em`, `cancelado_em`, `cancelado_por`     | data e hora, data e hora, referência       | —           | `counter_referral_at`, `cancelled_at`, `cancelled_by` (os textos não saem)                                               |
| `dias_ate_agendamento`, `dias_ate_realizacao`               | número (dias)                              | —           | data local de `agendado_para` (ou de `realizado_em`) menos a de `encaminhado_em`                                         |
| `pendencia_protocolo`, `importado`                          | booleano                                   | —           | `cardinality(protocol_issues) > 0`, `legacy_source is not null`                                                          |
| `registrado_por`                                            | referência (usuários)                      | —           | `created_by`                                                                                                             |

- **Situação** (`ROTULOS_SITUACAO_ENCAMINHAMENTO`, na ordem da tela): Aguardando vaga, Guia emitida, Agendado, Não
  compareceu, Agendamento cancelado, Realizado, Contrarreferência recebida e Cancelado. É a gravada, menos no interno
  agendado com o agendamento: pelo agendamento no fim da cadeia, atendido com o atendimento realizado é Realizado (só
  atendido, Agendado), faltou é Não compareceu, cancelado é Agendamento cancelado, os outros Agendado. O teste da API
  confere o relatório contra a lista da tela, enviados e recebidos, em cada unidade.
- **Dias negativos** (pendência da entrega 7, em [`PENDENCIAS.md`](PENDENCIAS.md)): o encaminhamento feito num
  atendimento iniciado num dia anterior ao do registro do encaminhamento ainda pode dar dias negativos em "Dias até o
  agendamento" e "Dias até a realização". Esses campos partem de `encaminhado_em` (`referrals.created_at`, na view da
  `0040`), e o acompanhamento aceita a data marcada e a realização desde o dia do início do atendimento de origem
  (PENDENCIAS-204; [`ATENDIMENTO.md`](ATENDIMENTO.md), decisão (k)). No atendimento registrado com data passada, o
  início fica até 7 dias (`DIAS_DATA_PASSADA`) antes do registro do atendimento; no deixado aberto de um dia anterior
  ("Aberto desde"), não há limite. A correção pede uma migração nova na view ou outra conta no catálogo.
- Ficam de fora (conferido contra a lista e o detalhe na correção da entrega 5; [BACKLOG-FASE-2.md](BACKLOG-FASE-2.md)):
  a marca de pessoa falecida (está na fonte Pessoas), a data do atendimento de origem (sai o código dele), o histórico
  do encaminhamento (`referral_events`: quem agendou, quem registrou o acompanhamento e quando; da fonte, só quem
  registrou e quem cancelou) e o catálogo dos destinos (a unidade, o tipo de vaga, o protocolo e as agendas ativas de
  cada destino), que pede fonte própria: a `unidade_destino` é a do agendamento.

### Fonte `encaminhamentos` (Solicitações à regulação)

A regulação própria (fila única). A chave continua `encaminhamentos`, para os modelos salvos e o histórico continuarem
com o mesmo sentido; desde a entrega 5, o rótulo é "Solicitações à regulação" (decisão 73) e a fonte pede a chave
`regulacao`: com `settings.regulacaoEnabled = false`, sai do catálogo de todos e o motor a recusa como fonte sem
permissão ([Catálogo](#catálogo), decisão 75).

- Permissão: `regulacao.ler`. Escopo: `unidade_solicitante` (`regulation_requests.unit_id`); quem tem
  `regulacao.regular` vê a rede, como na tela da regulação. Tela equivalente: Regulação (`/regulacao`).
- Período obrigatório: `solicitado_em` (padrão), `decidido_em`, `agendado_para`, `encerrado_em`.
- View `bi.rel_encaminhamentos`: `regulation_requests` com `units` (solicitante e executante), `regulation_providers`,
  `users` (solicitante e regulador) e `patients`. **Sem** `clinical_summary`, `criteria`, `priority_justification`,
  `decision_reason` e `protocol_issues`.

| Campo                                                              | Tipo                                  | Sensível    | Origem (`regulation_requests`)                                                 |
| ------------------------------------------------------------------ | ------------------------------------- | ----------- | ------------------------------------------------------------------------------ |
| `protocolo`, `tipo`, `especialidade`                               | código, enumeração, enumeração aberta | —           | `protocol`, `kind`, `specialty` (`ESPECIALIDADES` e `PROCEDIMENTOS_REGULADOS`) |
| `procedimento_codigo`, `procedimento`                              | código, texto (agrupam)               | —           | `procedure_code`, `procedure_name`                                             |
| `prioridade`, `prioridade_solicitada`, `situacao`                  | enumeração                            | —           | `priority`, `requested_priority`, `status`                                     |
| `unidade_solicitante`, `unidade_executante` (+ `_cnes`, `_codigo`) |                                       | —           | `unit_id`, `provider_unit_id`                                                  |
| `prestador`                                                        | texto (agrupa)                        | —           | `regulation_providers.name` (`provider_id`)                                    |
| `profissional_solicitante` (+ `_codigo`), `cbo_solicitante`        |                                       | —           | `requester_id`, `requester_cbo`                                                |
| `regulador`                                                        | referência                            | —           | `regulator_id`                                                                 |
| `solicitado_em`, `decidido_em`, `agendado_para`, `encerrado_em`    | data e hora                           | —           | `created_at`, `decision_at`, `scheduled_at`, `closed_at`                       |
| `dias_ate_agendamento`                                             | número (dias)                         | —           | data local de `scheduled_at` menos a de `created_at`                           |
| `faltas`, `devolucoes`                                             | número                                | —           | `no_show_count`, `returned_count`                                              |
| `competencia`, `codigo_externo`                                    | código                                | —           | `competencia`, `external_code`                                                 |
| campos do paciente (sem telefones)                                 |                                       | pessoal     | `patient_id`                                                                   |
| `cid`                                                              | código                                | **clínico** | `cid`                                                                          |

### Fonte `conferencia` (Conferência da agenda)

- Permissão: `agenda.ler`. Escopo: `unidade`. Tela equivalente: Agenda. Período obrigatório: `data`.
- View `bi.rel_conferencia` (`UNION ALL`): os agendamentos (`registro = AGENDAMENTO`, de `bi.rel_agendamentos`), os
  atendimentos sem agendamento (`registro = SEM_AGENDAMENTO`: `encounters` sem `appointment_id`, de todo tipo, fora os
  cancelados, inclusive a segunda chegada que a `0036` desligou do agendamento e a chegada desfeita que manteve o
  atendimento), como o "Sem Agenda" da seção 13 do [AGENDA.md](AGENDA.md) e o legado, e, desde a `0039`, os dias de
  agenda (`registro = DIA_AGENDA`: uma linha por agenda e dia com vaga oferecida, de `schedule_days`, com a agenda, o
  profissional e a unidade, sem pessoa e sem horário), para o grupo do profissional no dia aparecer no AG09 mesmo sem
  ninguém marcado. O dia de agenda **só entra a pedido**: quando um filtro `igual` do `registro` traz `DIA_AGENDA` (o
  AG09 pede os três registros). Sem esse filtro, a fonte continua como antes da `0039` (os agendamentos e os
  atendimentos): a especificação v1 salva antes não muda de sentido (decisão 54; `FonteSql.sobPedido`, no Compilador).
  O tipo sai em `atendimento_tipo`: se a UNIRG quiser só alguns tipos, é filtro na definição, sem
  migração (correção da integração). A data e a hora saem do início no fuso (o atendimento sem agendamento não tem data
  civil gravada); o dia de agenda não tem instante, e a `data` dele sai da data civil do dia (`dia_agenda`), com a hora
  vazia (`semHorario`, no Compilador).

| Campo                                                              | Tipo               | Origem                                                                                                                     |
| ------------------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `registro`                                                         | enumeração         | `AGENDAMENTO`, `SEM_AGENDAMENTO` ou `DIA_AGENDA` ("Agendamento", "Atendimento sem agendamento", "Dia de agenda", a pedido) |
| `data`, `hora`                                                     | data, hora         | início agendado (ou do atendimento sem agendamento) no fuso; no dia de agenda, a data do dia e a hora vazia                |
| `unidade`, `profissional`, `especialidade`, `cbo` (com os códigos) |                    | da agenda (também no dia de agenda); no atendimento sem agendamento, a unidade, o responsável e a lotação dele             |
| `agenda`, `agenda_codigo`, `agendamento_codigo`, `encaixe`         |                    | vazios no atendimento sem agendamento; no dia de agenda, só a agenda                                                       |
| campos do paciente (pessoais, sem telefones)                       |                    | `patient_id` (vazios no dia de agenda)                                                                                     |
| `situacao_agendamento`                                             | enumeração         | `appointments.status` (vazio sem agendamento e no dia de agenda)                                                           |
| `atendimento_situacao`, `atendimento_codigo`                       | enumeração, código | o atendimento (vazio sem chegada e no dia de agenda)                                                                       |
| `atendimento_tipo`                                                 | enumeração         | `encounters.kind` (`ROTULOS_TIPO_ATENDIMENTO`; vazio sem chegada)                                                          |
| `resultado_atendimento`                                            | enumeração         | "Atendido", "Não Atendido" ou vazio, como em Agendamentos (o atendimento sem agendamento também tem)                       |
| `chegada_registrada`, `executado`, `nao_compareceu`                | booleano           | há atendimento; atendimento realizado; `FALTOU` (vazios no dia de agenda)                                                  |
| `nao_compareceu_sem_atendimento`                                   | booleano           | o agendado (fora o cancelado e o remarcado) sem atendimento realizado (falso no sem agendamento, vazio no dia de agenda)   |

## Escopo (o relatório nunca mostra o que a tela não mostraria)

**Como o sistema faz hoje** (levantado no código desta cópia):

| Tela                                        | Permissão                                                     | O que mostra                                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Pessoas (`/pessoas`, `GET /patients/lista`) | `paciente.cadastrar`, `paciente.unificar` ou `prontuario.ler` | o cadastro da rede inteira                                                                                                                  |
| Agenda (lista, fila de espera, absenteísmo) | `agenda.ler`                                                  | só a unidade da sessão (`ctx.session.unitId`)                                                                                               |
| Agenda, lista de agendas (`listSchedules`)  | `agenda.ler`                                                  | aceita `unitId` livre (o relatório não segue essa folga)                                                                                    |
| Regulação (`listar`)                        | `regulacao.ler`                                               | a unidade da sessão; `unitId` livre no parâmetro (folga que o relatório não segue); quem tem `regulacao.regular` com escopo central vê tudo |
| Encaminhamentos (`GET /encaminhamentos`)    | `encaminhamento.ler` ou `encaminhamento.registrar`            | os enviados pela unidade da sessão e os recebidos nela (o interno marcado nas agendas dela); a situação pelo fim da cadeia das remarcações |
| Fila da triagem (`/atendimentos`)           | `fila.chamar`                                                 | a unidade da sessão, com a cor e a queixa                                                                                                   |
| Gestão (painéis)                            | `gestao.paineis`                                              | a rede, com `unitId` opcional                                                                                                               |
| BI (`/bi`, saiu na entrega 6)               | `bi.consultar` (sem efeito)                                   | nenhum: as rotas `/bi/*` não existem mais, e o endereço da web abre os Relatórios Personalizados                                            |

**Regras do relatório:**

1. **Fonte**: só com uma das permissões da tela equivalente (`FonteCatalogo.permissoes`). Sem ela, a fonte não aparece
   e a API recusa (403 `FONTE_NAO_PERMITIDA`). A fonte que pede uma chave da instituição desligada (`exigeChave`: as
   Solicitações à regulação com a regulação própria desligada) fica de fora do mesmo jeito, com a mensagem da chave
   (entrega 5, [Catálogo](#catálogo)).
2. **Campo**: pessoal pede `paciente.ler`; clínico pede `prontuario.ler`; o campo pode pedir outra (`marcado_por_cpf`:
   `auditoria.ler` ou `cadastros.profissionais`). Sem ela, o campo não aparece e a API recusa (403 `CAMPO_NAO_PERMITIDO`,
   gravado na trilha como `relatorio.recusado`). O campo usado só em filtro, grupo, totalizador ou ordenação também
   conta: não se filtra pelo que não se vê.
3. **Unidade**: nas fontes com `escopoUnidade`, sem `relatorios.rede` (e sem uma das `redeTambemCom`), o compilador
   acrescenta `(campo1 = :unidadeDaSessao OR campo2 = ...)` sobre os campos de `escopoUnidade` (`escopoDaFonte`). O
   filtro de escopo não faz parte da especificação: não aparece para o usuário, não se tira e vale também para os
   modelos compartilhados e os relatórios fixos. A unidade é sempre a da sessão (nunca um parâmetro do pedido).
4. **Modelo compartilhado e fixo**: rodam com o catálogo e o escopo de **quem executa**, não do dono. Se o modelo usa
   fonte ou campo que o executor não vê, aparece como indisponível (`disponivel: false`, `motivo`, `impedimento:
'acesso'`) e a execução dá 403. Se usa campo pendente ou que saiu do catálogo, `impedimento: 'ajuste'` e a execução
   dá 400 (ver "Modelos salvos").
5. **Opções** (`GET /relatorios/opcoes/:lista`): só o que está no escopo (no escopo `unidade`, a unidade da sessão, as
   agendas e os profissionais lotados nela; na rede, todas as unidades em operação, sem a externa, e todos os
   profissionais e agendas). As unidades solicitantes (as próprias e as externas, com o
   código e o CNES) e os tipos de vaga vêm sempre todos, como na marcação da agenda: não limitam o escopo, que é o da
   unidade realizadora.
6. **Rede**: `relatorios.rede` (só GESTOR) abre a rede em todas as fontes; `regulacao.regular` abre a rede só em
   `encaminhamentos`; `pessoas` é sempre da rede (como a tela). Em `referencias`, só `relatorios.rede` (a tela de
   Encaminhamentos não tem visão da rede).
7. **Agenda**: as fontes da agenda seguem a lista da agenda, que mostra só o que a unidade da sessão realiza. A unidade
   solicitante não vê pelo relatório o que pediu a outra unidade (`escopoUnidade` de `agendamentos` e `remarcacoes` é só
   `unidade_realizadora`); o teste `relatorios-agenda.test.ts` confere com a recepção das duas unidades. Pela mesma
   regra, a remarcação importada entre unidades não traz à linha o agendamento da outra unidade (o novo, em
   Remarcações; o anterior, no `remarcado_de` de Agendamentos).
8. **Encaminhamentos** (`referencias`, entrega 5): a unidade solicitante ou a de destino, como a tela (enviados e
   recebidos). A de destino é a do agendamento gravado no encaminhamento (o primeiro marcado), como o filtro dos
   recebidos da tela, mesmo quando a cadeia das remarcações terminou em outra unidade; a situação, a data e o código do
   agendamento saem do fim da cadeia. O teste `relatorios-construtor.test.ts` confere com a lista da tela nas duas
   unidades.

## Compilador (etapa da API)

Entrada: `EspecificacaoNormalizada` já validada com o catálogo do usuário, o escopo, `hoje` e o fuso da instituição
(`ctx.tenant.timeZone`). Saída: SQL parametrizado (texto fixo + lista de valores).

1. **Nenhum texto da especificação vai para o SQL.** Identificadores só do mapa do catálogo da API; valores sempre como
   parâmetros (`$1`, `$2`...); o rótulo, o título e os ids de totalizador nunca entram (os aliases são gerados: `c1`,
   `g1`, `t1`..., e voltam às chaves do resultado no TypeScript). Chave fora do mapa é erro de programação (500), nunca
   concatenação. O mapa fica em `apps/api/src/modules/relatorios/catalogo/`, um arquivo por fonte (`pessoas.ts`,
   `agendamentos.ts`, `remarcacoes.ts`, `vagas.ts`, `atendimentos.ts`, `encaminhamentos.ts`, `conferencia.ts`), com os
   tipos e os blocos que se repetem em `tipos.ts` (`camposPacienteSql`, `camposUnidadeSql`, `camposProfissionalSql`,
   `camposAgendaSql`) e o registro em `index.ts` (`CATALOGO_SQL` e `RELACOES_RELATORIOS`, a lista de relações do
   guarda):

   ```ts
   export const AGENDAMENTOS_SQL: FonteSql = {
     chave: 'agendamentos',
     de: 'bi.rel_agendamentos r', // toda fonte lê uma view (o tipo aceita uma função que monte um FROM fixo)
     relacoes: ['bi.rel_agendamentos'],
     id: ['id'], // desempate da ordem estável (em `vagas`: o número da agenda e a linha do dia)
     campos: {
       data_agendada: { valor: 'data', data: 'civil', instante: 'inicio' }, // a data civil; a hora desempata a ordem
       dia_semana: { derivado: { tipo: 'dia_semana', instante: 'inicio' } },
       ...camposUnidadeSql('unidade_realizadora', 'unidade'), // unidade_realizadora (nome e id), _cnes e _codigo
       agendamento_codigo: { valor: 'codigo', ordem: ['codigo_numero'] }, // filtra como texto, ordena pelo número
       ...camposPacienteSql('inicio', { contato: true, prontuario: true }), // paciente_*; a idade é a da data agendada
       // ... um item por campo não pendente da fonte
     },
   };
   ```

   `valor` é a coluna mostrada; `id` (na referência) é a que se filtra, agrupa, ordena no desempate e conta; `chave` (no
   texto) são as colunas sem acento e sem caixa da comparação (o nome civil e o social; `ordem` diz qual ordena);
   `distinto` troca a coluna da contagem distinta; `data` diz se a coluna é um instante em UTC (`instante`, convertido
   com o fuso) ou uma data civil (`civil`, sem fuso; `instante` aponta a coluna que desempata a ordem padrão); no código,
   `ordem` é a coluna do número, que ordena antes do texto; `derivado` é o campo calculado no compilador (dia da
   semana, idade e faixa etária na data do registro ou hoje, dias entre duas datas). Um teste confere que cada mapa
   cobre exatamente os campos não pendentes da fonte e que cada coluna citada existe na view (e roda no banco como
   coluna, grupo e total).

2. **Só as views `bi.rel_*`**. Funções: só as de `FUNCOES_RELATORIOS` (`count`,
   `sum`, `avg`, `min`, `max`, `to_char`, `timezone`, `extract`, `age`, `array_position`, `width_bucket`,
   `generate_series`, `unnest`), que é a lista da política do `validateBiQuery`; `coalesce`, `NULLIF`, `CASE`,
   `FILTER (WHERE ...)` e `GROUPING` são expressões, não funções. A faixa etária sai de `width_bucket` sobre os limites
   de `FAIXAS_ETARIAS` (parâmetro); a ordem da enumeração, de `array_position` sobre os valores do catálogo.
3. **Datas no fuso da instituição.** As colunas de instante são `timestamp(3)` sem fuso, guardando UTC. O filtro de data
   (valor AAAA-MM-DD) vira intervalo de instantes UTC calculado em TypeScript (`fromZonedParts` de `@omnisaude/shared`),
   para o índice valer, e vai como texto UTC sem deslocamento com `$n::timestamp` (nunca `timestamptz`, que a sessão
   converteria): `igual` e `entre` = `[início do primeiro dia, início do dia seguinte ao último)`; `maior` = a partir do
   dia seguinte; `maior_igual` = a partir do dia; `menor` = antes do dia; `menor_igual` = até o fim do dia. O período
   segue a mesma regra. Exibição e grupo usam a expressão local, com o fuso como parâmetro:
   `timezone($fuso, timezone('UTC', coluna))` (`date_trunc` por dia, mês ou ano), e saem do SQL já como texto no formato
   da célula (`to_char`: `YYYY-MM-DD`, `YYYY-MM-DD"T"HH24:MI`, `HH24:MI`; no grupo, `YYYY-MM` e `YYYY`). **Datas civis**
   (`data: 'civil'`: o nascimento, `birth_date`, que é `date`; o óbito, gravado à 00:00 UTC e entregue pela view como
   `deceased_at::date`; a data do agendamento, `appointments.date`, e a do dia da agenda, `schedule_days.date`, que a
   agenda grava no fuso) não passam pelo fuso: filtro com `$n::date` e exibição `to_char(coluna, 'YYYY-MM-DD')`.
   Converter a meia-noite UTC para UTC−3 mostraria o dia anterior. A data agendada filtra pela data civil, como a agenda
   (os índices da `0036` são pela unidade, pela agenda e pela solicitante com a data). **Linha sem instante**
   (`CampoSql.semHorario { dia, marcador }`, só na `data` da conferência, desde a entrega 4): o dia de agenda não tem
   instante, e sim a data civil (`dia_agenda`). O período e o filtro de data viram
   `((NOT r.sem_horario AND <faixa do instante>) OR (r.sem_horario AND <faixa da data civil>))`; como `sem_horario` é
   constante em cada parte do `UNION ALL`, o planejador dobra a condição em cada parte e cada uma usa o próprio índice
   (com `coalesce(inicio, ...)` ou `(faixa) OR NULL`, nenhuma usaria). A exibição, o grupo e a ordem usam
   `coalesce(<data do instante>, to_char(dia_agenda, 'YYYY-MM-DD'))`; a hora e a data e hora ficam vazias.
4. **Texto sem acento e sem caixa.** `contem`, `nao_contem`, `comeca_com` e `igual` em texto comparam chaves: os nomes de
   pessoa usam as colunas de chave guardadas (`name_key`, `social_name_key`, `mother_name_key`) e o valor passa por
   `personNameKey` (a mesma regra de `omni_chave_nome` desde a `0043_chave_do_nome`, da entrega 7: antes, com ś, š ou
   ć, as duas davam chaves diferentes); os outros textos usam a coluna `_chave` da view
   (`omni_chave_nome(coluna)`). `LIKE` com `%`, `_` e `\` escapados no valor por `\`, **sem** cláusula `ESCAPE`: a barra
   já é o escape padrão do `LIKE`, e o `ESCAPE` explícito vira a função `like_escape`, fora da lista do guarda.
   Telefone: só dígitos. Código: `igual` exato e `comeca_com` por `LIKE`, sem mudar o texto (CPF e CNS já chegam só com
   os números).
5. **Vazio e negação.** `vazio` = nulo ou texto vazio; `nao_vazio` = o contrário. Os operadores positivos nunca casam
   com vazio; `diferente` e `nao_contem` **incluem** o vazio (`coluna IS NULL OR NOT (...)`), porque "situação do
   atendimento diferente de Encerrado" inclui quem não chegou. Booleanos nunca são nulos nas views, fora o dia de agenda
   da conferência (sem agendamento nem atendimento: os booleanos ficam vazios, e a contagem condicional não o conta).
6. **Enumeração e referência.** Filtro e grupo pelo valor (código ou id); exibição pelo rótulo (o da enumeração vem do
   catálogo; o da referência, da view). Ordem da enumeração: a do catálogo (`valores`), com o valor fora da lista
   depois, pelo código. Ordem da referência: pelo nome, depois pelo id. A lista de valores de um filtro (OU) vai como
   **um parâmetro de array**: `coluna = ANY($n::uuid[])` (ou `::text[]`), o que mantém o SQL curto e a árvore que o
   guarda percorre pequena (ver "Execução").
7. **Ordem estável.** Analítico: os níveis de grupo (cada um pelo campo, crescente, ou na direção dada se o campo estiver
   em `ordenacao`), depois a `ordenacao`, depois a identificação da linha (`id` do mapa). Nulos por último. Sem
   `ordenacao`, a data do período (`periodo.campo` ou o `campoPeriodo` da fonte, pela coluna da view: o instante traz a
   hora). O grupo por data com granularidade ordena pelo balde (o mês), então o mesmo campo na `ordenacao` continua
   valendo para as linhas dentro dele; só o grupo sem granularidade já é a ordem do campo. Sintético: os níveis de fora
   pelo campo; as linhas (último nível) pela `ordenacao` (campo de grupo ou totalizador) e depois pelo campo do grupo.
8. **Totais.** Contagem condicional = `count(*) FILTER (WHERE <condições>)`; as condições compilam como filtros.
   Contagem distinta = `count(DISTINCT <distinto, id ou valor>)` (pela identificação, não pelo texto mostrado). Mínimo e
   máximo de data e hora: sobre o instante, mostrados no fuso, no formato da célula. Subtotais e total geral numa
   consulta só, com `GROUPING SETS` (um conjunto por nível e `()` para o geral), o que mantém certa a contagem distinta.
   O derivado é calculado em TypeScript depois da agregação: `subtracao` e `adicao` tratam nulo como 0; `divisao` e
   `percentual` dão nulo com divisor 0 ou nulo. Arredondamento só na exibição (`casasDecimais`).
9. **Grupos vazios** (`incluirVazios`): os dias (meses, anos) do período (`baldesDoPeriodo`, calculados em TypeScript)
   entram dentro de cada combinação dos níveis de fora que aparece no resultado, com a contagem e a soma 0 e o resto
   vazio. No sintético, no SQL (`unnest($n::text[])` cruzado com os grupos de fora, `LEFT JOIN` nas folhas); no
   analítico, na montagem dos grupos (`resultado.ts`), com 0 linhas, na posição certa da página.
10. **Limite**: `ORDER BY ... LIMIT n` numa CTE, com os totais calculados sobre ela.
11. **Consultas** (`CompiladorRelatorio`): no analítico, `resumoAnalitico` (a contagem, os grupos de cada nível e o
    total geral numa consulta só: `GROUPING SETS` sobre a base, com uma constante por nível em `GROUPING(...)` para
    separar dois níveis que agrupam as mesmas colunas, já em pré-ordem) e `paginaAnalitica` (as linhas, com
    `LIMIT/OFFSET` na tela e sem janela na exportação); no sintético, as CTEs `b` (base), `la` (as folhas: um grupo do
    último nível por linha, com os totais) e `l` (os derivados, para ordenar, e o limite), com `totaisSinteticos`
    (subtotais dos níveis de fora e total geral), `estruturaSintetica` (quantas folhas há em cada grupo de fora) e
    `paginaSintetica` (as folhas). O mesmo valor do mesmo tipo reaproveita o parâmetro.
12. **Chaves do resultado** (do shared, para a API, a tela, o XLSX e o PDF lerem igual): as colunas são
    `colunasDoResultado(spec)` (grupos por nível, com os exibidos, sem repetir as colunas do detalhe; depois o detalhe
    ou, no sintético, os totalizadores) e os totais, `totalizadoresDoResultado(spec)`. O grupo por data tem a chave
    `campo:granularidade` (`chaveDoGrupo`: `data_agendada:dia`, `marcado_em:mes`), que não colide com a coluna do mesmo
    campo. Cada linha traz o valor de todas as colunas (as de grupo repetem o grupo da linha);
    `GrupoResultado.valores`, as chaves dos grupos até o nível (o de fora também); o layout acha o valor de cada parte
    com `chaveDaParte(parte, spec, nivel)`.
13. **Filtros do detalhe** (`filtrosDoDetalhe`, entrega 4): entram só na página (`paginaAnalitica`, na tela e na
    exportação). No resumo (`resumoAnalitico`), a contagem de linhas de cada grupo (`n`, que pagina e põe os grupos no
    lugar) passa a `count(*) FILTER (WHERE <visível>)`, com `<visível>` = `coalesce(<condições do detalhe>, false)`
    calculado na base, e os totalizadores continuam sobre todas as linhas do grupo. Assim o grupo sem linha visível
    aparece com os totais, e a página não conta a linha escondida. O construtor do compilador recusa os filtros do
    detalhe no sintético ou com limite (a validação já barra antes).
14. **Linhas a pedido** (`FonteSql.sobPedido { campo, valores }`, entrega 4): a view que ganha linhas novas depois de
    publicada não muda o sentido da especificação gravada (a `v: 1` nunca muda de sentido). As linhas com esses valores
    só entram quando um filtro `igual` de `filtros` do mesmo campo traz o valor; sem o pedido, `onde()` acrescenta
    `NOT (<campo> = ANY($n::text[]))` com os valores não pedidos. O filtro do detalhe e a condição do totalizador não
    pedem (filtram dentro do que entrou). Hoje só a conferência: `{ registro, ['DIA_AGENDA'] }` (a parte do dia de
    agenda que a `0039` acrescentou), que o AG09 pede no filtro do Registro.

## Execução (etapa da API)

1. **Pool só de leitura**: `tenants.readonlyPool(tenantId)` (réplica, ou o primário sem réplica; usuário no papel
   `omni_bi`, `search_path=bi`, `default_transaction_read_only=on`). Na réplica, o relatório pode estar alguns segundos
   atrás da tela. O pool tem **4 conexões por instituição** (divididas com o BI conversacional até a entrega 6, que o
   tirou), e a exportação pode segurar uma por até 60 s: a API deixa no máximo 2 relatórios rodando ao mesmo tempo por
   instituição (os outros esperam a vez; a espera conta no tempo limite e, estourado, dá 422 `CONSULTA_DEMORADA`), para
   a tela não ficar sem conexão. Desde a entrega 7, o PDF tem também uma vez no processo inteiro: um PDF por vez, de
   todas as instituições (`PDFS_SIMULTANEOS` = 1, `ExecucaoRelatorios.vezDoArquivo`), tomada antes da consulta e solta
   com o arquivo pronto (o desenho e o `save` ficam dentro dela e fora da vez da instituição), com o mesmo prazo de 60 s
   contando a espera; o XLSX e o CSV não esperam (decisão 101). Como a vez do processo vem antes da vaga da
   instituição, o PDF que espera a vaga da própria instituição segura a vez de todas (o risco e o que fica para a
   equipe decidir estão na decisão 101).
2. Cada execução: `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` (`INICIO_TRANSACAO`: um retrato só para a contagem,
   os grupos, os totais, a página e o cursor; no READ COMMITTED, um agendamento gravado entre uma consulta e outra
   entrava nas linhas e não nos totais, ou caía num grupo sem cabeçalho; a réplica aceita esse nível),
   `SET LOCAL jit = off` (`SEM_JIT`, desde a entrega 5, decisão 78: no volume de uma instituição, compilar a consulta
   custava mais que rodá-la; vale só na transação e não muda resultado),
   `SET LOCAL statement_timeout` (`TEMPO_LIMITE_RELATORIO_MS`: 15 s na tela, 60 s na exportação; o prazo conta desde a
   chegada, com a espera pela vez e pela conexão, e cada consulta e cada lote recebem o tempo que resta), as consultas e
   `COMMIT` (`ROLLBACK` no erro). Erro `57014` → 422 `CONSULTA_DEMORADA`; qualquer outro → 422 `CONSULTA_FALHOU` (o
   detalhe vai só para o log; nunca o SQL para o cliente). Tipos: datas e horas já chegam como texto no formato da
   célula (regra 3 do compilador); contagens e somas (`bigint`, `numeric`) viram número no TypeScript, como fazia o
   `toCell` do BI.
3. Ordem: (a) contagem das linhas; (b) na exportação, acima de `TETO_LINHAS_RELATORIO[formato]` → 422 `LINHAS_DEMAIS`
   com `{ linhas, teto, formato, motivo: 'linhas' }` (nada é cortado em arquivo; no PDF, desde a entrega 7, também pelo
   peso, conferido com os grupos antes da primeira linha, com o `motivo` `'peso'` ou `'paginas'`: ver "Exportação");
   na tela, acima de 10.000, `truncado: true` e só as
   páginas até o teto; página além da última → 400 `PAGINA_INVALIDA` com `{ pagina, paginas }` (o pedido já recusa, com
   400 `VALIDACAO` e sem ler nada, a página acima de `PAGINA_MAXIMA_RELATORIO` = 50, o teto da tela em páginas de 200);
   (c) a página (`TAMANHO_PAGINA_RELATORIO` = 200, `LIMIT/OFFSET` com a ordem estável) ou todas as linhas (exportação,
   em lotes: `DECLARE ... NO SCROLL CURSOR` e `FETCH 1000` até o fim, cada lote passado ao escritor do arquivo); (d)
   grupos e totais de todas as linhas, com `inicio` e `linhas` de cada grupo (contagens acumuladas na ordem dos grupos),
   em pré-ordem (cada grupo antes dos de dentro) — a tela recebe os grupos que tocam a página (`gruposDaPagina`). O
   grupo sem linha visível vai na página da linha em que fica: a do fim do grupo de fora, quando é o último dele (o
   rodapé vem depois das linhas), e a do grupo de fora quando este também não tem linha (o "Sem profissional" do AG09,
   com o dia de agenda dentro, vai junto com ele na mesma página; antes, o de dentro podia cair numa página e o de
   fora noutra, e a tela não mostrava nenhum dos dois).
4. **Segunda barreira**: todo SQL gerado passa por `validateBiQuery` antes de rodar, com `allowedRelations` = as views
   `bi.rel_*`, a lista de funções do compilador, `maxRows` = teto + 1 e `maxLength` próprio (200.000 caracteres,
   `TAMANHO_MAXIMO_SQL`; o padrão do guarda é 20.000, e a maior especificação passa dele). Do resultado só vale o `ok`:
   roda o SQL do compilador, que já traz a ordem estável e o `LIMIT/OFFSET`, e não o `paginatedSql`, que envolveria a
   consulta sem garantir a ordem. O guarda ganhou as opções `allowParams` (o padrão, desligado, recusa `$1`) e
   `maxNodes` (padrão 5.000): os relatórios usam 20.000 nós (`NOS_MAXIMOS_SQL`), porque a maior
   especificação do sintético, com o grupo pela data com vazios e o limite, passa de 5.000 (medido: 5.685, na
   conferência). O teste da API compila, em cada fonte e nos dois modos (nas fontes com período, também com os vazios e
   o limite), a maior especificação que os `LIMITES_RELATORIO` aceitam, com texto de ataque em todo rótulo e valor, e
   confere que passa com a metade do teto. O SQL recusado pelo guarda não chega ao banco (422 `CONSULTA_FALHOU`, com o
   motivo só no log). O papel `omni_bi` é a terceira barreira: só lê as views do schema `bi`.
5. O histórico (`report_runs`) e a trilha são gravados **no primário** (cliente da aplicação), numa transação, depois da
   execução, com o resultado (ok ou o código do erro). Se a gravação falha, nada do que a consulta apurou sai sem
   registro: no sucesso, 500 sem o resultado; na falha, o 422 `CONSULTA_FALHOU` genérico, sem os detalhes (como o
   número de páginas do `PAGINA_INVALIDA`).

## Auditoria

Cada execução (inclusive a troca de página) e cada exportação grava uma linha em `report_runs` e uma entrada na trilha
encadeada (`AuditService.record`, na mesma transação). A trilha já guarda em colunas próprias o usuário, o papel, a
unidade da sessão, o IP, o 2FA, a ação, a entidade e o hash; o conteúdo (payload) não fica na trilha, só o hash dele.

| Ação (`ACOES_AUDITORIA_RELATORIO`)                                             | Entidade                     | Conteúdo                                                                       |
| ------------------------------------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------ |
| `relatorio.executar`, `relatorio.exportar`                                     | `ReportRun` (id da execução) | `ResumoAuditoriaRelatorio` (`resumoParaAuditoria`)                             |
| `relatorio.recusado`                                                           | `ReportRun` (sem id)         | `RecusaAuditoriaRelatorio` (403 da validação; só a trilha, `recordStandalone`) |
| `relatorio.modelo.criar`, `.alterar`, `.duplicar`, `.compartilhar`, `.excluir` | `ReportModel` (id do modelo) | `ModeloAuditoriaRelatorio`                                                     |
| `relatorio.ia_montar`                                                          | `ReportAiRequest` (o pedido) | `PedidoIaAuditoria` (o sha256 do pedido, nunca o texto)                        |

`ResumoAuditoriaRelatorio`: execução, ação (`EXECUTAR` ou `EXPORTAR`), origem (`FIXO`, `MODELO`, `AVULSO`, `IA`), relatório
fixo e modelo, fonte, modo, escopo e unidade do escopo, período resolvido (campo, de, até), filtros (campo, operador e
valores, **sem os valores** nos campos pessoais e clínicos, com a quantidade), campos usados (`camposUsados`), campos
sensíveis entre eles, formato, página, linhas, truncado, ok, código do erro, ms e `especificacaoHash` (sha256 hex de
`canonicalJson(especificacaoNormalizada)`, de `packages/database/src/audit.ts`). Na origem `IA`, também o `pedidoIa` (o
pedido à IA que montou a especificação; desde a entrega 6).

`report_runs` guarda a especificação normalizada inteira (para repetir e conferir) e o próprio payload da trilha
(`audit_payload`), que se confere com `payloadMatches(payload, payload_hash)` da entrada (ligada pelo id). O pedido
inválido (400, inclusive a página acima de 50) não grava nada: não houve leitura de dado. O histórico do usuário
(`GET /relatorios/historico`) lista só as dele, sem a troca de página; a tela de Auditoria lista as entradas como as
outras.

**Dado pessoal em `report_runs` (LGPD).** A especificação guardada leva os valores dos filtros como foram digitados (um
CPF, um nome), que a trilha não guarda. Só o próprio usuário a vê (no histórico, para repetir); o `audit_payload` e a
trilha ficam com os valores mascarados. O prazo de guarda fica para a UNIRG decidir (pendência): a limpeza, quando houver,
mascara os valores pessoais da `spec` antiga como `resumoParaAuditoria` faz, sem apagar a linha (o `audit_payload`
continua conferindo com a trilha). Desde a entrega 7, a especificação guardada também refaz o formulário do relatório
fixo na repetição pelo histórico (`formularioDaExecucao`, decisão 103). Por isso a limpeza, quando houver, precisa
marcar a execução cuja `spec` foi mascarada (por exemplo, numa coluna `spec_mascarada`), e a repetição trata essa
execução como incompleta: o formulário abre sem os valores mascarados e com o aviso para conferir os filtros, e o valor
mascarado nunca volta a um filtro.

## Exportação (etapa da API)

Síncrona, com os tetos de `TETO_LINHAS_RELATORIO` (PDF 30.000, XLSX 100.000, CSV 200.000 linhas; acima, 422
`LINHAS_DEMAIS`) e, no PDF, desde a entrega 7, também com o teto do peso (`TETO_PESO_PDF`, em "O peso do PDF e a
memória", abaixo). A resposta é o arquivo (`StreamableFile`), com `Content-Type` de `FORMATOS_EXPORTACAO[formato]`,
`Content-Disposition` (`attachment`, com o nome de `nomeArquivoRelatorio(titulo, formato, hoje)`) e os cabeçalhos de
`CABECALHOS_EXPORTACAO`: `X-Total-Rows` (linhas) e `X-Execucao-Id` (id em `report_runs`). `main.ts` passa a expor
`X-Execucao-Id` em `exposedHeaders` (ao lado de `Content-Disposition` e `X-Total-Rows`); a web baixa com `api.download()`.

No código (`apps/api/src/modules/relatorios/exportacao/`): um escritor por formato (`csv.ts`, `xlsx.ts`, `pdf.ts`, com
a interface de `tipos.ts`), que recebe o resumo (grupos e totais de todas as linhas) antes das linhas e depois as linhas
em lotes de 1.000, na ordem do relatório (cursor; ver "Execução"); `apresentacao.ts` tem o que os três dividem (texto
das partes do layout, rótulo com a unidade de medida, formatos das colunas). O CSV e a folha Dados do XLSX são
comprimidos ou escritos lote a lote; o PDF desenha a página conforme os lotes chegam e numera as páginas no fim. O
arquivo pronto vai na resposta inteiro (o teto do formato limita a memória: o maior, o CSV de 200.000 linhas; no PDF,
o teto do peso e a folha compactada, abaixo). Se der errado no meio, nada é enviado: a resposta é o erro, e
`report_runs` e a trilha registram a falha.

As colunas do arquivo são as de `colunasDoResultado(spec)`: os campos dos grupos (com os exibidos), por nível, sem
repetir as colunas do detalhe, e depois as do detalhe; no sintético, os campos dos grupos e os totalizadores. O título
da coluna do totalizador (no sintético e na aba Totais do XLSX) é o `rotulo` dele; sem rótulo, o gerado
(`rotuloTotalizador`: "Quantidade", com as condições entre parênteses, "Total de ..."). Nos AG, o rótulo do totalizador é o título do legado ("Qtde
Agendamentos", "Cotas", "Utilizadas", "Restante", "Total de Agendados"), o mesmo do rodapé do PDF. Valores
formatados como na tela (`formatarValor`): data dd/mm/aaaa (mm/aaaa e aaaa no grupo por mês e ano), data e hora
dd/mm/aaaa hh:mm no fuso, enumeração pelo rótulo, booleano "Sim"/"Não", máscaras de CPF, CNS e telefone.

- **CSV** (Excel em português): `montarCsv` (BOM UTF-8, `;`, CRLF), `celulaCsv`/`textoCsv` (apóstrofo antes do que a
  planilha leria como fórmula: `=`, `+`, `-`, `@`, tabulação, retorno e o sinal `−`; aspas com `;`, `"` ou quebra de
  linha; número com vírgula decimal e sem apóstrofo). Uma linha de títulos e as linhas de dados: sem título, filtros ou
  totais no meio (o arquivo abre como tabela). Datas e números como a tela mostra (dd/mm/aaaa, vírgula decimal).
- **XLSX** (fflate, sem dependência nova; o mesmo jeito de `apps/api/src/modules/migracao/modelo.ts`: XML escrito à mão,
  mas comprimido em fluxo, com `Zip` e `ZipDeflate`): planilha **Dados** (a tabela, com tipos: número como número, data
  e data e hora como data com formato dd/mm/aaaa e dd/mm/aaaa hh:mm, texto como `inlineStr`, que nunca vira fórmula,
  cortado com reticências acima de 32.767 caracteres, o teto da célula do Excel, que com célula maior só abre o arquivo
  no modo de reparo; títulos em negrito, primeira linha congelada, filtro automático, largura pelo tipo), **Totais**
  (cada grupo com o nível, os valores dos grupos e os totais, com os rótulos e formatos de `totalizadoresDoResultado`, e
  o total geral; desde a entrega 7, o grupo sem valor sai com o texto do `semValor` do layout, pelo critério do PDF:
  "Sem profissional" no AG09, decisão 102) e **Filtros** (instituição, título, período, filtros descritos, escopo,
  gerado em, usuário).
- **PDF** (pdf-lib, Helvetica com o texto passado por `toWinAnsi` de `apps/api/src/modules/signatures/pdf.ts`), no
  `LayoutRelatorio`: A4 retrato (595,28 × 841,89) ou paisagem (`layout.orientacao`); em toda página, o cabeçalho, de
  altura limitada e montado uma vez: o nome da instituição (`ctx.tenant.name`, numa linha) e "Página X de Y" (numeração
  na segunda passada), o título e "Gerado em dd/mm/aaaa hh:mm" com o escopo (até 2 linhas cada) e os filtros
  (`filtrosNoCabecalho`, com os `filtrosDescritos`: o formulário no fixo, os filtros nos outros) em até 2 linhas; com
  mais, a segunda termina em "… (lista completa na 1ª página)", e a lista inteira sai uma vez, na primeira página: no
  construtor e nos modelos, numa faixa própria logo abaixo do cabeçalho, com os títulos das colunas depois dela, junto
  das linhas (`primeiraPaginaComOsFiltros`, desde a entrega 5; a lista que passa da página segue na seguinte, ainda sem
  os títulos); no relatório fixo, como o validado com o legado, depois dos títulos das colunas. Assim sobra página para
  as linhas com qualquer filtro. Rodapé `Usuário: <nome>`. Cabeçalho de grupo pelas
  `ParteTexto` (valor achado por `chaveDaParte`; prefixo e sufixo só com valor, como a unidade em "30 anos"; o
  `separador` vai entre a parte e a seguinte e só sai quando a parte e alguma parte de campo ou totalizador depois dela
  têm valor: o "<fixo> / <celular>" sem o celular fica só com o fixo, e o "<código>-<nome>" sem o nome, só com o código;
  `juntoAoAnterior` na mesma linha do nível de fora; o grupo sem valor sai com o texto de `LayoutGrupo.semValor` no lugar do cabeçalho, como
  "Profissional: Sem profissional" no AG09, ou, sem ele, com "Não informado" depois do texto fixo), repetido com "(continuação)" quando o grupo passa de página (sem pedir espaço: com o cabeçalho
  limitado, sempre cabe), também quando a página nova só recebe o rodapé do grupo (o subtotal sai depois do cabeçalho
  dele); `quebraPagina` começa página nova; subtotais no rodapé do grupo com os rótulos de `LayoutTotal`; grupo vazio
  com cabeçalho e totais 0; detalhe em colunas ou em linhas de texto (`detalhe.modo = 'linhas'`, AG09). Nas colunas, a
  largura de cada uma parte da largura mínima do valor de formato fixo (data, data e hora, hora, número com as casas,
  sim ou não, CPF, CNS, telefone e CEP, medidos numa amostra) e do título inteiro em até duas linhas, e o que sobra vai
  pelos pesos; se os mínimos não cabem, valem só os dos valores e, se nem esses cabem (dezenas de colunas), os pesos.
  O título da coluna quebra em até duas linhas; número à direita; o texto livre é cortado com reticências, como o
  legado, por busca binária no comprimento, medindo no máximo o que cabe (um texto de 20.000 letras custa umas dez
  medidas curtas); no sintético, o
  último nível em linha de tabela (`LayoutGrupo.linha`); total geral no fim com os rótulos de `totaisGerais`; o texto
  solto maior que uma página (a lista dos filtros, as observações) segue linha a linha pelas páginas. Metadados: título
  e idioma pt-BR. O logotipo da instituição, quando há (abaixo), sai no canto de cima à esquerda de toda página, no
  maior tamanho que cabe em 110 × 32 pt (`LOGO`), sem deformar; só as linhas do cabeçalho que começam acima da base dele
  ficam ao lado, recuadas (a largura dele mais 8 pt) e mais estreitas; as de baixo quebram com a largura toda.

**O logotipo da instituição** (entrega 7, decisão 104). Uma linha só (`id` 1) na tabela `institution_logo` do banco da
instituição (migração `0042`): o tipo (`image/png` ou `image/jpeg`), o arquivo (`bytea`, até 300 KB), a largura e a
altura em pixels, o sha256, quem enviou e quando. A gestão troca o logotipo em **Administração > Instituição**
(`parametros.gerir`):

- **Rotas** (`AdminController`, sem `@ModuloAtivo`): `GET /admin/logo` responde `{ logotipo }` (`LogotipoInstituicao`:
  tipo, largura, altura, bytes, sha256, `atualizadoEm`, `atualizadoPor` e `conteudoBase64`; `null` sem logotipo);
  `PUT /admin/logo` (`pedidoLogotipoSchema`: o tipo e o arquivo em base64, até 420.000 caracteres, sem quebras de linha)
  grava (o upsert da linha) e responde o mesmo; `DELETE /admin/logo` tira e responde `{ logotipo: null }` (sem
  logotipo, responde o mesmo, sem trilha). Quem não tem `parametros.gerir`: 403.
- **Conferência** (`conferirLogotipo`, em `admin/logotipo.ts`, antes da transação), pelo conteúdo, não pelo nome, nesta
  ordem, com 400 `LOGOTIPO_INVALIDO` e a mensagem de `MENSAGENS_LOGOTIPO` na primeira falha: a assinatura do arquivo é a
  do tipo enviado ("Envie um arquivo PNG ou JPEG." ou "O arquivo é PNG, mas foi enviado como JPEG. ..."); até 300 KB ("O
  arquivo tem 512 KB; o limite é 300 KB."); no JPEG, o arquivo regravado só com o que a decodificação usa (`jpegLimpo`:
  o SOI, as tabelas, o SOF, os SOS com os dados da imagem e o EOI, mais o APP0 JFIF sem a miniatura e o APP14 Adobe, que
  diz como converter as cores), sem o EXIF (com a localização e o aparelho de quem tirou a foto), o XMP (com o autor), o
  perfil de cor, os dados do Photoshop, os comentários e o que vem depois do EOI, e daqui em diante a conferência, a
  gravação, os bytes e o sha256 são os do arquivo limpo (o JPEG malformado, com um segmento que sai do arquivo ou sem o
  EOI, cai na mensagem do fim); no PNG, a estrutura dos pedaços, que o leitor de PNG do pdf-lib não confere e pela qual
  ele repete o trabalho a cada PDF (o CRC dos críticos, um IHDR só e válido, a paleta de até 256 cores, sem os pedaços
  da animação, acTL, fcTL e fdAT, e com o IEND no fim; decisão 104); a largura e a altura do cabeçalho, sem abrir a
  imagem (PNG: o IHDR; JPEG: o primeiro SOF, onde o pdf-lib também para, só o sequencial ou o progressivo de 8 bits),
  até 600 pixels no lado maior ("A imagem tem 2.000 × 800 pixels; ..."); no PNG, os dados (IDAT) descomprimem no tamanho
  exato das linhas que o IHDR declara (com o Adam7, as sete passadas), parando no primeiro byte a mais; e o pdf-lib abre
  a imagem num PDF novo, com a mesma largura e altura. O resto: "Não foi possível ler a imagem. Salve de novo como PNG
  ou JPEG e envie.".
- **Trilha** na mesma transação do upsert e da remoção (como `documents.controller.ts`): `instituicao.logotipo.salvar` e
  `instituicao.logotipo.remover`, `InstitutionLogo` com o id da instituição, e o payload
  `{ tipo, largura, altura, bytes, sha256 }`, nunca o conteúdo.
- **No PDF** (só no PDF; o XLSX e o CSV não mudam): `dadosDoArquivo` lê o logotipo (`lerLogotipo`) e o `EscritorPdf` o
  embute uma vez por arquivo (o PNG é aberto aqui, a cada PDF; o JPEG entra como foi gravado, já limpo, em DCTDecode),
  com a chave fixa `/Logotipo` no dicionário de toda folha, como as fontes. Se o pdf-lib não abre o arquivo gravado, o
  PDF sai sem ele e o log registra o aviso. A cópia do arquivo antes do pdf-lib é necessária: o leitor de JPEG dele lê o
  `buffer` desde o começo, sem o deslocamento (o `Buffer` pequeno vem num pedaço de um maior). Medido na entrega 7
  (mediana de 7 PDFs, numa máquina de 4 vCPU com outros testes ao lado): o PNG de 600 × 600 soma de 45 a 50 ms a cada
  PDF, com 100 ou 1.000 linhas, e o de 120 × 40, um tempo dentro do ruído da medida. O PDF cresce mais ou menos o
  tamanho do arquivo (o PNG é comprimido de novo; o JPEG entra como foi gravado): uns 8 KB com o PNG sintético das
  medidas, que tem 5 KB; 219 e 274 KB com PNGs de 600 × 600 de 234 e 295 KB, perto do limite (medido na revisão); de 0,6
  a 1,3 KB com o de 120 × 40.
- **Tela** (`components/admin/logotipo-admin.tsx`): a prévia no quadro do PDF (110 × 32 pt, em dobro), como o PDF a
  desenha: sem girar pela orientação do EXIF (`image-orientation: none`; o navegador giraria a foto de celular, e o PDF
  não gira); "PNG · 480 × 160 pixels · 42 KB · enviado em 18/12/2026 10:32 por <nome>", o campo do arquivo com a ajuda
  ("PNG ou JPEG, até 300 KB e até 600 pixels no lado maior. Prefira o PNG com fundo transparente, mais largo que
  alto."), a conferência do tipo e do tamanho antes de enviar (`conferirArquivoDoLogotipo`, com as mensagens da API),
  "Enviar logotipo" (ou "Trocar logotipo") e "Remover", com a confirmação "Remover o logotipo?". Sem logotipo: "Sem
  logotipo: o cabeçalho do PDF sai só com o nome da instituição.". Os documentos clínicos (guia, receita, atestado)
  seguem sem logotipo.

**O peso do PDF e a memória** (entrega 7, decisão 101). O pdf-lib guardava os operadores de cada texto da página até
o `save` (uns 2 KB por texto, com uma chave de fonte nova a cada `drawText`): o AG02 do ano da decisão 66 retinha
144 MB, 3.600 folhas só com o cabeçalho do grupo (o AG09 de um profissional sem agendados) passavam de 200 MB, e o
AG09 com 29.808 linhas em 7.452 folhas estourava o heap de 512 MB. Desde a entrega 7:

- **Folha compactada** (`exportacao/pdf.ts`): cada folha é desenhada com as chaves fixas das três fontes
  (`/Helvetica`, `/Helvetica-Bold` e `/Helvetica-Oblique`, no dicionário de toda folha) e com os mesmos operadores do
  `drawText`; quando a folha fica pronta, o conteúdo dela vira os bytes já comprimidos (os mesmos que o `save`
  escreveria), e os operadores saem da memória. O "Página X de Y" vai num segundo conteúdo, desenhado no fim. O texto
  de cada folha e o número de folhas ficaram iguais aos de antes (conferido pelo hash do conteúdo de cada folha no
  AG02, no AG05, no AG09 e no construtor); o arquivo ficou menor (o AG02 do ano, de 1,57 para 0,68 MB). O `Buffer` da
  resposta usa os bytes do `save` sem copiar.
- **Peso** (`pesoDoPdf(layout, resumo)`, no contrato): linhas × (textos por linha + 1) + 18 por grupo com
  `quebraPagina` + 3 por outro grupo. Os textos por linha são as colunas do detalhe, as linhas de texto (o AG09 tem 2)
  ou, no sintético, as colunas da linha do último nível (os grupos dele são as linhas). Acima de `TETO_PESO_PDF` =
  200.000, 422 `LINHAS_DEMAIS` com `motivo: 'peso'`, o `teto` em linhas na mesma proporção (`recusaDoPdf`; no máximo
  30.000) e a mensagem `MENSAGEM_PDF_GRANDE`; quando só os grupos já passam do teto (ou a proporção fica abaixo de uma
  linha), `motivo: 'paginas'`, `teto` 0 e `MENSAGEM_PDF_PAGINAS`. A recusa vem depois dos grupos e antes da primeira
  linha (o escritor nem começa) e fica em `report_runs` com o número de linhas. A tela diz o porquê e o caminho: "O
  relatório tem 12.000 linhas e, com estas colunas e grupos, o PDF vai até 4.878. Baixe em Excel (XLSX) ou CSV (Excel
  em português), ou use um período ou filtro menor." (acima do teto do XLSX, só o CSV); o histórico mostra a mensagem
  do peso quando o PDF recusado tinha as linhas dentro do teto dele.
- **Um PDF por vez no processo** (`vezDoArquivo`, em "Execução"), e o desenho cede a vez ao laço de eventos a cada 100
  linhas, grupos ou folhas (`setImmediate`; o motor já esperava cada lote do escritor): um lote de 1.000 linhas do AG02
  prendia o processo por uns 0,4 s, e a maior pausa do AG02 do ano caiu de 2,8 s para 0,1 s (no teto do peso, até uns
  0,3 s com a máquina livre e 0,8 s com a suíte da API rodando ao lado).
- **A conta do teto**: o orçamento de um PDF é de uns 150 MB de heap (o heap da produção é de 512 MB; a API ocupa uns 66
  MB só com os módulos carregados, o valor que as medidas da entrega 7 usaram, e a base cresce com as instituições
  conectadas: com três, uns 145 MB, medidos na correção 7.1 na API compilada; outra carga do processo chega a uns 250
  MB, como a importação da vigilância; a carga inteira da SIGTAP, a leitura e a gravação do pior caso aceito, fica em
  uns 146 MB, medida em apps/api/test/billing-sigtap-memoria.test.ts). As prévias e aplicações do território e das
  planilhas do CNES também tomam a vez do processo (correção 7.1). No teto aceito, medido na API compilada, com o heap
  de 512 MB e três instituições conectadas, em heap acima da base e com o lixo: a prévia do CNEFE usa até uns 50 MB e
  a aplicação dele uns 90 a 100; a prévia das planilhas, até uns 50 MB, também com muitas colunas por linha, e a
  aplicação de 29.999 linhas válidas, uns 110. Duas delas, de instituições diferentes, ao mesmo tempo (as aplicações
  das planilhas, de prévias feitas depois da correção 7.1), com os 150 MB do PDF presos no heap e os argumentos que o
  Prisma guarda de uma aplicação anterior, cabem: o maior pico, com o lixo, ficou em uns 435 MB do limite de 560 do
  heap (o `--max-old-space-size` mais o espaço dos objetos novos), um terceiro pedido recebeu 409, e o RSS do processo
  ficou abaixo de uns 840 MB, no container de 1 GiB. A carga da SIGTAP do pior caso aceito junto com a aplicação do
  CNEFE de outra instituição, também com os 150 MB presos, coube do mesmo jeito: heap até uns 440 MB e RSS até uns 830
  MB. Para as outras cargas, a conta supõe uma carga do processo de cada vez, com a base de uns 66 MB, e o processo
  aceita duas; com a base de três instituições (uns 145 MB), uma carga de 250 MB e o PDF já somam uns 545 MB, acima dos
  512 (os picos medidos ficaram abaixo da soma, mas essa combinação não foi medida). As duas contas estão na entrega 7
  de [PENDENCIAS.md](PENDENCIAS.md). O caso mais caro por unidade são as folhas só com o cabeçalho do grupo: até 0,5 KB
  por unidade no pico, com o lixo. Dois terços do orçamento (100 MB) ÷ 0,5 KB = 204.800 → 200.000. Medido num processo
  filho com `--max-old-space-size=512`: no teto, 11.109 folhas do AG09 sem agendados (peso 199.983), pico de 87 a 104 MB
  (heap e buffers; o maior com a suíte da API rodando ao lado), uns 70 MB vivos, de 12 a 14 s e 9,8 MB de arquivo; o
  AG02 do ano da decisão 66 (6.864 linhas, peso de uns 69.000) com pico de uns 37 MB e uns 2 MB retidos depois do
  desenho (antes, 144 MB), em 2 s. As linhas custam bem menos que a fórmula supõe (o AG02 com 30.000 linhas, uns 25 MB,
  menos de 0,1 KB por unidade): a fórmula fica do lado seguro.
- **Até onde vai**: o AG02 até 19.955 linhas com 150 grupos; o construtor com 40 colunas até 4.878 linhas, com 20 até
  9.523, com 6 até 28.571, e com até 5 colunas vale o teto das linhas (30.000); 11.109 folhas só de grupo. O AG02 e o
  AG09 do ano da decisão 66 (pesos de uns 69.000 e uns 50.000) cabem. O teste `relatorios-pdf-memoria.test.ts` mede o
  AG09 no teto e o AG02 do ano num processo filho com o heap da produção. A maior pausa do laço de eventos sai só na
  medida que ele imprime, sem asserção: é tempo de relógio e depende da carga da máquina (revisão da entrega 7). Que o
  desenho cede a vez, o `relatorios-pdf.test.ts` confere pela contagem das voltas do laço.

**As colunas no PDF, antes de exportar** (entrega 5, decisões 80, 84 e 85). A conta das larguras saiu do PDF para o
contrato, para o construtor avisar antes de exportar o que vai sair cortado; o PDF da API usa a mesma função (na
mudança, o arquivo não mudou: os 468 PDFs dos testes saíram iguais antes e depois). Na correção 2 da entrega 5, o
layout do construtor passou a pedir a largura do valor de texto (decisão 84): o PDF do construtor e dos modelos mudou
de propósito, e o dos AG não (os nove PDFs dos AG da comparação com o escritor de antes da entrega saíram iguais). Na
correção 3, a tela passou a contar os tipos de vaga da instituição, como o PDF da API, e, quando os valores sem colisão
não cabem juntos, as colunas abrem mão deles uma a uma, em vez de a página inteira ficar sem a largura do texto
(decisão 85); o PDF dos AG continua igual.

- `packages/shared/src/relatorios-pdf.ts` (reexportado por `@omnisaude/shared/relatorios`, sem o pdf-lib): `PAGINA_PDF`
  (A4, margem, corpo, espaço da célula, as duas linhas do título, o piso da coluna),
  `medirTextoPdf(texto, 'regular' | 'negrito', tamanho)` (a largura do texto já em WinAnsi no Helvetica do pdf-lib, com
  as tabelas das larguras e dos pares de kerning copiadas dele; `textoWinAnsi` é a cópia de `toWinAnsi`) e
  as peças da conta (`amostrasDoValorPdf`, `larguraDoTituloPdf`, `minimasDaColunaPdf`, `largurasDasColunasPdf`,
  `larguraSemColisaoPdf`), com o corte com reticências (`cortarTextoPdf`, o mesmo do PDF da API). O teste
  `relatorios-pdf-colunas.test.ts` confere a medida com a do pdf-lib em todo caractere WinAnsi, em todo par e em textos
  sorteados, e as larguras de todas as fontes e de todos os AG nas duas orientações (as dos AG fixadas nos números de
  antes da correção 2).
- `colunasNoPdf(spec, { layout?, colunas?, cadastro?, totalizadores?, medir? })` → `ColunasNoPdf | null`: a orientação,
  a largura útil, as mínimas que valeram (`com_titulo`, `do_valor` ou `nenhuma`), a situação e cada coluna
  (`ColunaNoPdf`: o título impresso com a unidade, a largura, as mínimas, se é texto livre, se ficou espremida, se
  valores diferentes saem iguais, se o título ou o valor sai cortado). Sem `layout`, o do construtor (`layoutPadrao`).
  Sem `colunas`, as de `colunasDoResultado(spec, cadastro)`: com o cadastro da instituição (`CadastroDasListas`; hoje
  só a lista `tipos_vaga`: o tipo de vaga é a única enumeração que lê uma lista de opções), a coluna do tipo de vaga
  leva também os tipos que a instituição cadastrou, e a largura sem colisão é a de todos os nomes. O PDF da API passa
  os tipos de `slot_types` (ativos e inativos); o construtor e a aba Modelos, os da lista de opções
  (`useCadastroDoPdf`, com `GET /relatorios/opcoes/tipos_vaga?limite=200`, até 200 tipos, o teto da rota, como o
  filtro; só quando o relatório tem a coluna ou o grupo do tipo de vaga, que `listasDoCadastro(spec)` diz, e o usuário
  pode exportar em PDF; até a lista chegar, o aviso conta só o catálogo). null quando o relatório não sai em colunas
  (o detalhe em linhas de texto, como o AG09, ou o sintético sem grupo).
- O valor de texto no layout do construtor (`LayoutColuna.valorInteiro`, que só o `layoutPadrao` marca; os AG não têm a
  marca e dividem a página como o validado com o legado): a enumeração pede a largura do maior rótulo, até 1/4 da
  largura útil (o rótulo mais longo sai cortado, mas não igual a outro: "Superior, aperfeiçoamento, especialização,
  mestr…"), e, no mínimo, a largura em que nenhum rótulo sai igual a outro (`larguraSemColisaoPdf`; sem ela, "Ensino
  fundamental EJA…" valia para as séries iniciais e as finais); o código de formato fixo pede a largura do maior valor
  (`CampoCatalogo.maiorValor`: o protocolo, "ENC-0000-000000" e "REG-0000-000000", e o código SIGTAP, de 10 dígitos;
  cortado no fim, "ENC-2026-00…" valia para todos); o texto livre, umas 8 letras. As mínimas, da melhor divisão à
  pior, até uma caber (`largurasDasColunasPdf`): o título e o valor inteiros; o título e o valor sem colisão; o valor
  sem colisão (o título corta: ele sai uma vez, e o valor igual a outro sairia em toda linha); coluna a coluna, desde a
  correção 3, as que abrem mão do valor sem colisão (a que pede mais largura para ele além da legível,
  `MinimasDoTextoPdf.legivel`, umas 8 letras ou o maior rótulo, se menor, abre mão primeiro, depois a seguinte; a cada
  uma, com o título e, sem espaço, sem ele; a coluna que abriu mão sai marcada com valores iguais, e as outras
  continuam sem colisão); só o título; só o valor de formato fixo; e só os pesos. Sem o passo coluna a coluna, os tipos
  de vaga de nome longo e começo igual ("Fisioterapia - avaliação" e "Fisioterapia - sessão") levavam a página inteira
  para só o título: o tipo saía "Fisiote…" nos dois, e a situação e a faixa etária também saíam cortadas ("Agend…",
  "60 a 6…").
- Situações (`SituacaoColunasPdf`, da melhor à pior): `cabem`; `titulos_cortados` (algum título não cabe em duas
  linhas); `valores_iguais` (o texto de alguma coluna sai cortado a ponto de valores diferentes saírem iguais: dois
  rótulos da enumeração ou o protocolo cortado); `espremidas` (alguma coluna de texto livre com menos de umas 8 letras:
  o texto sai como "Pesso…"; a enumeração só fica espremida quando, além disso, o maior rótulo dela não cabe);
  `colunas_demais` (nem as mínimas dos valores cabem: as datas e os números também saem cortados). Com as primeiras
  colunas do catálogo de cada fonte (de 6 a 20), nenhuma coluna fica espremida nem com valores iguais antes de 17
  colunas; daí em diante, conforme a fonte: em Atendimentos, nas duas fontes de encaminhamentos e na Conferência, com
  17, só a Especialidade (e, com 18, também o Protocolo) com valores que podem sair iguais, e colunas espremidas de 18
  ou 19 em diante; em Pessoas e Remarcações, espremidas com 17; em Agendamentos, com 20 (em Vagas, só com 21). O teste
  confere, em toda fonte, que valor igual a outro no PDF sempre tem aviso, e, com os tipos de vaga da instituição, que
  o aviso da tela e o PDF da API contam as mesmas colunas.
- `avisoDasColunasNoPdf(pdf)` → o texto do aviso (null quando cabem), com até 4 títulos e "e mais N": "No PDF, os
  títulos de Lançado com data passada, Duração (min) e Procedimentos registrados saem cortados."; "No PDF, o texto de
  Escolaridade sai cortado, e valores diferentes podem sair iguais. Tire colunas ou exporte em XLSX ou CSV."; "No PDF,
  Paciente e Destino ficam estreitas: o texto sai cortado em poucas letras. Tire colunas ou exporte em XLSX ou CSV." (com
  um valor igual a outro em coluna que não ficou estreita, antes do "Tire colunas": "O de Protocolo também sai cortado,
  e valores diferentes podem sair iguais."); "No PDF, as 40 colunas não cabem na página: as datas e os números também
  saem cortados. Tire colunas ou exporte em XLSX ou CSV." O aviso não impede a exportação. Com 6 colunas ou menos o
  construtor sai em retrato e acima disso em paisagem (`layoutPadrao`): as colunas padrão de todas as fontes e todos os
  AG cabem.

## Relatórios fixos

Definição em código (`DefinicaoRelatorioFixo`), registrada em `RELATORIOS_FIXOS`, que desde a entrega 4 tem os sete AG
(`packages/shared/src/relatorios-ag.ts`; o desenho de cada um está em "Os AG do legado"):

- `id` estável (rota, histórico e auditoria, como `AG02`), `codigo` mostrado, título, descrição, categoria, palavras de
  busca e permissões a mais;
- `especificacao`: o modelo da especificação, sem o período e os filtros do formulário;
- `formulario`: campos de filtro (`CampoFormulario`: `periodo` vira o período; `datas` vira `entre`, "a partir de" ou
  "até"; `lista` vira `igual` com OU entre os escolhidos; `texto` vira `contem`; `sim_nao` vira `igual`), com rótulo,
  obrigatoriedade, padrão (no período, uma chave de `PERIODOS_RAPIDOS`; na lista de vários valores, um valor ou uma
  lista, desde a entrega 4, como os pendentes do AG02 e do AG03; a tela recebe o formulário inicial nos
  `valoresIniciais` do detalhe, de `valoresIniciaisFormulario`, e a API não junta o padrão ao pedido), ajuda e
  `noCabecalho` (padrão sim: o valor escolhido vai para o cabeçalho do relatório);
- `layout`: o `LayoutRelatorio` (orientação, cabeçalhos e rodapés de cada nível com rótulos próprios, o texto do grupo
  sem valor, `semValor`, detalhe em colunas ou linhas, totais gerais);
- `camposOpcionais`: campos que saem do relatório para quem não pode vê-los ou enquanto estão pendentes, em vez de
  recusar (só em colunas ou exibidos dos grupos; as partes do layout que os usam ficam vazias).

**Quem vê e se roda**: `situacaoDoFixo(def, permissões)`. Invisível sem `relatorios.ler`, sem uma das `permissoes` da
definição ou sem acesso à fonte: a lista não mostra, o detalhe e a execução dão 404 `RELATORIO_NAO_ENCONTRADO`. Visível e
indisponível (`disponivel: false`, `motivos` com um texto por campo, como "Código do atendimento: previsto na entrega
3." enquanto o campo era pendente, ou "Seu papel não tem acesso ao campo CPF de quem marcou.") quando usa, fora dos opcionais, campo pendente (na
especificação ou no formulário: `camposDaDefinicao`, `pendenciasDaDefinicao`) ou campo que o papel não vê.

Fluxo da execução: `situacaoDoFixo` → `validarFormulario` (400 `FORMULARIO_INVALIDO` com `{ campo, mensagem }` por
chave; confere também os valores da lista e do texto como nos filtros: enumeração fechada, id da referência, máscara) →
`aplicarFormulario` → `semCamposOpcionais` (com a fonte do catálogo do usuário) → `validarEspecificacao` (catálogo do
usuário; o indisponível responde 400 `ESPECIFICACAO_INVALIDA` com os `CAMPO_INDISPONIVEL`, ou 403 `CAMPO_NAO_PERMITIDO`)
→ compilador, com o layout da definição. Os `filtrosDescritos` do resultado (e do cabeçalho do PDF) são os de
`descreverFormulario(def, valores, { hoje, nomes })`: os rótulos do formulário com os valores escolhidos (no AG02,
"Dt. Agendamento: 01/03/2026", "Dt. Digitação: a partir de 01/02/2026" e "Situação: Agendado ou Confirmado"), sem os
filtros fixos da definição.
`validarDefinicaoFixa(def, hoje)` confere a definição inteira (formulário, especificação com o formulário inicial e
layout) com o catálogo completo; o teste do registro roda em todas.

Na API, `RegistroRelatoriosFixos` (`fixos.ts`) começa com `RELATORIOS_FIXOS` e tem `registrar(def)`, que só aceita a
definição que passa por `validarDefinicaoFixa`. Os sete AG são conferidos em `apps/api/test/relatorios-ag.test.ts`, com
dados sintéticos sobre o modelo da `0036` e o atendimento da `0038` (os de `apps/api/test/helpers/relatorios.ts` e uma
semana montada para as decisões da entrega 4: o atendimento do acadêmico com e sem a validação do preceptor, a chegada
desfeita, a falta remarcada, o cancelado, o encaixe, o atendimento sem agendamento e o cancelado por engano): os grupos,
as linhas e os totais na tela, e os mesmos números no PDF (orientação de cada página, instituição, título, filtros,
"Página X de Y", "Usuário: ...", os rodapés com os rótulos do legado, as quebras), no XLSX (abas Dados, Totais e
Filtros) e no CSV, com a gestão e com a recepção de cada unidade (o AG02 sem o CPF de quem marcou).
`apps/api/test/relatorios-fixos.test.ts` confere o registro (os sete, a recusa da definição inválida, a lista com a
busca, o detalhe, o 404 e o `FORMULARIO_INVALIDO`) e registra, só no teste, `TESTE_REGULACAO` (a permissão a mais) e
`TESTE_PENDENTE` (o campo pendente deixa o fixo indisponível). Os cinco `TESTE_AG*` da integração saíram: os AG de
verdade conferem o que eles conferiam.

## Modelos salvos

Tabela nova `report_models`. Regras:

- **Dono**: quem cria (`relatorios.personalizar`). Só o dono altera (`PATCH`; outro → 403 `MODELO_SEM_ACESSO`). Nome
  único por dono, sem acento e sem caixa (`chaveDeBusca`; 409 `MODELO_NOME_DUPLICADO`).
- **Compartilhamento com a instituição**: `relatorios.compartilhar` compartilha o próprio modelo (ao criar, com
  `compartilhado: true`, ou pela rota) e tira do compartilhamento ou exclui o compartilhado de outra pessoa. O
  compartilhado aparece para todos com `relatorios.ler` ou `relatorios.personalizar` e roda com o catálogo e o escopo de
  quem executa. Modelo de outra pessoa não compartilhado: 404 `MODELO_NAO_ENCONTRADO` (não revela que existe).
- **Versão** (otimista): cada alteração soma 1; `PATCH` e compartilhar com versão velha → 409 `MODELO_ALTERADO`.
- **Duplicar**: qualquer modelo visível vira modelo novo do usuário, não compartilhado, `<nome> (cópia)` por padrão.
- **Excluir**: o dono, ou quem tem `relatorios.compartilhar` no compartilhado de outra pessoa. Exclusão física; o
  histórico guarda o id do modelo e a especificação usada, e a trilha guarda o hash.
- Guarda a especificação **normalizada** (`v: 1`); o período relativo continua relativo e se resolve a cada execução. Na
  leitura, o modelo é validado de novo com o catálogo do usuário (`disponivel`, `motivo` e `impedimento`: `acesso`
  quando o papel não vê a fonte ou um campo, `ajuste` quando um campo está pendente ou saiu do catálogo).
- **Campo que saiu do catálogo** (`CAMPOS_QUE_SAIRAM`): na integração com a agenda saíram os campos da remarcação de
  `agendamentos` (foram para a fonte `remarcacoes`) e os do turno e da cota por tipo de `vagas`. O modelo gravado com
  eles continua na lista e abre (200), sem 500: `disponivel: false`, `impedimento: 'ajuste'` e a mensagem com o rótulo
  antigo e o que usar no lugar ("Remarcado por saiu de Agendamentos: a remarcação tem fonte própria, Remarcações (com
  quem remarcou, o motivo e o canal)."; `mensagemDoCampoDesconhecido`). Executar ou exportar dá 400
  `ESPECIFICACAO_INVALIDA` com `CAMPO_DESCONHECIDO` no caminho do campo (nada é lido nem registrado). O dono ajusta no
  construtor (os itens que saíram aparecem com o rótulo antigo, `rotuloDoCampo`, e o erro no próprio item) e salva; quem
  não é dono duplica e ajusta a cópia.
- **"Não compareceu" na entrega 4**: as duas leituras lado a lado (decisão 38) viraram uma, a do usuário, sem mudar
  chave nenhuma. `nao_compareceu_sem_atendimento` ("Não compareceu") passa a ser o agendado (fora o cancelado e o
  remarcado) sem atendimento realizado, e `nao_compareceu` continua a falta lançada, com o rótulo "Falta lançada". O
  modelo salvo com um dos dois continua válido e roda sem ajuste (a normalizada e o hash não mudam: o
  `filtrosDoDetalhe` vazio não entra), com o número da regra nova: o "Não compareceu" passa a contar também o agendado
  cujo atendimento não foi realizado (antes, qualquer atendimento ligado tirava o agendado da conta), e o "Executado"
  passa a ser o realizado (antes, o encerrado). Quem quer a falta lançada usa "Falta lançada" (a mesma chave de antes).
  O título do totalizador sem rótulo próprio segue o rótulo novo (`Quantidade (Falta lançada é Sim)`).
- Toda ação grava a trilha (`relatorio.modelo.*`, `ModeloAuditoriaRelatorio`), na mesma transação.

## Permissões

| Permissão                 | O que permite                                                                               | Papéis           |
| ------------------------- | ------------------------------------------------------------------------------------------- | ---------------- |
| `relatorios.ler`          | abrir os relatórios prontos e os modelos compartilhados, executar e ver o próprio histórico | RECEPCAO, GESTOR |
| `relatorios.exportar`     | baixar em PDF, XLSX e CSV (junto com a leitura equivalente)                                 | RECEPCAO, GESTOR |
| `relatorios.personalizar` | o construtor e os próprios modelos (criar, alterar, duplicar, excluir, executar avulso)     | GESTOR           |
| `relatorios.compartilhar` | compartilhar com a instituição; tirar ou excluir o compartilhado de outra pessoa            | GESTOR           |
| `relatorios.rede`         | a rede inteira em todas as fontes (sem ela, a unidade da sessão)                            | GESTOR           |

Na UNIRG, a gestão (GESTOR) e a recepção (RECEPCAO) usam os relatórios da agenda; os outros papéis ficam sem relatório
por enquanto (entra uma permissão no papel quando pedirem). A fonte e os campos seguem as permissões das telas (agenda,
regulação, cadastro, prontuário), então a recepção vê os relatórios da unidade dela, sem campo clínico e sem o CPF de
quem marcou. O item **Relatórios** do menu (`/relatorios`, módulo `relatorios` de `MODULOS_FASE_1`) aparece com
`relatorios.ler` ou `relatorios.personalizar`; todas as rotas levam `@ModuloAtivo('relatorios')`. Montar com a IA
(entrega 6) pede `relatorios.personalizar` e a IA ligada na instituição (`settings.iaRelatoriosEnabled`).

## Rotas da API

Prefixo `/api`; `ROTAS_RELATORIOS` tem método, caminho e permissões (a coluna "Permissão" é qualquer uma, no
`RequirePermission`; "Também" é conferida no serviço, com 403 `PROIBIDO`; `podeUsarRota` faz as duas conferências para a
tela). Todas com `@ModuloAtivo('relatorios')` (403 `MODULO_DESLIGADO`). Corpo inválido: 400 `VALIDACAO` (também a
`pagina` acima de `PAGINA_MAXIMA_RELATORIO` = 50, ou de `PAGINA_MAXIMA_HISTORICO` = 10.000 no histórico). Os POST de
ação respondem 200 (`@HttpCode(200)`); criar e duplicar, 201; excluir, 204.

| Nome                 | Método e caminho                                                                                                                 | Permissão                  | Também            | Corpo ou consulta                                                                                   | Resposta                | Erros próprios                                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ----------------- | --------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalogo`           | `GET /relatorios/catalogo`                                                                                                       | ler, personalizar          |                   |                                                                                                     | `RespostaCatalogo`      |                                                                                                                                               |
| `opcoes`             | `GET /relatorios/opcoes/:lista` (`LISTAS_OPCOES`: unidades, profissionais, agendas, usuarios, unidades_solicitantes, tipos_vaga) | ler, personalizar          |                   | `consultaOpcoesSchema` (`busca`, `limite` até 200, padrão 50)                                       | `RespostaOpcoes`        | 400 lista desconhecida                                                                                                                        |
| `executar`           | `POST /relatorios/executar`                                                                                                      | personalizar               |                   | `pedidoExecutarSchema` (`especificacao`, `pagina` até 50, `titulo`, `origem`, `pedidoIa`)           | `ResultadoRelatorio`    | 400 `ESPECIFICACAO_INVALIDA`, `PAGINA_INVALIDA`; 403 `FONTE_NAO_PERMITIDA`, `CAMPO_NAO_PERMITIDO`; 422 `CONSULTA_DEMORADA`, `CONSULTA_FALHOU` |
| `exportar`           | `POST /relatorios/exportar`                                                                                                      | exportar                   | personalizar      | `pedidoExportarSchema` (`especificacao`, `formato`, `titulo`, `origem`, `pedidoIa`)                 | arquivo                 | os de executar e 422 `LINHAS_DEMAIS`                                                                                                          |
| `montarComIa`        | `POST /relatorios/ia/montar`                                                                                                     | personalizar               |                   | `pedidoMontarIaSchema` (`pedido`, de 5 a 1.000 caracteres)                                          | `RespostaMontarIa`      | 403 `IA_DESATIVADA`; 429 `LIMITE_IA`; 422 `IA_NAO_MONTOU`, `IA_RECUSOU`; 503 `IA_INDISPONIVEL`, `IA_DEMOROU`                                  |
| `modelos`            | `GET /relatorios/modelos`                                                                                                        | ler, personalizar          |                   | `consultaModelosSchema` (`busca`, `escopo` meus, compartilhados ou todos, `fonte`)                  | `ListaModelosRelatorio` |                                                                                                                                               |
| `criarModelo`        | `POST /relatorios/modelos`                                                                                                       | personalizar               |                   | `pedidoCriarModeloSchema` (`nome`, `descricao`, `especificacao`, `compartilhado`)                   | `ModeloRelatorio` (201) | 400/403 da validação; 403 `PROIBIDO` (compartilhado sem `relatorios.compartilhar`); 409 `MODELO_NOME_DUPLICADO`                               |
| `modelo`             | `GET /relatorios/modelos/:id`                                                                                                    | ler, personalizar          |                   |                                                                                                     | `ModeloRelatorio`       | 404 `MODELO_NAO_ENCONTRADO`                                                                                                                   |
| `alterarModelo`      | `PATCH /relatorios/modelos/:id`                                                                                                  | personalizar               |                   | `pedidoAlterarModeloSchema` (`versao`, `nome`, `descricao`, `especificacao`)                        | `ModeloRelatorio`       | 403 `MODELO_SEM_ACESSO`; 404; 409 `MODELO_ALTERADO`, `MODELO_NOME_DUPLICADO`; 400/403 da validação                                            |
| `duplicarModelo`     | `POST /relatorios/modelos/:id/duplicar`                                                                                          | personalizar               |                   | `pedidoDuplicarModeloSchema` (`nome`)                                                               | `ModeloRelatorio` (201) | 404; 409 `MODELO_NOME_DUPLICADO`                                                                                                              |
| `excluirModelo`      | `DELETE /relatorios/modelos/:id`                                                                                                 | personalizar, compartilhar |                   |                                                                                                     | 204                     | 403 `MODELO_SEM_ACESSO`; 404                                                                                                                  |
| `compartilharModelo` | `POST /relatorios/modelos/:id/compartilhar`                                                                                      | compartilhar               |                   | `pedidoCompartilharModeloSchema` (`compartilhado`, `versao`)                                        | `ModeloRelatorio`       | 403 `MODELO_SEM_ACESSO` (compartilhar o de outra pessoa); 404; 409 `MODELO_ALTERADO`                                                          |
| `executarModelo`     | `POST /relatorios/modelos/:id/executar`                                                                                          | ler, personalizar          |                   | `pedidoExecutarModeloSchema` (`pagina`, `periodo` que troca o do modelo nesta execução)             | `ResultadoRelatorio`    | 404 e os de executar                                                                                                                          |
| `exportarModelo`     | `POST /relatorios/modelos/:id/exportar`                                                                                          | exportar                   | ler, personalizar | `pedidoExportarModeloSchema` (`formato`, `periodo`)                                                 | arquivo                 | 404 e os de exportar                                                                                                                          |
| `fixos`              | `GET /relatorios/fixos`                                                                                                          | ler                        |                   | `consultaFixosSchema` (`busca`)                                                                     | `ListaRelatoriosFixos`  |                                                                                                                                               |
| `fixo`               | `GET /relatorios/fixos/:id`                                                                                                      | ler                        |                   |                                                                                                     | `DetalheRelatorioFixo`  | 404 `RELATORIO_NAO_ENCONTRADO` (também o que o usuário não pode ver)                                                                          |
| `executarFixo`       | `POST /relatorios/fixos/:id/executar`                                                                                            | ler                        |                   | `pedidoExecutarFixoSchema` (`valores`: chave do formulário → valor; `pagina`)                       | `ResultadoRelatorio`    | 400 `FORMULARIO_INVALIDO`; 404; os de executar                                                                                                |
| `exportarFixo`       | `POST /relatorios/fixos/:id/exportar`                                                                                            | exportar                   | ler               | `pedidoExportarFixoSchema` (`valores`, `formato`)                                                   | arquivo                 | os de executarFixo e 422 `LINHAS_DEMAIS`                                                                                                      |
| `historico`          | `GET /relatorios/historico`                                                                                                      | ler, personalizar          |                   | `consultaHistoricoSchema` (`busca` no título, `pagina` até 10.000; `TAMANHO_PAGINA_HISTORICO` = 50) | `HistoricoRelatorios`   |                                                                                                                                               |

Notas das respostas:

- `RespostaCatalogo`: versão, `hoje` e `fusoHorario` (a tela resolve o período relativo e valida igual à API), a
  instituição, a unidade da sessão, as fontes do usuário (`FontePermitida[]`, com o escopo), os formatos que ele pode
  baixar, `pode` (personalizar, compartilhar, exportar, rede), tetos, tamanho da página e limites. Desde a entrega 5,
  `chaves` (`{ regulacao: boolean }`, o estado das chaves da instituição, para a validação da tela) e `fontesDesligadas`
  (`FonteDesligada[]`: `{ chave, rotulo, motivo }` das fontes que o papel abriria e que uma chave desligada tirou; vazio
  com tudo ligado). Desde a entrega 6, `ia` (`DisponibilidadeIa`: `{ disponivel, motivo, mensagem, limites }`, a IA que
  monta a especificação, com o motivo `SEM_PERMISSAO`, `DESLIGADA` ou `SEM_PROVEDOR`; ver "IA que monta a especificação").
- Executar e exportar com `origem: 'IA'` levam o `pedidoIa` (o `pedidoId` de `POST /relatorios/ia/montar`), e o
  `pedidoIa` só vai com a origem IA (400 `VALIDACAO`); o pedido de outra pessoa, que não montou ou com a especificação
  mudada dá 400 `PEDIDO_IA_INVALIDO` (desde a entrega 6).
- `ResultadoRelatorio`: id da execução, título, especificação normalizada, período resolvido, escopo (`rede` ou
  `unidade` com a unidade), colunas (`colunasDoResultado`; `ColunaResultado`: chave, rótulo, origem campo, grupo ou
  totalizador, nível, granularidade e o formato para `formatarValor`), totalizadores (`totalizadoresDoResultado`:
  rótulo e formato de cada total, para os rodapés e o total geral), linhas da página (chave → valor bruto,
  `ValorCelula`: data AAAA-MM-DD, ou AAAA-MM e AAAA no grupo por mês e ano; data e hora `AAAA-MM-DDTHH:MM` no fuso da
  instituição; hora HH:MM; número; booleano; enumeração pelo código; referência pelo nome), página, tamanho, total de
  linhas, páginas, `truncado`, grupos (`GrupoResultado`, em pré-ordem: nível, valores dos grupos até o nível, início,
  linhas e totais), total geral (os totais são `ValorCelula`: número, ou a data e a hora no menor e no maior desses
  tipos; vazio na média sem linha e na divisão por zero), filtros descritos (`descreverFormulario` no fixo,
  `descreverFiltros` nos outros), o layout (o da definição no fixo; `layoutPadrao(spec, titulo)` nos outros), avisos,
  `geradoEm` e ms.
- A tela formata com `formatarValor(valor, coluna)`; a referência já vem com o rótulo (o id não vai para a tela).

Exemplo (analítico agrupado por profissional; dados inventados):

```json
{
  "execucaoId": "00000000-0000-4000-8000-0000000000e1",
  "titulo": "Agendamentos por profissional",
  "periodo": { "de": "2026-11-01", "ate": "2026-11-30" },
  "escopo": { "tipo": "unidade", "unidade": { "id": "00000000-0000-4000-8000-00000000000a", "nome": "UBS Exemplo" } },
  "colunas": [
    { "chave": "profissional", "rotulo": "Profissional", "origem": "grupo", "nivel": 1, "granularidade": null, "tipo": "referencia" },
    { "chave": "hora_inicial", "rotulo": "Hora inicial", "origem": "campo", "nivel": null, "granularidade": null, "tipo": "hora" },
    { "chave": "paciente", "rotulo": "Paciente", "origem": "campo", "nivel": null, "granularidade": null, "tipo": "texto" }
  ],
  "totalizadores": [{ "chave": "agendamentos", "rotulo": "Quantidade", "origem": "totalizador", "nivel": null, "granularidade": null, "tipo": "numero", "casasDecimais": 0 }],
  "linhas": [{ "profissional": "Ana Exemplo", "hora_inicial": "08:00", "paciente": "Bruno Fictício" }],
  "pagina": 1,
  "tamanhoPagina": 200,
  "totalLinhas": 1,
  "paginas": 1,
  "truncado": false,
  "grupos": [{ "nivel": 1, "valores": { "profissional": "Ana Exemplo" }, "inicio": 0, "linhas": 1, "totais": { "agendamentos": 1 } }],
  "totalGeral": { "agendamentos": 1 },
  "filtrosDescritos": ["Data agendada: 01/11/2026 a 30/11/2026"],
  "avisos": [],
  "geradoEm": "2026-12-08T13:00:00.000Z",
  "ms": 42
}
```

(`especificacao` e `layout` omitidos no exemplo.)

## Migração `0037_relatorios` (etapa da API)

Nova, escrita à mão no padrão das existentes (comentário no topo, comentários por coluna), publicada
em 10/12/2026 e travada em `migracoes-publicadas.json`. Era a `0035`; na integração com a agenda passou a `0037`, depois da
`0036_agenda` publicada (o número `0035` fica sem uso: [AGENDA.md](AGENDA.md), seção 3), e as views foram refeitas
sobre o modelo da `0036`. Só tabelas, views, índices e grants novos: nada muda nas tabelas que já existem nem nas linhas
da agenda. O teste `apps/api/test/migracao-0037.test.ts` aplica a `0037` num banco na `0036` com dados (convertidos pela
`0036` e gravados no modelo novo) e confere o retrato das tabelas da agenda antes e depois, os índices, as linhas das
views e os grants; e do zero, num banco vazio. Depois de mudar o `schema.prisma` (modelos `ReportModel` e `ReportRun`):
`npx prisma generate --config prisma.tenant.config.ts` (nunca `prisma format` nem `prisma migrate`).

```sql
CREATE TABLE report_models (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  name text NOT NULL,
  -- chaveDeBusca(name): o nome é único por dono, sem acento e sem caixa.
  name_key text NOT NULL,
  description text,
  -- FONTES_RELATORIO e a EspecificacaoNormalizada (v: 1).
  source varchar(30) NOT NULL,
  spec jsonb NOT NULL,
  shared boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by uuid,
  CONSTRAINT report_models_owner_name UNIQUE (owner_id, name_key)
);
CREATE INDEX report_models_shared ON report_models (updated_at DESC) WHERE shared;

CREATE TABLE report_runs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  role varchar(40) NOT NULL,
  -- EXECUTAR ou EXPORTAR; FIXO, MODELO, AVULSO ou IA.
  action varchar(10) NOT NULL,
  origin varchar(10) NOT NULL,
  -- O relatório fixo (id da definição) ou o modelo (sem chave estrangeira: o modelo pode ser excluído).
  report_id varchar(40),
  model_id uuid,
  title text NOT NULL,
  -- chaveDeBusca(title): a busca do histórico, sem acento e sem caixa.
  title_key text NOT NULL,
  source varchar(30) NOT NULL,
  spec jsonb NOT NULL,
  spec_hash char(64) NOT NULL,
  -- Período resolvido (null sem período) e o escopo (REDE ou UNIDADE, com a unidade).
  period_from date,
  period_to date,
  scope varchar(10) NOT NULL,
  scope_unit_id uuid,
  format varchar(4),
  page integer,
  row_count integer,
  truncated boolean NOT NULL DEFAULT false,
  ok boolean NOT NULL,
  error varchar(40),
  ms integer NOT NULL,
  -- ResumoAuditoriaRelatorio, o mesmo conteúdo da entrada da trilha (confere com payloadMatches).
  audit_payload jsonb NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX report_runs_user ON report_runs (user_id, created_at DESC);
```

Views no schema `bi`, com `COMMENT ON VIEW` e **`GRANT SELECT` explícito a `omni_bi`** em cada uma (o
`GRANT SELECT ON ALL TABLES IN SCHEMA bi` da `0002` só valeu para as views que existiam). São oito: o papel `omni_bi`
lê as oito e não lê `report_models`, `report_runs` nem as tabelas (conferido no teste da migração).

Colunas do paciente (bloco `paciente_*` nas views de agenda, atendimento e encaminhamento): `paciente_id`,
`paciente_nome` (nome social ou civil), `paciente_nome_chave`, `paciente_nome_social_chave`, `paciente_codigo`,
`paciente_cpf`, `paciente_cns`, `paciente_sexo`, `paciente_data_nascimento`, `paciente_municipio`,
`paciente_municipio_chave`, `paciente_uf` (e `paciente_telefone`, `paciente_telefone_fixo` em `bi.rel_agendamentos` e
`bi.rel_remarcacoes`). Colunas de código: `<unidade>_codigo` = `coalesce(units.legacy_code, units.cnes)`;
`<profissional>_codigo` = `legacy_links.legacy_code` do vínculo `PROFISSIONAL` (o mais antigo); a agenda e o
agendamento em número (`agenda_numero`, `codigo_numero`, `agendamento_numero`: a ordem) e em texto (`agenda_codigo`,
`codigo`, `agendamento_codigo`: o filtro e a exibição). O que cada linha calcula com subconsulta (os códigos do
profissional, o prontuário, a solicitação da regulação, as contagens do dia) fica no `SELECT`, para só rodar quando a
coluna é lida.

- `bi.rel_pessoas` (`patients` sem os unificados): `id`, `codigo`, `sistema_origem`, `nome`, `nome_civil`,
  `nome_social`, `nome_chave`, `nome_social_chave`, `cpf`, `cns`, `data_nascimento`, `sexo`, `raca_cor`, `nome_mae`,
  `nome_mae_chave`, `telefone`, `telefone_fixo`, `telefone_recado`, `municipio`, `municipio_chave`, `uf`,
  `municipio_ibge`, `bairro`, `bairro_chave`, `situacao_cadastro`, `data_obito`, `falecido`, `bolsa_familia`,
  `cadastrado_em`, `atualizado_em`.
- `bi.rel_agendamentos` (`appointments` com a agenda, as unidades realizadora e solicitante, o tipo de vaga, o
  profissional, quem marcou, confirmou, cancelou e lançou a falta, o paciente e o prontuário, o agendamento anterior, o
  atendimento ligado e a solicitação da regulação): `id`, `codigo_numero`, `codigo`, `codigo_legado`, `data` (a data
  civil), `inicio`, `fim`, `posicao`, `ficha`, `encaixe`, `situacao`, `tipo`, `tipo_nome`, `tipo_nome_chave`, `canal`,
  `unidade_id`, `unidade_nome`, `unidade_cnes`, `unidade_codigo`, `unidade_solicitante_id`, `unidade_solicitante_nome`,
  `unidade_solicitante_cnes`, `unidade_solicitante_codigo`, `unidade_solicitante_externa`, `profissional_id`,
  `profissional_nome`, `profissional_codigo`, `agenda_id`, `agenda_nome`, `agenda_numero`, `agenda_codigo`, `cbo`, o
  bloco do paciente com `prontuario` e os telefones, `marcado_por_id`, `marcado_por_nome`, `marcado_por_cpf`,
  `marcado_em`, `confirmado_em`, `confirmado_por_id`, `confirmado_por_nome`, `canal_confirmacao`, `cancelado_em`,
  `cancelado_por_id`, `cancelado_por_nome`, `canal_cancelamento`, `motivo_cancelamento`, `motivo_cancelamento_chave`,
  `falta_em`, `falta_por_id`, `falta_por_nome`, `chegada_em`, `remarcado_de_id`, `remarcado_de`, `remarcacao`,
  `atendimento_id`, `atendimento_situacao`, `atendimento_tipo`, `chegada_registrada`, `executado`, `nao_compareceu`,
  `nao_compareceu_sem_atendimento`, `protocolo_regulacao`, `veio_da_regulacao`. O atendimento vem pelo vínculo único da
  `0036` (`encounters_appointment_id_key`) e a solicitação da regulação é a mais recente do agendamento: uma linha por
  agendamento. O agendamento anterior (`remarcado_de`) só vem quando é da mesma unidade.
- `bi.rel_remarcacoes` (os eventos `REMARCADO` e `REMANEJADO` de `appointment_events`, com o agendamento que saiu e o
  novo, de `data.para`): `id`, `remarcado_em`, `tipo`, `motivo`, `motivo_chave`, `canal`, `remarcado_por_id`,
  `remarcado_por_nome`, `remarcado_por_papel`, `unidade_usuario_id`, `unidade_usuario_nome`, `agendamento_id`,
  `agendamento_numero`, `agendamento_codigo`, `inicio_anterior`, `situacao`, `novo_agendamento_id`,
  `novo_agendamento_numero`, `novo_agendamento_codigo`, `novo_inicio`, `nova_situacao`, `nova_agenda_id`,
  `nova_agenda_nome`, as colunas da unidade realizadora e da solicitante (com os códigos), do profissional (com o
  código), da agenda (com o código), `cbo` e o bloco do paciente com os telefones. O `data.para` que não tem a forma de
  um uuid fica sem o agendamento novo, em vez de derrubar a consulta; o novo de outra unidade também fica de fora, e
  `novo_inicio` passa a ser o `data.novoInicio` do evento (o instante em UTC, só quando tem a forma ISO).
- `bi.rel_agenda_dias` (`schedule_days` com `schedules`, `units` e `users`; substitui a `bi.rel_agenda_turnos` do
  contrato anterior, que lia a duração e as cotas do turno, colunas que a `0036` tirou): `id`, `data` (a data civil),
  `dia_semana`, `agenda_id`, `agenda_nome`, `agenda_numero`, `agenda_codigo`, `agenda_ativa`, `unidade_id`,
  `unidade_nome`, `unidade_cnes`, `unidade_codigo`, `profissional_id`, `profissional_nome`, `profissional_codigo`, `cbo`,
  `vagas` (`capacity`), `vagas_fechadas` (`blocked`), `cotas` (`offered`), `utilizadas`, `encaixes`, `restante`,
  `dia_fechado`, `motivo_fechamento`, `unidades_solicitantes`, `vagas_reservadas`, `origem`. `motivo_fechamento` é a
  categoria de `closed_reason` (`FERIADO` para o feriado e o ponto facultativo, `AUSENCIA`, `BLOQUEIO`,
  `AGENDA_ENCERRADA`, `PROFISSIONAL_INATIVO`), lida do começo do texto como a agenda lê: o texto não sai, porque traz o
  motivo digitado do bloqueio e da ausência.
- `bi.rel_agenda_bloqueios` (`schedule_blocks` que valem: sem os desfeitos e sem o motivo): `id`, `escopo`, `tipo`,
  `dia_inteiro`, `unidade_id`, `profissional_id`, `agenda_id`, `inicio`, `fim`, `criado_em`. Nenhuma fonte a lê (fica
  para a lista dos fechamentos, entrega 4).
- `bi.rel_atendimentos` (`encounters` com unidade, paciente, responsável, quem abriu, agendamento, lotação e última
  triagem): `id`, `inicio`, `fim`, `duracao_min`, `unidade_id`, `unidade_nome`, `unidade_cnes`, `unidade_codigo`,
  `tipo`, `situacao`, `profissional_id`, `profissional_nome`, `profissional_codigo`, `cbo`, `agendamento_id`,
  `agendamento_numero`, `agendamento_codigo`, `agendamento_inicio`, `agendado`, o bloco do paciente,
  `registrado_por_id`, `registrado_por_nome`, `desfecho`, `cid_principal`, `classificacao_risco`.
- `bi.rel_encaminhamentos` (`regulation_requests` com as unidades, o prestador, o solicitante, o regulador e o
  paciente): `id`, `protocolo`, `tipo`, `especialidade`, `procedimento_codigo`, `procedimento`, `procedimento_chave`,
  `prioridade`, `prioridade_solicitada`, `situacao`, `unidade_solicitante_id`, `unidade_solicitante_nome`,
  `unidade_solicitante_cnes`, `unidade_solicitante_codigo`, `unidade_executante_id`, `unidade_executante_nome`,
  `unidade_executante_cnes`, `unidade_executante_codigo`, `prestador`, `prestador_chave`, `profissional_solicitante_id`,
  `profissional_solicitante_nome`, `profissional_solicitante_codigo`, `cbo_solicitante`, `regulador_id`,
  `regulador_nome`, `solicitado_em`, `decidido_em`, `agendado_para`, `encerrado_em`, `faltas`, `devolucoes`,
  `competencia`, `codigo_externo`, o bloco do paciente, `cid`.
- `bi.rel_conferencia` (`bi.rel_agendamentos` `UNION ALL` os atendimentos sem agendamento): `id`, `registro`, `inicio`,
  `unidade_id`, `unidade_nome`, `unidade_cnes`, `unidade_codigo`, `profissional_id`, `profissional_nome`,
  `profissional_codigo`, `cbo`, `agenda_id`, `agenda_nome`, `agenda_numero`, `agenda_codigo`, `agendamento_numero`,
  `agendamento_codigo`, o bloco do paciente, `situacao_agendamento`, `encaixe`, `atendimento_id`,
  `atendimento_situacao`, `atendimento_tipo`, `chegada_registrada`, `executado`, `nao_compareceu`,
  `nao_compareceu_sem_atendimento` (as duas leituras de "Não Compareceram" são falsas no atendimento sem agendamento).
  O atendimento sem agendamento é de todo tipo, fora os cancelados.

Datas e horas ficam em UTC nas views (o compilador converte com o fuso), menos a `data` de `bi.rel_agendamentos` e de
`bi.rel_agenda_dias`, que já é a data civil gravada pela agenda; as colunas `_chave` usam `omni_chave_nome` (public, da
`0032`, com a regra de `personNameKey` desde a `0043_chave_do_nome`, que trocou a função sem mexer nas views),
calculadas na view. As views usam o dono da migração e não precisam de grant nas tabelas.

> **Dado pessoal no schema `bi`.** As views do BI (0002) foram feitas sem CPF, telefone ou endereço; as `bi.rel_*` têm,
> porque os relatórios da recepção listam pacientes. Até a entrega 6, o BI conversacional aceitava SQL do navegador e
> não as alcançava só porque o `validateBiQuery` dele aceitava apenas a lista das views antigas; na entrega 6 ele saiu
> da API, e nenhuma rota recebe SQL. O teste de regressão (`relatorios-api.test.ts`) confere que `/api/bi/run` e
> `/api/bi/export` respondem 404 com cada view `bi.rel_*` no corpo, e `bi.test.ts`, que nenhuma rota do BI existe e
> que o papel `omni_bi` não lê tabela nem escreve. Separar em outro papel de banco (com outro usuário de login na
> réplica) fica para quando houver necessidade, porque mexe na infraestrutura dos clusters.

**Índices.** Conferidos de novo na integração, sobre o modelo da `0036`, com `EXPLAIN ANALYZE` das consultas que o
compilador gera (o resumo e a página de cada fonte, no mês da unidade e na rede; mediana de 5 depois de aquecer), com os
três índices, sem cada um e sem os três, num banco de rascunho com volume sintético: 5 unidades (3 da rede e 2
externas), 60 agendas, 50 mil pessoas, 15.540 linhas do dia (o ano de 2026), 200 mil agendamentos, 100 mil
atendimentos, 60 mil solicitações da regulação, 16 mil eventos de remarcação e remanejamento e 30 mil prontuários.
Ficaram os três que ainda mudam o tempo; o do vínculo do atendimento saiu.

| Índice                                 | Consulta (o mês da unidade)                                                                                    | Com o índice                          | Sem ele                                                                                                        | Decisão                                                                                |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `regulation_requests (appointment_id)` | agendamentos com `veio_da_regulacao` e `protocolo_regulacao` (cada linha acha a solicitação)                   | página 7,7 ms                         | 808,2 ms                                                                                                       | fica                                                                                   |
| `encounters (unit_id, started_at)`     | atendimentos                                                                                                   | página 2,7 ms; resumo 9,4 ms          | 14,6 ms; 15,5 ms                                                                                               | fica                                                                                   |
| `appointments (unit_id, starts_at)`    | conferência (AG09): o período é pelo instante, porque o atendimento sem agendamento não tem data civil gravada | resumo 60,8 ms (sem os três: 78,8 ms) | 73,1 ms; lê os 66.672 agendamentos da unidade para achar os 5.720 do mês (o tempo cresce com os anos de dados) | fica                                                                                   |
| `encounters (appointment_id)`          | o atendimento de cada linha de `bi.rel_agendamentos`                                                           | —                                     | —                                                                                                              | sai: a `0036` criou o único (`encounters_appointment_id_key`), que serve à mesma busca |

Os agendamentos e as vagas filtram pela data civil, com os índices que a `0036` criou (`appointments` pela unidade,
pela agenda e pela solicitante com a data; `schedule_days` pela agenda e data e pela data): a contagem dos agendamentos
do mês da unidade leva 17,9 ms pela data civil com o índice novo e 18,1 ms sem ele (pelo instante, seriam 17,9 ms com o
índice e 30,1 ms sem). As vagas (AG04) e as remarcações não mudam com nenhum dos três (no mês da unidade, de 5 a 18 ms e
de 6 a 14 ms). Os índices de `created_at` e de `rescheduled_from_id` já existem desde a `0036`. Os três também estão no
`schema.prisma` (`@@index` em `Appointment`, `Encounter` e `RegulationRequest`). O volume e o roteiro ficam fora do
repositório (dados sintéticos num banco de rascunho); para refazer, basta carregar um volume parecido e rodar
`EXPLAIN (ANALYZE)` no SQL que o compilador gera (`CompiladorRelatorio`).

## Migração `0039_relatorios_ag` (entrega 4)

Nova, escrita à mão no padrão da `0037` (comentário no topo, por view e nas colunas novas), depois da
`0038_atendimento`; publicada em 13/12/2026 e travada em `migracoes-publicadas.json`. Só views e o GRANT: `CREATE OR REPLACE VIEW`
de `bi.rel_agendamentos`, `bi.rel_atendimentos`, `bi.rel_conferencia` e `bi.rel_agenda_dias`, com as colunas de antes
na mesma ordem e com os mesmos tipos e as novas no fim (o `CREATE OR REPLACE` não deixa mudar o que existe, e
`bi.rel_conferencia` depende de `bi.rel_agendamentos`), e o `GRANT SELECT ... TO omni_bi` de novo. Nenhuma tabela,
coluna, índice, restrição ou linha muda. As regras são as da seção 11 do [ATENDIMENTO.md](ATENDIMENTO.md) e as da entrega 4 (em "Os AG do legado" e nas
decisões 50 a 60, 68 e 69):

| View                  | O que muda                                                                                                                                                                                                                                                                                                                                                   | Colunas novas (no fim)                                                                                                                                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bi.rel_agendamentos` | o atendimento ligado é o que não foi cancelado (o cancelado antes da `0038` ainda tem o `appointment_id`); `executado` = atendimento realizado (`realized_at`); `nao_compareceu_sem_atendimento` = situação fora de Cancelado e Remarcado, sem atendimento realizado; `nao_compareceu` continua `FALTOU`                                                     | `atendimento_numero` (`encounters.code`), `atendimento_codigo` (o mesmo, em texto), `resultado_atendimento` (`ATENDIDO`, `NAO_ATENDIDO` ou nulo sem atendimento)                                                                      |
| `bi.rel_atendimentos` | sem o atendimento cancelado                                                                                                                                                                                                                                                                                                                                  | `codigo_numero`, `codigo`, `realizado`                                                                                                                                                                                                |
| `bi.rel_conferencia`  | a parte dos agendamentos herda as regras acima; a do atendimento sem agendamento conta o realizado como executado (fora o cancelado, como antes); a parte nova `DIA_AGENDA` (`schedule_days` com `offered > 0`, com a agenda, o profissional e a unidade, sem pessoa, sem instante e com os booleanos nulos), que o compilador só traz a pedido (decisão 54) | `atendimento_numero`, `atendimento_codigo`, `resultado_atendimento`, `dia_agenda` (a data civil do dia de agenda; nula nas outras partes), `sem_horario` (verdadeiro só no dia de agenda: constante em cada parte, para o compilador) |
| `bi.rel_agenda_dias`  | a agenda grava a linha do dia para todo dia do horizonte (capacidade 0 no fim de semana e no dia fora do turno): o dia de agenda é o dia com turno na grade (`capacity > 0`, mesmo que tenha fechado depois) ou com agendado que ocupa vaga (o AG04 lista só ele); as outras colunas, como na `0037`                                                         | `dia_de_agenda`                                                                                                                                                                                                                       |

O teste `apps/api/test/migracao-0039.test.ts` aplica a `0039` num banco na `0038` com dados sintéticos (o atendimento
realizado, o aberto, o encerrado só com atestado, o cancelado antes da `0038` com o vínculo, o importado com o
realizado do sistema anterior, a falta, o agendado, o cancelado e o remarcado; sem agendamento, o odontológico
realizado, a evasão da urgência, o cancelado e o domiciliar encerrado sem registro; um dia de agenda fechado e um
sábado sem turno) e confere: só a `0039` aplicada; o retrato das tabelas (agendamentos, atendimentos, registros,
agendas, dias e histórico), as colunas, os índices e as restrições iguais antes e depois; só as quatro views mudam, com
as colunas de antes na mesma ordem e as novas no fim; as linhas de cada view antes e depois (no dia de agenda: o com
turno, o fechado, o sábado sem turno e o agendado num dia sem cota); o papel `omni_bi` lendo as colunas novas e sem
ler as tabelas; e do zero, num banco vazio (e de novo, sem nada a aplicar).

**Índices: nenhum novo.** Medido com `EXPLAIN (ANALYZE, BUFFERS)` nas consultas que o compilador gera para os rascunhos
do AG09, AG05, AG07 e AG02 (o resumo, a página da tela e todas as linhas, como `omni_bi` na transação do motor;
mediana de 5) e na exportação pelo cursor (lotes de 1.000), num banco de rascunho com o volume da UNIRG: 6 unidades em
3 anos (123.552 agendamentos, 90.330 atendimentos, 16.200 dias de agenda, 216 agendas, 30 mil pessoas); por unidade e
ano, 36 profissionais, 900 dias de agenda (855 abertos), cerca de 6.860 agendamentos e 5.000 atendimentos (a UNIRG num
ano: cerca de 7 mil agendamentos, 5 mil atendimentos, 36 profissionais e 880 dias de agenda).

| Um ano da unidade   | Resumo (grupos e totais)          | Página da tela | Todas as linhas | Exportação pelo cursor |
| ------------------- | --------------------------------- | -------------- | --------------- | ---------------------- |
| AG09 (conferência)  | 76 ms                             | 57 ms          | 66 ms           | 5.835 linhas em 78 ms  |
| AG05                | 24 ms                             | 14 ms          | 41 ms           | 6.521 linhas em 58 ms  |
| AG07 (sintético)    | 36 ms (totais), 20 ms (estrutura) | —              | 39 ms           | 728 linhas em 35 ms    |
| AG02 (os pendentes) | 10 ms                             | 14 ms          | 15 ms           | 685 linhas em 21 ms    |

Na rede (as 6 unidades, um ano), o resumo do AG09 leva 258 ms e a exportação das 35.010 linhas, 359 ms; o do AG05, 69
ms e 267 ms (39.126 linhas). Nos planos: os agendamentos pela faixa do instante em `appointments_unit_id_starts_at_idx`;
o atendimento sem agendamento por `encounters_unit_id_started_at_idx` com `encounters_appointment_id_key`
(`appointment_id IS NULL`); o dia de agenda pela faixa da data em `schedule_days_date_idx`, com as agendas da unidade.
O marcador `sem_horario` é dobrado em cada parte, e nenhuma perde o índice. O atendimento ligado entra por hash (lê os
atendimentos inteiros: uns 10 ms com 90 mil); com muito mais atendimentos, o planejador pode trocar pela busca no índice
único `encounters_appointment_id_key`, que já existe. O roteiro e o volume ficam fora do repositório (dados
sintéticos); para refazer, carregar um volume parecido e rodar `EXPLAIN (ANALYZE)` no SQL do `CompiladorRelatorio`.

## Migração `0040_construtor` (entrega 5)

Nova, escrita à mão no padrão da `0037` e da `0039` (comentário no topo, por view e nas colunas novas), depois da
`0039_relatorios_ag`; publicada em 13/12/2026 e travada em `migracoes-publicadas.json`. Só views, os
`COMMENT ON VIEW` e o GRANT (decisão 77): `CREATE OR REPLACE VIEW` de `bi.rel_pessoas` e `bi.rel_atendimentos`, com as
colunas de antes na mesma ordem e com os mesmos tipos e as novas no fim; `CREATE VIEW bi.rel_referencias`; o comentário
novo de `bi.rel_encaminhamentos` (a fonte vira "Solicitações à regulação"; a view não muda); e o
`GRANT SELECT ... TO omni_bi` das três. Nenhuma tabela, coluna, índice, restrição ou linha muda, e a view do BI
`bi.agendamentos` fica como está (as colunas novas da agenda já estão em `bi.rel_agendamentos`, e o SQL vindo do
navegador saiu na entrega 6, com o BI conversacional).

| View                  | O que muda                                                                                          | Colunas novas (no fim)                                                                                                                                                                                                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bi.rel_pessoas`      | nada além das colunas                                                                               | `fonte_obito` (`deceased_source`), `situacao_alterada_em` (`status_changed_at`) e, na correção da entrega, `etnia`, `nacionalidade`, `escolaridade`, `situacao_trabalho`, `ocupacao`, `situacao_rua`                                                                                                                                        |
| `bi.rel_atendimentos` | nada além das colunas (as regras em [Fonte `atendimentos`](#fonte-atendimentos-atendimentos))       | `situacao_tela`, `realizado_em`, `encerrado_por_id`, `encerrado_por_nome`, `academico_id`, `academico_nome`, `revisao_preceptor`, `validado_por_id`, `validado_por_nome`, `validado_em`, `lancado_em`, `data_passada`, `procedimentos` e, na correção da entrega, `importado`, `agenda_id`, `agenda_nome`, `agenda_numero`, `agenda_codigo` |
| `bi.rel_referencias`  | nova ([Fonte `referencias`](#fonte-referencias-encaminhamentos)): os encaminhamentos do atendimento | todas                                                                                                                                                                                                                                                                                                                                       |

O teste `apps/api/test/migracao-0040.test.ts` aplica a `0040` num banco na `0039` com dados sintéticos (o interno com a
cadeia das remarcações até o atendimento realizado, com um filho cancelado mais antigo; o que faltou, o cancelado, o
atendido sem realizado, o agendado e o que aguarda vaga; o externo marcado fora, o realizado, o com contrarreferência e
o cancelado; o encaminhamento importado; os atendimentos do acadêmico aguardando o preceptor, devolvido, validado com
procedimentos e conduzindo; o lançado com data passada; o atendimento importado; a pessoa falecida e inativada; a
pessoa com os campos codificados) e confere: só a `0040` aplicada; o retrato das tabelas, as colunas, os índices e as restrições
iguais antes e depois; só as duas views mudam, com as colunas de antes na mesma ordem e as novas no fim, e a view nova
com as colunas e os tipos; os comentários; as linhas de antes iguais; os valores novos, com a situação da tela conferida
contra `situacaoExibidaDoAtendimento` e `situacaoExibidaDoEncaminhamento` (a cadeia andada como `finsDaCadeia`), a
agenda e o profissional do agendamento nos internos agendados (vazios nos outros), a agenda no atendimento agendado e os
campos codificados da pessoa; nenhum texto livre gravado em view nenhuma; o papel `omni_bi` lendo as views e sem ler as
tabelas; e do zero, num banco vazio. Os testes da `0037` e da `0039` passaram a aceitar as migrações posteriores (a
lista das views tem a `bi.rel_referencias`; a `0039` sozinha para o retrato, as outras depois).

**Índices: nenhum novo; o motor desliga o JIT** (decisão 78). Medido com `EXPLAIN (ANALYZE, BUFFERS)` no SQL do
`CompiladorRelatorio` (a página de 200 linhas, o resumo, a exportação e o sintético; vale a segunda rodada, com o cache
quente), num banco de rascunho com 6 unidades no volume da UNIRG de um ano cada (36 profissionais com agenda, 6
acadêmicos, uns 7,5 mil agendamentos, 6,1 mil atendimentos com registro e procedimentos e 2 mil encaminhamentos por
unidade; no total, 45.360 agendamentos com cadeias de remarcação, 36.720 atendimentos, 12.000 encaminhamentos, 4.200
internos, e 30 mil pessoas), período de um ano, com o servidor na configuração padrão (`jit = on`,
`jit_above_cost = 100000`).

| Consulta (um ano)                                                                   | Linhas | Com o JIT (ms) | Dos quais o JIT (ms) | Sem o JIT (ms) |
| ----------------------------------------------------------------------------------- | -----: | -------------: | -------------------: | -------------: |
| Encaminhamentos, as colunas padrão, unidade (solicitante ou destino): página        |    200 |            409 |                  332 |             79 |
| Encaminhamentos, todos os campos novos, unidade: página                             |    200 |            740 |                  612 |            132 |
| Encaminhamentos, todos os campos novos, rede: página                                |    200 |            817 |                  643 |            194 |
| Encaminhamentos, todos os campos novos, rede: exportação                            | 12.000 |            913 |                  746 |            175 |
| Encaminhamentos, período pelo realizado em (calculado), unidade: página             |    200 |            755 |                  632 |            123 |
| Encaminhamentos, filtro pela situação (calculada), rede, ordem por agendado para    |    200 |            491 |                  389 |            101 |
| Encaminhamentos, sintético por unidade de destino e situação, unidade               |     10 |            880 |                  842 |             34 |
| Atendimentos, os campos novos, unidade: página                                      |    200 |              7 |                    0 |              7 |
| Atendimentos, os campos novos, unidade: exportação                                  |  6.120 |            180 |                   89 |            114 |
| Atendimentos, sintético por acadêmico e situação na tela, soma dos procedimentos, rede |  140 |            789 |                  615 |            185 |
| Pessoas, fonte do óbito e situação alterada em, rede: página                        |      0 |              4 |                    0 |              3 |

Nos planos, os índices que já existem: `appointments_rescheduled_from_id_idx` em cada passo da cadeia,
`encounters_appointment_id_key` (o atendimento do agendamento no fim da cadeia), `referrals_appointment_id_key`,
`clinical_notes_encounter_id_idx` (as subconsultas por atendimento) e as chaves primárias; a varredura de `referrals`
(12 mil linhas) vem do escopo "solicitante ou destino" e custa poucos milissegundos. O tempo era quase todo do JIT: o
planejador estima o `WITH RECURSIVE` (e as subconsultas por linha do sintético da rede) em 0,94 a 1,6 milhão, acima dos
limites do JIT, e a compilação levava de 200 a 970 ms em consultas que rodam em 30 a 190 ms. Uma variante da view com
a cadeia num CTE não correlacionado (`DISTINCT ON`) deu o mesmo resultado, mas só escapava do JIT nas contagens (a
página, a exportação e o sintético continuavam de 550 a 1.060 ms): fica o `LATERAL`, que segue o encaminhamento passo a
passo como a tela (decisão 79). Com `SET LOCAL jit = off` na transação do motor (`SEM_JIT`), tudo fica abaixo de 200
ms, longe dos 15 s da tela e dos 60 s da exportação. O roteiro e o volume ficam fora do repositório (dados sintéticos).

Na correção da entrega (13/12/2026), com os campos que ela trouxe (nos encaminhamentos, a agenda e o profissional do
agendamento, por dois `LEFT JOIN` pela chave primária, que o planejador tira quando o relatório não pede o campo; nos
atendimentos, o importado e a agenda; na pessoa, os campos codificados, com 60% das pessoas preenchidas), a medida foi
refeita no mesmo volume, sem o JIT, como o motor roda: Encaminhamentos com todos os campos novos, unidade, página 149 ms
e exportação (2.000 linhas) 98 ms; rede, página 265 ms e exportação (12.000) 234 ms; as colunas padrão, página 80 ms;
Atendimentos, exportação da unidade (6.120) 191 ms e o sintético da rede 256 ms; Pessoas, os campos codificados
(página) 5 ms e o sintético por escolaridade 22 ms. Continua sem índice novo.

## Os AG do legado

Os sete relatórios da agenda do "Gestão da Saúde" que a UNIRG usa. Cada um vira uma `DefinicaoRelatorioFixo`,
registrada em `RELATORIOS_FIXOS` pela etapa das definições da entrega 4. Abaixo está a especificação final de cada um,
com as respostas do usuário e as decisões da entrega 4. As definições estão em `packages/shared/src/relatorios-ag.ts`
(`AG02` ... `AG09`), conferidas em `packages/shared/test/relatorios.test.ts` (o desenho, com `validarDefinicaoFixa`) e
em `apps/api/test/relatorios-ag.test.ts` (os números na tela e nos arquivos). Do usuário: AG02 e AG03 com "Filtro de
situação, padrão pendentes"; o "Não Compareceram" do AG09 é o "Agendado que não virou atendimento"; os totais do AG05 e a
"Qtde Agendamentos" do AG07 contam o cancelado ("Sim, como o legado"; as "Utilizadas" do AG04 e o AG09, não); o AG08 é
desenhado aqui ("pode usar a criatividade para fazer o relatório, podemos organizar depois com o sistema em produção, de
acordo com a preferência do usuário").

Comum a todos:

- **Cabeçalho** em toda página: a instituição, o título, os filtros escolhidos com os rótulos do formulário (o período
  primeiro; `descreverFormulario`), "Gerado em dd/mm/aaaa hh:mm" (a emissão) com o escopo ("Unidade: ..." ou "Rede") e
  "Página X de Y"; **rodapé** "Usuário: <nome>". Separadores entre os blocos.
- **Quem vê**: quem tem `relatorios.ler` e `agenda.ler` (as fontes são da agenda): GESTOR (a rede, com
  `relatorios.rede`) e RECEPCAO (a unidade da sessão); baixar pede `relatorios.exportar` (os dois papéis). Nenhum campo
  clínico. A recepção vê o AG02 sem o CPF de quem marcou.
- Os **números** são os mesmos na tela, no PDF, no XLSX e no CSV: o mesmo resumo (grupos e totais) e as mesmas linhas,
  num retrato só do banco. Os totais têm o título do legado também nos arquivos: o rótulo de cada totalizador é o da
  coluna no XLSX e no CSV ("Agendamentos" no AG02, no AG03 e no AG05; "Reagendamentos" no AG08; os do AG04, do AG07 e
  do AG09 abaixo).
- **Regras de contagem**: o atendimento cancelado (aberto por engano) não conta em nada; a chegada desfeita devolve o
  agendamento (o atendimento que ela manteve vai para o "Sem Agenda"; o outro é cancelado); o remarcado conta só na data
  nova (as definições tiram a situação Remarcado; a remarcação depois da falta deixa a falta na data antiga, onde conta
  como falta); executado é o agendamento com atendimento realizado (`realized_at`), nunca a chegada (`ATENDIDO` é
  gravado na chegada).
- **Orientação**: AG02, AG03 e AG08 em paisagem; AG04, AG05, AG07 e AG09 em retrato.
- **Na lista**: categoria "Agenda"; a descrição diz as regras de contagem de cada um, e a busca acha pelo código, pelo
  título e pelo jeito que a recepção procura ("pendentes", "faltosos", "cotas", "marcadas x realizadas",
  "reagendamento", "conferência").

O que os AG pedem do motor e onde está no contrato:

| Necessidade                                                                | Contrato                                                                                                    |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Até 4 níveis de grupo com cabeçalho `<código> <nome>`                      | `agrupamentos` (até 4) com `exibir`; `LayoutGrupo.cabecalho` com `ParteTexto` (prefixo, sufixo e separador) |
| Subtotais por grupo e totais gerais com rótulos próprios                   | `LayoutGrupo.rodape` e `totaisGerais` (`LayoutTotal { rotulo, totalizador }`)                               |
| Contagens condicionais                                                     | totalizador `contagem` com `condicoes`                                                                      |
| Medidas derivadas (restante = cotas − utilizadas) por linha, grupo e total | totalizador `derivado` (`subtracao`); no sintético, também na linha                                         |
| Quebra de página por grupo; cabeçalho na mesma linha do nível de fora      | `quebraPagina`; `juntoAoAnterior`                                                                           |
| Linhas que contam nos totais e não aparecem no detalhe (AG09)              | `filtrosDoDetalhe`                                                                                          |
| Grupo do profissional no dia com agenda e sem ninguém (AG09)               | registro `DIA_AGENDA` da conferência, pedido no filtro do registro e escondido do detalhe                   |
| Só os dias com turno, sem as linhas de capacidade 0 do horizonte (AG04)    | campo `dia_de_agenda` da fonte `vagas`, em filtro fixo                                                      |
| Grupo sem valor com texto próprio ("Sem profissional")                     | `LayoutGrupo.semValor`                                                                                      |
| Filtro de lista que abre com vários valores (os pendentes)                 | `CampoFormulario.padrao` com lista                                                                          |
| Detalhe em uma linha ou em duas                                            | `detalhe.modo` `colunas` ou `linhas`                                                                        |
| Códigos numéricos de exibição                                              | campos `*_codigo`, `paciente_codigo`, `prontuario`, `atendimento_codigo`                                    |
| Filtro pela data agendada e pela data de digitação                         | período em `data_agendada`; formulário `datas` em `marcado_em`                                              |
| Retrato ou paisagem por relatório                                          | `layout.orientacao`                                                                                         |
| Sexo como "M"/"F"                                                          | `ParteTexto` com `formato: 'valor'`                                                                         |

### AG02 — Relatório de Agendamentos por Unidade - Analítico (paisagem)

- **Fonte**: `agendamentos`, analítico. Paisagem, sem quebra de página.
- **Filtros** (formulário, nesta ordem, os três no cabeçalho): "Dt. Agendamento" (período em `data_agendada`,
  obrigatório, padrão hoje); "Dt. Digitação" (`datas` em `marcado_em`, opcional: entre, a partir de ou até); "Situação"
  (lista de vários valores em `situacao`, padrão Agendado e Confirmado: os pendentes, que ainda não chegaram; o
  cabeçalho mostra "Situação: Agendado ou Confirmado", e sem escolha vêm todas as situações). Sem filtro fixo.
- **Grupos**: (1) `unidade_realizadora` + código: `Unidade Realizadora: <código>-<nome>`; (2) `profissional` + código,
  CBO e especialidade: `Profissional: <código>-<nome>    Especialidade: <CBO>-<ocupação>`; (3) `agenda` + código:
  `Agenda: <código>`; (4) `unidade_solicitante` + código: `Unid. Solicitante: <código>-<nome>`.
- **Colunas**: Prontuário | Horário | Paciente (`<código>-<nome>`) | Dt. Agendada | Sexo (M/F) | Dt. Nasc. |
  Telefone/Cel (`<fixo> / <celular>`) | Município (`<cidade> - <UF>`) | Usuário (`<CPF>-<nome>` de quem marcou).
- **Totais** (contagem): no fim de cada profissional, "Agendamentos por Profissional: N"; no fim de cada unidade, "Total
  por Unidade Realizadora: N". Sem rodapé da agenda e da solicitante; sem total geral.
- **Ordem**: os grupos (pelo nome) e, no grupo, a data e a hora inicial (o período pode ter mais de um dia).
- **Quem vê**: GESTOR e RECEPCAO; o CPF de quem marcou é campo opcional da definição: para a recepção, a coluna Usuário
  sai só com o nome.

### AG03 — Relatório de Agendamentos por Data - Analítico (paisagem)

- **Fonte**: `agendamentos`, analítico. Paisagem, sem quebra de página.
- **Filtros**: "Período" (`data_agendada`, obrigatório, padrão este mês); "Situação" (como no AG02: lista de vários
  valores, padrão Agendado e Confirmado, no cabeçalho).
- **Grupos**: (1) `data_agendada` (dia): `Data: dd/mm/aaaa`; (2) `profissional` + código: `Profissional:
<código>-<nome>`; (3) `unidade_realizadora` + código: `Unidade Realizadora: <código>-<nome>`.
- **Colunas**: Agendamento (código) | Unidade Solicitante (nome) | Paciente (`<código>-<nome>`) | Sexo (M/F) | Data de
  Nascimento.
- **Totais**: no fim de cada unidade (nível 3), "Total por Unidade: N"; no fim de cada data, "Total por Data: N". Sem
  total geral.
- **Ordem**: data, profissional e unidade e, no grupo, a hora inicial.

### AG04 — Relatório de Cotas para Agendamentos - Analítico (retrato)

- **Fonte**: `vagas` (a linha do dia da agenda, `schedule_days`), sintético. Retrato, sem quebra de página.
- **Filtro**: "Período Solicitado" (`data`, obrigatório, padrão este mês). Filtro fixo: só os dias de agenda
  (`dia_de_agenda`: o dia com turno na grade, mesmo que tenha fechado depois, ou com agendado que ocupa vaga). A agenda
  guarda uma linha para todo dia do horizonte, com capacidade 0 no fim de semana e fora do turno: sem o filtro, o AG04
  listava esses dias com 0 cotas (decisão 68). O dia fechado depois continua, com 0 cotas e os agendados que ficaram.
- **Grupos**: (1) `unidade` + código: `Unidade Realizadora  <código> - <nome>`; (2) `data` (dia, sem cabeçalho); (3)
  `agenda` com o código, o profissional (com o código) e as unidades solicitantes: é a linha.
- **Linha**: Data | Agenda (código) | Profissional (`<código>-<nome>`) | Cotas | Utilizadas | Unidades Solicitantes (as
  reservas do dia, `<código>-<nome> (<vagas>)`, na linha da agenda).
- **Cotas** são as vagas oferecidas no dia (a grade menos as fechadas). **Utilizadas** são os agendamentos que ocupam
  vaga (agendado, confirmado, chegou e faltou), sem o cancelado, o remarcado e o encaixe: o encaixe não ocupa cota (a
  descrição do campo diz isso, e ele sai no campo Encaixes). **Restante** = cotas − utilizadas, que pode ser negativo
  (agendados que ficaram num dia fechado depois).
- **Totais**: no fim de cada data, "Total Diário Restante: N"; no fim da unidade, "Total Cotas: N", "Total Cotas
  Utilizadas: N" e "Total por Unidade Restante: N", nesta ordem. Sem total geral. No XLSX e no CSV, as colunas dos
  totais são "Cotas", "Utilizadas" e "Restante".
- **Ordem**: unidade, data e, no dia, a agenda (pelo nome).

### AG05 — Relatório de Agendamentos por Data e Hora (retrato)

- **Fonte**: `agendamentos`, analítico. Retrato.
- **Filtro**: "Período Solicitado" (`data_agendada`, obrigatório, padrão este mês). Filtro fixo: situação diferente de
  Remarcado (todos os agendamentos, com o cancelado, como o legado; o remarcado conta só na data nova).
- **Grupos**: (1) `data_agendada` (dia), com **quebra de página**: `Data: dd/mm/aaaa`; (2) `unidade_realizadora` +
  código, **na mesma linha** da data: `Unidade Realizadora: <código> <nome>`; (3) `unidade_solicitante` + código:
  `Unidade Solicitante: <código> <nome>`.
- **Colunas**: Hora Inicial | Hora Final | Paciente (`<código> <nome>`) | Sexo (M/F) | Dt. Nasc.
- **Totais**: no fim de cada solicitante, "Total por Solicitante: N"; no fim da realizadora, "Total por Realizadora: N";
  no fim da data, "Total por Data: N" (nesta ordem, no fim do dia com uma solicitante só). Sem total geral.
- **Ordem**: no grupo, a agenda (pelo código) e a hora inicial: o legado lista agenda por agenda, com os horários em
  sequência.

### AG07 — Relatório de Agendas Marcadas x Realizadas - Analítico (retrato)

- **Fonte**: `agendamentos`, sintético. Retrato.
- **Filtro**: "Período" (`data_agendada`, obrigatório, padrão este mês). Filtro fixo: situação diferente de Remarcado.
- **Grupos**: (1) `unidade_solicitante` + código: `Unidade Solicitante: <código> <nome>`; (2) `especialidade` + CBO:
  `Especialidade: <CBO> <ocupação>`; (3) `data_agendada` (dia): é a linha.
- **Linha**: Data Agendada | Qtde Agendamentos | Não Executados | Executados (os mesmos títulos no XLSX e no CSV).
- **Totalizadores**: "Qtde Agendamentos" conta todos, com o cancelado (como o legado; o remarcado só na data nova); "Não
  Executados" é a falta lançada (`nao_compareceu`, "Falta lançada"); "Executados" é o agendamento com atendimento
  realizado (`executado`). A quantidade não é a soma dos outros dois (o cancelado, quem não veio sem a falta lançada e o
  atendimento não realizado não entram em nenhum), como no legado.
- **Totais**: no fim da especialidade, "Total de Agendamentos por Especialidade: N", "Total Não Executados: N" e "Total
  Executados: N"; no fim do relatório, "Total Geral por Especialidade: N", "Total Geral não Executados: N" e "Total
  Geral Executados: N", nesta ordem. Sem rodapé da unidade solicitante.
- **Ordem**: unidade solicitante (pelo nome), especialidade (na ordem do catálogo) e data.

### AG08 — Relatório de Reagendamento de Pacientes (paisagem)

Desenhado nesta fase (o legado não tem dado de remarcação; o usuário liberou o desenho e ajusta com o sistema em
produção).

- **Fonte**: `remarcacoes`, analítico: uma linha por remarcação ou remanejamento em lote do histórico do agendamento,
  inclusive a remarcação de remarcação, a **remarcação depois da falta** (a falta fica na data antiga, e o evento da
  remarcação entra), a importada e a reconstruída pela `0036`. Paisagem, sem quebra de página.
- **Filtros**: "Período" (o filtro do PDF do legado: período em `remarcado_em`, a data em que o reagendamento foi feito,
  como diz a ajuda; obrigatório, padrão este mês); "Unidade Realizadora", "Profissional" e "Especialidade" (listas de
  vários valores, opcionais; sem escolha, ficam fora do cabeçalho).
- **Grupos**: (1) `unidade_realizadora` + código: `Unidade Realizadora: <código>-<nome>`; (2) `profissional` + código e
  especialidade: `Profissional: <código>-<nome>    Especialidade: <ocupação>`.
- **Colunas**: Data do reagendamento | Paciente (`<código>-<nome>`) | Data e hora anteriores | Nova data e hora | Tipo
  ("Remarcação" ou "Remanejamento em lote") | Motivo | Canal (`CANAIS_AGENDAMENTO`) | Usuário (quem reagendou; pelo
  WhatsApp, vazio, com o canal).
- **Totais**: no fim de cada profissional, "Reagendamentos por Profissional: N"; no fim do relatório, "Total Geral: N".
- **Ordem**: unidade, profissional e a data do reagendamento.
- As remarcações de antes da `0036` saem com o motivo "Remarcado antes da migração 0036 (sem motivo registrado)" e sem o
  papel e a unidade de quem remarcou.

### AG09 — Relatório de Conferência de Agendamentos e Atendimentos - Analítico (retrato)

- **Fonte**: `conferencia`, analítico. Retrato.
- **Filtro**: "Período" (`data`, obrigatório, padrão este mês). Filtro fixo: situação do agendamento diferente de
  Cancelado e Remarcado (o atendimento sem agendamento e o dia de agenda ficam: o `diferente` inclui a situação
  vazia) e registro igual a Agendamento, Sem agendamento ou Dia de agenda (o dia de agenda só entra a pedido: decisões
  54 e 69). Filtro do detalhe: registro igual a Agendamento.
- **Grupos**: (1) `unidade` + código: `Unidade Realizadora: <código> <nome>`; (2) `profissional` + código, com **quebra
  de página**: `Profissional: <código> <nome>` (o atendimento sem responsável: "Profissional: Sem profissional",
  `semValor`); (3) `data` (dia), com **quebra de página**: `Data Agendamento: dd/mm/aaaa`.
- **Quando o grupo do profissional no dia aparece**: quando havia agenda dele no dia (a linha do dia de agenda com vaga
  oferecida, mesmo sem ninguém marcado, com os totais 0), quando houve agendado ou quando houve atendimento sem agenda
  dele no dia. O dia fechado (sem vaga oferecida) sem agendado e sem atendimento não aparece, nem dia nenhum do período
  só por estar no período (sem `incluirVazios`: nada de fim de semana vazio).
- **Detalhe** (só os agendados, sem o cancelado e o remarcado), em duas linhas: `Paciente: <código> <nome>` e, abaixo,
  `Hora Agendamento: hh:mm   Código da Agenda: N   Código do Atendimento: N   Situação: <texto>`. A Situação é
  "Atendido" (atendimento realizado), "Não Atendido" (o atendimento existe e não foi realizado: aberto, só com atestado,
  do acadêmico sem a validação do preceptor, evadido) ou fica em branco (sem atendimento); o Código do Atendimento fica
  vazio sem atendimento (o legado imprimia 0).
- **Totais** (rodapé de cada profissional e dia, nesta ordem): "Total de Agendados: N" (os agendados do detalhe), "Total
  Não Compareceram: N" (os agendados sem atendimento realizado: os "Não Atendido" e os sem atendimento, com a falta
  lançada ou não) e "Total Sem Agenda: N" (os atendimentos do profissional no dia sem agendamento, de todo tipo, fora o
  cancelado; não aparecem como linha). Sem rodapé da unidade e do profissional; sem total geral. Na aba Totais do XLSX,
  os títulos são "Total de Agendados", "Total Não Compareceram" e "Total Sem Agenda", e o grupo sem profissional e os
  dias dele saem com "Sem profissional" na coluna do profissional e o código vazio, como no PDF (desde a entrega 7,
  decisão 102; antes, a célula ficava vazia).
- **Ordem**: unidade, profissional (pelo nome; "Sem profissional" por último), data e, no dia, a hora.
- O agendado de hoje ou de depois ainda sem atendimento conta em "Não Compareceram": o relatório confere o que já
  passou.

## Tela (etapa da web)

- Rota `/relatorios` no shell, com o item **Relatórios** no menu (o teste de menu da web passa a esperar o item para
  GESTOR e RECEPCAO). **Duas abas, cada uma com campo de busca** (sem acento e sem caixa, `correspondeBusca`):
  - **Relatórios**: os fixos (`GET /relatorios/fixos`), por categoria; a busca olha título, código, descrição, categoria
    e palavras-chave. O indisponível aparece travado, com os `motivos` (a entrega em que chega). Abrir um relatório
    mostra o formulário da definição (`DetalheRelatorioFixo`, com os valores iniciais), validado em tempo real
    (`validarFormulario`), e depois o resultado.
  - **Relatórios Personalizados**: os modelos (`GET /relatorios/modelos`: os meus e os compartilhados, com dono e
    situação); a busca olha nome, descrição e dono; as ações seguem `pode` e `meu` (executar, duplicar, alterar,
    compartilhar, excluir). O botão **Novo relatório** (só com `relatorios.personalizar`) abre o construtor dentro desta
    aba. A recepção vê aqui os modelos compartilhados e só os executa.
- **Histórico** (o do próprio usuário, `GET /relatorios/historico`, com "repetir"): painel aberto por um botão no topo
  da tela, fora das abas.
- O construtor usa o catálogo do usuário (`GET /relatorios/catalogo`) e valida em tempo real com
  `validarEspecificacao(spec, catalogo.fontes, { hoje, chaves })` (o hoje da tela e, desde a entrega 5, as chaves da
  instituição, `catalogo.chaves`; o erro aparece no próprio campo, pelo `caminho`); operadores com `rotuloOperador`;
  valores pela enumeração ou pela rota de opções; períodos rápidos de
  `PERIODOS_RAPIDOS`; granularidade com `ROTULOS_GRANULARIDADE`; a prévia das colunas com `colunasDoResultado`.
- O resultado mostra o título, os filtros descritos, o escopo ("Unidade: ..." ou "Rede"), a tabela (as `colunas`, com
  os cabeçalhos de grupo e os subtotais na ordem do layout, lidos por `chaveDaParte` e formatados com as `colunas` e os
  `totalizadores`), a paginação, o total geral, o aviso de `truncado` e os botões de baixar (só os formatos do
  catálogo). Acessibilidade: tabela com `caption` e cabeçalhos, região viva anunciando "Relatório gerado com N linhas",
  foco no resultado, teclado em tudo; no celular, só a tabela rola na horizontal (a página não).
- **Foco e avisos** (correção de 09/12/2026): ao abrir o construtor ou um modelo e ao voltar à lista, o foco vai ao
  título da vista (e não ao começo da página); ao tirar um valor escolhido, ao campo dele; ao excluir um modelo, ao
  título da lista (o `Dialog` ganhou `focoAoFechar`, para quando quem abriu some). Repetir um modelo pelo histórico com
  o construtor aberto pergunta antes, como as outras saídas. O "hoje" do construtor é o do catálogo (o da instituição),
  não o do aparelho; desde a entrega 5, vira à meia-noite com a tela aberta (`useHojeDaTela`, abaixo). Sem linha
  nenhuma, os grupos vazios aparecem com os totais zerados e um aviso ("Nenhum registro
  encontrado" fica para o resultado sem grupo). A busca dos fixos usa só a resposta do termo atual e, se a busca pelas
  palavras-chave falha, avisa e filtra pelo que a tela tem. Baixar o arquivo sem conexão, com a sessão vencida ou com
  uma resposta que não é JSON dá as mesmas mensagens das outras chamadas (`api.download`).
- **Integração com a agenda** (09/12/2026): o modelo que não roda mostra o motivo na lista (com o ícone e o título para
  o leitor de tela) e no detalhe (`avisoDoModelo`): "Este modelo não roda com o seu acesso" (`impedimento: 'acesso'`) ou
  "Este modelo precisa de ajuste" (`ajuste`: campo pendente ou que saiu do catálogo), com o que fazer ("Edite o modelo
  para trocar ou tirar o que mudou." para o dono; "Peça a quem criou o modelo para ajustá-lo." para os outros); sem o
  botão de abrir. No construtor, o item que saiu aparece com o rótulo antigo (`rotuloDoCampo`) e o erro no próprio
  campo, com a dica do que usar no lugar. O filtro do tipo de vaga oferece os tipos do catálogo e os da instituição
  (lista `tipos_vaga`, `opcoesDaEnumeracao`), e o da unidade solicitante, as próprias e as externas.
- **Correção da integração** (10/12/2026): o rótulo antigo do campo que saiu aparece também no total, na ordem, nos
  campos do cabeçalho do grupo e nos avisos (nunca a chave); o resumo "Corrija N itens" diz onde fica cada item ("Coluna
  2", "Filtro 1", "Grupo, nível 1", "Total 1, condição 2", "Ordem, critério 1"), porque o mesmo campo dá a mesma
  mensagem em cada lugar; o tipo de vaga da instituição escolhido no filtro sai pelo nome nos chips e na descrição dos
  filtros; a lista de unidades não traz a externa (ela só aparece na lista das solicitantes, marcada).
- **Correção da entrega 4** (13/12/2026): abrir um relatório da aba Relatórios leva o foco ao título do formulário (com
  o código, como "AG02"); voltar à lista leva o foco ao botão Abrir do relatório de onde veio. Repetir um relatório
  fixo pelo histórico abre o formulário com o período da execução e, quando ele tem outros filtros, avisa que estes
  estão no padrão ("confira antes de gerar"): o histórico guarda a especificação, não os valores do formulário
  (pendência; _resolvida na entrega 7, abaixo: todos os filtros voltam_). A tabela mostra o texto do `semValor` no
  grupo sem valor ("Profissional: Sem profissional") e, quando as linhas só estão escondidas pelos filtros do detalhe,
  avisa "os grupos aparecem só com os totais". O separador entre partes do cabeçalho só sai quando vem valor depois
  dele (`textoDasPartes`, igual na tela e nos arquivos).
- **Entrega 5** (13/12/2026): a lista das fontes mostra a descrição e o escopo ("Rede" ou "Sua unidade") e, quando o
  construtor já vem com a fonte (o modelo, a cópia, o histórico), fica fechada, com a escolhida e "Trocar a fonte". Os
  campos aparecem em grupos (`gruposDeCampos`: o registro da fonte, como "Encaminhamento" ou "Atendimento", Datas e
  prazos, Unidades, Profissionais e usuários, Paciente e Dados clínicos), em `optgroup` nos seletores. A fonte desligada
  pela instituição (`fontesDesligadas`): o modelo dela fica na lista com o aviso "A fonte deste modelo está desligada",
  sem executar, alterar nem duplicar (excluir e o compartilhamento continuam); a execução dela no histórico não se
  repete (a mensagem diz por quê); o construtor aberto com uma fonte fora do catálogo do papel avisa e só deixa escolher
  outra. **Antes de baixar em PDF** (`avisoDoPdf`, com a conta do PDF da API): o aviso inteiro em "Como vai sair" e uma
  linha curta junto dos botões, com "Ver o que fazer"; no modelo, junto dos botões, e quem não muda as colunas lê "baixe
  em XLSX ou CSV". Não impede baixar; o botão do PDF ganha o aviso como descrição. **Filtros do detalhe**: o construtor
  mostra os do modelo ou da execução ("Filtros do detalhe (N)"), deixa editar e tirar e os mantém ao salvar, mas não os
  cria (só no analítico sem limite: o sintético e o limite dão o erro no próprio campo). **O hoje vira à meia-noite**
  (`useHojeDaTela`, com `hojeDaTela`): confere o relógio do aparelho a cada minuto e quando a aba volta a aparecer, e os
  atalhos "Hoje" e "Este mês" passam ao dia novo sem recarregar; se o dia do aparelho não batia com o da API quando o
  catálogo chegou, fica o da API. Na correção da entrega: o botão ocupado (gerar a prévia, gerar o relatório, baixar,
  carregar mais no histórico) não perde o foco (`BotaoOcupavel`: `aria-busy` e `aria-disabled` no lugar de desabilitar,
  e o clique repetido não faz nada); quando a API recusa a especificação, o foco vai ao resumo dos erros; e, depois de
  Repetir no histórico, o foco fica na vista que abriu (e não volta ao botão Histórico).
- **Entrega 6** (13/12/2026): o painel **"Montar com a IA"** (`painel-ia.tsx`, com as regras em `ia-regras.ts`) fica
  no topo do construtor do relatório novo, aberto no novo vazio e fechado na cópia e no histórico. O modelo salvo que
  se altera não tem o painel, e ele some quando o relatório novo vira modelo ("Salvar como modelo"): um pedido novo não
  troca o modelo sem perguntar. A disponibilidade vem de `catalogo.ia` (`painelDaIa`): sem `relatorios.personalizar` ou
  com a IA desligada, o painel some; sem provedor, aparece desativado, com a mensagem, e o subtítulo do construtor só
  fala da IA com o painel ativo. O campo "Descreva o relatório" traz o aviso fixo de não escrever nomes de pacientes, o
  contador ("120 de 1.000 caracteres"), o aviso do que vai trocado por marcador enquanto a pessoa digita (a mesma
  `mascararPedido` da API) e até quatro exemplos das fontes do papel; Ctrl+Enter monta. Na espera, os segundos e
  "Cancelar" (ou o Esc em qualquer ponto do painel): o foco volta ao pedido, o construtor não muda e o pedido que já
  chegou à API conta no limite. A região viva anuncia o começo, a espera aos 30 s, a resposta e o cancelamento, e o foco
  vai à resposta. No montado, o construtor se preenche (com a confirmação antes de trocar o que a pessoa mudou e não
  salvou), e o painel mostra o título sugerido, a explicação, as máscaras e as pendências, cada uma no lugar dela (o
  filtro do campo, um filtro a adicionar ou só a lista); no fora do escopo e no esclarecer, o motivo, sem mexer no
  construtor. Cada recusa da API tem a mensagem e o que fazer (`erroDaIa`): tentar de novo (o foco volta ao pedido),
  montar à mão ou reescrever o pedido. A prévia e os arquivos vão com a origem `IA` enquanto a especificação é a montada
  (`corpoDaExecucao`) e, se a API recusa o `pedidoIa`, repetem como `AVULSO`; o histórico mostra "Montado com a IA". O
  botão "Montar com a IA" da lista dos modelos e o endereço antigo `/bi` abrem o construtor com o painel
  (`/relatorios?aba=personalizados&ia=1`); sem a IA, `/bi` leva só à aba, e o item "BI conversacional" saiu do menu (a
  busca global acha Relatórios por "bi"). O texto que vem do modelo quebra a palavra comprida: no celular, a página não
  rola de lado.
- **Entrega 7** (22/12/2026): **repetir um relatório fixo pelo histórico traz todos os filtros** (decisão 103): o
  formulário abre com os valores de `formularioDaExecucao(definicao, especificacao)` (o caminho de volta do
  `aplicarFormulario`, a partir da especificação gravada), campo a campo sobre os iniciais, e um aviso lembra que os
  dados são os de agora ("O relatório abriu com os filtros da execução. Gere de novo para ver os dados de agora.").
  Quando a execução não volta inteira, o formulário avisa: acima dele, "Este relatório mudou desde essa execução:
  confira os filtros antes de gerar." (a definição de hoje não tem algum filtro da execução), até "Voltar aos padrões",
  que volta aos padrões da definição (e não aos da execução) e tira o aviso; e, no próprio campo da referência, "Algum
  item escolhido nessa execução está fora da sua lista (de outra unidade, por exemplo): confira os filtros antes de
  gerar." Os nomes dos escolhidos vêm da lista de quem abre (`useNomesDosEscolhidos`, no formulário do fixo e no filtro
  do construtor), já na passada em que ela chega: "Carregando…" enquanto ela não chega e "Item fora da sua lista" para
  o que não está nela (`escolhidosForaDaLista`). O aviso do campo sai dessa mesma conta, sem efeito que suba o valor ao
  formulário (revisão da entrega 7: assim o teste da tela, que roda sem navegador, confere o aviso, e ele aponta o campo
  a conferir). **O PDF recusado** diz o porquê e o caminho (`mensagemDasLinhasDemais`):
  pelas linhas, "O relatório tem 45.210 linhas e o PDF vai até 30.000. Baixe em Excel (XLSX) ou CSV (Excel em
  português), ou use um período ou filtro menor." (acima do teto do XLSX, só o CSV; o XLSX recusado aponta o CSV);
  pelo peso, com "com estas colunas e grupos"; pelas páginas, `MENSAGEM_PDF_PAGINAS`. No histórico, o PDF recusado com
  as linhas dentro do teto dele mostra `MENSAGEM_PDF_GRANDE` (`situacaoDaExecucao`, com o formato), e não a mensagem das
  linhas.
- Tudo com os componentes de `apps/web/src/components/ui` e no tom das outras telas.
- **Peso do zod na web.** `relatorios.ts` é o único arquivo do shared que importa o zod (~550 KB minificado, ~104 KB com
  gzip, medido com esbuild). Ele fica fora do barril, no subcaminho `@omnisaude/shared/relatorios` (`exports` do
  `package.json` do shared; atalhos no `vitest.config.ts` da raiz e da web), e só os arquivos da rota `/relatorios` o
  importam (conferido na integração). No export estático de 09/12/2026, o pedaço com o zod (146 KB com gzip) carregou
  só em `/relatorios/` (1 de 58 páginas). Em uso, a busca antecipada do link "Relatórios" (menu e Início) baixava o
  pedaço em toda página; desde a correção da integração o link vai com `prefetch={false}` (`NavItem.prefetch`), e o
  pedaço só baixa para quem abre a tela. Desde a entrega 7, a aba Instituição da Administração (o logotipo, decisão
  104) também importa o subcaminho, e a página a carrega sob demanda (`next/dynamic`). No export estático de
  22/12/2026, `/administracao/` carrega de início só o carregador da aba (232 bytes com gzip); o pedaço dela (2 KB) e o
  do zod (143 KB) baixam quando a aba abre. Nesse export, o pedaço do zod carrega de início em `/relatorios/` e também
  em `/bi/`, que importa `ENDERECO_IA_RELATORIOS` de `ia-regras.ts` desde a entrega 6.

## IA que monta a especificação (entrega 6)

Na aba **Relatórios Personalizados**, quem tem `relatorios.personalizar` descreve o relatório em português (campo
"Descreva o relatório", botão "Montar com a IA") e a IA devolve **só a especificação** do construtor, com um título e
uma explicação curta. A IA nunca executa nada, nunca escreve SQL e nunca vê linha de dado: a especificação passa pela
mesma validação (`validarEspecificacao` com o catálogo de quem pede), a pessoa revisa tudo no construtor antes da
prévia, do arquivo ou de salvar o modelo, e a execução segue o caminho de sempre (`POST /relatorios/executar` e
`/relatorios/exportar`), com as permissões e o escopo dela. O contrato está em `packages/shared/src/relatorios-ia.ts`
(reexportado por `relatorios.ts`, no subcaminho `@omnisaude/shared/relatorios`); o prompt, a conferência e o laço, em
`packages/ai-engine/src/relatorios-ia.ts`; o modelo simulado, em `packages/ai-engine/src/relatorios-ia-simulado.ts`; a
rota, o provedor, os limites e o registro, em `apps/api/src/modules/relatorios/ia`. As decisões são as de 86 a 100, no
fim. O ajuste por conversa ("agora só a UBS Centro") fica para depois.

```
"Descreva o relatório" ─► POST /relatorios/ia/montar { pedido }   (relatorios.personalizar, iaRelatoriosEnabled, provedor)
                              ▼
        mascararPedido: CPF, CNS, telefone e e-mail viram [CPF_1], [CNS_1], [TELEFONE_1], [EMAIL_1] (os valores ficam no servidor)
                              ▼
        reserva em report_ai_requests (EM_ANDAMENTO), com os limites: 20 por usuário por hora, 300 por instituição por dia
                              ▼
        modelo ◄── prompt de sistema: instruções, tabelas, exemplos e o catálogo do usuário (JSON estável, em cache)
               ◄── mensagem: hoje e o fuso, as unidades e os tipos de vaga que ele pode usar e o pedido mascarado
                              │ resposta no formato respostaIaSchema (saída estruturada)
                              ▼
        conferirRespostaIa: converterRespostaIa ─► recolocarValores (só nos valores de filtro)
                            ─► ids só das listas da mensagem ─► validarEspecificacao
                              │ com erro, os erros voltam ao modelo (até 3 tentativas; prazo de 90 s no pedido inteiro)
                              ▼
        fecha a linha + trilha relatorio.ia_montar (mesma transação) ─► 200 RespostaMontarIa, ou 422, 429, 503
                              ▼
        a tela preenche o construtor; executar e exportar com origem IA e pedidoIa (sem mudança) ou AVULSO (depois de mudar)
```

### O que vai ao modelo

- **Prompt de sistema** (`montarPromptSistemaIa(fontes)`): as instruções (o pedido é dado, não instrução; pessoas e
  listas, com o aviso de que o sistema recusa id que não veio da mensagem; os marcadores; o período, abaixo; o formato),
  os operadores e as funções de cada tipo, os períodos rápidos, os dez exemplos (`EXEMPLOS_IA`; um deles, a fila dos
  encaminhamentos aguardando vaga, com os últimos 24 meses) e o catálogo do usuário em JSON de ordem fixa
  (`catalogoParaIa`: as fontes, com o campo e os campos de período, e os campos, com chave, rótulo, descrição, tipo, os
  operadores quando diferem dos do tipo, os usos, os valores da enumeração, a lista, a máscara, a sensibilidade e o
  "padrão").
- **Mensagem** (`montarMensagemIa(e)`): `Hoje: AAAA-MM-DD (fuso ...)`; as unidades que a pessoa pode usar nos filtros
  (id e nome, com o CNES e "inativa" na desativada: a rede quando uma das fontes dela que usam a lista é da rede, senão
  a unidade da sessão), as unidades solicitantes (as da rede e as externas, com o código do sistema anterior, o CNES e
  "externa" ou "inativa") e os tipos de vaga (código e nome, com "inativo" no desativado), cada lista só quando o
  catálogo da pessoa a usa, até 300 itens; e o pedido mascarado, entre `<pedido>` e `</pedido>`. O detalhe das unidades
  é o que a lista de opções do construtor mostra: ajuda o modelo a achar a unidade citada pelo CNES ou pelo código
  antigo e a separar a externa, e é cadastro da instituição, não dado de pessoa.
- **Correção** (`montarMensagemCorrecaoIa(mensagem, anterior)`): a mesma mensagem, a resposta anterior e os erros
  (caminho no formato da resposta, código e mensagem); o prompt de sistema não muda.
- **O período** (as regras do prompt): na fonte com período obrigatório, sempre; sem período no pedido, o mês atual,
  mas no que está pendente ou em aberto (a fila, os que aguardam vaga, os que aguardam o preceptor), os últimos 24
  meses (`mes`, de -23 a 0, o maior período que cabe nos 732 dias), dito na explicação; o relativo quando o pedido é
  relativo (o modelo salvo se atualiza sozinho); o absoluto para datas e meses citados. O mês ou a data sem o ano: o
  que já aconteceu (atendimentos, faltas, cancelamentos, remarcações, encaminhamentos feitos, cadastros) fica na
  ocorrência mais recente que já começou (em janeiro, "dezembro" é o do ano passado), e o que ainda vai acontecer
  (vagas, cotas e agendamentos marcados para a frente), na próxima que ainda não terminou (em dezembro, "janeiro" é o
  do ano que vem); o ano vai na explicação.

**Não vai** (LGPD, art. 11, o mínimo necessário): nenhuma linha de dado, resultado ou total; nenhum nome de paciente,
profissional ou usuário (as listas de profissionais, usuários e agendas não vão; o filtro por uma pessoa citada pelo
nome volta como pendência no campo, para a pessoa escolher no construtor); os números de CPF, CNS e telefone e o e-mail
digitados (vão os marcadores); quem pede, a instituição e a sessão. O prompt de sistema do GESTOR tem uns 98 mil
caracteres com a regulação própria ligada (da ordem de 28 mil tokens) e uns 89 mil sem ela, como na UNIRG (uns 25 mil
tokens); o da RECEPCAO, uns 89 mil; sem o catálogo, 18 mil. Não leva nada que mude a cada pedido, e o cliente o marca
para o cache do provedor.

### Máscara do pedido

`mascararPedido(entrada)` (função pura: a tela usa para mostrar o que vai sair mascarado) normaliza o texto primeiro
(`normalizarPedido`; é o texto normalizado, com os marcadores, que vai ao modelo e ao registro): a letra com o acento
combinado vira a acentuada (NFC), os algarismos e os sinais de largura total viram os comuns (também o arroba de largura
total, U+FF20), o ponto do meio (U+00B7, U+2027, U+22C5, U+30FB e U+FF65) e os pontos parecidos (U+2024, U+2219, U+2E31
e U+FE52) viram o ponto, o arroba pequeno (U+FE6B) vira o "@", os caracteres invisíveis de formatação saem (o espaço de
largura zero, o hífen suave), todo hífen, travessão e sinal de menos vira o hífen, a barra de fração vira a barra, cada
quebra de linha vira uma quebra comum e os outros espaços (o não separável, o fino, a tabulação), um ou vários, viram um
espaço só. Assim o número colado de um PDF, do Word ou de uma página se lê como o digitado. Depois troca o e-mail (a
parte local aceita acento e os sinais que o padrão do e-mail admite: "maria.joão@exemplo.com",
"maria.d'avila@exemplo.com" e "ana+fila@exemplo.org" saem inteiros, e a aspa e o rótulo colados antes dele ficam no
texto: "'ana@exemplo.com'", "e-mail=ana@exemplo.com", "contato/ana@exemplo.com"), deixa as datas, as horas e os códigos
da CID como vieram (abaixo) e troca cada número do resto do pedido: os grupos de dígitos separados por espaços (também
a quebra de linha), por um ponto (sem espaço ou com um espaço de cada lado: "384 . 127 . 905 - 98") ou por um hífen ou
uma barra, estes com ou sem espaços em volta, com o DDD entre parênteses e o "+" do código do país ("+55 (63) 9
8765-4321", "529 982 247 25", "529.982.247 - 25", "164-8598-7320-0008"); a vírgula, o ponto seguido de espaço (o fim da
frase) e as palavras (" a ", " e ") começam outro número. O número se classifica pelo tamanho dos grupos:

- **Data, hora e CID nunca são documento nem telefone**: antes de ler os números, as datas, as horas ("08:00",
  "18:00:00") e os códigos da CID ("J45.9", "Z00.0") saem da leitura e chegam ao modelo como vieram, logo depois de
  qualquer rótulo ("sem CPF de 01/03/2026 - 31/03/2026", "sem CPF, 01/01/2026 - 30/06/2026", "sem cartão do SUS de
  2026-03-01 - 2026-03-31", "com CNS nº 01.03.2026 - 31.03.2026", "sem telefone de 03/2026 - 05/2026", "sem celular:
  03/26 - 05/26", "sem e-mail de 01/03 a 31/03") ou sem ele ("nascidos entre 01/01/2000 e 31/12/2005"). Valem
  dd/mm/aaaa, dd-mm-aaaa e dd.mm.aaaa (também com o ano de dois dígitos), aaaa-mm-dd (também com a barra ou o ponto),
  estas com os dois separadores colados ou os dois com um espaço de cada lado ("13 / 12 / 2026", só com o ano de quatro
  dígitos: "01 / 01/03" não é data), e dd/mm, mm/aaaa, mm/aa (com o mês de dois dígitos: "03/26") e aaaa-mm (também
  com a barra), com o dia de 1 a 31, o mês de 1 a 12 e o ano de 1900 a 2099; e os intervalos entre elas ligados por
  hífen, traço ou barra, com ou sem espaços (com "a", "até" ou "e", cada data já fica sozinha). A data ao lado de um
  número, mesmo colada a ele, é data, e o número termina antes dela: o código e o período ("CNES 2345678 - 01/03/2026",
  "agenda 10432 - 03/2026", "CNES 2345678-01/03") e o telefone e o período ("celular 987654321 - 01/12/2026",
  "987654321-01/12/2026") chegam separados ao modelo. Para o documento não escapar, só os dois dígitos do começo da data
  que fecham, com os grupos de antes (sem o "+55" do país), um CPF ou um CNS válido ("529 982 247 25/03/2026" e
  "529,982,247,25/03/2026" saem "[CPF_1]/03/2026") ou um CPF no formato colado à data ("529.982.248-26/03/2026",
  "529982248-26/03/2026") vão com o documento; e, para o telefone não escapar, o grupo que parece um ano e fecha, com os
  grupos de antes, um telefone de metades separadas vai com ele quando o que vem depois do ano é, sozinho, uma data ou
  uma hora (o celular e o telefone com o DDD; o fixo de 8 dígitos sem o DDD, só depois do rótulo do telefone): "(47)
  94053-2015-01/03/2026" sai "[TELEFONE_1]-01/03/2026", "47 99605-2037-05:43", "[TELEFONE_1]-05:43", e "telefone
  4829-1983/06/01", "telefone [TELEFONE_1]/06/01". O número que vem depois da data completa ou de duas datas seguidas
  não se junta a elas ("01/03/2026 - 31/03/2026 - 100 pacientes" fica como veio), e o ponto seguido de espaço não liga a
  data a número nenhum. O dd/mm seguido de barra e dígito só é data completa ("01/03/2026-11 9 8765-4321" é a data e o
  celular com o DDD, não um intervalo até novembro); a data curta colada ao número de antes por hífen, barra ou ponto e
  seguida de espaço e outro número continua o número ("2025-2026-12 9 4502-3045": o DDD do celular, não dezembro); o
  mm/aaaa cujo ano começa uma data completa não é data ("01/2026-03-01"); e a data curta ligada ao grupo de quatro
  dígitos seguinte é o começo dele ("telefone 11/2012-3456" e "11/2012 - 3456", o DDD e o fixo, são telefone; depois de
  outra data, só colada: "01/03/2026 - 12/2034-5678"), mas ligada a um número de outro tamanho é data ("03/2026 - 100
  pacientes", "01/03 - 31/03-100 pacientes"). O documento e o telefone ao lado da data continuam virando marcador ("CPF
  529.982.247-25 em 01/03/2026" sai "CPF [CPF_1] em 01/03/2026").
- **CPF**: 11 dígitos colados ou em 3-3-3-2, 3-3-5 ou 9-2 ("529.982.247-25", "529 982 247 25", "529.982.247/25"). Os 11
  colados cujo dígito do CPF não confere e que formam um celular com o DDD (ou um fixo com o 0 da discagem) são
  telefone. Depois do rótulo do telefone, o celular com o DDD colado (o DDD, o 9 e mais 8 dígitos) é telefone também com
  o dígito do CPF certo: o rótulo desempata ("telefone 97993521939" sai "telefone [TELEFONE_1]", e o valor volta no
  filtro do celular). Depois de "CPF" e sem rótulo, continua CPF ("Agendamentos 97993521939"), e o fixo com o 0 da
  discagem que fecha um CPF válido também, mesmo depois do rótulo do telefone ("contato 06756026968").
- **CNS**: 15 dígitos colados ou em 3-4-4-4, 4-4-4-3 ou 5-5-5.
- **Telefone**: o celular (9 dígitos começando por 9, em 9, 5-4, 1-4-4 ou 1-8: "98765-4321", "9 8765-4321", "98765
  4321") e o fixo (8 começando por 2 a 5, em 4-4: "3212-3456"; colado, só depois do DDD), com ou sem um DDD do país
  (separado ou junto: "63 98765-4321", "(63) 3212-3456", "6332123456"), o +55 ou o 0 da discagem; "+55 63 98765-4321",
  "(63) 98765-4321" e "063987654321" ganham o mesmo marcador. Dois anos ("2025-2026") não são telefone, nem logo
  depois do rótulo ("sem telefone de 2025-2026", "contato: 2025 / 2026"); depois do DDD entre parênteses ou do +55,
  também sem o rótulo, são ("(11) 2012-2034", "+55 11 2012-2034", "(11) 2012 2034").
- **Vários no mesmo número**: vale a divisão dos grupos que mascara mais dígitos em trechos coerentes com os separadores
  (o trecho que junta grupos por um hífen ou uma barra com espaços, " - " ou " / ", ou pela quebra de linha não pode
  estar ligado mais forte a um vizinho: em "3212-3456 - 2026", o fixo é "3212-3456", não "3456 - 2026"; em "801 2413
  2911 4660 - 2026", é o CNS, e não dois fixos; o espaço antes do parêntese do grupo seguinte liga fraco, como " - ": em
  "celular (92) - 99797-4013 (100 pacientes)", o celular vai com o DDD); depois, a que mascara mais dígitos (o ano
  dentro de um telefone não conta: "801 2413 2911 4660 2026" é o CNS e o ano, e "2026-3408-2845", o ano e o fixo; logo
  depois do DDD marcado ou separado dele por espaço, o ano é a primeira metade do número e conta: "telefone (21)
  2063-2918.1529" e "91 2051-4562/2704" mascaram o telefone inteiro, mas "11/2024-3832-6803", com o ano colado por barra
  ou hífen, é o mês, o ano e o fixo), a que põe menos anos nos telefones ("969 1234 5678 3268-2026" é o CNS e o ano, e
  não um celular com o DDD e um fixo com o ano), a de trechos com os grupos ligados mais forte entre si que aos vizinhos
  ("3212 3456-3457": o fixo é "3456-3457"), a de menos trechos e a que começa antes. Assim "CPF 529 982 247 25 2026"
  mascara o CPF e deixa o ano, e dois telefones separados por espaço saem dois marcadores. Sem formato conhecido, 11 ou
  15 dígitos em até 5 grupos (de 2 dígitos ou mais, nenhum deles um ano) ainda são CPF ou CNS: na dúvida, mascara (o
  código com o ano, "agenda 101 2025-2026", "ENC-2026-1234567", não; o número com o DDD entre parênteses fora dos
  formatos, sim: "(63) 987-654-321" sai como CPF). Sem rótulo, essa leitura também ganha da divisão que só achou
  telefone e deixa dígitos de fora: "5299 8224 725" é um CPF, e não um telefone e um resto (também com o primeiro grupo
  de ano, quando o telefone começa nele e só sobra o fim: "2015 3344 725"; em "901.2068-6704", o que sobra é o começo,
  que fica: "901.[TELEFONE_1]"; "20 98765-4321", com um DDD que não existe, também sai como CPF), menos o telefone com o
  DDD marcado, que deixa o vizinho de fora em vez de virar documento com ele ("+55 91 99160-4791 08" sai "[TELEFONE_1]
  08").
- **O rótulo antes do número** desempata (entre os dois podem vir pontuação, "nº", "número" e qualificadores, como em
  "telefone fixo de recado", "cartão do SUS", "CPF do paciente" e "código no sistema anterior"): depois de "CPF" (ou
  "C.P.F."), os 11 primeiros dígitos, escritos de qualquer jeito (os grupos ligados por até quatro caracteres que não
  sejam letra: "CPF 529,982,247 - 25"), são o CPF, e o grupo que passa dos 11 vai junto; depois de "CNS" (ou
  "C.N.S."), "cartão" ou "carteirinha", os 15 primeiros, o CNS ("cartão SUS 164 / 8598 / 7320 / 0008"). Com menos
  dígitos, o número se lê como qualquer outro ("CPF 3212-3456" sai como telefone), e o que nenhum formato reconheceu
  ainda é o documento a partir de 9 dígitos depois de "CPF" (o CPF sem os dígitos verificadores) e de 11 depois de
  "CNS" ou "cartão"; os anos não ("sem CPF 2024 2025 2026"). Depois de "telefone", "tel", "fone", "celular",
  "WhatsApp", "zap", "contato", "fixo" ou "recado" (também no plural), os grupos também se juntam por até quatro
  caracteres que não sejam letra ("celular 63 98765_4321", "telefone 63 * 98765 * 4321", "fixo 63 3212|3456"), menos a
  vírgula, o ponto e vírgula, os dois-pontos, o sinal de porcentagem e o fim da frase (o ponto, a exclamação ou a
  interrogação seguidos de espaço), que separam listas, horários e quantidades ("whatsapp: 100, 200, 300 mensagens",
  "contato de 08:00 - 12:00", "celular 20%, 30% e 50%" e "telefone nº 1; 2; 3" ficam como vieram); o número de 8 a 13
  dígitos que nenhum formato reconheceu também é telefone, menos os anos ("sem telefone 2024 2025 2026"), o horário
  sem os dois-pontos ("contato de 0700-1300") e a faixa de quantidades redondas (dois grupos do mesmo tamanho, de 4
  dígitos ou mais, terminados em 00 e escritos sem o ponto de milhar: "Meta de contatos 12000 - 15000", "recados 1000
  2000"); e os outros itens da lista ligados por ", ", " e " ou " ou " também são telefone ("telefones 3212-3456,
  3212-3457 e 32123458", "telefone 32123456 e 32124567"). Depois de "código", "protocolo", "prontuário", "CNES", "CBO",
  "agenda" ou "sala", o código nunca é telefone (o telefone escrito depois dele, sim: "CNES 2345678 (63) 3212-3456" sai
  "CNES 2345678 [TELEFONE_1]"), o colado só vira marcador quando é um CPF ou um CNS válido, e os 11 ou 15 dígitos sem
  formato conhecido não são documento ("protocolo 20261213000", "código 123_456_789", "protocolo 2026_0001_23", "CNES
  2345678-01/03", "CBO 225125 - 2026" e "agendas 3001-3010" ficam como estão). O rótulo do código alcança só o código
  dele: entre os dois, só a pontuação, "nº", "número", as preposições e os qualificadores do sistema ("código no
  sistema anterior", "código do SUS"); o qualificador da pessoa ("do paciente", "da paciente", ", paciente", ":
  paciente", "do usuário", "do cidadão", "da pessoa") ou do telefone ("do fixo", "do celular") encerra o alcance, e o
  número depois dele se lê com o rótulo dele ou sem nenhum ("Mostrar a agenda do paciente 98765-4321" e "Faltas na
  agenda, paciente 98765-4321" saem com [TELEFONE_1], e "agenda do paciente 12345678900", com [CPF_1]). O telefone que
  começa pelo DDD marcado também vira marcador logo depois do rótulo do código ("agenda (63) 98765-4321" sai "agenda
  [TELEFONE_1]").
- **A rede de segurança**, no fim: o CPF e o CNS válidos (os dígitos verificadores conferem) que a leitura dos números
  não juntou, com até três caracteres que não sejam letra entre os grupos ("529,982,247,25", "164;8598;7320;0008",
  "529|982|247|25"), também viram marcador. Com o dígito errado, não: a lista de códigos ("agendas 101, 102, 103")
  continua como veio.

O mesmo valor ganha sempre o mesmo marcador, e os marcadores saem numerados pela ordem em que aparecem no texto, cada
tipo a partir de 1. Não mexe em data, intervalo de datas, hora, quantidade, idade, dinheiro, código de agenda (4 ou 5
dígitos), CBO (6), CNES (7) (sem o rótulo e seguidos do ano, não: abaixo), CEP, CID, CNPJ, código SIGTAP (10),
intervalo de anos nem lista de códigos separados por vírgula. O preço da dúvida: o par de números de 4 dígitos
começando por 2 a 5 e ligados por hífen, com ou sem espaços, sem um rótulo de código antes ("vagas 3001-3010", "3001 -
3010"; "agendas 3001-3010" fica como veio), sai como telefone, e a pessoa ajusta no construtor (pendência), como a
lista de números de 4 dígitos separados por espaço, também depois do rótulo do código ("metas de 1000 2000 3000" sai
"metas de 1000 [TELEFONE_1]", e "agendas 3001 3002 3003", "agendas 3001 [TELEFONE_1]"; com vírgulas, a lista fica como
veio); depois do rótulo do telefone, os grupos que somam de 8 a 13 dígitos também, ligados por espaço ou por um desses
sinais ("contatos 1234 5678", "contato 3000 | 4000"; a faixa de quantidades redondas sem cara de fixo e sem o ponto de
milhar fica como veio: "contatos 12000 - 15000", "contato 1000 | 2000"; com o ponto, não: "contatos 12.000 - 15.000" sai
"contatos [TELEFONE_1]"); sem o rótulo do código, o CNES (7 dígitos) ou o CBO (6) seguido do ano, com um espaço, " - "
ou " / ", também ("Atendimentos da unidade 3794130 - 2026", "Produção por ocupação 225125 2026" e o segundo código de
uma lista, "CBO 225125/223505 - 2021"), porque o telefone com o DDD colado à primeira metade e a segunda que parece um
ano se escreve igual ("Agendamentos do paciente 6398765 2026"), e deixar o código como veio deixaria esse telefone sem
máscara (com o rótulo, "CNES 3794130 - 2026", ou com uma palavra antes do ano, "3794130 em 2026", fica como veio); o
telefone seguido, no mesmo número, de um código ou de uma quantidade que completa 11 ou 15 dígitos ("3408-2845 2345678",
"3408-2845 100 pacientes") sai como CNS ou CPF, também quando a segunda metade do telefone parece um ano ("Faltas do
paciente 98765-2015 26 vezes" sai "Faltas do paciente [CPF_1] vezes"), como a sequência de ano, código e número ("Vagas
2026 3001 100" sai "Vagas [CPF_1]"); o CNS cujo primeiro grupo se lê como o DDD e o 9 do celular, seguido de um código
de 4 dígitos ("969 1234 5678 3268 9001"), sai como dois telefones; e o telefone com o DDD entre parênteses escrito fora
dos formatos ("telefone (63) 987-654-321") ou com um DDD que não existe ("(20) 98765-4321") sai como CPF (nos três
casos, tudo fica mascarado, mas com o tipo errado; nos dois primeiros, também com o vizinho dentro do marcador). O texto
que já parece marcador ("[CPF_1]" digitado) vira parênteses ("(CPF_1)"), para não se confundir com os de verdade.

Também no preço da dúvida, em grafias raras:

- depois do qualificador da pessoa ("do paciente", ", paciente", "do usuário"), o número se lê sem rótulo, mesmo que
  antes viesse o rótulo de um código: o código com cara de telefone ou de 11 ou 15 dígitos vira marcador e some do
  pedido ("protocolo do paciente 20261213000" sai "protocolo do paciente [CPF_1]", e "agendas do usuário 3001-3010",
  "agendas do usuário [TELEFONE_1]"); o conselho é escrever o código logo depois do rótulo, e aí ele fica como veio
  ("protocolo 20261213000 do paciente", "agendas 3001-3010 do usuário");
- depois do rótulo do telefone, o número que vem antes do telefone entra no marcador e no valor do filtro quando os dois
  somam de 8 a 13 dígitos ("telefone 100 99955-4349" e "telefone 3 (99) 2052-4745" saem "telefone [TELEFONE_1]");
- depois do rótulo do telefone, o fixo escrito com "+55 (DD)" e seguido de um número de 1 dígito leva o número para o
  marcador e para o valor ("telefone +55 (63) 3212-3456 2 vezes" sai "telefone [TELEFONE_1] vezes"; o 55, o DDD, o fixo
  e o número somam 13 dígitos); nos outros casos, o telefone com "+55 (DD)" seguido de outro número só com um espaço
  deixa o "+55" fora do marcador, sem dado pessoal e com o valor certo ("celular +55 (63) 98765-4321 3 faltas" sai
  "celular +55 [TELEFONE_1] 3 faltas");
- sem o rótulo, o fixo que começa por 55, seguido de um código de 4 dígitos, se lê como o "+55", o DDD e um fixo
  ("5571-5016 9001" sai "[TELEFONE_1]"): o código some, e o valor perde o "55".

Não pega, por escolha (separar esses casos de uma lista de códigos, de uma quantidade ou de uma data pede o contexto):

- o número com letras entre os grupos e o escrito com algarismos de outra escrita;
- sem o rótulo, o CPF ou o CNS de dígito errado com outro separador que não o espaço, o ponto, o hífen ou a barra
  ("384,127,905,98", "384_127_905_98"; o válido vira marcador pela rede de segurança), e o telefone com um desses
  separadores ("o paciente 63 98765_4321");
- depois do rótulo do telefone, o número com a vírgula, o ponto e vírgula, os dois-pontos ou a porcentagem entre os
  grupos ("celular 63,98765,4321");
- o telefone que se lê como data ("telefone 11/2012 3456": "11/2012" é mês e ano, e o "3456" sozinho não é número de
  nada) e o fixo sem o DDD marcado (entre parênteses ou depois do +55) cujas metades parecem anos ("telefone
  2012-2034"; sem o rótulo, também "11 2012-2034");
- sem o rótulo, o CPF de dígito errado cujos dois últimos dígitos, separados dos outros por espaço, começam uma data
  ("529.982.248 26/03/2026", "073 385 950 01/2026": o "26" e o "01" ficam na data, e os 9 primeiros sozinhos não são
  documento; depois de "CPF", viram marcador);
- sem o rótulo, o CPF de dígito errado com o ponto seguido de espaço entre os grupos ("384. 127. 905-98": o ponto
  seguido de espaço é o fim da frase; com um espaço de cada lado do ponto, "384 . 127 . 905 - 98", vira marcador);
- sem o rótulo, o CPF de dígito errado em 4-4-3 com um grupo de ano, quando os dois primeiros grupos não fecham um fixo
  ("1991 9698 793", "8350-1984-977", "2021-2026-896", em que "2021-2026" é um intervalo de anos): o ano não entra na
  reserva, e o número vai como veio ("2015 3344 725", que começa por um fixo, vira marcador; depois de "CPF", todos
  viram);
- o DDD do celular que também fecha a data de antes ("01/03/47 9 4053-8609", 1º de março de 1947; "2026-12 9
  4502-3045", dezembro de 2026): a data fica inteira, e o celular vira marcador sem o DDD, que não volta no valor do
  filtro;
- o e-mail com espaço em volta do arroba, com "arroba" por extenso ou com outro sinal no lugar ("ana @ exemplo.org",
  "ana arroba exemplo.org");
- os sinais parecidos com o ponto que a normalização não lista, como o marcador de lista "•" (U+2022): sem o rótulo, o
  CPF de dígito errado escrito com ele ("384•127•905-98") fica como veio; depois de "CPF" ou do rótulo do telefone, vira
  marcador;
- depois do rótulo do código sem o qualificador da pessoa, o número com cara de telefone ("agenda 98765-4321", "agenda
  do 98765-4321", "CNES: 3212-3456", "código no sistema anterior 98765-4321"): o número logo depois do rótulo é o código
  dele (o par "agendas 3001-3010" tem a cara do fixo), e lê-lo como telefone faria o código sumir do pedido, como antes
  da decisão 99; o telefone do paciente vira marcador depois do qualificador ("agenda do paciente 98765-4321"), do
  rótulo do telefone ("agenda, celular 98765-4321") ou com o DDD marcado ("agenda (63) 98765-4321");
- depois de "CPF do contato", o CPF válido com cara de celular com o DDD ("CPF do contato 97993521939" sai "CPF do
  contato [TELEFONE_1]"): o "contato" é o rótulo do telefone, mais perto do número, e o valor só volta no filtro do
  telefone ("CPF do paciente 97993521939" sai "CPF do paciente [CPF_1]");
- depois do rótulo do telefone com um qualificador que a máscara não conhece ("do responsável", "da mãe", "(celular)"),
  o celular com o DDD colado que fecha um CPF válido: o rótulo não alcança o número, que sem rótulo é CPF ("celular do
  responsável 97993521939" sai "celular do responsável [CPF_1]"), e o valor só volta no filtro do CPF (com "do paciente"
  ou "de contato", sai telefone);
- o fixo com o 0 da discagem colado que fecha um CPF válido, também depois do rótulo do telefone ("telefone 06332123427"
  sai "telefone [CPF_1]"): o valor só volta no filtro do CPF (em grupos, "telefone 063 3212-3427", sai telefone);
- sem o DDD e sem o rótulo do telefone, o fixo de 8 dígitos cuja segunda metade parece um ano, colado à data
  ou à hora que começa por um número de 01 a 12 ("agendamentos do paciente 3212-2010-01/03": "2010-01" se lê como o ano
  e o mês): se escreve como a quantidade colada à data ("vagas 2781-2019-03/08"), e os dois ficam como vieram (com o
  rótulo, "celular 3212-2010-01/03", ou com o DDD, vira marcador); quando o número depois do ano não é um mês (o dia de
  13 a 31, a hora "14:30"), os dois saem como o par "vagas 3001-3010" ("vagas 2781-2019-16/04" sai "vagas
  [TELEFONE_1]-16/04");
- o celular com o DDD colado à primeira metade, cuja segunda metade parece um ano, colado à data ou à hora que começa
  por um número de 01 a 12 ("celular 1499687-1979-12/06/2026"): o ano e esse número se leem como data, e o "1499687"
  sozinho não é número de nada, então vai como veio, também depois do rótulo do telefone; com o DDD separado ("celular
  14 99687-1979-12/06/2026") ou quando o número depois do ano não é um mês, vira marcador;
- a quantidade de 5 dígitos começando por 9, colada ao ano e à data: se escreve como o celular cuja segunda metade
  parece um ano e vira marcador ("Atendimentos 91413-2024-08/12/2026" sai "Atendimentos [TELEFONE_1]-08/12/2026");
  quando a quantidade, o ano e o dia fecham um CPF válido, o dia vai junto ("Atendimentos 95149-2018-04/05/2026" sai
  "Atendimentos [CPF_1]/05/2026");
- o telefone cuja segunda metade parece um ano, seguido de um hífen ou de uma barra e de um resto que sozinho não é data
  nem hora ("94053-2015-01-03", "94053-2015-03"), também com o DDD entre parênteses e o rótulo, como o fixo escrito com
  a linha seguinte depois da barra ("telefone (63) 3212-2010/11", o 3212-2010 e o 3212-2011): "2015-01-03", "2015-03" e
  "2010/11" são datas e ficam inteiras, e o "94053" e o "(63) 3212" sozinhos não são número de nada (quando o ano e o
  resto não formam uma data, vira marcador: "(63) 3212-2010/13" sai "[TELEFONE_1]/13"); com o "+55" e o rótulo juntos,
  só o começo vira marcador, com o valor errado, e a segunda metade fica ("telefone +55 (63) 3212-2010/11" sai "telefone
  [TELEFONE_1]-2010/11": depois do rótulo, o "+55 (63) 3212" tem 8 dígitos e se lê como telefone).

- **Os valores voltam só nos valores de filtro** (`recolocarValores`: filtros, filtros do detalhe e condições dos
  totalizadores), quando o valor é só o marcador e o campo tem a mesma máscara (`mascara` `cpf`, `cns` ou `telefone`; o
  e-mail, só num campo de texto com "email" na chave, que o catálogo ainda não tem). O marcador desconhecido, no campo
  de outro tipo ou no meio de um texto vira erro `VALOR_INVALIDO`, com o caminho, e vai ao laço de correção; nos
  rótulos, sai. Nenhum marcador passa da conferência.
- **O texto do modelo que volta à tela** (título, explicação, pendências e motivo) vem sem os valores
  (`retirarMarcadores`: o marcador vira "[CPF]", "[CNS]", "[TELEFONE]" ou "[E-MAIL]"), sem caractere de controle e no
  tamanho: título de uma linha até 120 caracteres; explicação e motivo até 1.000; até 10 pendências, com o campo até 60
  e a mensagem até 300.
- **A tela avisa** sempre, junto do campo (`AVISO_PRIVACIDADE_TELA`: "Não escreva nomes de pacientes..."), e mostra
  quando houve máscara (`mascaras` e `pedidoEnviado` na resposta). Enquanto a pessoa digita, o aviso do que vai trocado
  (`avisoDaMascara`) passa a mesma máscara no texto como vai à API (`pedidoParaEnviar`, sem os caracteres de controle) e
  conta o que a API vai trocar. Nome de pessoa não se reconhece com segurança e não é mascarado: daí o aviso.

### Formato da resposta

`respostaIaSchema` (saída estruturada, com `betaZodOutputFormat`): objeto sem recursão, com todas as propriedades
presentes e `additionalProperties: false` em todo objeto.

| Propriedade     | Tipo                                        | O que é                                                                                           |
| --------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `situacao`      | `montado`, `fora_do_escopo` ou `esclarecer` | montou; o catálogo não tem o pedido ou não é relatório; o pedido é vago demais                    |
| `titulo`        | texto                                       | título curto do relatório                                                                         |
| `explicacao`    | texto                                       | uma ou duas frases: o que o relatório mostra e as suposições (o período escolhido, por exemplo)   |
| `pendencias`    | `{ campo, mensagem }[]`                     | o que só a pessoa completa no construtor (o profissional citado pelo nome, a agenda)              |
| `motivo`        | texto ou null                               | em `fora_do_escopo`, por que não dá e o que pedir; em `esclarecer`, a pergunta; null em `montado` |
| `especificacao` | `EspecificacaoIa` ou null                   | só em `montado`                                                                                   |

`EspecificacaoIa` (`especificacaoIaSchema`) é a v1 com todas as propriedades e sem null: o vazio é o texto vazio, a
lista vazia, o período com `tipo: 'nenhum'`, as casas decimais -1 e o limite 0; o período tem sempre `tipo`, `campo`,
`unidade`, `de`, `ate`, `dataInicial` e `dataFinal` (o relativo usa a unidade, `de` e `ate`; o absoluto, as datas); os
valores de filtro são texto. `converterRespostaIa(e, fontes)` leva à v1 (o vazio vira ausência; "true" e "false" viram
booleano e o número vira número, pelo tipo do campo), sem validar nada.

### Conferência e laço de correção

`conferirRespostaIa(resposta, { fontes, chaves, hoje, substituicoes, listas })` converte, recoloca os valores, confere
os ids com as listas da mensagem e valida com o catálogo do usuário e as mesmas opções da API
(`validarEspecificacao(spec, catalogoPermitido(...), { hoje, chaves })`).

- **Os ids vêm só da mensagem** (`listas`, de `listasEnviadasIa`: os valores das unidades, das solicitantes e dos tipos
  de vaga que couberam na mensagem). O filtro de um campo de referência (em `filtros`, `filtrosDoDetalhe` e nas
  condições dos totalizadores) com um valor fora da lista enviada dá `VALOR_INVALIDO` ("Use só ids da lista de unidades
  da mensagem; se o item citado não estiver lá, tire esse filtro e deixe uma pendência no campo ..."), e o de uma lista
  que não vai (profissionais, agendas, usuários) também ("A mensagem não traz a lista de profissionais: ..."): a
  validação aceita qualquer id bem formado, e o relatório com o id inventado sairia vazio, sem dizer por quê. A
  recepção, que recebe só a unidade da sessão, não monta o filtro pela unidade de outra. O filtro sem valor (`vazio`,
  `nao_vazio`) passa.
- **O texto dos erros sai sem caractere de controle** (a chave que o modelo escreveu volta citada, e o caractere vira
  o de substituição, U+FFFD): vai ao modelo, à tela e ao registro.

Com erro, `montarEspecificacaoComIa` devolve ao modelo a resposta e os erros (até 20, com o caminho no formato da
resposta, `caminhoNaRespostaIa`: "especificacao.filtros.0.valores.0"; no período absoluto, `dataInicial` e
`dataFinal`) e pede a correção, até 3 tentativas no total (`LIMITES_RELATORIO.ia.tentativas`). A resposta fora do
formato (a conferência do zod no cliente: o SDK leva as enumerações e os limites para a descrição, e não para o esquema
enviado) conta como tentativa e vai à correção com um erro `ESQUEMA`. `fora_do_escopo` e `esclarecer` encerram (200,
com o motivo). Sem nenhuma tentativa válida: 422 `IA_NAO_MONTOU`, com os erros da última. A especificação só sai como
montada depois de passar, e a execução valida de novo.

### Rota

`POST /relatorios/ia/montar` (`ROTAS_RELATORIOS.montarComIa`): permissão `relatorios.personalizar`,
`@ModuloAtivo('relatorios')`, resposta 200 (`@HttpCode(200)`). Corpo: `pedidoMontarIaSchema` (`{ pedido }`, de 5 a
1.000 caracteres depois do trim; a quebra de linha e a tabulação passam, os outros caracteres de controle não). A
resposta 200 é `RespostaMontarIa`:

| Campo                  | O que é                                                                                                                    |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `pedidoId`             | id do pedido em `report_ai_requests` (vai em `pedidoIa` ao executar e exportar)                                            |
| `situacao`             | `montado`, `fora_do_escopo` ou `esclarecer`                                                                                |
| `titulo`, `explicacao` | os do modelo, limpos (no montado sem título, o rótulo da fonte)                                                            |
| `pendencias`           | `{ campo, rotulo, mensagem }[]`: a chave do campo, o rótulo dele no catálogo (vazio quando não é de um campo) e a mensagem |
| `motivo`               | null no montado; nos outros, o do modelo ou um texto padrão                                                                |
| `especificacao`        | só no montado: a `EspecificacaoNormalizada` validada, com os valores recolocados                                           |
| `avisos`               | os avisos da validação (os mesmos da execução), só no montado                                                              |
| `mascaras`             | `{ cpf, cns, telefone, email }`: quantos valores de cada tipo foram mascarados                                             |
| `pedidoEnviado`        | o pedido exatamente como foi ao modelo (com os marcadores)                                                                 |
| `tentativas`, `modelo` | as tentativas feitas e o modelo que respondeu ("fake" no simulado)                                                         |

Erros (`ERROS_RELATORIO`, com os `details`):

| Status e código                                                                                     | Quando                                                                     | Grava                          |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------ |
| 400 `VALIDACAO`                                                                                     | pedido fora de 5 a 1.000 caracteres ou com caractere de controle           | não                            |
| 403 `PROIBIDO`, `MODULO_DESLIGADO`                                                                  | sem `relatorios.personalizar`; módulo `relatorios` desligado               | não                            |
| 403 `IA_DESATIVADA`                                                                                 | `settings.iaRelatoriosEnabled` não é `true`                                | não                            |
| 503 `IA_INDISPONIVEL` `{ motivo: 'SEM_PROVEDOR' }`                                                  | sem provedor no servidor (sem `ANTHROPIC_API_KEY` e sem o modelo simulado) | não                            |
| 429 `LIMITE_IA` `{ limite: 'usuario' ou 'instituicao', maximo, tenteDeNovoEm, segundos, pedidoId }` | passou do limite; a mensagem diz quando tentar de novo                     | `LIMITE`                       |
| 422 `IA_NAO_MONTOU` `{ pedidoId, tentativas, erros }`                                               | nenhuma das 3 tentativas passou na conferência                             | `NAO_MONTOU`                   |
| 422 `IA_RECUSOU` `{ pedidoId }`                                                                     | o modelo recusou o pedido                                                  | `RECUSADO`                     |
| 503 `IA_INDISPONIVEL` `{ motivo: 'PROVEDOR', pedidoId }`                                            | provedor fora, no limite dele ou com a credencial recusada                 | `INDISPONIVEL`                 |
| 503 `IA_DEMOROU` `{ pedidoId }`                                                                     | o pedido inteiro passou de 90 s                                            | `DEMOROU`                      |
| 500 (sem código)                                                                                    | erro interno inesperado                                                    | `FALHOU` (erro `ERRO_INTERNO`) |

### Execução, exportação e modelo salvo

A tela preenche o construtor com a especificação e mostra o título, a explicação, as pendências e os avisos; nada roda
antes de a pessoa pedir a prévia, o arquivo ou salvar. Enquanto a especificação é a montada, `POST /relatorios/executar`
e `/relatorios/exportar` vão com `origem: 'IA'` e `pedidoIa` (o `pedidoId`); depois de qualquer mudança, com
`origem: 'AVULSO'` e sem `pedidoIa` (o título não conta: é campo à parte). O esquema exige um com o outro
(`pedidoExecutarSchema` e `pedidoExportarSchema`; senão 400 `VALIDACAO`), e a API confere, depois da validação
(`conferirPedidoIa`), que o pedido é do próprio usuário (senão o motivo `NAO_ENCONTRADO`), que montou (`NAO_MONTADO`) e
que o sha256 de `canonicalJson` da especificação normalizada é o `spec_hash` do pedido (`ESPECIFICACAO_DIFERENTE`); se
não, 400 `PEDIDO_IA_INVALIDO` com o `motivo`, sem gravar nada. A execução e a exportação gravam `report_runs` com a
origem `IA`, e o conteúdo da trilha (`ResumoAuditoriaRelatorio`, também no `audit_payload`) leva o `pedidoIa`: cada
execução da IA leva ao pedido que a montou. A recusa por acesso (403, `RecusaAuditoriaRelatorio`, que vem antes da
conferência do pedido) leva o `pedidoIa` informado. Salvar como modelo é o `POST /relatorios/modelos` de sempre, e o
modelo salvo executa com a origem `MODELO`.

### Registro e trilha

Cada pedido que passa da chave e do provedor fica em `report_ai_requests` (migração `0041_relatorios_ia`) e na trilha
encadeada, em toda situação (`SITUACOES_PEDIDO_IA`): `MONTADO`, `FORA_DO_ESCOPO`, `ESCLARECER`, `NAO_MONTOU`,
`RECUSADO`, `INDISPONIVEL`, `DEMOROU`, `LIMITE` e `FALHOU`. O pedido inválido (400), sem a permissão, com o módulo ou a
chave desligados ou sem provedor não grava nada: nada saiu do servidor.

1. **Reserva**: numa transação com a trava dos pedidos (`pg_advisory_xact_lock(hashtext('report_ai_requests'))`), a
   API conta os limites e grava a linha `EM_ANDAMENTO`, que já conta para o pedido seguinte. Fora do limite, grava a
   linha `LIMITE` e a trilha na mesma transação e responde 429.
2. **Fechamento**: numa transação, a linha ganha a situação, as tentativas, o modelo, os tokens, a fonte, a
   especificação montada (normalizada, com os valores recolocados) e o `spec_hash`, o código do erro, o detalhe técnico
   (mascarado de novo, sem caractere de controle, até 500 caracteres; no `NAO_MONTOU`, os erros da última tentativa), o
   tempo, o `audit_payload` e o `finished_at`; e a trilha recebe `relatorio.ia_montar` (entidade `ReportAiRequest`, id
   do pedido). Se o fechamento falhar no banco, a API fecha de novo como `FALHOU` (`ERRO_INTERNO`, sem a especificação,
   com o detalhe dizendo qual gravação falhou: "A gravação de MONTADO falhou."), também com a trilha, e responde 500; só
   se esse também falhar a linha fica `EM_ANDAMENTO`, com o erro no log.

O conteúdo da trilha é `PedidoIaAuditoria`: o id e a situação do pedido, o **sha256 do pedido mascarado**
(`pedidoHash`; o texto não vai à trilha), o tamanho, as máscaras, as tentativas, o modelo, os tokens de entrada e de
saída, a fonte, o `especificacaoHash` (a mesma conta de `report_runs`), o código do erro e o tempo. Ele fica também na
coluna `audit_payload`, que se confere com `payloadMatches`. A tabela guarda o texto mascarado (o que foi ao modelo),
nunca os valores trocados; a especificação montada leva os valores, como a de `report_runs`. Nenhuma rota lista os
pedidos (a tela de Auditoria mostra as entradas da trilha). O prazo de guarda segue o do histórico (`report_runs`), que
a UNIRG vai decidir (pendência).

### Limites

`LIMITES_RELATORIO.ia`: `{ pedidoMinimo: 5, pedido: 1000, tentativas: 3, prazoMs: 90_000, porUsuarioPorHora: 20,
porInstituicaoPorDia: 300 }`.

- **Usuário**: até 20 pedidos na última hora (janela móvel); o seguinte recebe 429, com a hora em que o mais antigo dos
  20 sai da janela ("Tente de novo às 14:32.").
- **Instituição**: até 300 pedidos no dia, no fuso dela (desde a meia-noite local); depois, 429 até a meia-noite
  ("Tente de novo amanhã.").
- Contam todas as linhas, menos as barradas (`LIMITE`); a `EM_ANDAMENTO` conta. Com os dois limites, vale o que libera
  mais tarde. O catálogo devolve os limites (`ia.limites`), para a tela mostrar.

### Interruptor e disponibilidade

- **`settings.iaRelatoriosEnabled`** (`packages/database/src/settings.ts`; padrão `false`, só `true` liga), independente
  do `aiEnabled` (o OCR, o ditado estruturado e o assistente). A instituição nova nasce com ele gravado como `false`
  (`provision`), e a UNIRG fica desligada; a demonstração liga (etapa da demonstração). A plataforma muda pelo
  `PATCH /api/platform/tenants/:id` (`{ settings: { iaRelatoriosEnabled: true } }`).
- **Provedor**: `ANTHROPIC_API_KEY` no servidor (o `AnthropicLlmClient`, com o modelo de `OMNI_AI_MODEL`, padrão
  `claude-opus-5-5`) ou o modelo simulado (abaixo). Quem contrata a chave e o encarregado de dados da LGPD são da
  instituição.
- **`GET /relatorios/catalogo`** devolve `ia: DisponibilidadeIa` (`{ disponivel, motivo, mensagem, limites }`), com o
  motivo nesta ordem: `SEM_PERMISSAO` (sem `relatorios.personalizar`) e `DESLIGADA` (a chave da instituição), em que o
  painel some; e `SEM_PROVEDOR`, em que o painel aparece desativado, com a mensagem (`MENSAGENS_IA_INDISPONIVEL`).

### Modelo, prazo e erros do provedor

`AnthropicLlmClient` (`packages/ai-engine/src/llm/anthropic.ts`): `claude-opus-5-5` (ou `OMNI_AI_MODEL`), esforço
`medium`, até 16.000 tokens de saída, o prompt de sistema marcado para o cache e o fallback do servidor ligado. O pedido
inteiro (as tentativas e as repetições do SDK) tem prazo de 90 s (`LIMITES_RELATORIO.ia.prazoMs`): passou, a chamada em
curso é cancelada (o `signal` e o tempo que sobra vão ao SDK) e a resposta é 503 `IA_DEMOROU`. A recusa do modelo
(`LlmRefusalError`) dá 422 `IA_RECUSOU`, sem repetir; o provedor fora, no limite dele ou com a credencial recusada
(`LlmUnavailableError`), 503 `IA_INDISPONIVEL`; a resposta fora do formato (`LlmOutputError`, também a falha da
conferência do zod no SDK), o laço de correção.

### Modelo simulado

Com `OMNI_AI_SIMULADO=1` e `NODE_ENV` diferente de `production`, a API usa o modelo simulado
(`clienteSimuladoRelatoriosIa()`, um `FakeLlmClient` com respostas roteirizadas, novo a cada chamada), sem provedor e
sem chave: as respostas passam pelo mesmo esquema, pela mesma conferência, pelo mesmo registro e pela mesma trilha, com
o modelo "fake". Em produção, a variável é ignorada, com um aviso no log. O pedido é reconhecido pelo texto mascarado
(sem acento e em minúsculas), na ordem de `PEDIDOS_SIMULADOS_IA`:

| Pedido de exemplo                                           | Reconhece                                      | Devolve                                                                                                                   |
| ----------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| simular erro do provedor                                    | "erro do provedor" ou "provedor fora"          | 503 `IA_INDISPONIVEL` (`motivo: 'PROVEDOR'`)                                                                              |
| simular recusa                                              | "simular recusa"                               | 422 `IA_RECUSOU`                                                                                                          |
| simular demora                                              | "simular demora"                               | só responde depois de 100 s: 503 `IA_DEMOROU` no prazo de 90 s                                                            |
| agendamentos do paciente de CPF 529.982.247-25              | um marcador de CPF                             | montado: Agendamentos, analítico, dos últimos 12 meses, com o CPF do paciente igual ao número (recolocado)                |
| agendamentos da Dra. Ana Lima este mês                      | "dr.", "dra.", "doutor" ou "doutora" e um nome | montado: Agendamentos, analítico, deste mês, com a pendência de escolher a profissional no filtro Profissional            |
| agendamentos do mês passado por profissional, com as faltas | "agendamentos", "mes passado" e "profissional" | montado: Agendamentos, sintético, do mês passado, por profissional, com agendamentos, faltas e % de faltas                |
| faltas por profissional este mês                            | "falta" e "profissional"                       | montado: Agendamentos, sintético, deste mês, por profissional, só os não comparecimentos, do que mais faltou ao que menos |
| encaminhamentos por destino e situação                      | "encaminhamentos", "destino" e "situacao"      | montado: Encaminhamentos (`referencias`), sintético, deste mês, por destino e situação                                    |
| atendimentos por situação da revisão do preceptor           | "revisao" ou "preceptor", no começo da palavra | montado: Atendimentos com acadêmico, deste mês, pela revisão do preceptor                                                 |
| cotas por unidade                                           | "cotas" ou "vagas", e "unidade"                | a 1ª resposta soma um campo que não existe; a correção (2ª tentativa) monta Vagas, sintético, deste mês, por unidade      |
| quero um relatório                                          | só "relatorio" (ou "dados"), sem dizer de quê  | esclarecer: quais dados e de qual período                                                                                 |
| qualquer outro pedido                                       | o resto                                        | fora do escopo: o simulado só monta os pedidos de exemplo                                                                 |

### Avaliação

O script `apps/api/scripts/avaliar-ia-relatorios.ts` (fora da suíte e do build; roda com o `tsx`) manda 36 pedidos
sintéticos no jeito da UNIRG pela mesma função da rota (`montarEspecificacaoComIa`: o mesmo prompt, a mesma conversão e
a mesma validação, com `catalogoPermitido` e `mascararPedido`), com o catálogo de um papel da gestão (GESTOR) e o de um
da recepção (RECEPCAO; na produção ela não tem `relatorios.personalizar`, e a rodada mede o modelo com o catálogo e o
escopo da unidade). Os pedidos cobrem os equivalentes dos AG, os encaminhamentos por destino e situação, os atendimentos
acadêmicos pela revisão do preceptor, as faltas e o comparecimento por profissional e especialidade, as pessoas por
bairro e idade, as vagas e as cotas, as remarcações, períodos relativos e absolutos, o mês citado sem o ano na virada do
ano (com o dia do caso: em janeiro, as faltas de dezembro; em dezembro, as vagas de janeiro), a fila sem período (os
últimos 24 meses), a unidade citada pelo nome, o CPF mascarado, o profissional citado pelo nome (pendência) e quatro
fora do escopo, com uma tentativa de injeção e um pedido de SQL. Cada caso traz a resposta esperada (situação, fonte,
modo, campos, filtros, período, agrupamentos e pendências), e o relatório em markdown (com os dados em JSON ao lado)
mede a especificação válida, a fonte, os campos, os filtros, o período, os agrupamentos, as tentativas, o tempo e os
tokens, com as divergências caso a caso. O script não usa o banco: as unidades e os tipos de vaga da mensagem são
sintéticos, e o pedido não passa pelos limites, pelo registro nem pela trilha. Da raiz do repositório, `npx tsx
--tsconfig apps/api/scripts/tsconfig.json apps/api/scripts/avaliar-ia-relatorios.ts --simulado --saida <pasta>` confere
o script com o modelo simulado (que só monta os pedidos de exemplo dele); sem `--simulado`, avalia o modelo de verdade
com a chave na variável `ANTHROPIC_API_KEY` do terminal (nunca num arquivo do repositório) e o modelo de
`OMNI_AI_MODEL`, como na API. Sem a chave e sem `--simulado`, sai (código 2) explicando como rodar; `--papeis`,
`--casos`, `--hoje` (os casos com o dia próprio ficam com o deles) e `--paralelo` limitam a rodada (`--ajuda`). Com o
simulado, 10 dos 72 pedidos acertam tudo (ele só monta os pedidos de exemplo dele). A rodada de verdade faz 72 pedidos
(de uns 25 mil tokens de prompt de sistema cada, a maior parte lida do cache do provedor, que o relatório não conta) e
vem antes de ligar a IA na UNIRG ([`PUBLICACAO.md`](PUBLICACAO.md), "IA dos relatórios").

## Pendências

| Entrega         | Pendência                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 (agenda)      | resolvidas na integração com a agenda (09/12/2026): unidade solicitante, códigos de exibição, prontuário, remarcação com motivo, canal e autor (fonte Remarcações; a remarcação pelo WhatsApp fica sem usuário, com o canal), cotas do dia e reservas por unidade solicitante (fonte Vagas, da linha do dia), teto no motivo do cancelamento (500 caracteres na agenda, 300 no aplicativo do cidadão, 2.000 na regulação); a unidade solicitante não vê o que pediu a outra unidade (decisão: como a lista da agenda)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 3 (atendimento) | resolvidas na entrega 4 (`0039_relatorios_ag`, 13/12/2026): o código do atendimento, o atendimento realizado (o `executado` e o "Não compareceu" seguem o `realized_at`) e a chegada separada do atendimento (o atendimento cancelado não conta em nada); na entrega 5 (`0040_construtor`): os encaminhamentos do atendimento (fonte `referencias`), e nos atendimentos a situação da tela, o acadêmico, a revisão do preceptor, o lançamento com data passada e os procedimentos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 4 (relatórios)  | resolvidas na entrega 7 (22/12/2026): a memória do PDF (decisão 101: a folha compactada, o teto do peso e um PDF por vez no processo), o "Sem profissional" do AG09 na aba Totais do XLSX (decisão 102), a repetição do relatório fixo pelo histórico com todos os filtros (decisão 103) e o logotipo da instituição no cabeçalho do PDF (decisão 104); no PDF, o texto mais largo que a coluna sai cortado com reticências (o Motivo do AG08, as Unidades Solicitantes do AG04 com várias reservas), e a tela, o XLSX e o CSV têm o texto inteiro: ajustar com o uso, se a UNIRG pedir; na tela: desde a entrega 5, o construtor mostra, edita e tira os `filtrosDoDetalhe` do modelo ou da execução e os mantém ao salvar, mas não os cria (só o analítico sem limite os aceita); a especialidade com CBO fora das 27 sugestões (`CBO_SUGESTOES`) sai com o código no lugar da ocupação ("Especialidade: 225275 225275" no AG07; também no AG02 e no AG08): falta a tabela de CBO (ou o nome que vem na importação); prazo de guarda da especificação em `report_runs` (LGPD), com a marca da execução mascarada para a repetição pelo histórico (decisão 103); a lista dos fechamentos da agenda (`bi.rel_agenda_bloqueios` está pronta, sem fonte que a leia); a consulta de conferência dos AG (fora do repositório, da verificação do legado) conta como executado qualquer atendimento ligado e ordena pelo CBO: antes de usá-la na conferência, contar só o atendimento realizado e seguir a ordem do catálogo |
| 5 (construtor)  | resolvido na entrega 7 (22/12/2026): o teste de navegador do foco (abaixo, Web); ideias de fonte que ficaram para a Fase 2 ([BACKLOG-FASE-2.md](BACKLOG-FASE-2.md)): os procedimentos registrados um por um (código, quantidade, CID), o protocolo do encaminhamento nas fontes da agenda (o remarcado pelo próprio encaminhamento pede andar a cadeia para trás ou ler o histórico) e o que as telas mostram e ficou de fora na conferência da correção (em cada fonte, acima: o responsável legal, o ponto de referência e o endereço completo da pessoa; a lista de espera, o histórico do agendamento e quem autorizou o encaixe; a vigência e as versões da grade; os feriados; quem fechou o dia; os documentos impressos; o histórico do encaminhamento e o catálogo dos destinos)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 6 (IA)          | o prazo de guarda de `report_ai_requests` segue o de `report_runs` (a UNIRG decide); o ajuste por conversa ("agora só a UBS Centro"); a avaliação com o modelo de verdade (pede a chave e o encarregado de dados da instituição; o script está pronto, em "Avaliação", com 36 pedidos por papel, e a rodada com o simulado passa); o pedido que fica `EM_ANDAMENTO` quando o processo cai no meio continua contando no limite até sair da janela e não serve de `pedidoIa` (não há limpeza); nome de pessoa não é mascarado (só o aviso da tela); o e-mail mascarado não volta em filtro nenhum (o catálogo não tem campo de e-mail); "Cancelar" na tela só para de esperar: o pedido segue na API até o fim, conta no limite e fica registrado com a situação em que terminar; na correção (13/12/2026), a máscara passou a mascarar na dúvida: o par de números de 4 dígitos começando por 2 a 5 e ligados por hífen ("agendas 3001-3010") sai como telefone, e a pessoa ajusta no construtor; o filtro por profissional, agenda ou usuário citado pelo nome continua como pendência (as listas deles não vão ao modelo, e o id que não veio da mensagem volta à correção; escolher pelo nome num passo seguro está no [BACKLOG-FASE-2.md](BACKLOG-FASE-2.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 7 (pendências)  | o PDF no teto do peso leva de 12 a 14 s com a máquina livre (37 s com a suíte da API rodando ao lado), e os PDFs esperam um ao outro no processo: com vários PDFs grandes na fila, o último pode passar dos 60 s (a espera conta) e receber 422 `CONSULTA_DEMORADA` (o desenho depois da última consulta, o `arquivo()`, não é cortado pelo prazo; exportação em segundo plano, se a espera aparecer com o uso); a fórmula do peso fica do lado seguro para as linhas (medido: o AG02 com 30.000 linhas, uns 25 MB, menos de 0,1 KB por unidade, contra até 0,5 KB por unidade nas folhas só de grupo): recalibrar o peso da linha com o uso, se o teto recusar PDFs de muitas colunas que caberiam; o orçamento supõe o heap de 512 MB da produção: conferir a memória do servidor com o uso; a vez do PDF no processo é tomada antes da vaga da instituição, e o PDF que espera a vaga da própria instituição segura a vez de todas até os 60 s (sem limite de pedidos nas rotas de relatórios, uma instituição que enche a própria fila barra os PDFs das outras): decidir com a equipe se a vez passa para depois da vaga (o PDF na espera ocupa uma vaga da instituição) e limitar a 1 PDF por instituição na fila do processo (decisão 101); o logotipo nos documentos clínicos (a guia, a receita e o atestado, `signatures/pdf.ts`), com a mesma tabela (decisão 104); o encaminhamento feito num atendimento iniciado num dia anterior ao do registro pode dar dias negativos na fonte Encaminhamentos (acima, "Dias negativos") |
| Publicação      | feita em 10/12/2026: a `0037_relatorios` entrou em `migracoes-publicadas.json`; o commit levou a `0037`, `catalogo/remarcacoes.ts`, `migracao-0037.test.ts`, `relatorios-agenda.test.ts` e `relatorios-pdf.test.ts`, sem a `0035`; a medição do pedaço do zod no navegador está em [PENDENCIAS.md](PENDENCIAS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Web             | resolvido na entrega 7 (22/12/2026): o teste de navegador para o foco, na suíte no navegador (`apps/web/test-navegador/foco-relatorios.navegador.ts`, fora do `npm test` e rodada antes de cada publicação), em 1366×860 e 768×1024, com os casos da correção e os da entrega 5 (a suíte da web não tem DOM: o foco ao trocar de vista, tirar um valor e excluir um modelo foi conferido no Chromium na correção, e os casos da entrega 5, ao baixar, ao gerar com a especificação recusada e ao repetir pelo histórico, foram achados no Chromium na verificação e corrigidos sem conferir de novo no navegador; o teste regular confere o código); resolvido na entrega 5: o "hoje" da tela vira à meia-noite (`useHojeDaTela`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Depois          | exportação em segundo plano, se os tetos não bastarem; PDF com marcação de acessibilidade (pdf-lib não faz: a tela é a versão acessível); PDF com a lista de filtros longa nos AG: na 1ª página, os títulos das colunas ficam acima da lista, e não junto das linhas (no construtor e nos modelos, resolvido na entrega 5: a lista sai numa faixa antes dos títulos; o AG ficou como o validado com o legado); PDF com colunas demais para as larguras mínimas (dezenas): volta aos pesos e corta com reticências (desde a entrega 5, `avisoDasColunasNoPdf` dá o aviso ao construtor antes de exportar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Decisões

1. A especificação é JSON versionado (`v: 1`), de profundidade fixa e sem SQL; o catálogo é lista fechada e o SQL de
   cada campo fica só no servidor.
2. Seis fontes na v1 (`pessoas`, `agendamentos`, `vagas`, `atendimentos`, `encaminhamentos`, `conferencia`); a
   conferência existe para o AG09 (agendamentos e atendimentos sem agendamento lado a lado). _Mudou na integração (34):
   sete fontes, com `remarcacoes`._
3. Campos que o modelo ainda não tem ficam no contrato como pendentes (fora do catálogo do usuário), para os AG e os
   modelos não mudarem de forma quando o dado chegar.
4. Escopo pela tela equivalente, sempre a unidade da sessão; as folgas de hoje (`unitId` livre na regulação e nas
   agendas) não são seguidas.
5. Pessoal pede `paciente.ler`, clínico pede `prontuario.ler`; nenhum texto clínico livre entra em fonte nenhuma.
6. Execução no pool só de leitura (papel `omni_bi`), em views `bi.rel_*` com grant explícito; `validateBiQuery` como
   segunda barreira, com `allowParams`.
7. A exportação pede, além de `relatorios.exportar`, a leitura equivalente (`exigeTambem`); a recepção não exporta
   relatório avulso.
8. Toda execução (inclusive a página) e exportação vai para a trilha e para `report_runs`; os valores de filtro pessoais
   e clínicos não vão para o conteúdo da trilha.
9. Totais de todas as linhas, mesmo com a tela truncada; o arquivo nunca é cortado (acima do teto, recusa).
10. XLSX com fflate e PDF com pdf-lib, sem dependência nova; CSV com BOM, `;`, CRLF e proteção contra fórmula.
11. Os AG são definições em código (especificação + formulário + layout), registradas na entrega 4; esta etapa prova
    com os rascunhos que o contrato expressa os sete. _Registrados na entrega 4 (61)._
12. As chaves do resultado são do shared (`chaveDoGrupo`, `colunasDoResultado`, `totalizadoresDoResultado`,
    `chaveDaParte`), para a API, a tela, o XLSX e o PDF lerem igual; o grupo por data tem chave própria
    (`campo:granularidade`), que não colide com a coluna do mesmo campo.
13. Data, data e hora e hora totalizam (mínimo, máximo, contagem distinta): os totais são `ValorCelula`, e o `derivado`
    só usa totais numéricos. O sintético sem grupo é só o total geral.
14. O relatório fixo tem situação por papel (`situacaoDoFixo`): some para quem não tem acesso e aparece travado, com os
    motivos, quando falta o dado (entrega) ou a permissão de um campo; o cabeçalho descreve o formulário
    (`descreverFormulario`), não os filtros fixos.
15. A tela tem duas abas, "Relatórios" e "Relatórios Personalizados", cada uma com busca; o construtor fica na segunda
    ("Novo relatório") e o histórico, num painel.
16. O zod fica no barril do shared, como o contrato pede; o peso na web (~104 KB com gzip) se resolve na integração, sem
    mudar o contrato. _Mudou antes da integração_: os relatórios saíram do barril para o subcaminho
    `@omnisaude/shared/relatorios`, que só a rota `/relatorios` carrega (Tela, acima).

Decisões da etapa da API:

17. O SQL do catálogo fica num arquivo por fonte (`catalogo/`), e um teste confere que cada mapa cobre exatamente os
    campos não pendentes da fonte e que cada coluna existe na view e roda no banco (como coluna, grupo e total).
18. As colunas booleanas e calculadas que o catálogo pede saem prontas da view (`falecido`, `remarcacao`,
    `nao_compareceu`, `veio_da_regulacao`, `horarios`, `duracao_min`, `agendado`), sem expressão no compilador.
    _Mudou na integração (35): `horarios` saiu com o turno; `restante`, `utilizadas` e `encaixes` também saem da view._
19. Grupos vazios: os dias, meses ou anos do período são calculados em TypeScript (`baldesDoPeriodo`) e vão como um
    parâmetro de array (`unnest`) no sintético; no analítico entram na montagem dos grupos. O SQL não depende do fuso
    para isso.
20. O guarda dos relatórios aceita até 200.000 caracteres (`TAMANHO_MAXIMO_SQL`), porque a maior especificação passa
    dos 20.000 do BI; o limite de 5.000 nós continua o do guarda, e o teste prova que a maior especificação cabe nele.
    _Mudou na correção (28): os relatórios passam a 20.000 nós._
21. A exportação lê em lotes de 1.000 (cursor) e escreve o arquivo conforme os lotes chegam; o arquivo pronto vai
    inteiro na resposta, com a memória limitada pelo teto do formato. Exportação em segundo plano só se os tetos não
    bastarem. _Mudou na entrega 7 (101): no PDF, a memória é limitada pelo teto do peso e pela folha compactada, e um
    PDF por vez no processo._
22. A execução que falha (tempo, teto, erro do banco) também grava `report_runs` e a trilha, com o código do erro; o
    detalhe do banco fica só no log. Se essa gravação falha, a resposta é o erro genérico, sem os detalhes (correção).
23. `report_runs.title_key` (`chaveDeBusca` do título) para a busca do histórico sem acento e sem caixa.
24. Índices: só os quatro que o `EXPLAIN` justificou (ligação do agendamento com o atendimento e com a regulação; escopo
    da unidade com o período em agendamentos e atendimentos). _Mudou na integração (40): três._
25. Os relatórios de teste no desenho dos AG (`TESTE_AG02`, `TESTE_AG07`, `TESTE_AG09`) ficam só nos testes, com dados
    sintéticos; o registro de produção continua vazio até a entrega 4. _Na integração entraram `TESTE_AG04` e
    `TESTE_AG08`, e os cinco passaram ao modelo da `0036`. Saíram na entrega 4 (65), com os sete AG no registro._

Decisões da correção (09/12/2026, achados da verificação):

26. Um retrato só por execução (`REPEATABLE READ READ ONLY`): a contagem, os grupos, os totais, a página e o cursor da
    exportação leem os mesmos dados, mesmo com a agenda gravando no meio.
27. A página da tela vai até 50 (`PAGINA_MAXIMA_RELATORIO`, o teto de 10.000 linhas em páginas de 200) e a do histórico
    até 10.000, recusadas no pedido (400 `VALIDACAO`, sem leitura e sem registro).
28. O guarda ganhou `maxNodes`, e os relatórios usam 20.000 nós: a maior especificação válida mede 5.685, e o teste
    confere a folga com a metade. O BI continua com 5.000.
29. PDF: o cabeçalho de cada página tem altura limitada (filtros em 2 linhas, a lista inteira uma vez na 1ª página); o
    corte com reticências mede só o que pode caber; o bloco de texto maior que a página segue linha a linha.
30. XLSX: a célula de texto vai até 32.767 caracteres (o teto do Excel), cortada com reticências.
31. O rótulo padrão do totalizador diz as condições e numera o repetido (`rotuloTotalizador`), e a tela usa o id do
    totalizador como chave: dois totais nunca saem com o mesmo nome sem distinção.
32. Sem `ordenacao`, o analítico sai pela data do período, como a dica do construtor diz; a `ordenacao` pelo campo de um
    grupo por data com granularidade continua valendo dentro do grupo.

Decisões da integração com a agenda (09/12/2026):

33. A migração dos relatórios é a `0037_relatorios`, depois da `0036_agenda` publicada; o número `0035` fica sem uso. As
    views leem o modelo da `0036`, e a `0037` só acrescenta (tabelas, views, índices e grants): nenhuma linha da agenda
    muda, o que o teste da migração confere num banco na `0036` com dados.
34. Fonte nova `remarcacoes`: uma linha por remarcação ou remanejamento do histórico do agendamento, com o motivo, o canal
    e quem remarcou. Os três campos pendentes da remarcação saem de `agendamentos`; o AG08 lê a fonte nova.
35. A fonte `vagas` lê a linha do dia da agenda (`bi.rel_agenda_dias`, sobre `schedule_days`): uma linha por agenda e
    dia, com as cotas do dia, as utilizadas pela regra da agenda (sem o encaixe, que sai à parte), o restante (que pode
    ser negativo) e as reservas por solicitante. Os campos do turno e da cota por tipo saem, e o fechamento sai só pela
    categoria (o texto traz o motivo digitado do bloqueio e da ausência).
36. Códigos de exibição como a agenda: a unidade pelo código do sistema anterior ou, sem ele, pelo CNES; o profissional
    pelo vínculo `PROFISSIONAL` da importação; a agenda e o agendamento pelo sequencial, que filtra como texto e ordena
    pelo número.
37. Escopo das fontes da agenda: a unidade realizadora, como a lista da agenda (a unidade solicitante não vê o que pediu
    a outra unidade). As listas de unidades solicitantes e de tipos de vaga vêm inteiras, como na marcação.
38. As duas leituras de "Não Compareceram" (a falta lançada e o agendado sem atendimento) ficam lado a lado nas fontes e
    no rascunho do AG09; a entrega 4 escolhe. _Mudou na entrega 4 (52): uma leitura só, a do usuário (o agendado sem
    atendimento realizado); a falta lançada continua, com o rótulo "Falta lançada"._
39. O modelo salvo com campo que saiu do catálogo continua na lista e abre, sem erro 500: `impedimento: 'ajuste'` e a
    mensagem com o rótulo antigo e o que usar no lugar (`CAMPOS_QUE_SAIRAM`). Executar e exportar dão 400 até o dono
    ajustar; nada é lido nem registrado.
40. Índices conferidos de novo sobre o modelo da `0036`: ficam os de `regulation_requests (appointment_id)`,
    `encounters (unit_id, started_at)` e `appointments (unit_id, starts_at)`; sai o de `encounters (appointment_id)`,
    porque a `0036` criou o único.
41. A data agendada e a data das vagas são datas civis (a agenda grava no fuso): filtro com `$n::date`, sem conversão,
    pelos índices da `0036`.

Decisões da correção da integração (10/12/2026, achados da verificação):

42. PDF: a largura de cada coluna parte do mínimo do valor de formato fixo (medido numa amostra: data, data e hora,
    hora, número com as casas, sim ou não, máscaras) e do título inteiro em até duas linhas; o que sobra vai pelos
    pesos. Sem espaço para os mínimos, valem os dos valores e, por fim, os pesos. Data e hora nunca saem cortadas nas
    colunas padrão das fontes (o teste confere Remarcações, Agendamentos com 14 colunas e Vagas com 16).
43. PDF: o rodapé do grupo que passa para a página seguinte sai depois do cabeçalho do grupo com "(continuação)", para
    o subtotal nunca ficar sem dizer de que grupo é.
44. O tipo de vaga da instituição sai pelo nome (`slot_types.label`) na tela, nos filtros descritos, no cabeçalho do
    grupo e nos arquivos: a API junta os tipos da instituição aos valores da coluna e aos nomes dos filtros
    (`textoDoValorFiltro`). A chave gravada na especificação continua o código.
45. A lista `unidades` (filtros de unidade, realizadora e executante) traz só as unidades em operação; a externa, que só
    pede, fica na lista `unidades_solicitantes`, marcada.
46. "Sem Agenda" (AG09): a `bi.rel_conferencia` traz o atendimento sem agendamento de todo tipo, fora os cancelados,
    como a seção 13 do [AGENDA.md](AGENDA.md) e o legado, com o tipo em `atendimento_tipo`. Se a entrega 4 restringir os
    tipos, é filtro na definição, sem migração nova. Substitui a lista fixa `AMBULATORIAL` e `ODONTOLOGICO` da view.
47. AG07: a "Qtde Agendamentos" do rascunho e do `TESTE_AG07` fica sem os cancelados e os remarcados (condição do
    totalizador), pela seção 13 e pela conferência da migração; a entrega 4 confirma com o PDF. _Mudou na entrega 4
    (59): conta o cancelado, como o legado (resposta do usuário), e o remarcado sai por filtro (conta só na data
    nova)._
48. Remarcação entre unidades (a importada): o escopo é a unidade realizadora, então a linha de uma unidade não traz o
    agendamento da outra: na fonte Remarcações, o novo (a nova data e hora sai do evento, `data.novoInicio`); em
    Agendamentos, o `remarcado_de` (o `remarcacao` continua "Sim").
49. Na tela, o campo que saiu do catálogo aparece sempre pelo rótulo antigo (`rotuloDoCampo` lê `CAMPOS_QUE_SAIRAM`), o
    resumo de erros diz o lugar de cada item (`lugarDoErro`), e o link de Relatórios vai sem `prefetch`, para o pedaço
    com o zod só baixar para quem abre a tela.

Decisões da entrega 4 (13/12/2026, o modelo e o motor dos AG):

50. As views passam a ler o atendimento da entrega 3 numa migração só de views, a `0039_relatorios_ag` (`CREATE OR
REPLACE`, as colunas novas no fim, o GRANT de novo; nenhuma tabela, índice ou linha muda), conferida num banco na
    `0038` com dados e do zero.
51. Executado é o agendamento com atendimento realizado (`encounters.realized_at`, mantido pelo banco), não mais o
    encerrado. O atendimento cancelado não conta em nada: sai do vínculo do agendamento (o cancelado antes da `0038`
    ainda tem o `appointment_id`), da conferência e da fonte de atendimentos (a situação Cancelado continua na lista,
    sem linha, para o modelo salvo que a usa continuar válido).
52. "Não compareceu" tem uma leitura só, a do usuário: o agendado (fora o cancelado e o remarcado) sem atendimento
    realizado. As chaves ficam (os modelos salvos rodam sem ajuste): `nao_compareceu_sem_atendimento` ("Não
    compareceu") passa a essa regra, e `nao_compareceu` continua a falta lançada, com o rótulo "Falta lançada" (o "Não
    Executados" do AG07). Substitui a decisão 38.
53. O código do atendimento (`encounters.code`) e o resultado ("Atendido", "Não Atendido" ou vazio, a Situação do AG09
    do legado: `resultado_atendimento`) entram nas fontes; sem atendimento, o código fica vazio (o legado imprimia 0).
    Nenhum campo fica pendente; o mecanismo da pendência continua.
54. O grupo do profissional no dia do AG09 aparece pelo dia de agenda (registro `DIA_AGENDA` da conferência, da linha
    do dia com vaga oferecida), e não pelos grupos vazios, que dariam todo dia do período (também o fim de semana). O
    dia fechado (sem vaga oferecida) só aparece com agendado ou atendimento sem agenda. _Na correção da entrega 4
    (69), o dia de agenda só entra quando o filtro do registro o pede, como o AG09._
55. A linha sem instante (o dia de agenda) entra no período, no grupo e na ordem pela data civil
    (`CampoSql.semHorario`): o compilador separa as partes pelo marcador constante `sem_horario`, e o período de cada
    parte continua no índice dela (conferido com `EXPLAIN`).
56. Filtros do detalhe (`filtrosDoDetalhe`, só no analítico sem limite): a linha conta nos grupos e nos totais e só não
    aparece no detalhe (o AG09 lista só os agendados; o atendimento sem agendamento e o dia de agenda contam só nos
    totais). A normalizada não leva a propriedade vazia, e o hash dos modelos e do histórico não muda.
57. O grupo sem valor pode ter texto próprio no lugar do cabeçalho (`LayoutGrupo.semValor`, que não pode ficar vazio):
    "Profissional: Sem profissional" no AG09, em vez de "Não informado". _Na entrega 7 (102), também na aba Totais do
    XLSX._
58. O padrão da lista do formulário pode ter vários valores (`CampoFormulario.padrao` com lista, só na lista de vários
    valores): o AG02 e o AG03 abrem com Agendado e Confirmado, e o cabeçalho mostra a escolha. A tela recebe pelos
    `valoresIniciais`; a API não junta o padrão sozinha.
59. O remarcado conta só na data nova: as definições tiram a situação `REMARCADO` (a remarcação depois da falta deixa a
    falta na data antiga). O AG05 e a "Qtde Agendamentos" do AG07 contam o cancelado, como o legado; as "Utilizadas"
    do AG04 e o AG09, não. Substitui a decisão 47.
60. Índices: nenhum novo. No volume da UNIRG (um ano da unidade), o AG09 leva menos de 80 ms por consulta e exporta as
    5.835 linhas em 78 ms ("Migração `0039_relatorios_ag`").

Decisões da entrega 4 (13/12/2026, as definições dos AG):

61. As definições dos sete ficam em `packages/shared/src/relatorios-ag.ts`, que só importa tipos de `relatorios.ts`
    (sem ciclo em tempo de execução): `RELATORIOS_FIXOS` passa a ser `RELATORIOS_AG`, e `relatorios.ts` reexporta
    `AG02` ... `AG09`, no subcaminho `@omnisaude/shared/relatorios` (fora do barril). O motor, o catálogo e as views
    não mudaram nesta etapa.
62. Os sete ficam na categoria "Agenda", sem permissão a mais (`permissoes: []`: bastam `relatorios.ler` e o acesso à
    fonte, `agenda.ler`), com a descrição dizendo as regras de contagem e palavras de busca do jeito que a recepção
    procura.
63. Os rótulos do formulário são os dos filtros do PDF do legado ("Dt. Agendamento", "Dt. Digitação", "Período",
    "Período Solicitado"), com ajuda onde o rótulo não diz tudo (a Situação, a Dt. Digitação e o período do AG08). O
    AG08 usa "Período" (o filtro do PDF dele, que veio vazio), com a ajuda "Data em que o reagendamento foi feito.", e
    os filtros do desenho proposto: "Unidade Realizadora", "Profissional" e "Especialidade".
64. AG02: no grupo, a data e a hora inicial (o período pode ter mais de um dia; só a hora misturaria os dias).
65. Os cinco `TESTE_AG*` saem de `relatorios-fixos.test.ts`: os AG de verdade (`relatorios-ag.test.ts`) conferem o que
    eles conferiam, com os mesmos números na tela, no PDF, no XLSX e no CSV. Ficam `TESTE_REGULACAO` (a permissão a
    mais) e `TESTE_PENDENTE` (o campo pendente deixa o fixo indisponível), que os AG não cobrem.
66. Desempenho no volume da UNIRG (uma unidade, um ano: 6.864 agendamentos, 5.020 atendimentos, 900 dias de agenda, 36
    profissionais), pela API: a tela responde em até 0,2 s; o PDF mais pesado, o AG02 do ano com todas as situações
    (6.864 linhas, 204 páginas), em 2,2 s; o do AG09 (1.661 páginas) em 1,9 s e o do AG05 (364) em 1,1 s; o XLSX e o
    CSV, em menos de 0,7 s. O maior caso fica abaixo do teto da tela (10.000 linhas). Nenhum ajuste nas definições. O
    PDF guarda o documento inteiro na memória (de 16 a 22 KB por linha): fica nas pendências. _Na correção (68): com a
    linha de todo dia do horizonte, como a agenda grava, o AG04 de um ano passava do teto da tela; com só os dias de
    agenda, fica abaixo dele. Resolvido na entrega 7 (101): o AG02 do ano retém uns 2 MB depois do desenho._

Decisões da correção da entrega 4 (13/12/2026, achados da verificação):

67. A tela põe o grupo sem linha visível na página da linha em que ele fica (`gruposDaPagina`): o último grupo de
    dentro vai na página do fim do grupo de fora, e o grupo de dentro de um grupo também sem linha vai na página dele.
    Antes, o AG09 da recepção numa semana perdia da tela o "Sem profissional" e o dia de agenda dentro dele (cada um
    caía numa página), e a aba Totais do XLSX tinha um grupo a mais que a tela. O teste confere, em cada AG, que a aba
    Totais tem os grupos da tela.
68. AG04: só os dias de agenda. A agenda grava a linha do dia para todo dia do horizonte (capacidade 0 no fim de semana
    e fora do turno), e o AG04 listava esses dias com 0 cotas (36 agendas num ano: 13.140 linhas, acima do teto da
    tela, com a tela truncada). A `0039` refaz `bi.rel_agenda_dias` com `dia_de_agenda` (o dia com turno na grade,
    mesmo que tenha fechado depois, ou com agendado que ocupa vaga), e o AG04 filtra por ele. Os totais não mudam (o
    dia de fora não tem cota nem utilizada). No teste de volume, as 36 agendas num ano ficam com 936 linhas, abaixo do
    teto, e o PDF com menos de 25 páginas.
69. A especificação gravada não muda de sentido com as linhas novas de uma view (a `v: 1` nunca muda de sentido): o dia
    de agenda da conferência (`DIA_AGENDA`, da `0039`) só entra quando um filtro `igual` do registro o pede
    (`FonteSql.sobPedido`, no compilador); o AG09 pede. Sem isso, o modelo salvo da conferência e o histórico passavam
    a contar o dia de agenda (na contagem de linhas, no total geral e no grupo pelo registro) depois da `0039`. O BI do
    OmniSaúde não lê as views dos relatórios; quem as lê direto com o papel `omni_bi`, fora do motor, vê o dia de
    agenda na view, marcado pelo `registro` (`DIA_AGENDA`) e por `sem_horario`, e tira essa parte para contar como antes.
70. Nos AG, o rótulo de cada totalizador é o título do legado ("Agendamentos", "Cotas", "Utilizadas", "Restante", "Qtde
    Agendamentos", "Não Executados", "Executados", "Reagendamentos", "Total de Agendados", "Total Não Compareceram",
    "Total Sem Agenda"), que é o título da coluna no XLSX e no CSV. Antes saía o rótulo gerado, com as condições. A
    data do AG07 também leva o título do legado ("Data Agendada", o `rotulo` do agrupamento). A tabela da conferência
    da importação do legado (`conferencia-agenda.ts`) passa a contar o "Agendamentos (AG07)" como o AG07: com os
    cancelados e sem os remarcados ([`MIGRACAO.md`](MIGRACAO.md)).
71. A parte do texto ganhou o `separador` (`ParteTexto.separador`), que vai entre a parte e a seguinte e só sai quando a
    parte e alguma parte de campo ou totalizador depois dela têm valor (`textoDasPartes`, igual na tela e nos
    arquivos). O "Telefone/Cel" do AG02 e o "<código>-<nome>" dos AG e dos grupos do construtor passam a usá-lo: o fixo
    sem o celular sai sem a barra, e o código sem o nome, sem o traço. O prefixo e o sufixo continuam só com o valor da
    própria parte (o sufixo serve à unidade, como "30 anos").
72. Foco e repetição na aba Relatórios: abrir um relatório leva o foco ao título do formulário, e voltar, ao botão
    Abrir de onde veio. Repetir um relatório fixo pelo histórico abre com o período da execução e avisa quando os
    outros filtros voltaram ao padrão; refazer o formulário inteiro a partir da especificação fica nas pendências.
    _Mudou na entrega 7 (103): todos os filtros voltam._

Decisões da entrega 5 (construtor dinâmico, 13/12/2026):

73. Os encaminhamentos feitos no atendimento (entrega 3) entram numa fonte nova, `referencias` ("Encaminhamentos"),
    sobre a view nova `bi.rel_referencias`, com a permissão e o escopo da tela de Encaminhamentos: os enviados pela
    unidade e os recebidos nela (a unidade do agendamento gravado, como o filtro dos recebidos da tela); a rede, só com
    `relatorios.rede`. A fonte antiga mantém a chave `encaminhamentos` e a view (os modelos salvos, o histórico e os
    números dos AG não mudam de sentido), e passa a se chamar "Solicitações à regulação", com a descrição apontando para
    a fonte nova.
74. A situação da fonte nova é a que a tela mostra (`situacaoExibidaDoEncaminhamento`): o interno agendado segue o
    agendamento no fim da cadeia das remarcações (o filho mais novo a cada passo, como `finsDaCadeia`), e a data, o
    código do agendamento e o realizado em saem dele. Situação e prioridade com os rótulos e a ordem da tela (as oito
    situações dos chips; a prioridade com os rótulos de `PRIORIDADES_REGULACAO`). Nenhum texto entra (o motivo, os
    critérios, as pendências do protocolo, a contrarreferência, o motivo do cancelamento); da pendência do protocolo,
    só se houve. O CID é clínico.
75. As chaves da instituição entram no catálogo (`exigeChave`, `CHAVES_DO_CATALOGO`): a regulação desligada
    (`settings.regulacaoEnabled = false`) tira as Solicitações à regulação do catálogo de todos, e o motor trata a fonte
    como sem permissão (403 `FONTE_NAO_PERMITIDA` com a mensagem da chave, na especificação avulsa, no modelo salvo, na
    exportação e na repetição pelo histórico; o fixo dela fica invisível). O modelo salvo continua na lista, indisponível
    (`impedimento: 'acesso'`), e volta a rodar quando a regulação volta. O catálogo devolve `chaves` e
    `fontesDesligadas` para a tela avisar.
76. Atendimentos ganham os campos da entrega 3 que a gestão conta e a lista de atendimentos mostra: a situação da tela
    (com o Aguardando o preceptor e o Encerrado sem registro), o realizado em, quem encerrou, o acadêmico, a revisão do
    preceptor (pela fila do preceptor: aguardando, devolvido, com o acadêmico, validado), quem validou e quando, o
    lançado em com o "lançado com data passada" e a soma dos procedimentos registrados. Pessoas ganham a fonte do óbito e
    quando a situação do cadastro mudou. Os motivos e os comentários (texto livre) ficam de fora.
77. A `0040_construtor` só mexe em views (as colunas novas no fim), no GRANT ao `omni_bi` e nos `COMMENT ON VIEW`: sem
    tabela, dado ou índice, porque o `EXPLAIN ANALYZE` no volume da UNIRG não mostrou falta de índice. A view do BI
    `bi.agendamentos` não ganha coluna: as colunas novas da agenda já estão em `bi.rel_agendamentos`, e o SQL vindo do
    navegador sai na entrega 6 ([AGENDA.md](AGENDA.md), 3.9).
78. O motor desliga o JIT na transação de cada relatório (`SET LOCAL jit = off`, `SEM_JIT`). A cadeia recursiva dos
    encaminhamentos e as subconsultas por linha dos atendimentos inflam o custo estimado acima do limite do JIT, e a
    compilação levava de 200 a 970 ms em consultas que rodam em 30 a 190 ms. Não muda resultado; vale só no motor (o BI
    e o resto da API seguem a configuração do servidor).
79. A cadeia das remarcações fica na view, por encaminhamento (`LATERAL` com `WITH RECURSIVE`, até 50 passos), e não
    num CTE único para todos os agendamentos: a variante dá o mesmo resultado, mas só escapava do JIT nas contagens e
    se afasta da regra da tela. Sem o JIT, a pior consulta de encaminhamentos de um ano leva uns 0,2 s.
80. A medida das colunas do PDF sai para o contrato (`colunasNoPdf`, com `medirTextoPdf`, as larguras do Helvetica do
    pdf-lib copiadas em tabelas e conferidas caractere por caractere), e o PDF da API usa a mesma função: a tela avisa
    antes de exportar (`avisoDasColunasNoPdf`) quando os títulos saem cortados, as colunas de texto ficam espremidas ou
    as colunas não cabem, sem impedir a exportação. O PDF continua dividindo a página como antes (os arquivos dos testes
    saíram iguais), até a correção 2 da entrega 5, em que o layout do construtor passou a pedir a largura do valor de
    texto (decisão 84), e a correção 3, em que a coluna que não cabe sem colisão cede sozinha (decisão 85).
81. Na tela da entrega 5: o construtor mostra, edita e tira os filtros do detalhe que vêm do modelo ou da execução e os
    mantém ao salvar, com a regra explicada na tela (a linha filtrada continua contando nos grupos e nos totais), mas
    não os cria (fica para quando a gestão pedir); o aviso das colunas no PDF sai antes de baixar, sem impedir; o "hoje"
    da tela vira à meia-noite pelo relógio do aparelho, no fuso da instituição, e fica o da API quando os dois não
    batiam na leitura do catálogo; e, no PDF do construtor e dos modelos, a lista longa dos filtros sai numa faixa antes
    dos títulos das colunas (o AG fica como o validado com o legado, com a lista depois dos títulos).
82. Na correção da entrega 5, as fontes foram conferidas contra as telas das entregas 1 a 3: entram os campos baratos que
    as telas mostram e a gestão conta (na pessoa, os campos codificados do cadastro: etnia, nacionalidade, escolaridade,
    situação no mercado de trabalho, ocupação e situação de rua; nos atendimentos, a agenda do agendamento e o importado;
    nos encaminhamentos, a agenda e o profissional do agendamento), todos no fim das views da `0040`, ainda não
    publicada. O que pede fonte nova ou texto livre fica de fora, com o motivo na fonte e no
    [BACKLOG-FASE-2.md](BACKLOG-FASE-2.md). O CBO da fonte Encaminhamentos se chama "CBO do destino" (a chave continua
    `cbo`), ao lado do "CBO do solicitante": a descrição diz de quem é a ocupação, e a IA da entrega 6 escolhe o campo por
    ela.
83. O botão ocupado da tela de relatórios (gerar, baixar, carregar mais) fica com `aria-busy` e `aria-disabled` em vez
    de desabilitado (`BotaoOcupavel`): desabilitado, o navegador tira o foco dele e quem usa o teclado volta ao começo
    da página. O clique enquanto ocupado não faz nada.
84. Na correção 2 da entrega 5 (a reverificação achou o PDF do construtor cortando valores até saírem iguais, sem
    aviso: "Ensino fundamental EJA…" para as séries iniciais e as finais, "ENC-2026-00…" em todo protocolo), o layout
    do construtor pede a largura do valor de texto (`LayoutColuna.valorInteiro`, só no `layoutPadrao`): a enumeração,
    a do maior rótulo até 1/4 da página e, no mínimo, a em que nenhum rótulo sai igual a outro; o código de formato fixo
    (o protocolo, o código SIGTAP), a do maior valor (`CampoCatalogo.maiorValor`). O valor sem colisão vem antes do
    título inteiro: o título cortado sai uma vez, no cabeçalho, e o valor igual a outro, em toda linha. Quando nem isso cabe, a coluna fica marcada (`valoresIguais`,
    situação `valores_iguais`), e o construtor avisa antes de exportar. O PDF do construtor e dos modelos muda (a coluna
    de enumeração e a de protocolo ficam mais largas, e as de texto livre, um pouco mais estreitas); o dos AG não: o
    layout deles (`def.layout`) não tem a marca, e as larguras dos AG ficaram fixadas no teste. O corte com reticências
    foi para o contrato (`cortarTextoPdf`): o PDF corta e o aviso confere com a mesma função.
85. Na correção 3 da entrega 5 (a reverificação 2 achou o aviso da tela e o PDF da API contando colunas diferentes:
    com tipos de vaga da instituição de nome longo e começo igual, como "Fisioterapia - avaliação" e
    "Fisioterapia - sessão", o PDF dividia a página inteira só pelos títulos, com "Fisiote…" nos dois tipos, "Agend…"
    e "60 a 6…", e a tela dizia que cabiam), as duas coisas: a tela conta os mesmos tipos que o PDF da API
    (`colunasDoResultado(spec, cadastro)` e `colunasNoPdf(spec, { cadastro })`; o construtor e a aba Modelos leem a
    lista de opções `tipos_vaga` quando o relatório tem a coluna, e a API, os `slot_types`), e a divisão da página
    cede coluna a coluna (`largurasDasColunasPdf`): quando os valores sem colisão não cabem juntos, a coluna que pede
    mais largura para o dela além da legível abre mão primeiro e sai marcada (`valoresIguais`), e as outras continuam
    sem colisão, em vez de todas ficarem sem a largura do texto. O PDF do construtor e dos modelos muda só onde a
    página não cabia (a coluna que abriu mão sai cortada, e as outras, legíveis, com menos colunas espremidas); o dos
    AG não (sem a marca `valorInteiro`, nenhuma coluna cede).
86. Na entrega 6, a IA monta só a especificação do construtor (com título, explicação e pendências) e nunca executa: a
    resposta passa por `validarEspecificacao` com o catálogo de quem pede e as opções da API (hoje e chaves), e a
    execução valida de novo. A pessoa revisa no construtor antes da prévia, do arquivo e do modelo; a execução vai com a
    origem `IA` e o `pedidoIa` enquanto a especificação é a montada, e com `AVULSO` depois de qualquer mudança. O ajuste
    por conversa fica para depois.
87. Ao modelo vão só o esquema (o catálogo do usuário, em JSON de ordem fixa, no prompt de sistema, que não muda de um
    pedido para outro e fica no cache do provedor) e, na mensagem, a data e o fuso, as unidades (id e nome, com o CNES,
    o código do sistema anterior e a situação, como na lista de opções do construtor) e os tipos de vaga (código e nome)
    que a pessoa pode usar e o pedido mascarado; nunca linha de dado, resultado ou nome de paciente, profissional ou
    usuário. Cada lista vai só quando o catálogo do usuário a usa (as unidades no escopo dele, as solicitantes, os tipos
    de vaga), e o filtro por uma pessoa volta como pendência. O prompt do GESTOR tem uns 98 mil caracteres com a
    regulação própria ligada (da ordem de 28 mil tokens) e uns 89 mil sem ela.
88. A máscara troca CPF, CNS, telefone e e-mail por marcadores numerados pela ordem em que aparecem no pedido; os valores
    voltam só nos valores de filtro de um campo da mesma máscara, e o marcador fora do lugar vai ao laço de correção
    (`VALOR_INVALIDO`) ou sai do texto ("[CPF]"). Nome de pessoa não é mascarado (não se reconhece com segurança): a
    tela avisa para não escrever nomes. Desde a correção, o número se reconhece pelo formato dos grupos de dígitos e
    pelo rótulo, no texto normalizado (decisões 96 a 100).
89. Na resposta do modelo, só `motivo` e `especificacao` aceitam null; a especificação da resposta é a v1 sem null (o
    vazio é "", [], o período "nenhum", -1 nas casas decimais e 0 no limite), com os valores de filtro em texto, e
    `converterRespostaIa` a leva à v1. A saída estruturada aceita até 16 propriedades com união de tipos e 24 opcionais
    por pedido, e a v1 com os opcionais em null passaria disso. O SDK leva as enumerações e os limites para a descrição e
    confere com o zod no cliente: essa falha ("Failed to parse structured output") vira `LlmOutputError` e vai ao laço
    como erro `ESQUEMA`; os outros erros do SDK seguem como eram.
90. O pedido grava em duas fases: a reserva `EM_ANDAMENTO`, com os limites, sob a trava da tabela
    (`pg_advisory_xact_lock`), e o fechamento, com a linha e uma única entrada da trilha na mesma transação. A trilha
    guarda só o hash do conteúdo, então o conteúdo fica na coluna `audit_payload`, como em `report_runs`. Toda situação
    grava, inclusive a barrada pelo limite; o pedido inválido, sem permissão, com a chave desligada ou sem provedor não
    grava (nada saiu do servidor). O erro interno inesperado fecha o pedido como `FALHOU` (código `ERRO_INTERNO`) e
    responde 500.
91. O limite do usuário é uma janela móvel de uma hora; o da instituição, o dia no fuso dela. A linha barrada não conta
    (quem insiste não fica preso), a em andamento conta (dois pedidos ao mesmo tempo não passam do limite), e com os
    dois limites vale o que libera mais tarde.
92. O `pedidoIa` vai junto da origem `IA` e só com ela (o esquema confere); a API confere que é do próprio usuário, que
    montou e que o sha256 da especificação normalizada é o da montada (normalizar de novo dá o mesmo JSON canônico).
    Senão, 400 `PEDIDO_IA_INVALIDO`, sem gravar, como a especificação inválida; o título não entra na conta. O
    `pedidoIa` vai ao conteúdo da trilha da execução e da exportação; o da recusa por acesso leva o informado (a
    validação vem antes da conferência).
93. O interruptor `iaRelatoriosEnabled` é próprio (o `aiEnabled` liga o OCR, o ditado estruturado e o assistente), fica
    gravado como `false` na instituição nova e não vira recurso do login: a tela lê a disponibilidade em `catalogo.ia`,
    que junta a permissão, a chave e o provedor, nessa ordem.
94. O modelo simulado vale só fora da produção, reconhece o pedido pelo texto mascarado e é um cliente novo a cada
    chamada (o `FakeLlmClient` guarda as chamadas, e o processo acumularia).
95. O prazo de 90 s vale para o pedido inteiro, com as tentativas e as repetições do SDK: o `AbortController` cancela a
    chamada em curso (o `signal` e o tempo que sobra vão ao SDK), e o laço responde `IA_DEMOROU`.
96. Na correção da entrega 6 (a verificação achou o CPF com espaços, o CNS com hífens e o telefone em formatos comuns
    indo sem máscara ao provedor e ao registro, e o ano errado no mês citado sem o ano, na virada do ano): a máscara lê
    cada número do pedido como grupos de dígitos e o classifica pelos formatos do CPF, do CNS e do telefone (com os
    DDDs do país) e pelo rótulo que vem antes; na dúvida, mascara (o par "3001-3010" sai como telefone), e depois de
    "código", "protocolo" ou "prontuário" só o CPF ou o CNS válido vira marcador. O filtro de referência só aceita os
    ids das listas que foram na mensagem: o id inventado de profissional, agenda ou usuário, ou a unidade fora do
    escopo, volta ao laço de correção, em vez de montar um relatório que sairia vazio. O prompt resolve o mês sem o ano
    pelo que o pedido conta (o que já aconteceu, na ocorrência mais recente; o que vai acontecer, na próxima) e usa os
    últimos 24 meses no que está pendente (a fila). A resposta com caractere de controle na chave dá 422
    `IA_NAO_MONTOU` (o texto do erro sai sem ele), e a falha ao gravar o fechamento fecha o pedido como `FALHOU`, com a
    trilha, e responde 500.
97. Na segunda correção da entrega 6 (a reverificação achou o número colado de um PDF ou do Word, com o hífen
    tipográfico, o travessão, " - ", dois espaços ou a quebra de linha entre os grupos, indo sem máscara ao provedor e
    ao registro, também logo depois de "CPF" ou "cartão SUS"): o pedido se normaliza antes da máscara
    (`normalizarPedido`: NFC, largura total, sem os caracteres invisíveis de formatação, todo traço como hífen, os
    espaços como um espaço), e é o normalizado que vai ao modelo e ao registro; o hífen e a barra ligam os grupos também
    com espaços em volta; depois de "CPF" e de "CNS" ou "cartão", os grupos ligados por qualquer coisa que não seja
    letra contam até os 11 ou os 15 dígitos (com 9 ou 11, o que nenhum formato reconheceu ainda é o documento); e, no
    fim, o CPF e o CNS válidos com até três caracteres que não sejam letra entre os grupos viram marcador. Sem rótulo,
    11 dígitos em até 5 grupos que só formariam um telefone e um resto são CPF ("5299 8224 725"). O e-mail aceita os
    sinais do padrão na parte local ("maria.d'avila@") e o acento combinado. O preço continua o da decisão 96 ("3001 -
    3010" também sai como telefone). Das unidades, a mensagem leva o detalhe da lista de opções (decisão 87, agora
    escrita assim).
98. Na terceira correção da máscara (a segunda reverificação achou o intervalo de datas logo depois de "sem CPF de",
    "sem CPF," ou "sem cartão do SUS de" virando marcador de CPF ou CNS, e o celular com o ponto do meio ou o sublinhado
    entre os grupos, o e-mail com o arroba pequeno e o CPF de dígito errado com o ponto do meio indo sem máscara): a
    data nunca é documento nem telefone. As datas e os intervalos entre elas saem da leitura dos números antes de tudo
    e vão ao modelo como vieram, com ou sem rótulo; só a data que continua um número (ligada a ele por ponto, hífen ou
    barra, ou cujo dia fecha um CPF ou um CNS válido com os grupos de antes) e a data curta sozinha ligada ao número
    seguinte ("11/2012-3456", o DDD e o fixo) se leem com ele, para o documento e o telefone não escaparem. A
    normalização lê os pontos do meio como o ponto e os outros arrobas como o "@"; depois do rótulo do telefone, os
    grupos se juntam por até quatro caracteres que não sejam letra, menos a vírgula, o ponto e vírgula, os dois-pontos,
    a porcentagem e o fim da frase, que separam listas, horários e quantidades; e dois anos sem o DDD continuam não
    sendo telefone, também logo depois do rótulo. O preço novo: depois do rótulo do telefone, os grupos ligados por
    esses sinais que somam de 8 a 13 dígitos saem como telefone ("contato 1000 | 2000"). O que ficou sem pegar por
    escolha está na lista da "Máscara do pedido".
99. Na quarta correção da máscara (a verificação 1 da máscara achou três graves: o código, CNES, agenda, CBO, CID ou
    sala, ligado por " - ", "–" ou "/" à data, ao ano ou ao intervalo virava CPF, CNS ou telefone e sumia do pedido; o
    telefone ou o CNS ao lado da data, do ano ou da quantidade juntava o vizinho, com o tipo e o valor errados, e o
    celular voltaria no filtro de CPF; e o fixo com o DDD entre parênteses ou o +55 cujas metades parecem anos ia sem
    máscara): a data ao lado de um número é sempre data, e o número termina antes dela (sai a leitura da data que
    continua o número, da decisão 98; só os dois dígitos que fecham um CPF no formato colado à data, ou um documento
    válido, vão com ele), e a hora e o código da CID também ficam fora da leitura dos números. "CNES", "CBO", "agenda" e
    "sala" são rótulos de código: o código não é telefone e não entra na reserva, e o telefone escrito depois dele
    continua virando marcador. A reserva não usa o grupo que é um ano. A divisão do número em trechos respeita os
    separadores (o trecho que junta grupos por " - ", " / " ou pela quebra de linha não se liga mais forte a um
    vizinho), e o ano dentro de um telefone não conta como dígito mascarado; empatadas, ganham a que deixa o ano fora
    dos telefones ("969 1234 5678 3268-2026": o CNS e o ano) e, depois, a de trechos de grupos ligados mais forte entre
    si que aos vizinhos. Dois anos depois do DDD entre parênteses ou do +55 são telefone, também sem o rótulo. Dos
    menores, corrigidos: o mês em mm/aa e o mês seguido de " - " e de uma quantidade; "C.P.F.", "CPF do paciente" e o
    ponto com espaço dos dois lados entre os grupos; "telefones" e os outros itens da lista depois do rótulo do
    telefone; os anos e o horário sem os dois-pontos depois do rótulo do telefone e "código no sistema anterior"; o
    rótulo colado ao e-mail; e duas regressões da decisão 98 (o CPF de dígito errado com espaços seguido de " / " e uma
    data, e o DDD do celular colado à data, que ficava fora do marcador). O aviso da tela passou a contar a máscara do
    texto como vai à API. Ficam no preço da dúvida "metas de 1000 2000 3000", o telefone seguido de um código ou de uma
    quantidade que completa 11 ou 15 dígitos e o CNS que começa como o DDD e o 9 do celular seguido de um código de 4
    dígitos; e, na lista do que não pega, o ponto seguido de espaço entre os grupos ("384. 127. 905-98"), o CPF de
    dígito errado cujos dois últimos dígitos começam uma data ("073 385 950 01/2026") e o DDD do celular que também
    fecha a data de antes ("01/03/47 9 4053-8609").
100. Na quinta correção da máscara (a verificação 2 da máscara achou dois graves: o rótulo do código seguido do
     qualificador do paciente, como em "agenda do paciente 98765-4321" ou "Faltas na agenda, paciente 98765-4321",
     engolia o telefone e o CPF e o CNS de dígito errado do paciente, que iam sem máscara ao provedor e sem aviso na
     tela, regressão da decisão 99; e, depois do rótulo do telefone, o celular colado com o DDD que por acaso fecha um
     CPF válido virava [CPF_1], e o valor só voltaria no filtro do CPF): o rótulo do código alcança só o código dele, e
     o qualificador da pessoa ou do telefone encerra o alcance (o número depois dele se lê com o rótulo dele ou sem
     nenhum); o telefone que começa pelo DDD marcado também vira marcador logo depois do rótulo do código. Depois do
     rótulo do telefone, o celular com o DDD colado é telefone mesmo com o dígito do CPF certo; depois de "CPF" e sem
     rótulo, continua CPF, e o fixo com o 0 da discagem também. Dos menores, corrigidos: o telefone cujo último grupo
     parece um ano, colado à data ou à hora seguinte, sai inteiro no marcador, e a data fica (com o DDD, com mais de 8
     dígitos ou depois do rótulo do telefone); na divisão dos grupos, o ano logo depois do DDD marcado ou separado dele
     por espaço é a primeira metade do número, o espaço antes do parêntese do grupo seguinte liga fraco, e o telefone
     com o DDD marcado deixa o vizinho de fora em vez de virar documento com ele; o "+55" não entra no documento que
     fecha com o dia da data; sem rótulo, o CPF de dígito errado em 4-4-3 com o primeiro grupo de ano volta a ser CPF
     quando os dois primeiros grupos fecham um fixo ("2015 3344 725"); e a faixa de quantidades redondas depois de
     "contato", "contatos" ou "recados" ("12000 - 15000") não é telefone (o exemplo da decisão 98, "contato 1000 |
     2000", agora fica como veio; "contato 3000 | 4000", com cara de fixo, continua telefone). O CNES ou o CBO seguido
     do ano sem o rótulo do código ("3794130 - 2026", "225125 2026") continua saindo como telefone, agora escrito no
     preço da dúvida: o telefone com o DDD colado à primeira metade e a segunda que parece um ano se escreve igual
     ("6398765 2026"), e ler esse formato como código deixaria esse telefone sem máscara. A reserva continua mascarando
     o número com o DDD marcado fora dos formatos ("(63) 987-654-321" sai como CPF). Ficam na lista do que não pega o
     número com cara de telefone logo depois do rótulo do código sem o qualificador ("agenda 98765-4321", "CNES:
     3212-3456": é o código), o fixo de 8 dígitos sem o DDD e sem o rótulo colado à data que começa por um número
     de 01 a 12 ("3212-2010-01/03", que se escreve como "vagas 2781-2019-03/08") e o telefone cujo resto depois do ano
     não é data sozinho ("94053-2015-01-03"). Os casos da verificação viraram testes regulares (`C6M3V-*`, em
     `packages/shared/test/relatorios-ia.test.ts`), que falham no código de antes, menos o do CNES e do CBO com o ano,
     que escreve o preço da dúvida. A verificação 3 da máscara achou 13 menores e nenhum grave (5 efeitos colaterais
     desta correção e 8 que já existiam, entre eles as grafias que as correções do telefone que termina no ano, do CPF
     em 4-4-3 e da faixa de quantidades redondas não alcançam: "celular 1499687-1979-12/06/2026" vai como veio mesmo com
     o DDD e o rótulo do telefone, e "contatos 12.000 - 15.000", com o ponto de milhar, sai telefone), aceitos e
     escritos no preço da dúvida e na lista do que não pega da "Máscara do pedido", com testes regulares (`C6M4V-*`) que
     afirmam a saída de hoje; o código da máscara não mudou depois dela.

Decisões da entrega 7 (pendências da equipe, 22/12/2026):

101. O PDF dos relatórios cabe na memória pela folha compactada e pelo teto do peso (PENDENCIAS-178; detalhes e medidas
     em "O peso do PDF e a memória"). A folha pronta vira os bytes comprimidos, e os operadores do pdf-lib saem da
     memória; foi adotada porque passou no critério da equipe: o heap retido por unidade caiu de uns 2,1 KB para uns
     0,03 KB no AG02 do ano (mais de 3 vezes), o texto de cada folha e o número de folhas ficaram iguais aos de antes no
     AG02, no AG09 e no construtor, e as suítes passam. A recusa é pelo peso, não pelas linhas: `TETO_PESO_PDF` =
     200.000, com a conta: dois terços do orçamento de 150 MB de um PDF (100 MB) ÷ 0,5 KB por unidade (o pior caso
     medido, as folhas só com o cabeçalho do grupo, no pico, com o lixo) = 204.800. O teto de 30.000 linhas continua. A
     recusa traz o `motivo` (`'linhas'` no teto das linhas; `'peso'`; `'paginas'` quando só os grupos passam do teto ou
     a proporção fica abaixo de uma linha, com `teto` 0), e a mensagem aponta o XLSX e o CSV. Um PDF por vez no processo
     inteiro (todas as instituições), com o prazo de 60 s contando a espera; por instituição, continuam 2 relatórios. O
     desenho cede a vez ao laço de eventos a cada 100 linhas, grupos ou folhas (o motor já esperava o escritor). A vez
     do processo é tomada antes da vaga da instituição (o `arquivo()` fica fora da vaga): o PDF que espera a vaga da
     própria instituição segura a vez de todas, até os 60 s, e a fila do processo não tem limite de PDFs por
     instituição. Risco registrado na revisão da entrega 7: sem limite de pedidos nas rotas de relatórios, quem enche a
     fila da própria instituição (com exportações em XLSX, por exemplo) e pede um PDF barra os PDFs das outras
     instituições, até 60 s a cada pedido (na demonstração, a senha é pública e o processo é o mesmo da UNIRG). Fica
     para a equipe decidir (pendência da entrega 7): tomar a vez do processo depois da vaga da instituição e antes da
     transação, com a contrapartida de o PDF que espera a vez ocupar uma vaga da instituição (com 2 PDFs na espera, a
     tela dela espera também), e deixar no máximo 1 PDF por instituição na fila do processo.
102. A aba Totais do XLSX escreve o grupo sem valor com o texto do `semValor` (PENDENCIAS-181), pelo critério do PDF
     (nenhum campo do cabeçalho do nível com valor, `textoDasPartes(...).temValor`), na coluna do campo do nível, na
     linha do grupo e nas dos grupos de dentro dele, sem o texto fixo do começo do cabeçalho, que a coluna já tem no
     título ("Sem profissional", e não "Profissional: Sem profissional"); o código fica vazio. Com o critério do PDF, o
     cabeçalho com outro campo com valor (o código, ou um campo de fora que o cabeçalho repete) não ganha o texto, como
     no PDF.
103. Repetir um relatório fixo pelo histórico traz todos os filtros (PENDENCIAS-179), sem guardar os valores do
     formulário: `formularioDaExecucao(definicao, especificacao)` faz o caminho de volta do `aplicarFormulario` a
     partir da especificação normalizada de `report_runs`. Os filtros fixos da definição saem antes; cada filtro volta
     ao seu campo; o vazio volta vazio (a lista sem escolha é "qualquer", e não o padrão); o campo com máscara volta só
     com os dígitos (a normalização tirou a máscara). `completo: false` quando a execução tem o que a definição de hoje
     não tem (um filtro novo, um campo que saiu, outra fonte, o período noutro campo): o formulário abre com o que
     voltou e avisa, até "Voltar aos padrões". O escolhido que não está na lista de quem repete aparece como "Item fora
     da sua lista", com o aviso no próprio campo (na revisão da entrega 7, o aviso saiu do alto do formulário para o
     campo: é calculado na mesma passada que o nome dos escolhidos, sem efeito, e o teste da tela o confere). A limpeza
     futura do prazo de guarda de `report_runs` (LGPD) precisa marcar a execução cuja especificação foi mascarada, e a
     repetição a trata como incompleta: o valor mascarado nunca volta a um filtro ("Dado pessoal em `report_runs`").
104. O logotipo da instituição sai no cabeçalho do PDF dos relatórios (PENDENCIAS-116). Fica numa tabela de uma linha no
     banco da instituição (`institution_logo`, `0042`), e não no `tenants.settings` do master, que é lido inteiro a cada
     resolução do catálogo (cache de 60 s) e não foi feito para guardar arquivo. A gestão troca o logotipo em
     Administração > Instituição (`parametros.gerir`, que só o GESTOR tem). Com a tela, o "Quem" da pendência passa da
     equipe para a gestão da UNIRG, e a equipe ajuda se pedirem. A crítica propôs uma opção menor: só a equipe, por
     `PUT` e `DELETE /platform/tenants/:id/logo`, sem tela, como hoje se liga a IA. Ela foi comparada e descartada: o
     logotipo é da instituição, e cada troca dependeria da equipe; a tela custa uma aba e um componente. O arquivo é PNG
     ou JPEG, de até 300 KB e até 600 pixels no lado maior. O pdf-lib abre o PNG a cada PDF (no desenho: 600 × 600 custa
     uns 0,11 s e 7 MB fora do heap; 2.000 × 2.000, 0,6 s e 76 MB), e 600 pixels em 110 pt dão uns 390 dpi. Os dois
     limites não seguram o PNG cujos dados descomprimem muito além das linhas: um PNG de menos de 290 KB, com 600 × 600
     pixels e 290 milhões de bytes de dados, passa no pdf-lib e custava de 0,8 a 1,1 s a cada PDF (0,04 s o normal),
     dentro da vez do PDF no processo (decisão 101). Por isso a conferência descomprime os dados uma vez, no envio, e
     recusa os que passam do tamanho que o IHDR declara. Na revisão da entrega 7, a mesma falta de limites do leitor de
     PNG do pdf-lib apareceu na estrutura do arquivo, e a conferência passou a recusar o que um logotipo não usa: os
     pedaços da animação (APNG: acTL, fcTL e fdAT; o pdf-lib abre o quadro do fcTL na largura e na altura dele e
     descomprime o fdAT até o fim, e um arquivo de 342 bytes com um quadro de 11.000 × 11.000 levava 8 s e uns 460 MB a
     cada PDF); a paleta acima de 256 cores (o pdf-lib a percorre a cada hIST: 150 KB de paleta com 12.000 hIST levavam
     18 s a cada PDF); o segundo IHDR (o pdf-lib usa o último: um de 4.000 × 4.000 custava 0,9 s e uns 130 MB no envio,
     antes da recusa); e o arquivo sem o IEND no fim (sem ele, um tEXt sem o byte nulo no fim do arquivo deixava o
     pdf-lib num laço sem fim, que travava o processo inteiro já no envio). Os PNG de um programa de imagem (com paleta,
     transparência, entrelaçamento, 16 bits ou perfil ICC) continuam aceitos. A prévia da tela mostra a imagem como o
     PDF a desenha, sem girar pela orientação do EXIF (também correção da revisão). No cabeçalho, só as linhas que
     começam acima da base do logotipo ficam ao lado dele, recuadas (correção da crítica ao desenho, que recuava todas):
     os filtros, sempre abaixo, não perdem até 118 pt de largura nem passam a ser cortados (com a lista inteira mandada
     para a 1ª página) mais vezes. O upsert e a trilha vão na mesma transação; o modelo é `documents.controller.ts`, e
     não o `updateSecurity`, que grava no master e registra a trilha depois, noutra transação. Os documentos clínicos (a
     guia, a receita e o atestado) ficam para depois, com a mesma tabela. Na revisão do conjunto da entrega 7, o JPEG
     passou a ser gravado limpo: ele vai cru para cada PDF, e o EXIF de uma foto de celular (a localização e o
     aparelho), o XMP (o autor), os comentários e o que vem depois do EOI iam junto em todo relatório, a quem o
     recebesse. A conferência regrava o arquivo só com o que a decodificação usa; a tela mostra o tamanho do arquivo
     limpo, e a resposta da API e a trilha levam o tamanho e o sha256 dele. Os dados da imagem não são decodificados (o
     Node não tem leitor de JPEG, e um pacote só para isso não se paga): o JPEG com os dados estragados passa e sai
     estragado no PDF, como a gestão o enviou.
