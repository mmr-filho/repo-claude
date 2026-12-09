# Relatórios (motor de relatórios da Fase 1)

Motor único para os relatórios do OmniSaúde: **relatórios prontos** (os AG do sistema anterior entram como definições
registradas), **modelos salvos** pelos usuários, o **construtor** para quem pode montar o próprio relatório e, depois, a
**IA** que monta a especificação a partir de uma pergunta. Substitui os relatórios do "Gestão da Saúde" do Assessor
Público ([Fase 1](FASE-1.md)).

Este documento é o **contrato** do motor: especificação, catálogo, escopo, rotas, permissões, auditoria, exportação,
relatórios fixos, modelos salvos e a migração `0035_relatorios`. O código do contrato está em
`packages/shared/src/relatorios.ts` (tipos, esquemas zod e regras puras, com testes). O compilador, a execução, a
exportação, a migração e a tela são das etapas seguintes, que trabalham em paralelo a partir deste documento e desse
arquivo. O BI (`/bi`) continua como está: o motor reaproveita peças dele (pool só de leitura, `validateBiQuery`), sem
mudar o comportamento.

> **Nada de dado real aqui.** Os PDFs do legado têm dados de pacientes: não entram no repositório (que é público), nem
> trechos deles. As seções dos AG abaixo descrevem só a estrutura. Os testes usam dados sintéticos (CPF com dígitos
> calculados, nomes e ids inventados).

| Parte                                                                                                                      | Onde                                                                              | Etapa     |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------- |
| Contrato: especificação, catálogo, validação, layout, fixos, formatação, CSV, erros, rotas, tipos das respostas, auditoria | `packages/shared/src/relatorios.ts` (exportado em `packages/shared/src/index.ts`) | esta      |
| Permissões `relatorios.*`                                                                                                  | `packages/shared/src/roles.ts`                                                    | esta      |
| Testes do contrato e rascunhos dos AG                                                                                      | `packages/shared/test/relatorios.test.ts`                                         | esta      |
| Banco: tabelas `report_models` e `report_runs`, views `bi.rel_*`, grants e índices                                         | migração `0035_relatorios` e `schema.prisma`                                      | API       |
| API: catálogo SQL, compilador, execução, exportação, modelos, histórico                                                    | `apps/api/src/modules/relatorios`                                                 | API       |
| Tela: abas Relatórios e Relatórios Personalizados (com busca), construtor, resultado, histórico                            | `apps/web/src/app/relatorios` e `apps/web/src/components/relatorios`              | web       |
| Definições dos AG02 a AG09                                                                                                 | `RELATORIOS_FIXOS` (hoje vazio)                                                   | entrega 4 |
| IA que monta a especificação                                                                                               | `apps/api/src/modules/relatorios` + `packages/ai-engine`                          | entrega 6 |

## Visão geral

