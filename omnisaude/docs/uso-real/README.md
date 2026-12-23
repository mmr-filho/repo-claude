# Uso real do OmniSaúde na UNIRG

Esta pasta reúne os documentos para trocar o módulo "Gestão da Saúde" do Assessor Público pelo OmniSaúde no
Ambulatório de Saúde Comunitária da Fundação UNIRG, em Gurupi (TO). Ela diz o que a instituição precisa decidir, como
treinar a equipe, como fazer a virada e como usar cada tela no dia a dia.

O que a UNIRG usa nesta fase: Pessoas, Agendamentos, Gerar agenda, Manutenção da agenda, Gerar atendimentos,
Atendimentos, Encaminhamentos e Relatórios (os relatórios AG02 a AG09, os personalizados e o construtor). A IA dos
relatórios e a regulação própria ficam desligadas na UNIRG: não aparecem no menu nem nas telas, e os guias não as
ensinam.

> **Nenhum dado real entra no OmniSaúde antes de o encarregado de dados ser nomeado e dar o aval.** Isso vale para os
> dados dos pacientes e também para os da equipe ([VIRADA.md](VIRADA.md)).

## Ordem sugerida

1. O encarregado de dados e a procuradoria começam pelo [lgpd/README.md](lgpd/README.md) e pela
   [lgpd/PAUTA-DO-ENCARREGADO.md](lgpd/PAUTA-DO-ENCARREGADO.md). As decisões do grupo A e dos itens C4 a C10 vêm
   antes dos primeiros dados reais. Depois, revisam as outras minutas na ordem do lgpd/README.md.
2. A gestão lê o [VIRADA.md](VIRADA.md): as decisões da instituição, a linha do tempo de D-30 a D+30, o Dia D, os
   critérios para ir ou não ir, a contingência e a volta ao legado.
3. O condutor do treinamento e os multiplicadores preparam as turmas pelo [TREINAMENTO.md](TREINAMENTO.md).
4. Cada pessoa da equipe lê o [PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md) e o guia do seu papel, antes da turma.
5. Quem vai importar o legado lê o [ENSAIO-IMPORTACAO.md](ENSAIO-IMPORTACAO.md), junto com o
   [MIGRACAO.md](../MIGRACAO.md).

## Os documentos

### Proteção de dados (pasta lgpd/)

São minutas: valem depois de revisadas e aprovadas pelo encarregado de dados e pela procuradoria.

| Documento | Para quem | Quando usar |
|---|---|---|
| [lgpd/README.md](lgpd/README.md) | Encarregado de dados, procuradoria e gestão | Antes de tudo (D-30): a ordem de revisão e a lista "Antes dos primeiros dados reais" |
| [lgpd/PAUTA-DO-ENCARREGADO.md](lgpd/PAUTA-DO-ENCARREGADO.md) | Encarregado de dados e procuradoria | Na primeira reunião do encarregado (D-30): as perguntas a decidir, com as opções e a recomendação da equipe |
| [lgpd/RIPD.md](lgpd/RIPD.md) | Encarregado de dados e procuradoria | Na revisão do tratamento, antes dos dados reais: o relatório de impacto, com os riscos e as lacunas conhecidas |
| [lgpd/REGISTRO-DAS-OPERACOES.md](lgpd/REGISTRO-DAS-OPERACOES.md) | Encarregado de dados, com a gestão | Antes dos dados reais e a cada mudança no sistema: o registro das operações de tratamento |
| [lgpd/TERMO-DE-CONFIDENCIALIDADE.md](lgpd/TERMO-DE-CONFIDENCIALIDADE.md) | Procuradoria (revisa) e gestão (colhe a assinatura) | Antes de criar cada conta: a do primeiro gestor, antes da criação da UNIRG; as outras, de D-15 a D-8. Lido com cada turma do treinamento |
| [lgpd/AVISO-DE-PRIVACIDADE.md](lgpd/AVISO-DE-PRIVACIDADE.md) | Encarregado de dados e procuradoria (aprovam); recepção (afixa e entrega) | Aprovado e afixado na recepção até D-7; entregue a quem pedir |
| [lgpd/RESPOSTA-A-INCIDENTES.md](lgpd/RESPOSTA-A-INCIDENTES.md) | Encarregado de dados, TI, gestão e procuradoria | Aprovado até D-7, com a lista de contatos fora deste repositório; usado num incidente de segurança |

### Virada e treinamento

| Documento | Para quem | Quando usar |
|---|---|---|
| [VIRADA.md](VIRADA.md) | Gestão, com a TI, a operação da plataforma e o encarregado de dados | De D-30 a D+30: decisões, linha do tempo, Dia D, ir ou não ir, contingência, volta ao legado e primeiras semanas |
| [TREINAMENTO.md](TREINAMENTO.md) | Condutor do treinamento, multiplicadores e gestão | De D-30 (preparar a instituição de treino) a D+7 (reforço), e no início de cada semestre (acadêmicos novos) |
| [ENSAIO-IMPORTACAO.md](ENSAIO-IMPORTACAO.md) | Quem vai importar: gestão, TI, quem conhece o legado e equipe do OmniSaúde | No ensaio (D-15 a D-8) e na importação da véspera ou da carga antecipada |
| [apps/api/ensaio/](../../apps/api/ensaio/) | Equipe do OmniSaúde | Para gerar os arquivos fictícios do ensaio e dividir arquivos grandes (ENSAIO-IMPORTACAO.md, seções 7 e 12) |

