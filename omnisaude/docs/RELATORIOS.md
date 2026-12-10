# Relatórios (motor de relatórios da Fase 1)

Motor único para os relatórios do OmniSaúde: **relatórios prontos** (os AG do sistema anterior entram como definições
registradas), **modelos salvos** pelos usuários, o **construtor** para quem pode montar o próprio relatório e, depois, a
**IA** que monta a especificação a partir de uma pergunta. Substitui os relatórios do "Gestão da Saúde" do Assessor
Público ([Fase 1](FASE-1.md)).

Este documento é o **contrato** do motor: especificação, catálogo, escopo, rotas, permissões, auditoria, exportação,
relatórios fixos, modelos salvos e a migração `0035_relatorios`. O código do contrato está em
`packages/shared/src/relatorios.ts` (tipos, esquemas zod e regras puras, com testes). A etapa da API implementou o
motor em `apps/api/src/modules/relatorios` (catálogo SQL, compilador, execução, escopo, auditoria, histórico,
exportação, modelos e o registro dos fixos), a migração `0035_relatorios` e os testes `apps/api/test/relatorios-*`; as
seções marcadas "(etapa da API)" descrevem o que está no código. A tela é da etapa da web. O BI (`/bi`) continua como
está: o motor reaproveita peças dele (pool só de leitura, `validateBiQuery`), sem mudar o comportamento.

> **Nada de dado real aqui.** Os PDFs do legado têm dados de pacientes: não entram no repositório (que é público), nem
> trechos deles. As seções dos AG abaixo descrevem só a estrutura. Os testes usam dados sintéticos (CPF com dígitos
> calculados, nomes e ids inventados).

