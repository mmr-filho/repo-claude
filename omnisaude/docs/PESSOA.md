# Pessoas: cadastro, busca, óbito e situação (Fase 1, entrega 1)

Entrega 1 da [Fase 1](FASE-1.md): o módulo **Pessoas** no lugar da tela "Pessoa" do Assessor Público. Parte do
cadastro que já existia (NUC-1: documentos, nome social, filiação, raça/cor, CPF e CNS validados e únicos, NIS, CEP
que preenche o endereço, OCR, CADSUS, domicílio e família, unificação de cadastros) e acrescenta o que faltava para o
uso real. Os campos exatos do legado só virão com os prints da tela Pessoa: o que está aqui é genérico, e os pontos que
esperam o legado estão no fim. A importação das pessoas do legado está em [`MIGRACAO.md`](MIGRACAO.md).

| Parte | Onde |
|---|---|
| Regras, mensagens e leitura da busca (as mesmas na API e na tela) | `packages/shared/src/pessoa.ts` |
| Banco | migração `0032_pessoa_cadastro` (só colunas novas em `patients`, o tipo `PatientStatus`, CHECKs, índices e o gatilho das chaves de busca); a `0043_chave_do_nome` (entrega 7) troca a função das chaves (`omni_chave_nome`) pela regra de `personNameKey` e recalcula as que mudam |
| API | `apps/api/src/modules/patients` (cadastro, busca, lista, óbito e situação), `modules/agenda` (recusa da agenda), `modules/integrations/mensagens-falecido.ts` (mensagens suspensas) |
| Telas | `/pessoas`, `/pessoas/nova`, a ficha `/paciente`, a busca global do cabeçalho (`components/shell/busca-global.tsx`) e a busca de pessoa das outras telas (`components/patients/patient-search.tsx`) |

## Cadastro

O que entrou na entrega (`POST /api/patients` e `PATCH /api/patients/:id`, com `paciente.cadastrar`):

| Campo | Regra |
|---|---|
| Etnia (`etnia`) | código de 4 dígitos, guardado só com raça/cor indígena (05); com outra raça/cor, fica vazio (como no BPA e no e-SUS) |
| Nacionalidade (`nationality`) | código de 3 dígitos da coluna que já existia; 010 (brasileira) é o padrão. A tela oferece "Brasileira" ou "Estrangeira", com o código |
| Telefones | celular (`phone`), fixo (`landlinePhone`), recado (`messagePhone`) e com quem falar no recado (`messageContact`, até 80). Gravados só com os dígitos, sem o 55 do país e sem o 0 da discagem; DDD que existe, 10 ou 11 dígitos, e o celular de 11 dígitos começa com 9 |
| Ponto de referência | `address.referencePoint`, até 200 caracteres |
| Responsável legal | `guardian`: nome (3 a 150), CPF (opcional, válido e diferente do CPF da pessoa) e vínculo; `guardian: null` apaga (abaixo) |
| Código do sistema anterior | `legacyCode` (até 40) e `legacySource` (abaixo) |
| Situação e óbito | rotas próprias (abaixo), não vão no corpo do cadastro |

Regras de formato:

- O formato errado volta **400 VALIDACAO** com `details: [{path, message}]` e a mensagem do campo, a mesma que a tela
  mostra (`MSG_PESSOA`): "O NIS tem 11 dígitos", "O CEP tem 8 dígitos", "Telefone inválido: informe o DDD e o número
  (10 ou 11 dígitos)", etnia, nacionalidade, CBO, código IBGE, e-mail, data de nascimento que não existe no calendário
  e texto maior que o campo. Antes, parte desses erros chegava ao banco e voltava 500.
- CPF e CNS continuam com **422** `CPF_INVALIDO` e `CNS_INVALIDO` (o dígito verificador é conferido no serviço).
- O NIS é conferido pelo tamanho (11 dígitos), sem o dígito verificador.
- Na edição, só os campos enviados são conferidos: um valor antigo fora da regra não impede mudar outro campo. O valor
  que não cabe na coluna também para com 400 no serviço (é o caminho do app do ACS).

Conflitos (**409**, cada um com o seu código; antes todos eram `CONFLITO`):

| Código | Quando | Detalhes |
|---|---|---|
| `PACIENTE_DUPLICADO` | CPF ou CNS de outro cadastro | `details.duplicates` |
| `POSSIVEL_DUPLICIDADE` | mesmo nome e nascimento de outro cadastro | `details.duplicates` e `needsConfirmation`; reenviar com `confirmNotDuplicate: true` cadastra |
| `CODIGO_LEGADO_EM_USO` | o código do sistema anterior já está em outro cadastro ("O código X (Assessor Público) já está no cadastro de Fulana") | `details.patient` |