```
especificação (JSON v1) ──► validarEspecificacao(spec, catalogoPermitido(permissões), { hoje })
                              │  erros com código e caminho (400/403) ─► tela mostra no campo; IA corrige
                              ▼
                       especificação normalizada ──► compilador (API): SQL parametrizado, só com o SQL do catálogo
                                                        │  + filtro de escopo (unidade da sessão ou rede)
                                                        ▼
                     pool só de leitura (omni_bi, réplica) ─ BEGIN READ ONLY ─ statement_timeout ─ teto de linhas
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

| Propriedade               | Regra                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`                       | Sempre `1` (`VERSAO_ESPECIFICACAO`). Uma mudança incompatível cria a `v: 2` com conversão dos modelos salvos; a `v: 1` nunca muda de sentido.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `fonte`                   | Chave de `FONTES_RELATORIO`: `pessoas`, `agendamentos`, `vagas`, `atendimentos`, `encaminhamentos`, `conferencia`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `modo`                    | `analitico` (padrão: uma linha por registro, com colunas) ou `sintetico` (uma linha por grupo do último nível; as colunas não entram e, sem totalizador, entra a contagem `quantidade`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `colunas`                 | Até 40, sem repetir; `rotulo` troca o título (até 80). Obrigatório no analítico.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `filtros`                 | Até 20. **E** entre filtros; **OU** entre os valores do mesmo filtro (até 50). `diferente` e `nao_contem` = nenhum dos valores.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `periodo`                 | Absoluto (`de` e `ate` AAAA-MM-DD, inclusive) ou relativo (`unidade` dia, semana, mês ou ano; `de` e `ate` deslocamentos inclusive: mês passado = `mes`, -1, -1; últimos 7 dias = `dia`, -6, 0; a semana vai de segunda a domingo). `campo`: um de `camposPeriodo` da fonte (padrão `campoPeriodo`). Obrigatório nas fontes com `periodoObrigatorio`. Até 2 anos (732 dias). Datas no fuso da instituição.                                                                                                                                                                                                                                                                                      |
| `agrupamentos`            | Até 4 níveis, campos com `agrupa`, sem repetir. `granularidade` (dia, mês, ano) só em data. `exibir` (até 4): campos mostrados junto no cabeçalho (`<código> <nome>`), que também entram no agrupamento. `incluirVazios`: só no grupo pela data do período (todos os dias, meses ou anos do período, mesmo sem linha). `rotulo` troca o nome do nível.                                                                                                                                                                                                                                                                                                                                          |
| `totalizadores`           | Até 12, com `id` próprio (minúsculas sem acento, números e `_`, começando por letra, até 40; não pode ser chave de campo). Funções: `contagem` (sem campo), `contagem_distinta`, `soma`, `media`, `minimo`, `maximo` (conforme `FUNCOES_POR_TIPO`) e `derivado` (`operacao` subtracao, adicao, divisao ou percentual entre dois totalizadores simples). `condicoes` (até 4, E entre elas, mesmas regras dos filtros) fazem a contagem condicional. Valem em cada grupo (subtotal), no total geral e, no sintético, em cada linha. Mínimo e máximo de data, data e hora ou hora dão a data ou a hora (`tipoDoTotalizador`), não número, e não entram no `derivado`, que só usa totais numéricos. |
| `subtotais`, `totalGeral` | Padrão `true` (sem grupo, `subtotais` vira `false`). No sintético sem grupo, o resultado é só o total geral: `totalGeral: false` é recusado (`SEM_COLUNAS`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ordenacao`               | Até 6. Analítico: campos com `ordena` (não totalizador). Sintético: campos de grupo ou ids de totalizador. O desempate final é sempre a identificação da linha (estável).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `limite`                  | 1 a 200.000: só as N primeiras linhas na ordenação (no sintético, as N primeiras linhas do último nível). Os totais são das linhas que entram.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

**Normalização** (`normalizarEspecificacao`, idempotente; é o que o modelo salvo, o histórico e o compilador guardam e
recebem, tipo `EspecificacaoNormalizada`): todas as propriedades presentes, rótulos sem espaço sobrando (vazio vira
`null`), valores de lista sem repetição, máscara tirada dos números (CPF, CNS, telefone, CEP), período com o campo,
granularidade `dia` por padrão nas datas, `quantidade` no sintético sem totalizador, colunas vazias no sintético.

**Validação** (`validarEspecificacao(entrada, fontes, { hoje })`): devolve a normalizada e avisos, ou **todos** os erros
(`ErroEspecificacao { codigo, caminho, mensagem }`), com o caminho do item (`filtros.1.valores.0`) para a tela marcar o
campo e a IA corrigir. Códigos (`CODIGOS_ERRO_ESPECIFICACAO`): `ESQUEMA`, `FONTE_DESCONHECIDA`, `FONTE_NAO_PERMITIDA`,
`CAMPO_DESCONHECIDO`, `CAMPO_NAO_PERMITIDO` (existe, o papel não vê), `CAMPO_INDISPONIVEL` (pendente de entrega),
`CAMPO_REPETIDO`, `OPERADOR_INVALIDO`, `VALOR_INVALIDO`, `QUANTIDADE_VALORES`, `QUANTIDADE_EXCEDIDA`, `ENTRE_INVERTIDO`,
`PERIODO_OBRIGATORIO`, `PERIODO_INVALIDO`, `PERIODO_LONGO`, `CAMPO_NAO_AGRUPA`, `GRANULARIDADE_INVALIDA`,
`VAZIOS_NAO_SUPORTADOS`, `TOTALIZADOR_INVALIDO`, `TOTALIZADOR_REPETIDO`, `ORDENACAO_INVALIDA`, `SEM_COLUNAS`,
`LIMITE_INVALIDO`, `ROTULO_INVALIDO`, `LAYOUT_INVALIDO`, `DEFINICAO_INVALIDA`. `erroDaValidacao` diz como a API
responde: falta de acesso vira 403 (`FONTE_NAO_PERMITIDA` ou `CAMPO_NAO_PERMITIDO`), o resto 400
`ESPECIFICACAO_INVALIDA`, sempre com a lista nos detalhes.

Limites em `LIMITES_RELATORIO`; período resolvido por `resolverPeriodo(periodo, hoje)`; atalhos da tela em
`PERIODOS_RAPIDOS` (hoje, ontem, amanhã, últimos 7 e 30 dias, esta semana, semana passada, próxima semana, este mês, mês
passado, próximo mês, últimos 12 meses, este ano, ano passado); descrição em português por `descreverPeriodo` e
`descreverFiltros` (vai no cabeçalho do PDF e da tela).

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
a entrega trouxer o dado: basta tirar a `pendencia` do campo e pôr o SQL no mapa da API.

### Campos de unidade, profissional, especialidade e paciente

Repetidos em várias fontes, com a mesma forma:

| Campos                                                                                      | Tipo                                          | Sensível | Origem                                                                                           |
| ------------------------------------------------------------------------------------------- | --------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------ |
| `<unidade>` (`unidade`, `unidade_realizadora`, `unidade_solicitante`, `unidade_executante`) | referência (lista `unidades`)                 | —        | `units.id` (filtro e grupo), `units.name` (exibição e ordem)                                     |
| `<unidade>_cnes`                                                                            | código (agrupa)                               | —        | `units.cnes`                                                                                     |
| `<unidade>_codigo`                                                                          | código                                        | —        | **pendente (entrega 2)**: código da unidade no sistema anterior                                  |
| `profissional` (e `profissional_solicitante`)                                               | referência (lista `profissionais`)            | —        | `users.id`; exibição `coalesce(users.social_name, users.name)`                                   |
| `profissional_codigo`                                                                       | código                                        | —        | **pendente (entrega 2)**                                                                         |
| `especialidade`                                                                             | enumeração aberta (sugestões `CBO_SUGESTOES`) | —        | CBO de 6 dígitos (o rótulo vem do catálogo; fora da lista, o código)                             |
| `cbo`                                                                                       | código                                        | —        | o mesmo CBO                                                                                      |
| `paciente`                                                                                  | texto (totaliza: contagem distinta)           | pessoal  | `coalesce(patients.social_name, patients.name)`; busca por `name_key` ou `social_name_key`       |
| `paciente_codigo`                                                                           | código                                        | pessoal  | `patients.legacy_code` (vazio no cadastro feito no OmniSaúde)                                    |
| `prontuario` (só agendamentos)                                                              | código                                        | pessoal  | **pendente (entrega 2)**: prontuário do sistema anterior                                         |
| `paciente_cpf`, `paciente_cns`                                                              | código (máscara)                              | pessoal  | `patients.cpf`, `patients.cns`                                                                   |
| `paciente_sexo`, `paciente_data_nascimento`                                                 | enumeração, data                              | pessoal  | `patients.sex`, `patients.birth_date`                                                            |
| `paciente_idade`, `paciente_faixa_etaria`                                                   | número (anos), enumeração (`FAIXAS_ETARIAS`)  | pessoal  | idade completa na data do registro (data local do agendamento, do atendimento ou da solicitação) |
| `paciente_telefone`, `paciente_telefone_fixo` (só agendamentos)                             | texto (máscara)                               | pessoal  | `patients.phone`, `patients.landline_phone`                                                      |
| `paciente_municipio`, `paciente_uf`                                                         | texto, código (agrupam)                       | pessoal  | `patients.city`, `patients.uf`                                                                   |

### Fonte `pessoas` (Pessoas)

- Permissão: `paciente.cadastrar`, `paciente.unificar` ou `prontuario.ler` (as da lista de Pessoas,
  `GET /patients/lista`). Escopo: **rede** (cadastro da rede, como a tela). Tela equivalente: Pessoas (`/pessoas`).
- Período opcional: `cadastrado_em` (padrão), `atualizado_em`, `data_obito`.
- View `bi.rel_pessoas`: `patients` sem os unificados (`merged_into_id is null`).

| Campo                                          | Tipo                                | Sensível | Origem (`patients`)                                                                            |
| ---------------------------------------------- | ----------------------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `codigo`                                       | código                              | —        | `legacy_code`                                                                                  |
| `nome`, `nome_civil`, `nome_social`            | texto                               | pessoal  | `coalesce(social_name, name)`, `name`, `social_name` (busca por `name_key`, `social_name_key`) |
| `cpf`, `cns`                                   | código (máscara)                    | pessoal  | `cpf`, `cns`                                                                                   |
| `data_nascimento`, `idade`, `faixa_etaria`     | data, número, enumeração            | pessoal  | `birth_date`; idade completa hoje (fuso da instituição)                                        |
| `sexo`, `raca_cor`                             | enumeração                          | pessoal  | `sex`, `raca_cor` (`RACA_COR`)                                                                 |
| `nome_mae`                                     | texto                               | pessoal  | `mother_name` (busca por `mother_name_key`)                                                    |
| `telefone`, `telefone_fixo`, `telefone_recado` | texto (máscara; contém, começa com) | pessoal  | `phone`, `landline_phone`, `message_phone`                                                     |
| `municipio`, `uf`, `municipio_ibge`, `bairro`  | texto, código (agrupam)             | pessoal  | `city`, `uf`, `ibge_code`, `district`                                                          |
| `situacao_cadastro`                            | enumeração                          | —        | `status`                                                                                       |
| `falecido`, `data_obito`                       | booleano, data                      | pessoal  | `deceased_at is not null`, `deceased_at::date` (guardada à 00:00 UTC)                          |
| `bolsa_familia`                                | booleano                            | pessoal  | `bolsa_familia`                                                                                |
| `sistema_origem`                               | enumeração (`SISTEMA_LEGADO`)       | —        | `legacy_source`                                                                                |
| `cadastrado_em`, `atualizado_em`               | data e hora                         | —        | `created_at`, `updated_at`                                                                     |

### Fonte `agendamentos` (Agendamentos)

- Permissão: `agenda.ler`. Escopo: `unidade_realizadora` (a unidade da agenda, `appointments.unit_id`). Tela
  equivalente: Agenda (`/agenda`).
- Período obrigatório: `data_agendada` (padrão), `marcado_em` (data de digitação), `confirmado_em`, `cancelado_em`.
- View `bi.rel_agendamentos`: `appointments` com `schedules`, `units`, `users` (profissional e quem marcou), `patients`,
  o agendamento anterior (`rescheduled_from_id`), o atendimento aberto na chegada (`encounters.appointment_id`, o mais
  recente) e a solicitação da regulação atendida (`regulation_requests.appointment_id`). Sem `appointments.notes`.

| Campo                                                                             | Tipo                                      | Sensível                                                                                | Origem                                                                                          |
| --------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `data_agendada`, `hora_inicial`, `hora_final`, `data_hora_agendada`, `dia_semana` | data, hora, hora, data e hora, enumeração | —                                                                                       | `starts_at`, `ends_at` no fuso da instituição                                                   |
| `situacao`                                                                        | enumeração                                | —                                                                                       | `status` (`ATENDIDO` aparece como "Chegou", como na agenda)                                     |
| `tipo`                                                                            | enumeração                                | —                                                                                       | `kind` (primeira consulta, retorno)                                                             |
| `unidade_realizadora`, `_cnes`                                                    | referência, código                        | —                                                                                       | `unit_id`                                                                                       |
| `unidade_realizadora_codigo`                                                      | código                                    | —                                                                                       | **pendente (entrega 2)**                                                                        |
| `unidade_solicitante`, `_cnes`, `_codigo`                                         | referência, código                        | —                                                                                       | **pendente (entrega 2)**: o agendamento não guarda quem pediu                                   |
| `profissional`, `profissional_codigo` (pendente)                                  | referência, código                        | —                                                                                       | `professional_id`                                                                               |
| `especialidade`, `cbo`                                                            | enumeração aberta, código                 | —                                                                                       | `schedules.cbo`                                                                                 |
| `agenda`                                                                          | referência (lista `agendas`)              | —                                                                                       | `schedules.id` / `schedules.name`                                                               |
| `agenda_codigo`, `agendamento_codigo`                                             | código                                    | —                                                                                       | **pendentes (entrega 2)**                                                                       |
| campos do paciente (com telefones e prontuário pendente)                          |                                           | pessoal                                                                                 | `patient_id`                                                                                    |
| `marcado_por`                                                                     | referência (lista `usuarios`)             | —                                                                                       | `created_by`                                                                                    |
| `marcado_por_cpf`                                                                 | código (máscara)                          | pessoal; pede `auditoria.ler` ou `cadastros.profissionais` (no lugar de `paciente.ler`) | `users.cpf` de `created_by`                                                                     |
| `marcado_em` ("Data de digitação"), `confirmado_em`, `cancelado_em`               | data e hora                               | —                                                                                       | `created_at`, `confirmed_at`, `cancelled_at`                                                    |
| `canal_confirmacao`                                                               | enumeração aberta                         | —                                                                                       | `confirmation_channel`                                                                          |
| `motivo_cancelamento`                                                             | texto                                     | pessoal                                                                                 | `cancel_reason`                                                                                 |
| `remarcacao`, `remarcado_de`                                                      | booleano, data e hora                     | —                                                                                       | `rescheduled_from_id is not null`; `starts_at` do anterior                                      |
| `remarcado_por`, `motivo_remarcacao`, `canal_remarcacao`                          | referência, texto, enumeração             | —                                                                                       | **pendentes (entrega 2)**                                                                       |
| `chegada_registrada`                                                              | booleano                                  | —                                                                                       | há atendimento ligado ou `status = 'ATENDIDO'`                                                  |
| `atendimento_situacao`                                                            | enumeração                                | —                                                                                       | `encounters.status` do atendimento ligado                                                       |
| `atendimento_codigo`                                                              | código                                    | —                                                                                       | **pendente (entrega 3)**                                                                        |
| `executado`                                                                       | booleano                                  | —                                                                                       | atendimento ligado com `status = 'ENCERRADO'` (até a entrega 3 definir o atendimento realizado) |
| `nao_compareceu`                                                                  | booleano                                  | —                                                                                       | `status = 'FALTOU'`                                                                             |
| `veio_da_regulacao`, `protocolo_regulacao`                                        | booleano, código                          | —                                                                                       | solicitação com `appointment_id` deste agendamento                                              |

### Fonte `vagas` (Vagas e cotas)

- Permissão: `agenda.ler`. Escopo: `unidade` (`schedules.unit_id`). Tela equivalente: Agenda, aba Agendas (grade e vagas).
- Período obrigatório: `data`.
- Uma linha por **agenda, data e turno da grade semanal**: views `bi.rel_agenda_turnos` (`schedule_rules` com
  `schedules`, `units`, `users`) e `bi.rel_agenda_bloqueios` (`schedule_blocks`: agenda, início e fim, sem o motivo). O
  `FROM` da fonte é SQL fixo da API: `generate_series` das datas do período × turnos do dia da semana, com as
  utilizadas contadas em `bi.rel_agendamentos` pela mesma regra da agenda (`slots()` do agendamento: situações ativas
  `AGENDADO`, `CONFIRMADO`, `ATENDIDO`, `FALTOU`, início dentro do turno, no fuso, por tipo).

| Campo                                                                    | Tipo                           | Origem                                                                           |
| ------------------------------------------------------------------------ | ------------------------------ | -------------------------------------------------------------------------------- |
| `data`, `dia_semana`                                                     | data, enumeração               | a data gerada no período                                                         |
| `turno`, `hora_inicial`, `hora_final`                                    | texto ("07:00 às 11:00"), hora | `schedule_rules.start_time`, `end_time`                                          |
| `unidade`, `_cnes`, `_codigo` (pendente)                                 | referência, código             | `schedules.unit_id`                                                              |
| `agenda`, `agenda_ativa`, `agenda_codigo` (pendente)                     | referência, booleano, código   | `schedules.id`, `name`, `active`                                                 |
| `profissional`, `profissional_codigo` (pendente), `especialidade`, `cbo` |                                | `schedules.professional_id`, `schedules.cbo`                                     |
| `cotas_primeira`, `cotas_retorno`, `cotas`                               | número                         | `first_visit_quota`, `return_quota`, a soma                                      |
| `utilizadas_primeira`, `utilizadas_retorno`, `utilizadas`                | número                         | agendamentos ativos no turno, por tipo                                           |
| `restante`                                                               | número                         | `cotas - utilizadas` (negativo com encaixe além da cota)                         |
| `horarios`                                                               | número                         | horários que cabem no turno pela `slot_minutes` da agenda                        |
| `bloqueado`                                                              | booleano                       | há bloqueio da agenda cruzando o turno (o bloqueio não desconta cota, como hoje) |
| `unidades_solicitantes`                                                  | texto                          | **pendente (entrega 2)**: cota por unidade solicitante                           |

Todos administrativos. Identificação da linha (desempate): turno e data.

### Fonte `atendimentos` (Atendimentos)

- Permissão: `agenda.ler` ou `prontuario.ler`. Escopo: `unidade` (`encounters.unit_id`). Tela equivalente: Agenda
  (chegada) e Atendimentos. Sem `prontuario.ler`, só os campos administrativos (o desfecho, o CID e a classificação de
  risco somem); nenhum texto clínico em caso nenhum.
- Período obrigatório: `data` (início, padrão) ou `fim`.
- View `bi.rel_atendimentos`: `encounters` com `units`, `patients`, o responsável (`users`), quem abriu, o agendamento e a
  agenda (quando veio da chegada), a lotação do responsável na unidade (`user_assignments`, para o CBO sem agenda) e a
  última classificação de risco (`triages.risk_color`).

| Campo                                                                | Tipo                                  | Sensível    | Origem (`encounters`)                                                          |
| -------------------------------------------------------------------- | ------------------------------------- | ----------- | ------------------------------------------------------------------------------ |
| `data`, `hora`, `inicio`, `fim`, `duracao_min`                       | data, hora, data e hora, número (min) | —           | `started_at`, `ended_at` no fuso                                               |
| `unidade`, `_cnes`, `_codigo` (pendente)                             |                                       | —           | `unit_id`                                                                      |
| `tipo`, `situacao`                                                   | enumeração                            | —           | `kind`, `status`                                                               |
| `profissional`, `profissional_codigo` (pendente)                     |                                       | —           | `responsible_id`                                                               |
| `especialidade`, `cbo`                                               |                                       | —           | `schedules.cbo` (agendado) ou `user_assignments.cbo` do responsável na unidade |
| `agendado`, `agendamento_data_hora`, `agendamento_codigo` (pendente) | booleano, data e hora, código         | —           | `appointment_id`, `appointments.starts_at`                                     |
| campos do paciente (sem telefones)                                   |                                       | pessoal     | `patient_id`                                                                   |
| `registrado_por`                                                     | referência                            | —           | `created_by`                                                                   |
| `atendimento_codigo`                                                 | código                                | —           | **pendente (entrega 3)**                                                       |
| `desfecho`, `cid_principal`, `classificacao_risco`                   | enumeração, código, enumeração        | **clínico** | `outcome`, `main_cid`, `triages.risk_color` (a última)                         |

### Fonte `encaminhamentos` (Encaminhamentos)

- Permissão: `regulacao.ler`. Escopo: `unidade_solicitante` (`regulation_requests.unit_id`); quem tem
  `regulacao.regular` vê a rede, como na tela da regulação. Tela equivalente: Regulação (`/regulacao`).
- Período obrigatório: `solicitado_em` (padrão), `decidido_em`, `agendado_para`, `encerrado_em`.
- View `bi.rel_encaminhamentos`: `regulation_requests` com `units` (solicitante e executante), `regulation_providers`,
  `users` (solicitante e regulador) e `patients`. **Sem** `clinical_summary`, `criteria`, `priority_justification`,
  `decision_reason` e `protocol_issues`.

| Campo                                                                       | Tipo                                  | Sensível    | Origem (`regulation_requests`)                                                 |
| --------------------------------------------------------------------------- | ------------------------------------- | ----------- | ------------------------------------------------------------------------------ |
| `protocolo`, `tipo`, `especialidade`                                        | código, enumeração, enumeração aberta | —           | `protocol`, `kind`, `specialty` (`ESPECIALIDADES` e `PROCEDIMENTOS_REGULADOS`) |
| `procedimento_codigo`, `procedimento`                                       | código, texto (agrupam)               | —           | `procedure_code`, `procedure_name`                                             |
| `prioridade`, `prioridade_solicitada`, `situacao`                           | enumeração                            | —           | `priority`, `requested_priority`, `status`                                     |
| `unidade_solicitante`, `unidade_executante` (+ `_cnes`, `_codigo` pendente) |                                       | —           | `unit_id`, `provider_unit_id`                                                  |
| `prestador`                                                                 | texto (agrupa)                        | —           | `regulation_providers.name` (`provider_id`)                                    |
| `profissional_solicitante` (+ `_codigo` pendente), `cbo_solicitante`        |                                       | —           | `requester_id`, `requester_cbo`                                                |
| `regulador`                                                                 | referência                            | —           | `regulator_id`                                                                 |
| `solicitado_em`, `decidido_em`, `agendado_para`, `encerrado_em`             | data e hora                           | —           | `created_at`, `decision_at`, `scheduled_at`, `closed_at`                       |
| `dias_ate_agendamento`                                                      | número (dias)                         | —           | data local de `scheduled_at` menos a de `created_at`                           |
| `faltas`, `devolucoes`                                                      | número                                | —           | `no_show_count`, `returned_count`                                              |
| `competencia`, `codigo_externo`                                             | código                                | —           | `competencia`, `external_code`                                                 |
| campos do paciente (sem telefones)                                          |                                       | pessoal     | `patient_id`                                                                   |
| `cid`                                                                       | código                                | **clínico** | `cid`                                                                          |

### Fonte `conferencia` (Conferência da agenda)

- Permissão: `agenda.ler`. Escopo: `unidade`. Tela equivalente: Agenda. Período obrigatório: `data`.
- View `bi.rel_conferencia` (`UNION ALL`): os agendamentos (`registro = AGENDAMENTO`, de `bi.rel_agendamentos`) e os
  atendimentos abertos sem agendamento (`registro = SEM_AGENDAMENTO`: `encounters` sem `appointment_id`, dos tipos
  `AMBULATORIAL` e `ODONTOLOGICO`, fora os cancelados; a lista de tipos se confirma na entrega 4).

| Campo                                                                   | Tipo               | Origem                                                                               |
| ----------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------ |
| `registro`                                                              | enumeração         | `AGENDAMENTO` ou `SEM_AGENDAMENTO`                                                   |
| `data`, `hora`                                                          | data, hora         | início agendado (ou do atendimento sem agendamento) no fuso                          |
| `unidade`, `profissional`, `especialidade`, `cbo` (+ códigos pendentes) |                    | da agenda; no atendimento sem agendamento, a unidade, o responsável e a lotação dele |
| `agenda`, `agenda_codigo` (pendente), `agendamento_codigo` (pendente)   |                    | vazios no atendimento sem agendamento                                                |
| campos do paciente (pessoais, sem telefones)                            |                    | `patient_id`                                                                         |
| `situacao_agendamento`                                                  | enumeração         | `appointments.status` (vazio sem agendamento)                                        |
| `atendimento_situacao`, `atendimento_codigo` (pendente, entrega 3)      | enumeração, código | o atendimento (vazio sem chegada)                                                    |
| `chegada_registrada`, `executado`, `nao_compareceu`                     | booleano           | há atendimento; atendimento encerrado; `FALTOU`                                      |

## Escopo (o relatório nunca mostra o que a tela não mostraria)

**Como o sistema faz hoje** (levantado no código desta cópia):

| Tela                                        | Permissão                                                     | O que mostra                                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Pessoas (`/pessoas`, `GET /patients/lista`) | `paciente.cadastrar`, `paciente.unificar` ou `prontuario.ler` | o cadastro da rede inteira                                                                                                                  |
| Agenda (lista, fila de espera, absenteísmo) | `agenda.ler`                                                  | só a unidade da sessão (`ctx.session.unitId`)                                                                                               |
| Agenda, lista de agendas (`listSchedules`)  | `agenda.ler`                                                  | aceita `unitId` livre (o relatório não segue essa folga)                                                                                    |
| Regulação (`listar`)                        | `regulacao.ler`                                               | a unidade da sessão; `unitId` livre no parâmetro (folga que o relatório não segue); quem tem `regulacao.regular` com escopo central vê tudo |
| Fila da triagem (`/atendimentos`)           | `fila.chamar`                                                 | a unidade da sessão, com a cor e a queixa                                                                                                   |
| Gestão (painéis)                            | `gestao.paineis`                                              | a rede, com `unitId` opcional                                                                                                               |
| BI (`/bi`)                                  | `bi.consultar`                                                | a rede, nas views do schema `bi` (sem CPF, telefone ou endereço)                                                                            |

**Regras do relatório:**

1. **Fonte**: só com uma das permissões da tela equivalente (`FonteCatalogo.permissoes`). Sem ela, a fonte não aparece
   e a API recusa (403 `FONTE_NAO_PERMITIDA`).
2. **Campo**: pessoal pede `paciente.ler`; clínico pede `prontuario.ler`; o campo pode pedir outra (`marcado_por_cpf`:
   `auditoria.ler` ou `cadastros.profissionais`). Sem ela, o campo não aparece e a API recusa (403 `CAMPO_NAO_PERMITIDO`,
   gravado na trilha como `relatorio.recusado`). O campo usado só em filtro, grupo, totalizador ou ordenação também
   conta: não se filtra pelo que não se vê.
3. **Unidade**: nas fontes com `escopoUnidade`, sem `relatorios.rede` (e sem uma das `redeTambemCom`), o compilador
   acrescenta `(campo1 = :unidadeDaSessao OR campo2 = ...)` sobre os campos de `escopoUnidade` (`escopoDaFonte`). O
   filtro de escopo não faz parte da especificação: não aparece para o usuário, não se tira e vale também para os
   modelos compartilhados e os relatórios fixos. A unidade é sempre a da sessão (nunca um parâmetro do pedido).
4. **Modelo compartilhado e fixo**: rodam com o catálogo e o escopo de **quem executa**, não do dono. Se o modelo usa
   fonte ou campo que o executor não vê, aparece como indisponível (`disponivel: false`, `motivo`) e a execução dá 403.
5. **Opções** (`GET /relatorios/opcoes/:lista`): só o que está no escopo (no escopo `unidade`, a unidade da sessão, as
   agendas e os profissionais lotados nela; na rede, todos).
6. **Rede**: `relatorios.rede` (só GESTOR) abre a rede em todas as fontes; `regulacao.regular` abre a rede só em
   `encaminhamentos`; `pessoas` é sempre da rede (como a tela).

## Compilador (etapa da API)

Entrada: `EspecificacaoNormalizada` já validada com o catálogo do usuário, o escopo, `hoje` e o fuso da instituição
(`ctx.tenant.timeZone`). Saída: SQL parametrizado (texto fixo + lista de valores).

1. **Nenhum texto da especificação vai para o SQL.** Identificadores só do mapa do catálogo da API; valores sempre como
   parâmetros (`$1`, `$2`...); o rótulo, o título e os ids de totalizador nunca entram (os aliases são gerados: `c1`,
   `g1`, `t1`..., e voltam às chaves do resultado no TypeScript). Chave fora do mapa é erro de programação (500), nunca
   concatenação. Forma do mapa (`catalogo-sql.ts`), por fonte:

   ```ts
   const AGENDAMENTOS_SQL = {
     view: 'bi.rel_agendamentos',
     id: ['id'], // desempate da ordem estável (em `vagas`: turno e data)
     campos: {
       paciente: { valor: 'paciente_nome', chave: 'paciente_nome_chave', distinto: 'paciente_id' },
       data_agendada: { valor: 'inicio', data: 'instante' },
       paciente_data_nascimento: { valor: 'paciente_data_nascimento', data: 'civil' },
       unidade_realizadora: { valor: 'unidade_nome', id: 'unidade_id' },
       // ... um item por campo não pendente da fonte
     },
   };
   ```

   `valor` é a coluna mostrada; `id` (na referência) é a que se filtra, agrupa, ordena no desempate e conta; `chave` (no
   texto) é a coluna sem acento e sem caixa da comparação; `distinto` troca a coluna da contagem distinta; `data` diz se
   a coluna é um instante em UTC (`instante`, convertido com o fuso) ou uma data civil (`civil`, sem fuso).

2. **Só as views `bi.rel_*`** (e `generate_series` na fonte `vagas`). Funções usadas só as de `pg_catalog` (contagem,
   soma, média, mínimo, máximo, `count(*) FILTER (WHERE ...)`, `coalesce`, `date_trunc`, `timezone`/`AT TIME ZONE`,
   `to_char`, `extract`, `age`, `lower`, `generate_series`, `GROUPING`): a lista vai na política do `validateBiQuery`.
3. **Datas no fuso da instituição.** As colunas de instante são `timestamp(3)` sem fuso, guardando UTC. O filtro de data
   (valor AAAA-MM-DD) vira intervalo de instantes UTC calculado em TypeScript (`fromZonedParts` de `@omnisaude/shared`),
   para o índice valer, e vai como texto UTC sem deslocamento com `$n::timestamp` (nunca `timestamptz`, que a sessão
   converteria): `igual` e `entre` = `[início do primeiro dia, início do dia seguinte ao último)`; `maior` = a partir do
   dia seguinte; `maior_igual` = a partir do dia; `menor` = antes do dia; `menor_igual` = até o fim do dia. O período
   segue a mesma regra. Exibição e grupo usam a expressão local, com o fuso como parâmetro:
   `timezone($fuso, timezone('UTC', coluna))` (`date_trunc` por dia, mês ou ano), e saem do SQL já como texto no formato
   da célula (`to_char`: `YYYY-MM-DD`, `YYYY-MM-DD"T"HH24:MI`, `HH24:MI`; no grupo, `YYYY-MM` e `YYYY`). **Datas civis**
   (`data: 'civil'`: o nascimento, `birth_date`, que é `date`; o óbito, gravado à 00:00 UTC e entregue pela view como
   `deceased_at::date`) não passam pelo fuso: filtro com `$n::date` e exibição `to_char(coluna, 'YYYY-MM-DD')`. Converter
   a meia-noite UTC para UTC−3 mostraria o dia anterior.
4. **Texto sem acento e sem caixa.** `contem`, `nao_contem`, `comeca_com` e `igual` em texto comparam chaves: os nomes de
   pessoa usam as colunas de chave guardadas (`name_key`, `social_name_key`, `mother_name_key`) e o valor passa por
   `personNameKey` (a mesma regra de `omni_chave_nome`); os outros textos usam a coluna `_chave` da view
   (`omni_chave_nome(coluna)`). `LIKE` com `%`, `_` e `\` escapados no valor por `\`, **sem** cláusula `ESCAPE`: a barra
   já é o escape padrão do `LIKE`, e o `ESCAPE` explícito vira a função `like_escape`, fora da lista do guarda.
   Telefone: só dígitos. Código: `igual` exato e `comeca_com` por `LIKE`, sem mudar o texto (CPF e CNS já chegam só com
   os números).
5. **Vazio e negação.** `vazio` = nulo ou texto vazio; `nao_vazio` = o contrário. Os operadores positivos nunca casam
   com vazio; `diferente` e `nao_contem` **incluem** o vazio (`coluna IS NULL OR NOT (...)`), porque "situação do
   atendimento diferente de Encerrado" inclui quem não chegou. Booleanos nunca são nulos nas views.
6. **Enumeração e referência.** Filtro e grupo pelo valor (código ou id); exibição pelo rótulo (o da enumeração vem do
   catálogo; o da referência, da view). Ordem da enumeração: a do catálogo (`valores`), com o valor fora da lista
   depois, pelo código. Ordem da referência: pelo nome, depois pelo id. A lista de valores de um filtro (OU) vai como
   **um parâmetro de array**: `coluna = ANY($n::uuid[])` (ou `::text[]`), o que mantém o SQL curto (o guarda aceita até
   5.000 nós).
7. **Ordem estável.** Analítico: os níveis de grupo (cada um pelo campo, crescente, ou na direção dada se o campo estiver
   em `ordenacao`), depois a `ordenacao`, depois a identificação da linha (`id` do mapa). Nulos por último. Sintético:
   os níveis de fora pelo campo; as linhas (último nível) pela `ordenacao` (campo de grupo ou totalizador) e depois pelo
   campo do grupo.
8. **Totais.** Contagem condicional = `count(*) FILTER (WHERE <condições>)`; as condições compilam como filtros.
   Contagem distinta = `count(DISTINCT <distinto, id ou valor>)` (pela identificação, não pelo texto mostrado). Mínimo e
   máximo de data e hora: sobre o instante, mostrados no fuso, no formato da célula. Subtotais e total geral numa
   consulta só, com `GROUPING SETS` (um conjunto por nível e `()` para o geral), o que mantém certa a contagem distinta.
   O derivado é calculado em TypeScript depois da agregação: `subtracao` e `adicao` tratam nulo como 0; `divisao` e
   `percentual` dão nulo com divisor 0 ou nulo. Arredondamento só na exibição (`casasDecimais`).
9. **Grupos vazios** (`incluirVazios`): os dias (meses, anos) do período entram por `generate_series` dentro de cada
   combinação dos níveis de fora que aparece no resultado, com os totais 0.
10. **Limite**: `ORDER BY ... LIMIT n` numa CTE, com os totais calculados sobre ela.
11. **Chaves do resultado** (do shared, para a API, a tela, o XLSX e o PDF lerem igual): as colunas são
    `colunasDoResultado(spec)` (grupos por nível, com os exibidos, sem repetir as colunas do detalhe; depois o detalhe
    ou, no sintético, os totalizadores) e os totais, `totalizadoresDoResultado(spec)`. O grupo por data tem a chave
    `campo:granularidade` (`chaveDoGrupo`: `data_agendada:dia`, `marcado_em:mes`), que não colide com a coluna do mesmo
    campo. Cada linha traz o valor de todas as colunas (as de grupo repetem o grupo da linha);
    `GrupoResultado.valores`, as chaves dos grupos até o nível (o de fora também); o layout acha o valor de cada parte
    com `chaveDaParte(parte, spec, nivel)`.

## Execução (etapa da API)

1. **Pool só de leitura**: `tenants.readonlyPool(tenantId)` (réplica, ou o primário sem réplica; usuário no papel
   `omni_bi`, `search_path=bi`, `default_transaction_read_only=on`). Na réplica, o relatório pode estar alguns segundos
   atrás da tela. O pool tem **4 conexões por instituição, divididas com o BI**, e a exportação pode segurar uma por até
   60 s: a API deixa no máximo 2 relatórios rodando ao mesmo tempo por instituição (os outros esperam a vez; a espera
   conta no tempo limite e, estourado, dá 422 `CONSULTA_DEMORADA`), para o BI e a tela não ficarem sem conexão.
2. Cada execução: `BEGIN READ ONLY`, `SET LOCAL statement_timeout` (`TEMPO_LIMITE_RELATORIO_MS`: 15 s na tela, 60 s na
   exportação), as consultas e `COMMIT` (`ROLLBACK` no erro). Erro `57014` → 422 `CONSULTA_DEMORADA`; qualquer outro →
   422 `CONSULTA_FALHOU` (o detalhe vai só para o log; nunca o SQL para o cliente). Tipos: datas e horas já chegam como
   texto no formato da célula (regra 3 do compilador); contagens e somas (`bigint`, `numeric`) viram número no
   TypeScript, como no `toCell` do BI.
3. Ordem: (a) contagem das linhas; (b) na exportação, acima de `TETO_LINHAS_RELATORIO[formato]` → 422 `LINHAS_DEMAIS`
   com `{ linhas, teto, formato }` (nada é cortado em arquivo); na tela, acima de 10.000, `truncado: true` e só as
   páginas até o teto; página além da última → 400 `PAGINA_INVALIDA`; (c) a página (`TAMANHO_PAGINA_RELATORIO` = 200,
   `LIMIT/OFFSET` com a ordem estável) ou todas as linhas (exportação); (d) grupos e totais de todas as linhas, com
   `inicio` e `linhas` de cada grupo (contagens acumuladas na ordem dos grupos), em pré-ordem (cada grupo antes dos de
   dentro) — a tela recebe os grupos que tocam a página.
4. **Segunda barreira**: todo SQL gerado passa por `validateBiQuery` antes de rodar, com `allowedRelations` = as views
   `bi.rel_*`, a lista de funções do compilador, `maxRows` = teto + 1 e `maxLength` próprio (o padrão, 20.000
   caracteres, é o do BI). Do resultado só vale o `ok`: roda o SQL do compilador, que já traz a ordem estável e o
   `LIMIT/OFFSET`, e não o `paginatedSql`, que envolveria a consulta sem garantir a ordem. Hoje o guarda recusa
   parâmetros (`ParamRef`): a etapa da API acrescenta a opção `allowParams` (padrão desligado, para o BI continuar
   igual). O limite de 5.000 nós do guarda é fixo: o teste da API compila a maior especificação que os
   `LIMITES_RELATORIO` aceitam e confere que passa. O papel `omni_bi` é a terceira barreira: só lê as views do schema
   `bi`.
5. O histórico (`report_runs`) e a trilha são gravados **no primário** (cliente da aplicação), numa transação, depois da
   execução, com o resultado (ok ou o código do erro).

## Auditoria

Cada execução (inclusive a troca de página) e cada exportação grava uma linha em `report_runs` e uma entrada na trilha
encadeada (`AuditService.record`, na mesma transação). A trilha já guarda em colunas próprias o usuário, o papel, a
unidade da sessão, o IP, o 2FA, a ação, a entidade e o hash; o conteúdo (payload) não fica na trilha, só o hash dele.

| Ação (`ACOES_AUDITORIA_RELATORIO`)                                             | Entidade                     | Conteúdo                                                                       |
| ------------------------------------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------ |
| `relatorio.executar`, `relatorio.exportar`                                     | `ReportRun` (id da execução) | `ResumoAuditoriaRelatorio` (`resumoParaAuditoria`)                             |
| `relatorio.recusado`                                                           | `ReportRun` (sem id)         | `RecusaAuditoriaRelatorio` (403 da validação; só a trilha, `recordStandalone`) |
| `relatorio.modelo.criar`, `.alterar`, `.duplicar`, `.compartilhar`, `.excluir` | `ReportModel` (id do modelo) | `ModeloAuditoriaRelatorio`                                                     |

`ResumoAuditoriaRelatorio`: execução, ação (`EXECUTAR` ou `EXPORTAR`), origem (`FIXO`, `MODELO`, `AVULSO`, `IA`), relatório
fixo e modelo, fonte, modo, escopo e unidade do escopo, período resolvido (campo, de, até), filtros (campo, operador e
valores, **sem os valores** nos campos pessoais e clínicos, com a quantidade), campos usados (`camposUsados`), campos
sensíveis entre eles, formato, página, linhas, truncado, ok, código do erro, ms e `especificacaoHash` (sha256 hex de
`canonicalJson(especificacaoNormalizada)`, de `packages/database/src/audit.ts`).

`report_runs` guarda a especificação normalizada inteira (para repetir e conferir) e o próprio payload da trilha
(`audit_payload`), que se confere com `payloadMatches(payload, payload_hash)` da entrada (ligada pelo id). O pedido
inválido (400) não grava nada: não houve leitura de dado. O histórico do usuário (`GET /relatorios/historico`) lista só
as dele, sem a troca de página; a tela de Auditoria lista as entradas como as outras.

**Dado pessoal em `report_runs` (LGPD).** A especificação guardada leva os valores dos filtros como foram digitados (um
CPF, um nome), que a trilha não guarda. Só o próprio usuário a vê (no histórico, para repetir); o `audit_payload` e a
trilha ficam com os valores mascarados. O prazo de guarda fica para a UNIRG decidir (pendência): a limpeza, quando houver,
mascara os valores pessoais da `spec` antiga como `resumoParaAuditoria` faz, sem apagar a linha (o `audit_payload`
continua conferindo com a trilha).

## Exportação (etapa da API)

Síncrona, com os tetos de `TETO_LINHAS_RELATORIO` (PDF 30.000, XLSX 100.000, CSV 200.000 linhas; acima, 422
`LINHAS_DEMAIS`). A resposta é o arquivo (`StreamableFile`), com `Content-Type` de `FORMATOS_EXPORTACAO[formato]`,
`Content-Disposition` (`attachment`, com o nome de `nomeArquivoRelatorio(titulo, formato, hoje)`) e os cabeçalhos de
`CABECALHOS_EXPORTACAO`: `X-Total-Rows` (linhas) e `X-Execucao-Id` (id em `report_runs`). `main.ts` passa a expor
`X-Execucao-Id` em `exposedHeaders` (ao lado de `Content-Disposition` e `X-Total-Rows`); a web baixa com `api.download()`.

As colunas do arquivo são as de `colunasDoResultado(spec)`: os campos dos grupos (com os exibidos), por nível, sem
repetir as colunas do detalhe, e depois as do detalhe; no sintético, os campos dos grupos e os totalizadores. Valores
formatados como na tela (`formatarValor`): data dd/mm/aaaa (mm/aaaa e aaaa no grupo por mês e ano), data e hora
dd/mm/aaaa hh:mm no fuso, enumeração pelo rótulo, booleano "Sim"/"Não", máscaras de CPF, CNS e telefone.

- **CSV** (Excel em português): `montarCsv` (BOM UTF-8, `;`, CRLF), `celulaCsv`/`textoCsv` (apóstrofo antes do que a
  planilha leria como fórmula: `=`, `+`, `-`, `@`, tabulação, retorno e o sinal `−`; aspas com `;`, `"` ou quebra de
  linha; número com vírgula decimal e sem apóstrofo). Uma linha de títulos e as linhas de dados: sem título, filtros ou
  totais no meio (o arquivo abre como tabela).
- **XLSX** (fflate, sem dependência nova; o mesmo jeito de `apps/api/src/modules/migracao/modelo.ts`: XML escrito à mão e
  `zipSync`): planilha **Dados** (a tabela, com tipos: número como número, data e data e hora como data com formato
  dd/mm/aaaa e dd/mm/aaaa hh:mm, texto como `inlineStr`, que nunca vira fórmula; títulos em negrito, primeira linha
  congelada, filtro automático, largura pelo tipo), **Totais** (cada grupo com o nível, os valores dos grupos e os totais, com os rótulos e formatos de
  `totalizadoresDoResultado`, e o total geral) e **Filtros** (instituição, título, período, filtros descritos, escopo, gerado em, usuário).
- **PDF** (pdf-lib, Helvetica com o texto passado por `toWinAnsi` de `apps/api/src/modules/signatures/pdf.ts`), no
  `LayoutRelatorio`: A4 retrato (595,28 × 841,89) ou paisagem (`layout.orientacao`); em toda página, o cabeçalho com o
  nome da instituição (`ctx.tenant.name`), o título, o período e os filtros (`filtrosNoCabecalho`, com os
  `filtrosDescritos`: o formulário no fixo, os filtros nos outros), "Gerado em dd/mm/aaaa hh:mm" e "Página X de Y"
  (numeração na segunda passada); rodapé `Usuário: <nome>`. Cabeçalho de grupo pelas `ParteTexto` (valor achado por
  `chaveDaParte`; prefixo e sufixo só com valor; `juntoAoAnterior` na mesma linha do nível de fora), repetido com
  "(continuação)" quando o grupo passa de página; `quebraPagina` começa página nova; subtotais no rodapé do grupo com os
  rótulos de `LayoutTotal`; grupo vazio com cabeçalho e totais 0; detalhe em colunas (larguras pelos pesos, número à
  direita, texto cortado com reticências, como o legado) ou em linhas de texto (`detalhe.modo = 'linhas'`, AG09); no
  sintético, o último nível em linha de tabela (`LayoutGrupo.linha`); total geral no fim com os rótulos de
  `totaisGerais`. Metadados: título e idioma pt-BR. O logotipo ainda não existe na configuração da instituição
  (pendência): até lá, só o nome.

## Relatórios fixos

Definição em código (`DefinicaoRelatorioFixo`), registrada em `RELATORIOS_FIXOS` (vazio nesta etapa; os AG entram na
entrega 4, em um arquivo próprio, por exemplo `packages/shared/src/relatorios-ag.ts`, juntado ao registro):

- `id` estável (rota, histórico e auditoria, como `AG02`), `codigo` mostrado, título, descrição, categoria, palavras de
  busca e permissões a mais;
- `especificacao`: o modelo da especificação, sem o período e os filtros do formulário;
- `formulario`: campos de filtro (`CampoFormulario`: `periodo` vira o período; `datas` vira `entre`, "a partir de" ou
  "até"; `lista` vira `igual` com OU entre os escolhidos; `texto` vira `contem`; `sim_nao` vira `igual`), com rótulo,
  obrigatoriedade, padrão (no período, uma chave de `PERIODOS_RAPIDOS`), ajuda e `noCabecalho` (padrão sim: o valor
  escolhido vai para o cabeçalho do relatório);
- `layout`: o `LayoutRelatorio` (orientação, cabeçalhos e rodapés de cada nível com rótulos próprios, detalhe em colunas
  ou linhas, totais gerais);
- `camposOpcionais`: campos que saem do relatório para quem não pode vê-los ou enquanto estão pendentes, em vez de
  recusar (só em colunas ou exibidos dos grupos; as partes do layout que os usam ficam vazias).

**Quem vê e se roda**: `situacaoDoFixo(def, permissões)`. Invisível sem `relatorios.ler`, sem uma das `permissoes` da
definição ou sem acesso à fonte: a lista não mostra, o detalhe e a execução dão 404 `RELATORIO_NAO_ENCONTRADO`. Visível e
indisponível (`disponivel: false`, `motivos` com um texto por campo, como "Unidade solicitante: previsto na entrega 2."
ou "Seu papel não tem acesso ao campo CPF de quem marcou.") quando usa, fora dos opcionais, campo pendente (na
especificação ou no formulário: `camposDaDefinicao`, `pendenciasDaDefinicao`) ou campo que o papel não vê.

Fluxo da execução: `situacaoDoFixo` → `validarFormulario` (400 `FORMULARIO_INVALIDO` com `{ campo, mensagem }` por
chave; confere também os valores da lista e do texto como nos filtros: enumeração fechada, id da referência, máscara) →
`aplicarFormulario` → `semCamposOpcionais` (com a fonte do catálogo do usuário) → `validarEspecificacao` (catálogo do
usuário; o indisponível responde 400 `ESPECIFICACAO_INVALIDA` com os `CAMPO_INDISPONIVEL`, ou 403 `CAMPO_NAO_PERMITIDO`)
→ compilador, com o layout da definição. Os `filtrosDescritos` do resultado (e do cabeçalho do PDF) são os de
`descreverFormulario(def, valores, { hoje, nomes })`: os rótulos do formulário com os valores escolhidos ("Data do
agendamento: 01/03/2026", "Data de digitação: a partir de 01/02/2026"), sem os filtros fixos da definição.
`validarDefinicaoFixa(def, hoje)` confere a definição inteira (formulário, especificação com o formulário inicial e
layout) com o catálogo completo; o teste do registro roda em todas.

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
  leitura, o modelo é validado de novo com o catálogo do usuário (`disponivel`, `motivo`).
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
`relatorios.ler` ou `relatorios.personalizar`; todas as rotas levam `@ModuloAtivo('relatorios')`.

## Rotas da API

Prefixo `/api`; `ROTAS_RELATORIOS` tem método, caminho e permissões (a coluna "Permissão" é qualquer uma, no
`RequirePermission`; "Também" é conferida no serviço, com 403 `PROIBIDO`; `podeUsarRota` faz as duas conferências para a
tela). Todas com `@ModuloAtivo('relatorios')` (403 `MODULO_DESLIGADO`). Corpo inválido: 400 `VALIDACAO`. Os POST de
ação respondem 200 (`@HttpCode(200)`); criar e duplicar, 201; excluir, 204.

| Nome                 | Método e caminho                                                                              | Permissão                  | Também            | Corpo ou consulta                                                                        | Resposta                | Erros próprios                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------- | -------------------------- | ----------------- | ---------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalogo`           | `GET /relatorios/catalogo`                                                                    | ler, personalizar          |                   |                                                                                          | `RespostaCatalogo`      |                                                                                                                                               |
| `opcoes`             | `GET /relatorios/opcoes/:lista` (`LISTAS_OPCOES`: unidades, profissionais, agendas, usuarios) | ler, personalizar          |                   | `consultaOpcoesSchema` (`busca`, `limite` até 200, padrão 50)                            | `RespostaOpcoes`        | 400 lista desconhecida                                                                                                                        |
| `executar`           | `POST /relatorios/executar`                                                                   | personalizar               |                   | `pedidoExecutarSchema` (`especificacao`, `pagina`, `titulo`, `origem` AVULSO ou IA)      | `ResultadoRelatorio`    | 400 `ESPECIFICACAO_INVALIDA`, `PAGINA_INVALIDA`; 403 `FONTE_NAO_PERMITIDA`, `CAMPO_NAO_PERMITIDO`; 422 `CONSULTA_DEMORADA`, `CONSULTA_FALHOU` |
| `exportar`           | `POST /relatorios/exportar`                                                                   | exportar                   | personalizar      | `pedidoExportarSchema` (`especificacao`, `formato`, `titulo`, `origem`)                  | arquivo                 | os de executar e 422 `LINHAS_DEMAIS`                                                                                                          |
| `modelos`            | `GET /relatorios/modelos`                                                                     | ler, personalizar          |                   | `consultaModelosSchema` (`busca`, `escopo` meus, compartilhados ou todos, `fonte`)       | `ListaModelosRelatorio` |                                                                                                                                               |
| `criarModelo`        | `POST /relatorios/modelos`                                                                    | personalizar               |                   | `pedidoCriarModeloSchema` (`nome`, `descricao`, `especificacao`, `compartilhado`)        | `ModeloRelatorio` (201) | 400/403 da validação; 403 `PROIBIDO` (compartilhado sem `relatorios.compartilhar`); 409 `MODELO_NOME_DUPLICADO`                               |
| `modelo`             | `GET /relatorios/modelos/:id`                                                                 | ler, personalizar          |                   |                                                                                          | `ModeloRelatorio`       | 404 `MODELO_NAO_ENCONTRADO`                                                                                                                   |
| `alterarModelo`      | `PATCH /relatorios/modelos/:id`                                                               | personalizar               |                   | `pedidoAlterarModeloSchema` (`versao`, `nome`, `descricao`, `especificacao`)             | `ModeloRelatorio`       | 403 `MODELO_SEM_ACESSO`; 404; 409 `MODELO_ALTERADO`, `MODELO_NOME_DUPLICADO`; 400/403 da validação                                            |
| `duplicarModelo`     | `POST /relatorios/modelos/:id/duplicar`                                                       | personalizar               |                   | `pedidoDuplicarModeloSchema` (`nome`)                                                    | `ModeloRelatorio` (201) | 404; 409 `MODELO_NOME_DUPLICADO`                                                                                                              |
| `excluirModelo`      | `DELETE /relatorios/modelos/:id`                                                              | personalizar, compartilhar |                   |                                                                                          | 204                     | 403 `MODELO_SEM_ACESSO`; 404                                                                                                                  |
| `compartilharModelo` | `POST /relatorios/modelos/:id/compartilhar`                                                   | compartilhar               |                   | `pedidoCompartilharModeloSchema` (`compartilhado`, `versao`)                             | `ModeloRelatorio`       | 403 `MODELO_SEM_ACESSO` (compartilhar o de outra pessoa); 404; 409 `MODELO_ALTERADO`                                                          |
| `executarModelo`     | `POST /relatorios/modelos/:id/executar`                                                       | ler, personalizar          |                   | `pedidoExecutarModeloSchema` (`pagina`, `periodo` que troca o do modelo nesta execução)  | `ResultadoRelatorio`    | 404 e os de executar                                                                                                                          |
| `exportarModelo`     | `POST /relatorios/modelos/:id/exportar`                                                       | exportar                   | ler, personalizar | `pedidoExportarModeloSchema` (`formato`, `periodo`)                                      | arquivo                 | 404 e os de exportar                                                                                                                          |
| `fixos`              | `GET /relatorios/fixos`                                                                       | ler                        |                   | `consultaFixosSchema` (`busca`)                                                          | `ListaRelatoriosFixos`  |                                                                                                                                               |
| `fixo`               | `GET /relatorios/fixos/:id`                                                                   | ler                        |                   |                                                                                          | `DetalheRelatorioFixo`  | 404 `RELATORIO_NAO_ENCONTRADO` (também o que o usuário não pode ver)                                                                          |
| `executarFixo`       | `POST /relatorios/fixos/:id/executar`                                                         | ler                        |                   | `pedidoExecutarFixoSchema` (`valores`: chave do formulário → valor; `pagina`)            | `ResultadoRelatorio`    | 400 `FORMULARIO_INVALIDO`; 404; os de executar                                                                                                |
| `exportarFixo`       | `POST /relatorios/fixos/:id/exportar`                                                         | exportar                   | ler               | `pedidoExportarFixoSchema` (`valores`, `formato`)                                        | arquivo                 | os de executarFixo e 422 `LINHAS_DEMAIS`                                                                                                      |
| `historico`          | `GET /relatorios/historico`                                                                   | ler, personalizar          |                   | `consultaHistoricoSchema` (`busca` no título, `pagina`; `TAMANHO_PAGINA_HISTORICO` = 50) | `HistoricoRelatorios`   |                                                                                                                                               |

Notas das respostas:

- `RespostaCatalogo`: versão, `hoje` e `fusoHorario` (a tela resolve o período relativo e valida igual à API), a
  instituição, a unidade da sessão, as fontes do usuário (`FontePermitida[]`, com o escopo), os formatos que ele pode
  baixar, `pode` (personalizar, compartilhar, exportar, rede), tetos, tamanho da página e limites.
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

## Migração `0035_relatorios` (etapa da API)

Nova, escrita à mão no padrão das existentes (comentário no topo, comentários por coluna), **fora** de
`migracoes-publicadas.json` até ser publicada. Só tabelas, views, índices e grants novos: nada muda nas tabelas que já
existem. Depois de mudar o `schema.prisma` (modelos `ReportModel` e `ReportRun`):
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
`GRANT SELECT ON ALL TABLES IN SCHEMA bi` da `0002` só valeu para as views que existiam):

Colunas do paciente (bloco `paciente_*` nas views de agenda, atendimento e encaminhamento): `paciente_id`,
`paciente_nome` (nome social ou civil), `paciente_nome_chave`, `paciente_nome_social_chave`, `paciente_codigo`,
`paciente_cpf`, `paciente_cns`, `paciente_sexo`, `paciente_data_nascimento`, `paciente_municipio`,
`paciente_municipio_chave`, `paciente_uf` (e `paciente_telefone`, `paciente_telefone_fixo` só em `bi.rel_agendamentos`).

- `bi.rel_pessoas` (`patients` sem os unificados): `id`, `codigo`, `sistema_origem`, `nome`, `nome_civil`,
  `nome_social`, `nome_chave`, `nome_social_chave`, `cpf`, `cns`, `data_nascimento`, `sexo`, `raca_cor`, `nome_mae`,
  `nome_mae_chave`, `telefone`, `telefone_fixo`, `telefone_recado`, `municipio`, `municipio_chave`, `uf`,
  `municipio_ibge`, `bairro`, `bairro_chave`, `situacao_cadastro`, `data_obito`, `bolsa_familia`, `cadastrado_em`,
  `atualizado_em`.
- `bi.rel_agendamentos` (`appointments` com agenda, unidade, profissional, quem marcou, paciente, agendamento anterior,
  atendimento ligado e solicitação da regulação): `id`, `inicio`, `fim`, `situacao`, `tipo`, `unidade_id`,
  `unidade_nome`, `unidade_cnes`, `profissional_id`, `profissional_nome`, `agenda_id`, `agenda_nome`, `cbo`, o bloco do
  paciente, `marcado_por_id`, `marcado_por_nome`, `marcado_por_cpf`, `marcado_em`, `confirmado_em`,
  `canal_confirmacao`, `cancelado_em`, `motivo_cancelamento`, `motivo_cancelamento_chave`, `remarcado_de_id`,
  `remarcado_de`, `atendimento_id`, `atendimento_situacao`, `chegada_registrada`, `executado`, `protocolo_regulacao`.
- `bi.rel_agenda_turnos` (`schedule_rules` com `schedules`, `units`, `users`): `turno_id`, `agenda_id`, `agenda_nome`,
  `agenda_ativa`, `unidade_id`, `unidade_nome`, `unidade_cnes`, `profissional_id`, `profissional_nome`, `cbo`,
  `duracao_consulta_min`, `dia_semana`, `hora_inicial`, `hora_final`, `cotas_primeira`, `cotas_retorno`.
- `bi.rel_agenda_bloqueios` (`schedule_blocks`, sem o motivo): `agenda_id`, `inicio`, `fim`.
- `bi.rel_atendimentos` (`encounters` com unidade, paciente, responsável, quem abriu, agendamento, lotação e última
  triagem): `id`, `inicio`, `fim`, `unidade_id`, `unidade_nome`, `unidade_cnes`, `tipo`, `situacao`, `profissional_id`,
  `profissional_nome`, `cbo`, `agendamento_id`, `agendamento_inicio`, o bloco do paciente, `registrado_por_id`,
  `registrado_por_nome`, `desfecho`, `cid_principal`, `classificacao_risco`.
- `bi.rel_encaminhamentos` (`regulation_requests` com as unidades, o prestador, o solicitante, o regulador e o
  paciente): `id`, `protocolo`, `tipo`, `especialidade`, `procedimento_codigo`, `procedimento`, `procedimento_chave`,
  `prioridade`, `prioridade_solicitada`, `situacao`, `unidade_solicitante_id`, `unidade_solicitante_nome`,
  `unidade_solicitante_cnes`, `unidade_executante_id`, `unidade_executante_nome`, `unidade_executante_cnes`,
  `prestador`, `prestador_chave`, `profissional_solicitante_id`, `profissional_solicitante_nome`, `cbo_solicitante`,
  `regulador_id`, `regulador_nome`, `solicitado_em`, `decidido_em`, `agendado_para`, `encerrado_em`, `faltas`,
  `devolucoes`, `competencia`, `codigo_externo`, o bloco do paciente, `cid`.
- `bi.rel_conferencia` (`bi.rel_agendamentos` `UNION ALL` os atendimentos sem agendamento): `id`, `registro`, `inicio`,
  `unidade_id`, `unidade_nome`, `unidade_cnes`, `profissional_id`, `profissional_nome`, `cbo`, `agenda_id`,
  `agenda_nome`, o bloco do paciente, `situacao_agendamento`, `atendimento_id`, `atendimento_situacao`,
  `chegada_registrada`, `executado`, `nao_compareceu`.

Datas e horas ficam em UTC nas views (o compilador converte com o fuso); as colunas `_chave` usam
`omni_chave_nome` (public, da `0032`), calculadas na view. As views usam o dono da migração e não precisam de grant nas
tabelas.

> **Dado pessoal no schema `bi`.** As views do BI (0002) foram feitas sem CPF, telefone ou endereço; as `bi.rel_*` têm,
> porque os relatórios da recepção listam pacientes. O BI não as alcança: o `validateBiQuery` do BI só aceita as
> relações de `BI_RELATIONS` (`apps/api/src/modules/bi/catalog.ts`), que não mudam. A etapa da API acrescenta um teste
> de regressão: a política do BI recusa `select * from bi.rel_pessoas`. Separar em outro papel de banco (com outro
> usuário de login na réplica) fica para quando houver necessidade, porque mexe na infraestrutura dos clusters.

Índices a avaliar com `EXPLAIN` em volume sintético (e só os que valerem): `encounters (appointment_id)` (ligação
agendamento → atendimento, hoje sem índice), `appointments (unit_id, starts_at)` (escopo + período),
`appointments (rescheduled_from_id)` (remarcações), `appointments (created_at)` (data de digitação),
`regulation_requests (created_at)`.

## Os AG do legado

Os sete relatórios da agenda do "Gestão da Saúde" que a UNIRG usa. Cada um vira uma `DefinicaoRelatorioFixo`; os
rascunhos estão em `packages/shared/test/relatorios.test.ts` (`AG02` ... `AG09`), validados contra o catálogo completo
(`validarDefinicaoFixa`) e com as pendências conferidas. A entrega 4 confirma com a UNIRG, responde às perguntas abaixo
e registra em `RELATORIOS_FIXOS`. Comum a todos: cabeçalho com a instituição, o título, o período, data e hora da
emissão e "Página X de Y"; rodapé com o usuário; separadores entre os blocos.

O que os AG pedem do motor e onde está no contrato:

| Necessidade                                                                | Contrato                                                                                                  |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Até 4 níveis de grupo com cabeçalho `<código> <nome>`                      | `agrupamentos` (até 4) com `exibir`; `LayoutGrupo.cabecalho` com `ParteTexto` (prefixo e sufixo)          |
| Subtotais por grupo e totais gerais com rótulos próprios                   | `LayoutGrupo.rodape` e `totaisGerais` (`LayoutTotal { rotulo, totalizador }`)                             |
| Contagens condicionais                                                     | totalizador `contagem` com `condicoes`                                                                    |
| Medidas derivadas (restante = cotas − utilizadas) por linha, grupo e total | totalizador `derivado` (`subtracao`); no sintético, também na linha                                       |
| Quebra de página por grupo; cabeçalho na mesma linha do nível de fora      | `quebraPagina`; `juntoAoAnterior`                                                                         |
| Grupo vazio impresso                                                       | `incluirVazios` no grupo pela data do período                                                             |
| Detalhe em uma linha ou em duas                                            | `detalhe.modo` `colunas` ou `linhas`                                                                      |
| Códigos numéricos de exibição                                              | campos `*_codigo`, `paciente_codigo`, `prontuario` (pendentes até as entregas 2 e 3, menos o do paciente) |
| Filtro pela data agendada e pela data de digitação                         | período em `data_agendada`; formulário `datas` em `marcado_em`                                            |
| Retrato ou paisagem por relatório                                          | `layout.orientacao`                                                                                       |
| Sexo como "M"/"F"                                                          | `ParteTexto` com `formato: 'valor'`                                                                       |

### AG02 — Relatório de Agendamentos por Unidade - Analítico (paisagem)

- **Fonte**: `agendamentos`, analítico.
- **Filtros**: período pela data agendada ("Data do agendamento", padrão hoje); "Data de digitação" opcional
  (`datas` em `marcado_em`).
- **Grupos**: (1) `unidade_realizadora` + código: `Unidade Realizadora: <código>-<nome>`; (2) `profissional` + código,
  CBO e especialidade: `Profissional: <código>-<nome> Especialidade: <CBO>-<ocupação>`; (3) `agenda` + código:
  `Agenda: <código>`; (4) `unidade_solicitante` + código: `Unid. Solicitante: <código>-<nome>`.
- **Colunas**: Prontuário | Horário | Paciente (`<código>-<nome>`) | Dt. Agendada | Sexo (M/F) | Dt. Nasc. |
  Telefone/Cel (fixo / celular) | Município (`<cidade> - <UF>`) | Usuário (`<CPF>-<nome>` de quem marcou).
- **Totais**: contagem; "Agendamentos por Profissional" (nível 2) e "Total por Unidade Realizadora" (nível 1); sem total
  geral. Ordem: hora inicial.
- **Definição**: o CPF de quem marcou é campo opcional: a recepção não o vê e a coluna sai só com o nome.
- **Falta no modelo**: prontuário do legado, códigos de unidade, profissional e agenda, unidade solicitante (entrega 2).
- **Pergunta (entrega 4)**: o legado trouxe só os agendamentos que ainda não tinham virado atendimento (ou há outra regra
  implícita). Se confirmado, entra filtro fixo na definição (situação Agendado ou Confirmado, ou `chegada_registrada`
  não). Não supor antes.

### AG03 — Relatório de Agendamentos por Data - Analítico (paisagem)

- **Fonte**: `agendamentos`, analítico. **Filtro**: período pela data agendada.
- **Grupos**: (1) `data_agendada` (dia): "Data: dd/mm/aaaa"; (2) `profissional` + código: `Profissional: <código>-<nome>`;
  (3) `unidade_realizadora` + código: `Unidade Realizadora: <código>-<nome>`.
- **Colunas**: Agendamento (código) | Unidade Solicitante | Paciente (`<código>-<nome>`) | Sexo | Data de Nascimento.
- **Totais**: "Total por Unidade" (nível 3) e "Total por Data" (nível 1); sem total geral.
- **Falta no modelo**: código do agendamento, do profissional e da unidade; unidade solicitante (entrega 2).
- **Pergunta (entrega 4)**: a mesma do AG02 (no mesmo dia o AG03 trouxe menos linhas que o AG02: parece listar só os
  pendentes na hora da emissão).

### AG04 — Relatório de Cotas para Agendamentos - Analítico (retrato)

- **Fonte**: `vagas`, sintético. **Filtro**: período pela data ("Período Solicitado").
- **Grupos**: (1) `unidade` + código: `Unidade Realizadora <código> - <nome>`; (2) `data` (dia, sem cabeçalho); (3)
  `agenda` + código, profissional (com código) e unidades solicitantes: é a linha.
- **Linha**: Data | Agenda (código) | Profissional (`<código>-<nome>`) | Cotas | Utilizadas | Unidades Solicitantes.
- **Totalizadores**: `total_cotas` (soma de cotas), `total_utilizadas` (soma de utilizadas), `total_restante` (derivado:
  cotas − utilizadas). Rodapé da data: "Total Diário Restante"; rodapé da unidade: "Total Cotas", "Total Cotas
  Utilizadas", "Total por Unidade Restante". Sem total geral.
- **Falta no modelo**: códigos de unidade, agenda e profissional; cota por unidade solicitante (entrega 2). A cota vem
  da grade semanal, sem vigência: a data passada usa a grade de hoje. A cota por agenda e data (Gerar Agenda, entrega 2)
  fecha a semântica; a fonte `vagas` passa a ler a cota gerada sem mudar os campos.

### AG05 — Relatório de Agendamentos por Data e Hora (retrato)

- **Fonte**: `agendamentos`, analítico. **Filtro**: período pela data agendada ("Período Solicitado").
- **Grupos**: (1) `data_agendada` (dia), com **quebra de página**: "Data: dd/mm/aaaa"; (2) `unidade_realizadora` +
  código, **na mesma linha** do nível 1: `Unidade Realizadora: <código> <nome>`; (3) `unidade_solicitante` + código:
  `Unidade Solicitante: <código> <nome>`.
- **Colunas**: Hora Inicial | Hora Final | Paciente (`<código> <nome>`) | Sexo | Dt. Nasc.
- **Totais**: "Total por Solicitante" (3), "Total por Realizadora" (2) e "Total por Data" (1); sem total geral.
- **Falta no modelo**: unidade solicitante e códigos (entrega 2).
- **Pergunta (entrega 4)**: a ordem das linhas (o legado não ordena estritamente pela hora: parece agenda/profissional,
  com horários de 1 minuto em sequência). O rascunho ordena pela hora inicial; se a UNIRG quiser a ordem da agenda, a
  `ordenacao` passa a [`agenda`, `hora_inicial`].

### AG07 — Relatório de Agendas Marcadas x Realizadas - Analítico (retrato)

- **Fonte**: `agendamentos`, sintético. **Filtro**: período pela data agendada.
- **Grupos**: (1) `unidade_solicitante` + código: `Unidade Solicitante: <código> <nome>`; (2) `especialidade` + CBO:
  `Especialidade: <CBO> <ocupação>`; (3) `data_agendada` (dia): é a linha.
- **Linha**: Data Agendada | Qtde Agendamentos | Não Executados | Executados.
- **Totalizadores**: `agendamentos` (contagem), `nao_executados` (contagem com `nao_compareceu` sim), `executados`
  (contagem com `executado` sim). Rodapé da especialidade: "Total de Agendamentos por Especialidade", "Total Não
  Executados", "Total Executados"; totais gerais: "Total Geral por Especialidade", "Total Geral não Executados", "Total
  Geral Executados".
- **Falta no modelo**: unidade solicitante (entrega 2); "executado" = agendamento com atendimento realizado (entrega 3;
  até lá, atendimento encerrado). Hoje `ATENDIDO` é gravado na chegada, então chegada não é execução.
- **Perguntas (entrega 4)**: "Não Executados" é a falta registrada (no legado ficava 0, porque ninguém marcava a falta)
  ou "sem atendimento realizado"? Quais situações entram em "Qtde Agendamentos" (cancelados e remarcados)? A resposta
  vira condição do totalizador ou filtro fixo.

### AG08 — Relatório de Reagendamento de Pacientes (paisagem)

Desenhado nesta etapa (o legado não tinha dado de remarcação; o usuário liberou o desenho e ajusta com o sistema em
produção).

- **Fonte**: `agendamentos`, analítico, com filtro fixo `remarcacao` = sim (a remarcação cria um agendamento novo
  ligado ao anterior: cada remarcação é uma linha, inclusive a remarcação de remarcação).
- **Filtros**: período pela data do reagendamento (`marcado_em` do agendamento novo); unidade realizadora,
  profissional e especialidade (listas, mais de um valor).
- **Grupos**: (1) `unidade_realizadora` + código: `Unidade Realizadora: <código>-<nome>`; (2) `profissional` + código e
  especialidade: `Profissional: <código>-<nome> Especialidade: <ocupação>`.
- **Colunas**: Data do reagendamento | Paciente (`<código>-<nome>`) | Data e hora anteriores | Nova data e hora | Motivo
  | Canal (recepção, telefone, WhatsApp, aplicativo) | Usuário (quem reagendou).
- **Totais**: "Reagendamentos por Profissional" (nível 2) e "Total Geral".
- **Falta no modelo**: motivo, canal e autor da remarcação (entrega 2: hoje a remarcação pelo WhatsApp grava como autor
  quem marcou o original); códigos.

### AG09 — Relatório de Conferência de Agendamentos e Atendimentos - Analítico (retrato)

- **Fonte**: `conferencia`, analítico. **Filtro**: período pela data.
- **Grupos**: (1) `unidade` + código: `Unidade Realizadora: <código> <nome>`; (2) `profissional` + código:
  `Profissional: <código> <nome>`; (3) `data` (dia), com **quebra de página** e **grupos vazios**: "Data Agendamento:
  dd/mm/aaaa".
- **Detalhe em duas linhas**: `Paciente: <código> <nome>` e, abaixo,
  `Hora Agendamento: hh:mm   Código da Agenda: N   Código do Atendimento: N   Situação: <texto>`.
- **Totalizadores**: `agendados` (contagem com `registro` = AGENDAMENTO), `nao_compareceram` (contagem com
  `nao_compareceu` sim), `sem_agenda` (contagem com `registro` = SEM_AGENDAMENTO). Rodapé da data: "Total de Agendados",
  "Total Não Compareceram", "Total Sem Agenda". Sem total geral. Ordem: hora.
- **Falta no modelo**: códigos de agenda, profissional e unidade (entrega 2) e do atendimento (entrega 3); atendimento
  realizado (entrega 3).
- **Perguntas (entrega 4)**: "Não Compareceram" é a falta registrada ou "sem chegada" (expressável sem mudar o motor:
  condições `registro` = AGENDAMENTO, `chegada_registrada` não, `situacao_agendamento` diferente de Cancelado e
  Remarcado)? Os grupos vazios são todos os dias do período (como está) ou só os dias com agenda do profissional (aí a
  fonte ganha o registro "dia de agenda" vindo da grade, e o grupo vazio sai do dado)? A situação mostra "Chegou" (como
  a agenda) ou "Atendido" (como o legado)? Quais tipos de atendimento sem agendamento contam em "Sem Agenda"?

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
  `validarEspecificacao(spec, catalogo.fontes, { hoje: catalogo.hoje })` (o erro aparece no próprio campo, pelo
  `caminho`); operadores com `rotuloOperador`; valores pela enumeração ou pela rota de opções; períodos rápidos de
  `PERIODOS_RAPIDOS`; granularidade com `ROTULOS_GRANULARIDADE`; a prévia das colunas com `colunasDoResultado`.
- O resultado mostra o título, os filtros descritos, o escopo ("Unidade: ..." ou "Rede"), a tabela (as `colunas`, com
  os cabeçalhos de grupo e os subtotais na ordem do layout, lidos por `chaveDaParte` e formatados com as `colunas` e os
  `totalizadores`), a paginação, o total geral, o aviso de `truncado` e os botões de baixar (só os formatos do
  catálogo). Acessibilidade: tabela com `caption` e cabeçalhos, região viva anunciando "Relatório gerado com N linhas",
  foco no resultado, teclado em tudo; no celular, só a tabela rola na horizontal (a página não).
- Tudo com os componentes de `apps/web/src/components/ui` e no tom das outras telas.
- **Peso do zod na web.** `relatorios.ts` é o primeiro arquivo do shared a importar o zod, e o barril
  `@omnisaude/shared` (CJS) entra inteiro em todas as páginas: medido com esbuild, o zod soma ~550 KB minificado
  (~104 KB com gzip). Na integração, a web escolhe uma saída sem mudar o contrato: build ESM do shared (o bundler tira o
  que não usa), `transpilePackages` lendo a fonte, ou um subcaminho `@omnisaude/shared/relatorios` fora do barril,
  carregado só na rota `/relatorios`.

## IA (entrega 6)

A IA gera uma especificação estruturada (fonte, colunas, filtros, agrupamento), validada pela mesma camada
(`validarEspecificacao` com o catálogo do usuário) e compilada pelo mesmo compilador: **nunca executa SQL livre**.

1. Saída estruturada com `betaZodOutputFormat(especificacaoSchema)` (as enumerações vão para a descrição; o filtro
   vira `$defs` com `$ref`, sem recursão) e laço de correção com os erros da validação (código, caminho e mensagem),
   até 3 tentativas. Sem especificação válida, a tela mostra os erros e nada roda.
2. **Somente leitura, com o perfil de quem pergunta**: o contexto leva só o catálogo do usuário (`catalogoPermitido`: as
   fontes e os campos que ele vê, com rótulos, descrições, operadores e valores) e a execução segue o caminho avulso
   (`POST /relatorios/executar` com `origem: 'IA'`), com as permissões e o escopo dele.
3. **O mínimo ao modelo (LGPD)**: vai o esquema e o catálogo, nunca registro de paciente. A pergunta passa antes por um
   marcador: CPF, CNS e telefone (pelos dígitos) viram `[CPF_1]`, `[CNS_1]`, `[TELEFONE_1]`, e o servidor troca de volta
   os valores na especificação devolvida. Nome de pessoa não se reconhece com segurança: a tela avisa para não escrever
   nomes, e o filtro por nome se completa no construtor.
4. **Auditoria**: a execução e a exportação geradas pela IA vão para a trilha e para `report_runs` como as outras, com
   `origem: 'IA'`.

## Pendências

| Entrega         | Pendência                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2 (agenda)      | unidade solicitante no agendamento; códigos do sistema anterior de unidade, profissional, agenda e agendamento; prontuário do legado; motivo, canal e autor da remarcação (e o autor certo na remarcação pelo WhatsApp); cota por agenda e data (Gerar Agenda) e por unidade solicitante; decidir se a unidade solicitante também vê os agendamentos que pediu (o escopo de `agendamentos` passaria a `unidade_realizadora` OU `unidade_solicitante`) |
| 3 (atendimento) | código do atendimento; "atendimento realizado" (o `executado` segue essa regra); separar a chegada do atendimento (hoje `ATENDIDO` = chegada)                                                                                                                                                                                                                                                                                                         |
| 4 (relatórios)  | perguntas de cada AG (acima); registrar os sete em `RELATORIOS_FIXOS`; logotipo da instituição no PDF; prazo de guarda da especificação em `report_runs` (LGPD)                                                                                                                                                                                                                                                                                       |
| API             | `allowParams` e `maxLength` próprio no `validateBiQuery`, com o teste do pior caso dos `LIMITES_RELATORIO` contra o limite de 5.000 nós; no máximo 2 relatórios ao mesmo tempo por instituição (pool de 4 conexões dividido com o BI); `X-Execucao-Id` no CORS; teste de regressão do BI com `bi.rel_*`; índices com `EXPLAIN`                                                                                                                        |
| Web             | saída para o peso do zod no bundle (build ESM do shared, `transpilePackages` ou subcaminho `@omnisaude/shared/relatorios`)                                                                                                                                                                                                                                                                                                                            |
| Depois          | exportação em segundo plano, se os tetos não bastarem; PDF com marcação de acessibilidade (pdf-lib não faz: a tela é a versão acessível)                                                                                                                                                                                                                                                                                                              |

## Decisões

1. A especificação é JSON versionado (`v: 1`), de profundidade fixa e sem SQL; o catálogo é lista fechada e o SQL de
   cada campo fica só no servidor.
2. Seis fontes na v1 (`pessoas`, `agendamentos`, `vagas`, `atendimentos`, `encaminhamentos`, `conferencia`); a
   conferência existe para o AG09 (agendamentos e atendimentos sem agendamento lado a lado).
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
    com os rascunhos que o contrato expressa os sete.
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
    mudar o contrato.