| Parte                                                                                                                      | Onde                                                                              | Etapa     |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------- |
| Contrato: especificação, catálogo, validação, layout, fixos, formatação, CSV, erros, rotas, tipos das respostas, auditoria | `packages/shared/src/relatorios.ts` (exportado em `packages/shared/src/index.ts`) | contrato  |
| Permissões `relatorios.*`                                                                                                  | `packages/shared/src/roles.ts`                                                    | contrato  |
| Testes do contrato e rascunhos dos AG                                                                                      | `packages/shared/test/relatorios.test.ts`                                         | contrato  |
| Banco: tabelas `report_models` e `report_runs`, views `bi.rel_*`, grants e índices                                         | migração `0035_relatorios` e `schema.prisma`                                      | API       |
| API: catálogo SQL, compilador, execução, exportação, modelos, histórico                                                    | `apps/api/src/modules/relatorios`                                                 | API       |
| Testes da API (segurança, permissões, escopo, totais, fuso, exportações, modelos, fixos de teste, motor)                   | `apps/api/test/relatorios-*.test.ts` e `apps/api/test/helpers/relatorios.ts`      | API       |
| Tela: abas Relatórios e Relatórios Personalizados (com busca), construtor, resultado, histórico                            | `apps/web/src/app/(app)/relatorios` e `apps/web/src/components/relatorios`        | web       |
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
| `fonte`                   | Chave de `FONTES_RELATORIO`: `pessoas`, `agendamentos`, `vagas`, `atendimentos`, `encaminhamentos`, `conferencia`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `modo`                    | `analitico` (padrão: uma linha por registro, com colunas) ou `sintetico` (uma linha por grupo do último nível; as colunas não entram e, sem totalizador, entra a contagem `quantidade`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `colunas`                 | Até 40, sem repetir; `rotulo` troca o título (até 80). Obrigatório no analítico.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `filtros`                 | Até 20. **E** entre filtros; **OU** entre os valores do mesmo filtro (até 50). `diferente` e `nao_contem` = nenhum dos valores.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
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
   concatenação. O mapa fica em `apps/api/src/modules/relatorios/catalogo/`, um arquivo por fonte (`pessoas.ts`,
   `agendamentos.ts`, `vagas.ts`, `atendimentos.ts`, `encaminhamentos.ts`, `conferencia.ts`), com os tipos e os blocos
   que se repetem em `tipos.ts` (`camposPacienteSql`, `camposUnidadeSql`) e o registro em `index.ts` (`CATALOGO_SQL` e
   `RELACOES_RELATORIOS`, a lista de relações do guarda):

   ```ts
   export const AGENDAMENTOS_SQL: FonteSql = {
     chave: 'agendamentos',
     de: 'bi.rel_agendamentos r', // em `vagas`, uma função que monta o FROM fixo (datas do período × turnos)
     relacoes: ['bi.rel_agendamentos'],
     id: ['id'], // desempate da ordem estável (em `vagas`: turno e data)
     campos: {
       data_agendada: { valor: 'inicio', data: 'instante' },
       dia_semana: { derivado: { tipo: 'dia_semana', instante: 'inicio' } },
       ...camposUnidadeSql('unidade_realizadora', 'unidade'), // unidade_realizadora (nome e id) e _cnes
       ...camposPacienteSql('inicio', { contato: true }), // paciente_*; a idade é a da data agendada
       // ... um item por campo não pendente da fonte
     },
   };
   ```

   `valor` é a coluna mostrada; `id` (na referência) é a que se filtra, agrupa, ordena no desempate e conta; `chave` (no
   texto) são as colunas sem acento e sem caixa da comparação (o nome civil e o social; `ordem` diz qual ordena);
   `distinto` troca a coluna da contagem distinta; `data` diz se a coluna é um instante em UTC (`instante`, convertido
   com o fuso) ou uma data civil (`civil`, sem fuso); `derivado` é o campo calculado no compilador (dia da semana, idade
   e faixa etária na data do registro ou hoje, dias entre duas datas). Um teste confere que cada mapa cobre exatamente os
   campos não pendentes da fonte e que cada coluna citada existe na view (e roda no banco como coluna, grupo e total).

2. **Só as views `bi.rel_*`** (e `generate_series` na fonte `vagas`). Funções: só as de `FUNCOES_RELATORIOS` (`count`,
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

## Execução (etapa da API)

1. **Pool só de leitura**: `tenants.readonlyPool(tenantId)` (réplica, ou o primário sem réplica; usuário no papel
   `omni_bi`, `search_path=bi`, `default_transaction_read_only=on`). Na réplica, o relatório pode estar alguns segundos
   atrás da tela. O pool tem **4 conexões por instituição, divididas com o BI**, e a exportação pode segurar uma por até
   60 s: a API deixa no máximo 2 relatórios rodando ao mesmo tempo por instituição (os outros esperam a vez; a espera
   conta no tempo limite e, estourado, dá 422 `CONSULTA_DEMORADA`), para o BI e a tela não ficarem sem conexão.
2. Cada execução: `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` (`INICIO_TRANSACAO`: um retrato só para a contagem,
   os grupos, os totais, a página e o cursor; no READ COMMITTED, um agendamento gravado entre uma consulta e outra
   entrava nas linhas e não nos totais, ou caía num grupo sem cabeçalho; a réplica aceita esse nível),
   `SET LOCAL statement_timeout` (`TEMPO_LIMITE_RELATORIO_MS`: 15 s na tela, 60 s na exportação; o prazo conta desde a
   chegada, com a espera pela vez e pela conexão, e cada consulta e cada lote recebem o tempo que resta), as consultas e
   `COMMIT` (`ROLLBACK` no erro). Erro `57014` → 422 `CONSULTA_DEMORADA`; qualquer outro → 422 `CONSULTA_FALHOU` (o
   detalhe vai só para o log; nunca o SQL para o cliente). Tipos: datas e horas já chegam como texto no formato da
   célula (regra 3 do compilador); contagens e somas (`bigint`, `numeric`) viram número no TypeScript, como no `toCell`
   do BI.
3. Ordem: (a) contagem das linhas; (b) na exportação, acima de `TETO_LINHAS_RELATORIO[formato]` → 422 `LINHAS_DEMAIS`
   com `{ linhas, teto, formato }` (nada é cortado em arquivo); na tela, acima de 10.000, `truncado: true` e só as
   páginas até o teto; página além da última → 400 `PAGINA_INVALIDA` com `{ pagina, paginas }` (o pedido já recusa, com
   400 `VALIDACAO` e sem ler nada, a página acima de `PAGINA_MAXIMA_RELATORIO` = 50, o teto da tela em páginas de 200);
   (c) a página (`TAMANHO_PAGINA_RELATORIO` = 200, `LIMIT/OFFSET` com a ordem estável) ou todas as linhas (exportação,
   em lotes: `DECLARE ... NO SCROLL CURSOR` e `FETCH 1000` até o fim, cada lote passado ao escritor do arquivo); (d)
   grupos e totais de todas as linhas, com `inicio` e `linhas` de cada grupo (contagens acumuladas na ordem dos grupos),
   em pré-ordem (cada grupo antes dos de dentro) — a tela recebe os grupos que tocam a página.
4. **Segunda barreira**: todo SQL gerado passa por `validateBiQuery` antes de rodar, com `allowedRelations` = as views
   `bi.rel_*`, a lista de funções do compilador, `maxRows` = teto + 1 e `maxLength` próprio (200.000 caracteres,
   `TAMANHO_MAXIMO_SQL`; o padrão, 20.000, é o do BI, e a maior especificação passa dele). Do resultado só vale o `ok`:
   roda o SQL do compilador, que já traz a ordem estável e o `LIMIT/OFFSET`, e não o `paginatedSql`, que envolveria a
   consulta sem garantir a ordem. O guarda ganhou as opções `allowParams` (padrão desligado: o BI continua recusando
   `$1`) e `maxNodes` (padrão 5.000, o do BI): os relatórios usam 20.000 nós (`NOS_MAXIMOS_SQL`), porque a maior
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

`ResumoAuditoriaRelatorio`: execução, ação (`EXECUTAR` ou `EXPORTAR`), origem (`FIXO`, `MODELO`, `AVULSO`, `IA`), relatório
fixo e modelo, fonte, modo, escopo e unidade do escopo, período resolvido (campo, de, até), filtros (campo, operador e
valores, **sem os valores** nos campos pessoais e clínicos, com a quantidade), campos usados (`camposUsados`), campos
sensíveis entre eles, formato, página, linhas, truncado, ok, código do erro, ms e `especificacaoHash` (sha256 hex de
`canonicalJson(especificacaoNormalizada)`, de `packages/database/src/audit.ts`).

`report_runs` guarda a especificação normalizada inteira (para repetir e conferir) e o próprio payload da trilha
(`audit_payload`), que se confere com `payloadMatches(payload, payload_hash)` da entrada (ligada pelo id). O pedido
inválido (400, inclusive a página acima de 50) não grava nada: não houve leitura de dado. O histórico do usuário
(`GET /relatorios/historico`) lista só as dele, sem a troca de página; a tela de Auditoria lista as entradas como as
outras.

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

No código (`apps/api/src/modules/relatorios/exportacao/`): um escritor por formato (`csv.ts`, `xlsx.ts`, `pdf.ts`, com
a interface de `tipos.ts`), que recebe o resumo (grupos e totais de todas as linhas) antes das linhas e depois as linhas
em lotes de 1.000, na ordem do relatório (cursor; ver "Execução"); `apresentacao.ts` tem o que os três dividem (texto
das partes do layout, rótulo com a unidade de medida, formatos das colunas). O CSV e a folha Dados do XLSX são
comprimidos ou escritos lote a lote; o PDF desenha a página conforme os lotes chegam e numera as páginas no fim. O
arquivo pronto vai na resposta inteiro (o teto do formato limita a memória: o maior, o CSV de 200.000 linhas). Se der
errado no meio, nada é enviado: a resposta é o erro, e `report_runs` e a trilha registram a falha.

As colunas do arquivo são as de `colunasDoResultado(spec)`: os campos dos grupos (com os exibidos), por nível, sem
repetir as colunas do detalhe, e depois as do detalhe; no sintético, os campos dos grupos e os totalizadores. Valores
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
  o total geral) e **Filtros** (instituição, título, período, filtros descritos, escopo, gerado em, usuário).
- **PDF** (pdf-lib, Helvetica com o texto passado por `toWinAnsi` de `apps/api/src/modules/signatures/pdf.ts`), no
  `LayoutRelatorio`: A4 retrato (595,28 × 841,89) ou paisagem (`layout.orientacao`); em toda página, o cabeçalho, de
  altura limitada e montado uma vez: o nome da instituição (`ctx.tenant.name`, numa linha) e "Página X de Y" (numeração
  na segunda passada), o título e "Gerado em dd/mm/aaaa hh:mm" com o escopo (até 2 linhas cada) e os filtros
  (`filtrosNoCabecalho`, com os `filtrosDescritos`: o formulário no fixo, os filtros nos outros) em até 2 linhas; com
  mais, a segunda termina em "… (lista completa na 1ª página)", e a lista inteira sai uma vez, no corpo da primeira
  página. Assim sobra página para as linhas com qualquer filtro. Rodapé `Usuário: <nome>`. Cabeçalho de grupo pelas
  `ParteTexto` (valor achado por `chaveDaParte`; prefixo e sufixo só com valor; `juntoAoAnterior` na mesma linha do
  nível de fora), repetido com "(continuação)" quando o grupo passa de página (sem pedir espaço: com o cabeçalho
  limitado, sempre cabe); `quebraPagina` começa página nova; subtotais no rodapé do grupo com os rótulos de
  `LayoutTotal`; grupo vazio com cabeçalho e totais 0; detalhe em colunas (larguras pelos pesos, número à direita, texto
  cortado com reticências, como o legado, por busca binária no comprimento, medindo no máximo o que cabe: um texto de
  20.000 letras custa umas dez medidas curtas) ou em linhas de texto (`detalhe.modo = 'linhas'`, AG09); no sintético, o
  último nível em linha de tabela (`LayoutGrupo.linha`); total geral no fim com os rótulos de `totaisGerais`; o texto
  solto maior que uma página (a lista dos filtros, as observações) segue linha a linha pelas páginas. Metadados: título
  e idioma pt-BR. O logotipo ainda não existe na configuração da instituição (pendência): até lá, só o nome.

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

Na API, `RegistroRelatoriosFixos` (`fixos.ts`) começa com `RELATORIOS_FIXOS` e tem `registrar(def)`, que só aceita a
definição que passa por `validarDefinicaoFixa`. É por ele que `apps/api/test/relatorios-fixos.test.ts` monta, só no
teste e com dados sintéticos, três relatórios no desenho dos AG: `TESTE_AG02` (quatro níveis com cabeçalho e
exibidos, paisagem, detalhe em colunas, subtotais com rótulos próprios, sem total geral, o formulário no cabeçalho),
`TESTE_AG07` (sintético com contagens condicionais, uma linha por dia, rodapés e totais gerais com rótulos) e
`TESTE_AG09` (conferência, o dia sem nada com os totais zerados, uma página por dia, detalhe em duas linhas e o
cabeçalho repetido com "(continuação)"), conferidos na tela, no PDF e no XLSX. Os AG de verdade entram na entrega 4,
depois que a agenda fechar a semântica.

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
tela). Todas com `@ModuloAtivo('relatorios')` (403 `MODULO_DESLIGADO`). Corpo inválido: 400 `VALIDACAO` (também a
`pagina` acima de `PAGINA_MAXIMA_RELATORIO` = 50, ou de `PAGINA_MAXIMA_HISTORICO` = 10.000 no histórico). Os POST de
ação respondem 200 (`@HttpCode(200)`); criar e duplicar, 201; excluir, 204.