**Duplicidade enquanto digita**: `POST /api/patients/duplicates` aceita dados parciais
(`{cpf?, cns?, name?, birthDate?, motherName?, excludeId?}`). Só confere CPF ou CNS completos e válidos, ou nome (3
letras ou mais) com nascimento; sem critério, devolve `[]`. `excludeId` tira da resposta o cadastro em edição, e CPF e
CNS vêm primeiro.

**Unificação de cadastros** (`POST /api/patients/:id/merge`, `paciente.unificar`): o cadastro que fica completa o
que estiver vazio com o do duplicado, agora também a etnia, os telefones fixo e de recado, o contato do recado e o
ponto de referência; o responsável legal e o óbito passam cada um em grupo (quando o que fica não tem). O código do
sistema anterior sai do duplicado antes de ir para o que fica, como o CPF e o CNS; se o que fica já tem o seu, o do
duplicado continua no cadastro unificado, que redireciona.

## Busca

**Busca rápida** (`GET /api/patients?q=`, `paciente.ler`): devolve no máximo 20 pessoas, sem os cadastros
unificados, com as falecidas por último. É a busca da recepção, da agenda, das outras telas e do cabeçalho. O texto é
lido por `interpretarBusca` (`@omnisaude/shared`):

| O que se digita | Como é lido |
|---|---|
| Nome | nome civil ou social sem acento, cada palavra em qualquer ordem |
| `dd/mm/aaaa` | data de nascimento |
| `maria 01/02/1990` | nome com nascimento |
| 11 ou 15 dígitos | CPF ou CNS, exatos |
| 8 a 11 dígitos | celular, fixo ou recado terminados nesses números, com ou sem DDD |
| Letras com números | código do sistema anterior, igual, sem diferença de maiúsculas (um nome não tem número; "M-11" não traz todo nome com M) |

Um número também é procurado como código do sistema anterior (o código numérico do legado é achado pelos dígitos).

O nome social e o nome da mãe são procurados pelas chaves que o banco calcula num gatilho (`social_name_key` e
`mother_name_key`, com `omni_chave_nome`). Desde a migração `0043_chave_do_nome` (entrega 7), a função segue a regra de
`personNameKey`, a mesma do nome civil e do termo digitado: a decomposição Unicode tira o acento de toda letra latina
(ś, š, ć, ğ, além das do português e do espanhol), e ß e as ligaduras viram SS, FF, FI... Antes dela, só as letras do
português e do espanhol perdiam o acento, e a mãe "Wiśniewska" não era achada nem com a grafia exata. As letras sem
decomposição (ł, đ, ø, æ, œ) saem, como no nome civil: "Michał" acha "Michał", e "michal" não. A 0043 exige o banco em
UTF8 (o `normalize()`); em outra codificação, ela para com a mensagem e a busca fica como estava.

**Lista paginada** (`GET /api/patients/lista`): exige `paciente.cadastrar`, `paciente.unificar` ou `prontuario.ler`,
o mesmo critério do item Pessoas do menu, para que não se percorra a população inteira só com `paciente.ler`.
Parâmetros: `busca` (lida como o `q`), `mae`, `nascimento` (dd/mm/aaaa ou AAAA-MM-DD), `telefone`, `codigoLegado`,
`situacao` (ATIVO ou INATIVO), `falecidos` (incluir, excluir ou somente; padrão incluir), `ordem` (nome ou recentes),
`pagina` e `porPagina` (5 a 100; padrão 25). Resposta `{total, pagina, porPagina, itens}`; cada item é o resumo da
pessoa mais `phone`, `legacyCode`, `legacySource` e `statusReason` (só no inativo).

O resumo da pessoa, em todas as rotas que o devolvem, ganhou `deceasedAt` (AAAA-MM-DD ou null) e `status`. A ficha
(`GET /api/patients/:id`) ganhou etnia, nacionalidade, os telefones novos, o ponto de referência, o responsável legal,
o código do sistema anterior, a situação com o motivo e quem mudou, e `deceased` (data, fonte, observação, quando e
quem registrou) ou null.

**Tela Pessoas** (`/pessoas`, no menu para quem tem `paciente.cadastrar`, `paciente.unificar` ou `prontuario.ler`;
o endereço antigo `/pacientes` leva para cá):

- busca livre com espera curta e atalhos **Ativos** (padrão: ativos e sem óbito), **Inativos**, **Falecidos** e
  **Todos**;
- busca avançada (nascimento, mãe, telefone e código anterior), com o erro no próprio campo;
- ordem por nome ou mais recentes, total anunciado ao leitor de tela, tabela no computador e cartões no celular,
  paginação;