### Guias de uso

| Documento | Para quem | Quando usar |
|---|---|---|
| [PRIMEIROS-PASSOS.md](PRIMEIROS-PASSOS.md) | Todos | Antes da turma e no primeiro acesso (D-3): entrar, trocar a senha, o menu, os avisos, a sessão e o que a UNIRG não usa |
| [GUIA-RECEPCAO.md](GUIA-RECEPCAO.md) | Recepção | Na turma de recepção (D-14 e D-13) e no dia a dia: pessoas, marcação, encaixe, faltas, lista de espera, chegada, fechar o dia, encaminhamentos e relatórios |
| [GUIA-PROFISSIONAL.md](GUIA-PROFISSIONAL.md) | Médicos, enfermagem e equipe multiprofissional | Na turma de profissionais (D-12) e no dia a dia: atender, registrar, documentos, encaminhar e registrar um atendimento de outro dia |
| [GUIA-ACADEMICO-PRECEPTOR.md](GUIA-ACADEMICO-PRECEPTOR.md) | Acadêmicos e preceptores | Na turma de acadêmicos e preceptores (D-11), no início de cada semestre e no dia a dia: assumir, enviar, validar e trocar o preceptor |
| [GUIA-GESTAO.md](GUIA-GESTAO.md) | Gestão | Na turma de gestão (D-20) e no dia a dia: agendas, manutenção da agenda, encaixe, unificação de cadastros, encaminhamentos e relatórios |
| [GUIA-ADMINISTRACAO.md](GUIA-ADMINISTRACAO.md) | Gestão, no papel de administração da instituição | Na turma de administração (D-21) e sempre que mexer em contas, preceptoria, unidades, destinos, logotipo, CID-10 ou migração |

## Papéis

Os documentos falam só de papéis, nunca de pessoas. Os nomes e os contatos de quem ocupa cada papel ficam numa escala
da instituição, fora deste repositório.

| Papel nos documentos | Papel no sistema |
|---|---|
| Recepção | "Recepção / Acolhimento" |
| Profissional | "Corpo Clínico / Médico", "Enfermagem / Triagem" ou "Equipe Multiprofissional" |
| Acadêmico | "Acadêmico (estágio supervisionado)" |
| Preceptor | Um profissional com a lotação marcada como "Preceptor habilitado" (não é um papel à parte) |
| Gestão e administração da instituição | "Gestor Executivo / Diretor Técnico" (na UNIRG, o mesmo papel) |
| Encarregado de dados, procuradoria, TI, operação da plataforma, condutor do treinamento e multiplicadores | Não são papéis do sistema |

## Capturas de tela

As linhas "[captura: ...]" dos guias e do treinamento marcam onde entra cada captura de tela. As capturas entram
depois da publicação da entrega 7, tiradas com dados fictícios, nunca com dados reais. Até lá, os nomes de telas,
botões e mensagens entre aspas podem mudar um pouco: na dúvida, vale o que a tela mostra.

## O que ainda depende de decisão

Cada documento marca com "(a confirmar)" o que depende de uma decisão da instituição. As decisões estão reunidas na
seção 1 do [VIRADA.md](VIRADA.md) e na [pauta do encarregado](lgpd/PAUTA-DO-ENCARREGADO.md). Pontos que aparecem em
mais de um documento:

- quem cuida dos "Agendados afetados", quem unifica cadastros, quem registra o óbito e quem autoriza o encaixe
  ([GUIA-RECEPCAO.md](GUIA-RECEPCAO.md) e [GUIA-GESTAO.md](GUIA-GESTAO.md));
- o botão "WhatsApp" dos avisos de remanejamento e os botões de Libras: não usar até a decisão dos itens C1 e C10 da
  pauta;
- onde fazer o ensaio da importação em produção ([VIRADA.md](VIRADA.md), etapa D-15, e
  [ENSAIO-IMPORTACAO.md](ENSAIO-IMPORTACAO.md), seção 12.2);
- o que fazer com o registro do acadêmico quando ele já saiu e o preceptor escolhido não vai conferir
  ([GUIA-ACADEMICO-PRECEPTOR.md](GUIA-ACADEMICO-PRECEPTOR.md), Parte 2).

## Regras para quem edita estes documentos

- Este repositório é público. Nada de nomes de pessoas reais, CPF, CNS, telefones, e-mails, senhas, chaves ou
  endereços internos de servidor.
- Exemplos sempre fictícios: nomes inventados; CPF e CNS válidos no formato, gerados como os testes do projeto geram,
  de ninguém.
- A criação da UNIRG em produção segue a seção "Nova instituição e recuperação do acesso do gestor" do
  [PUBLICACAO.md](../PUBLICACAO.md). Não copie o roteiro para cá.
- Linhas de até 120 caracteres fora das tabelas, passos numerados e rótulos da tela entre aspas.