| Nome                 | Método e caminho                                                                              | Permissão                  | Também            | Corpo ou consulta                                                                                   | Resposta                | Erros próprios                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------- | -------------------------- | ----------------- | --------------------------------------------------------------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalogo`           | `GET /relatorios/catalogo`                                                                    | ler, personalizar          |                   |                                                                                                     | `RespostaCatalogo`      |                                                                                                                                               |
| `opcoes`             | `GET /relatorios/opcoes/:lista` (`LISTAS_OPCOES`: unidades, profissionais, agendas, usuarios) | ler, personalizar          |                   | `consultaOpcoesSchema` (`busca`, `limite` até 200, padrão 50)                                       | `RespostaOpcoes`        | 400 lista desconhecida                                                                                                                        |
| `executar`           | `POST /relatorios/executar`                                                                   | personalizar               |                   | `pedidoExecutarSchema` (`especificacao`, `pagina` até 50, `titulo`, `origem` AVULSO ou IA)          | `ResultadoRelatorio`    | 400 `ESPECIFICACAO_INVALIDA`, `PAGINA_INVALIDA`; 403 `FONTE_NAO_PERMITIDA`, `CAMPO_NAO_PERMITIDO`; 422 `CONSULTA_DEMORADA`, `CONSULTA_FALHOU` |
| `exportar`           | `POST /relatorios/exportar`                                                                   | exportar                   | personalizar      | `pedidoExportarSchema` (`especificacao`, `formato`, `titulo`, `origem`)                             | arquivo                 | os de executar e 422 `LINHAS_DEMAIS`                                                                                                          |
| `modelos`            | `GET /relatorios/modelos`                                                                     | ler, personalizar          |                   | `consultaModelosSchema` (`busca`, `escopo` meus, compartilhados ou todos, `fonte`)                  | `ListaModelosRelatorio` |                                                                                                                                               |
| `criarModelo`        | `POST /relatorios/modelos`                                                                    | personalizar               |                   | `pedidoCriarModeloSchema` (`nome`, `descricao`, `especificacao`, `compartilhado`)                   | `ModeloRelatorio` (201) | 400/403 da validação; 403 `PROIBIDO` (compartilhado sem `relatorios.compartilhar`); 409 `MODELO_NOME_DUPLICADO`                               |
| `modelo`             | `GET /relatorios/modelos/:id`                                                                 | ler, personalizar          |                   |                                                                                                     | `ModeloRelatorio`       | 404 `MODELO_NAO_ENCONTRADO`                                                                                                                   |
| `alterarModelo`      | `PATCH /relatorios/modelos/:id`                                                               | personalizar               |                   | `pedidoAlterarModeloSchema` (`versao`, `nome`, `descricao`, `especificacao`)                        | `ModeloRelatorio`       | 403 `MODELO_SEM_ACESSO`; 404; 409 `MODELO_ALTERADO`, `MODELO_NOME_DUPLICADO`; 400/403 da validação                                            |
| `duplicarModelo`     | `POST /relatorios/modelos/:id/duplicar`                                                       | personalizar               |                   | `pedidoDuplicarModeloSchema` (`nome`)                                                               | `ModeloRelatorio` (201) | 404; 409 `MODELO_NOME_DUPLICADO`                                                                                                              |
| `excluirModelo`      | `DELETE /relatorios/modelos/:id`                                                              | personalizar, compartilhar |                   |                                                                                                     | 204                     | 403 `MODELO_SEM_ACESSO`; 404                                                                                                                  |
| `compartilharModelo` | `POST /relatorios/modelos/:id/compartilhar`                                                   | compartilhar               |                   | `pedidoCompartilharModeloSchema` (`compartilhado`, `versao`)                                        | `ModeloRelatorio`       | 403 `MODELO_SEM_ACESSO` (compartilhar o de outra pessoa); 404; 409 `MODELO_ALTERADO`                                                          |
| `executarModelo`     | `POST /relatorios/modelos/:id/executar`                                                       | ler, personalizar          |                   | `pedidoExecutarModeloSchema` (`pagina`, `periodo` que troca o do modelo nesta execução)             | `ResultadoRelatorio`    | 404 e os de executar                                                                                                                          |
| `exportarModelo`     | `POST /relatorios/modelos/:id/exportar`                                                       | exportar                   | ler, personalizar | `pedidoExportarModeloSchema` (`formato`, `periodo`)                                                 | arquivo                 | 404 e os de exportar                                                                                                                          |
| `fixos`              | `GET /relatorios/fixos`                                                                       | ler                        |                   | `consultaFixosSchema` (`busca`)                                                                     | `ListaRelatoriosFixos`  |                                                                                                                                               |
| `fixo`               | `GET /relatorios/fixos/:id`                                                                   | ler                        |                   |                                                                                                     | `DetalheRelatorioFixo`  | 404 `RELATORIO_NAO_ENCONTRADO` (também o que o usuário não pode ver)                                                                          |
| `executarFixo`       | `POST /relatorios/fixos/:id/executar`                                                         | ler                        |                   | `pedidoExecutarFixoSchema` (`valores`: chave do formulário → valor; `pagina`)                       | `ResultadoRelatorio`    | 400 `FORMULARIO_INVALIDO`; 404; os de executar                                                                                                |
| `exportarFixo`       | `POST /relatorios/fixos/:id/exportar`                                                         | exportar                   | ler               | `pedidoExportarFixoSchema` (`valores`, `formato`)                                                   | arquivo                 | os de executarFixo e 422 `LINHAS_DEMAIS`                                                                                                      |
| `historico`          | `GET /relatorios/historico`                                                                   | ler, personalizar          |                   | `consultaHistoricoSchema` (`busca` no título, `pagina` até 10.000; `TAMANHO_PAGINA_HISTORICO` = 50) | `HistoricoRelatorios`   |                                                                                                                                               |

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
`GRANT SELECT ON ALL TABLES IN SCHEMA bi` da `0002` só valeu para as views que existiam):

Colunas do paciente (bloco `paciente_*` nas views de agenda, atendimento e encaminhamento): `paciente_id`,
`paciente_nome` (nome social ou civil), `paciente_nome_chave`, `paciente_nome_social_chave`, `paciente_codigo`,
`paciente_cpf`, `paciente_cns`, `paciente_sexo`, `paciente_data_nascimento`, `paciente_municipio`,
`paciente_municipio_chave`, `paciente_uf` (e `paciente_telefone`, `paciente_telefone_fixo` só em `bi.rel_agendamentos`).

- `bi.rel_pessoas` (`patients` sem os unificados): `id`, `codigo`, `sistema_origem`, `nome`, `nome_civil`,
  `nome_social`, `nome_chave`, `nome_social_chave`, `cpf`, `cns`, `data_nascimento`, `sexo`, `raca_cor`, `nome_mae`,
  `nome_mae_chave`, `telefone`, `telefone_fixo`, `telefone_recado`, `municipio`, `municipio_chave`, `uf`,
  `municipio_ibge`, `bairro`, `bairro_chave`, `situacao_cadastro`, `data_obito`, `falecido`, `bolsa_familia`,
  `cadastrado_em`, `atualizado_em`.
- `bi.rel_agendamentos` (`appointments` com agenda, unidade, profissional, quem marcou, paciente, agendamento anterior,
  atendimento ligado e solicitação da regulação): `id`, `inicio`, `fim`, `situacao`, `tipo`, `unidade_id`,
  `unidade_nome`, `unidade_cnes`, `profissional_id`, `profissional_nome`, `agenda_id`, `agenda_nome`, `cbo`, o bloco do
  paciente, `marcado_por_id`, `marcado_por_nome`, `marcado_por_cpf`, `marcado_em`, `confirmado_em`,
  `canal_confirmacao`, `cancelado_em`, `motivo_cancelamento`, `motivo_cancelamento_chave`, `remarcado_de_id`,
  `remarcado_de`, `remarcacao`, `atendimento_id`, `atendimento_situacao`, `chegada_registrada`, `executado`,
  `nao_compareceu`, `protocolo_regulacao`, `veio_da_regulacao`. O atendimento e a solicitação da regulação são os mais
  recentes do agendamento (`LATERAL ... LIMIT 1`), o que mantém uma linha por agendamento.
- `bi.rel_agenda_turnos` (`schedule_rules` com `schedules`, `units`, `users`): `turno_id`, `agenda_id`, `agenda_nome`,
  `agenda_ativa`, `unidade_id`, `unidade_nome`, `unidade_cnes`, `profissional_id`, `profissional_nome`, `cbo`,
  `duracao_consulta_min`, `dia_semana`, `hora_inicial`, `hora_final`, `cotas_primeira`, `cotas_retorno`, `horarios`
  (os horários que cabem no turno pela duração da consulta, a conta da grade da agenda). A fonte `vagas` cruza os turnos
  com as datas do período (`generate_series`, no SQL fixo da API) e conta as utilizadas em `bi.rel_agendamentos`
  (AGENDADO, CONFIRMADO, ATENDIDO e FALTOU, início dentro do turno no fuso, por tipo); o bloqueio que cruza o turno
  marca `bloqueado`, sem descontar cota.
- `bi.rel_agenda_bloqueios` (`schedule_blocks`, sem o motivo): `agenda_id`, `inicio`, `fim`.
- `bi.rel_atendimentos` (`encounters` com unidade, paciente, responsável, quem abriu, agendamento, lotação e última
  triagem): `id`, `inicio`, `fim`, `duracao_min`, `unidade_id`, `unidade_nome`, `unidade_cnes`, `tipo`, `situacao`,
  `profissional_id`, `profissional_nome`, `cbo`, `agendamento_id`, `agendamento_inicio`, `agendado`, o bloco do
  paciente, `registrado_por_id`, `registrado_por_nome`, `desfecho`, `cid_principal`, `classificacao_risco`.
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
> relações de `BI_RELATIONS` (`apps/api/src/modules/bi/catalog.ts`), que não mudam. O teste de regressão
> (`relatorios-api.test.ts`) confere que `/api/bi/run` e `/api/bi/export` recusam cada view `bi.rel_*` (422
> `SQL_RECUSADO`) e continuam abrindo as do BI. Separar em outro papel de banco (com outro
> usuário de login na réplica) fica para quando houver necessidade, porque mexe na infraestrutura dos clusters.

**Índices** (conferidos com `EXPLAIN (ANALYZE, BUFFERS)` em volume sintético: 30 unidades, 200 agendas, 100 mil
pessoas, 400 mil agendamentos em dois anos, 210 mil atendimentos e 60 mil solicitações; as consultas típicas de cada
fonte, no SQL do compilador, com todos os índices e sem cada um, numa transação desfeita). Ficaram os quatro que
mudaram o tempo. Os de `created_at` (período pela data de digitação, AG08, e pela data da solicitação, na rede) mudaram
no máximo 3 ms, porque a ligação com o atendimento e com a regulação domina o tempo, e ficaram de fora; o de
`rescheduled_from_id` também (a remarcação só lê o agendamento anterior pela chave primária). Os quatro também estão no
`schema.prisma` (`@@index`).

| Índice                                 | Consultas                                                               | Com todos os índices                          | Sem este índice                                            |
| -------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------- |
| `encounters (appointment_id)`          | agendamentos, conferência e vagas (cada linha de `bi.rel_agendamentos`) | 2 a 7 ms no mês da unidade; até 0,2 s na rede | 1 a 4 s na unidade (×280 a ×910); mais de 20 s na rede     |
| `regulation_requests (appointment_id)` | as mesmas                                                               | as mesmas                                     | 0,6 a 2,4 s na unidade (×180 a ×530); mais de 20 s na rede |
| `appointments (unit_id, starts_at)`    | agendamentos e conferência no escopo da unidade, com o período          | 4 a 7 ms                                      | 26 a 28 ms (×4 a ×7)                                       |
| `encounters (unit_id, started_at)`     | atendimentos no escopo da unidade, com o período                        | 2 a 6 ms                                      | 11 a 18 ms (×3 a ×5)                                       |

O volume e o roteiro ficam fora do repositório (dados sintéticos num banco de rascunho); para refazer, basta carregar um
volume parecido e rodar `EXPLAIN (ANALYZE)` no SQL que o compilador gera (`CompiladorRelatorio`).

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
- **Foco e avisos** (correção de 09/12/2026): ao abrir o construtor ou um modelo e ao voltar à lista, o foco vai ao
  título da vista (e não ao começo da página); ao tirar um valor escolhido, ao campo dele; ao excluir um modelo, ao
  título da lista (o `Dialog` ganhou `focoAoFechar`, para quando quem abriu some). Repetir um modelo pelo histórico com
  o construtor aberto pergunta antes, como as outras saídas. O "hoje" do construtor é o do catálogo (o da instituição),
  não o do aparelho. Sem linha nenhuma, os grupos vazios aparecem com os totais zerados e um aviso ("Nenhum registro
  encontrado" fica para o resultado sem grupo). A busca dos fixos usa só a resposta do termo atual e, se a busca pelas
  palavras-chave falha, avisa e filtra pelo que a tela tem. Baixar o arquivo sem conexão, com a sessão vencida ou com
  uma resposta que não é JSON dá as mesmas mensagens das outras chamadas (`api.download`).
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

| Entrega         | Pendência                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2 (agenda)      | unidade solicitante no agendamento; códigos do sistema anterior de unidade, profissional, agenda e agendamento; prontuário do legado; motivo, canal e autor da remarcação (e o autor certo na remarcação pelo WhatsApp); cota por agenda e data (Gerar Agenda) e por unidade solicitante; decidir se a unidade solicitante também vê os agendamentos que pediu (o escopo de `agendamentos` passaria a `unidade_realizadora` OU `unidade_solicitante`); teto no tamanho do motivo do cancelamento (a rota da agenda aceita qualquer tamanho: o PDF e o XLSX cortam, mas o texto inteiro vai para o banco, a tela e o CSV) |
| 3 (atendimento) | código do atendimento; "atendimento realizado" (o `executado` segue essa regra); separar a chegada do atendimento (hoje `ATENDIDO` = chegada)                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 4 (relatórios)  | perguntas de cada AG (acima); registrar os sete em `RELATORIOS_FIXOS`; logotipo da instituição no PDF; prazo de guarda da especificação em `report_runs` (LGPD)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Integração      | juntar a `0035_relatorios` com a migração da entrega 2 (número e, se a agenda criar os mesmos, os índices de `appointments` e `encounters`) e os `@@index` de `Appointment`, `Encounter` e `RegulationRequest` no `schema.prisma`; quando a entrega 2 gerar a agenda por data (Gerar Agenda), a fonte `vagas` passa a ler as cotas dela em vez da grade semanal (`catalogo/vagas.ts`)                                                                                                                                                                                                                                    |
| Web             | saída para o peso do zod no bundle (build ESM do shared, `transpilePackages` ou subcaminho `@omnisaude/shared/relatorios`); teste de navegador para o foco (a suíte da web não tem DOM: o foco ao trocar de vista, tirar um valor e excluir um modelo foi conferido no Chromium na correção, e o teste regular confere o código); o "hoje" do catálogo é o da abertura da tela (com a tela aberta depois da meia-noite, vale o de ontem até recarregar)                                                                                                                                                                  |
| Depois          | exportação em segundo plano, se os tetos não bastarem; PDF com marcação de acessibilidade (pdf-lib não faz: a tela é a versão acessível); PDF com a lista de filtros longa: na 1ª página, os títulos das colunas ficam acima da lista, e não junto das linhas                                                                                                                                                                                                                                                                                                                                                            |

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

Decisões da etapa da API:

17. O SQL do catálogo fica num arquivo por fonte (`catalogo/`), e um teste confere que cada mapa cobre exatamente os
    campos não pendentes da fonte e que cada coluna existe na view e roda no banco (como coluna, grupo e total).
18. As colunas booleanas e calculadas que o catálogo pede saem prontas da view (`falecido`, `remarcacao`,
    `nao_compareceu`, `veio_da_regulacao`, `horarios`, `duracao_min`, `agendado`), sem expressão no compilador.
19. Grupos vazios: os dias, meses ou anos do período são calculados em TypeScript (`baldesDoPeriodo`) e vão como um
    parâmetro de array (`unnest`) no sintético; no analítico entram na montagem dos grupos. O SQL não depende do fuso
    para isso.
20. O guarda dos relatórios aceita até 200.000 caracteres (`TAMANHO_MAXIMO_SQL`), porque a maior especificação passa
    dos 20.000 do BI; o limite de 5.000 nós continua o do guarda, e o teste prova que a maior especificação cabe nele.
    _Mudou na correção (28): os relatórios passam a 20.000 nós._
21. A exportação lê em lotes de 1.000 (cursor) e escreve o arquivo conforme os lotes chegam; o arquivo pronto vai
    inteiro na resposta, com a memória limitada pelo teto do formato. Exportação em segundo plano só se os tetos não
    bastarem.
22. A execução que falha (tempo, teto, erro do banco) também grava `report_runs` e a trilha, com o código do erro; o
    detalhe do banco fica só no log. Se essa gravação falha, a resposta é o erro genérico, sem os detalhes (correção).
23. `report_runs.title_key` (`chaveDeBusca` do título) para a busca do histórico sem acento e sem caixa.
24. Índices: só os quatro que o `EXPLAIN` justificou (ligação do agendamento com o atendimento e com a regulação; escopo
    da unidade com o período em agendamentos e atendimentos).
25. Os relatórios de teste no desenho dos AG (`TESTE_AG02`, `TESTE_AG07`, `TESTE_AG09`) ficam só nos testes, com dados
    sintéticos; o registro de produção continua vazio até a entrega 4.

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