- **Nova pessoa** (`/pessoas/nova`, o cadastro da recepção) e a aba **Possíveis duplicidades** (com
  `paciente.unificar`);
- aceita `?busca=` (é o "Ver todas" da busca global).

## Óbito

`POST /api/patients/:id/obito` (`paciente.cadastrar`), corpo `{data: AAAA-MM-DD, fonte, observacao?}` (observação até
500 caracteres; o número da DO, por exemplo). Fontes (`FONTE_OBITO`): `DECLARACAO_OBITO`, `CERTIDAO_OBITO`, `SIM`,
`ATENDIMENTO`, `FAMILIA` e `OUTRA`. A data fica em `deceased_at`, à meia-noite UTC da data civil (a mesma coluna que os
indicadores, os programas, o ACS, o e-SUS e a vigilância já liam), com a fonte, a observação e quem registrou e quando.

| Recusa | Código |
|---|---|
| Data depois de hoje, no fuso da instituição | 422 `DATA_OBITO_FUTURA` |
| Data antes do nascimento | 422 `DATA_OBITO_ANTES_DO_NASCIMENTO` |
| Óbito já registrado (para corrigir, desfaça e registre de novo) | 409 `OBITO_JA_REGISTRADO` |
| Cadastro unificado em outro / cadastro inexistente | 409 `PACIENTE_UNIFICADO` / 404 |

Efeitos, na mesma transação, com a trilha `paciente.obito.registrar`:

- os agendamentos AGENDADO ou CONFIRMADO a partir do início do dia do óbito (no fuso da instituição) passam a
  CANCELADO, com o motivo "Óbito registrado no cadastro";
- as mensagens AGENDADA de confirmação, lembrete e remarcação de consulta, lembrete de medicação e aviso (devolutiva da
  regulação, convite da pesquisa de satisfação) passam a CANCELADA. A resposta da ouvidoria e a conversa com o
  assistente continuam: a manifestação pode ter sido aberta pela família;
- as entradas AGUARDANDO ou OFERTADO da lista de espera passam a DESISTIU.

A resposta é `{patient, agendamentosCancelados, mensagensSuspensas, saiuDaListaDeEspera}`.

**Agenda e mensagens depois do óbito**: a marcação (`POST /api/agenda/agendamentos`) recusa a pessoa com 422
`PACIENTE_FALECIDO` ("Óbito registrado em dd/mm/aaaa: a pessoa não recebe agendamento"), e o mesmo vale para a
remarcação, o WhatsApp, o assistente e a regulação, que usam a mesma marcação, e para a lista de espera
(`POST /api/agenda/lista-espera`). O cancelamento de um agendamento oferece a vaga ao primeiro da fila sem óbito. No
envio do WhatsApp, a mensagem vencida de pessoa com óbito é cancelada, com a mesma exceção da ouvidoria.

**Desfazer** (`POST /api/patients/:id/obito/desfazer`, corpo `{motivo}` de 5 a 300 caracteres): limpa o óbito e grava
na trilha `paciente.obito.desfazer` os dados anteriores; sem óbito, 409 `SEM_OBITO`. Não devolve agendamentos,
mensagens nem a lista de espera (a tela avisa).

Limites conhecidos: a vaga liberada pelo registro do óbito não é oferecida à lista de espera (os agendamentos são
cancelados direto, sem passar pelo cancelamento da agenda); o óbito que chega pela unificação de cadastros não cancela
o que o cadastro que fica já tinha (a agenda recusa os novos e o envio cancela as mensagens vencidas).

## Situação do cadastro

`POST /api/patients/:id/situacao` (`paciente.cadastrar`), corpo `{situacao: ATIVO | INATIVO, motivo}`: o motivo é
obrigatório para inativar (3 a 300 caracteres; o banco também exige, CHECK `patients_inativo_com_motivo`). Grava quem
mudou e quando, com a trilha `paciente.situacao`. Os cadastros que já existiam ficaram ativos. **O inativo só fica
marcado e filtrável**: não bloqueia nada até virem as regras do legado.

## Responsável legal

Para menor de idade ou pessoa incapaz: nome, CPF (opcional, válido e diferente do da pessoa) e vínculo
(`VINCULO_RESPONSAVEL`: MAE, PAI, AVO, IRMAO, TIO, TUTOR, CURADOR, GUARDA_JUDICIAL e OUTRO). No formulário, a pessoa
com menos de 18 anos mostra o aviso para informar o responsável; ao começar a preencher, o nome e o vínculo passam a
ser pedidos.

## Código do sistema anterior

`legacyCode` (até 40 caracteres) e `legacySource` (`ASSESSOR_PUBLICO` ou `OUTRO`; o padrão é `ASSESSOR_PUBLICO`
quando vem só o código), sempre juntos (CHECK `patients_legado_com_origem`). O código é único por sistema de origem
(índice `patients_legacy_source_legacy_code_key`): a recepção acha a pessoa pelo código antigo, e a
[migração do legado](MIGRACAO.md) não duplica cadastros.

## Busca global (Ctrl+K)

Botão "Buscar pessoas e telas" no cabeçalho e o atalho Ctrl+K (⌘K no Mac). Abre um diálogo com o foco preso e
devolvido ao botão ao fechar, setas, Enter e Esc. Dois grupos:

- **Pessoas** (com `paciente.ler`): até 6 resultados da busca rápida, mais "Ver todas as pessoas com …", que abre
  `/pessoas?busca=` (só quando o item Pessoas está no menu do usuário);
- **Telas**: os itens do menu do usuário (`itensDoMenu`: a permissão do papel e os módulos ligados na instituição),
  procurados sem acento e por sinônimos.

O resultado é anunciado ao leitor de tela. Com a senha provisória, a busca global não aparece.

## Acessibilidade

- **Campo do formulário** (`components/ui/input.tsx`): rótulo, `aria-required` com asterisco e legenda dos
  obrigatórios, e o erro no próprio campo (`aria-invalid`, `aria-describedby` e a mensagem em vermelho, red-700), ao
  sair do campo ou ao salvar; o documento completo é conferido enquanto se digita. Ao salvar com erro, um resumo lista
  os erros com atalho para cada campo e o foco vai ao primeiro. Máscaras de CPF, CNS, telefones, CEP e NIS.
- **Busca de pessoa** (recepção, agenda e as demais telas): combobox ARIA operável pelo teclado (setas, Enter, Esc
  fecha ou limpa, Tab fecha), resultado anunciado e selos de óbito e de cadastro inativo. A lista guarda o termo que a
  buscou, e as setas e o Enter só valem para a lista do termo que está no campo (`teclaNaLista` em
  `components/patients/combobox.ts`): o Enter logo depois de digitar, antes de chegar o resultado novo, não escolhe a
  pessoa da busca anterior; o resultado que chega começa sem item ativo.
- **Shell**: "Pular para o conteúdo" como primeiro item do teclado (leva a `main#conteudo`); no celular, o menu é uma
  gaveta com o foco preso, Esc para fechar e o foco de volta ao botão do menu.
- **Diálogos** (`components/ui/dialog.tsx`): ao fechar, o foco volta ao botão que abriu (vale para todos os diálogos
  do sistema).
- **Contraste**: os selos de risco verde (green-700, 5,0:1) e laranja (orange-700, 5,2:1) com texto branco e o
  placeholder (slate-500, 4,76:1) passam de 4,5:1. Os botões de cor da classificação de risco (`triage-form.tsx`) ainda
  têm o contraste baixo (fora desta entrega).

## Permissões

| Permissão | Papéis | O que libera |
|---|---|---|
| `paciente.ler` | recepção, enfermagem, médico, multiprofissional, serviço social, NIR, farmácia, faturamento, gestor, ACS e as vigilâncias | busca rápida, ficha e o grupo Pessoas da busca global |
| `paciente.cadastrar` | recepção, gestor e ACS | cadastro e edição, registrar e desfazer o óbito, mudar a situação; a lista e o item Pessoas |
| `paciente.unificar` | recepção e gestor | unificação e a aba Possíveis duplicidades; a lista e o item Pessoas |
| `prontuario.ler` | enfermagem, médico, multiprofissional, serviço social, NIR, farmácia e faturamento | a lista e o item Pessoas (o prontuário na ficha continua só com esta permissão) |

Registrar o óbito, desfazer e mudar a situação usam `paciente.cadastrar`, sem permissão nova.

## O que espera os prints do legado

- Sexo além de M/F, os campos obrigatórios e o que o cadastro inativo impede.
- As tabelas de nacionalidades e de etnias (hoje o código é digitado: 3 e 4 dígitos).
- Mais de um CNS e outros documentos (certidão, título, CTPS, passaporte).
- Ponto de extensão: as regras e mensagens em `packages/shared/src/pessoa.ts`, os campos em `patients.schemas.ts` e
  no formulário (`components/reception/patient-form.tsx`), e o modelo da migração (`COLUNAS_PESSOAS`).

Fora do escopo, apontados no inventário: a busca e a leitura do cadastro sem trilha de auditoria; a busca por trecho
sem índice de trigrama; a ordem por nome usa o nome civil (com nome social, a lista pode parecer fora de ordem).
