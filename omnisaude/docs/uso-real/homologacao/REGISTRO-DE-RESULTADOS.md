# Registro de resultados do caderno de homologação

Uma linha por caso, na ordem dos arquivos do caderno: [CASOS-PESSOA-E-ACESSO.md](CASOS-PESSOA-E-ACESSO.md),
[CASOS-AGENDA.md](CASOS-AGENDA.md), [CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md](CASOS-ATENDIMENTO-E-ENCAMINHAMENTOS.md) e
[CASOS-RELATORIOS.md](CASOS-RELATORIOS.md). Preencha à mão, numa cópia impressa, ou abra o
[REGISTRO-DE-RESULTADOS.csv](REGISTRO-DE-RESULTADOS.csv) numa planilha: ele tem a mesma tabela de casos, com ponto e
vírgula entre as colunas. O que anotar e o que fazer com a falha estão no [README.md](README.md) ("Como registrar" e
"Quando um caso falha"). A cópia preenchida fica na instituição, fora deste repositório.

## A rodada

| Campo | Valor |
|---|---|
| Onde rodou a parte A (instituição de treino ou só para a homologação) | |
| Onde rodou o HOM-PES-38 (a instituição do ensaio de importação) | |
| Período da rodada (de dd/mm/aaaa a dd/mm/aaaa) | |
| Versão do OmniSaúde (data da publicação em uso, informada pela equipe do OmniSaúde) | |
| Quem coordena (papel) | gestão |

## Como preencher

- "Data": dd/mm/aaaa.
- "Quem executou (papel)": o papel, e a conta de treino se ajudar (por exemplo, "recepção (Recepção Treino A)").
  Nunca o nome da pessoa.
- "Resultado": "passou", "falhou" ou "não se aplica". O caso que não rodou fica em branco.
- "Observação": no "falhou", o passo, o texto exato da tela e a hora; no "não se aplica", o motivo; a resposta de cada
  "(a confirmar)" do caso. Na parte B (HOM-REL-25 a 33), só números e diferenças, sem nome, CPF ou CNS de paciente.
- A coluna "Papel" diz quem executa, como no caso; a coluna "Prioridade" diz se o caso é essencial ou importante.

## Casos

| ID | Título curto | Papel | Prioridade | Data | Quem executou (papel) | Resultado | Observação |
|---|---|---|---|---|---|---|---|
| HOM-PES-01 | Primeiro acesso: só "Minha conta" até trocar a senha provisória | recepção | essencial |  |  |  |  |
| HOM-PES-02 | Regras da senha nova | recepção | essencial |  |  |  |  |
| HOM-PES-03 | Entrar com uma lotação só | recepção | essencial |  |  |  |  |
| HOM-PES-04 | Entrar com duas lotações e escolher onde trabalhar | gestão | essencial |  |  |  |  |
| HOM-PES-05 | Trocar unidade ou papel sem sair | gestão | essencial |  |  |  |  |
| HOM-PES-06 | Senha errada cinco vezes bloqueia; a "Senha" da administração desbloqueia | recepção e gestão | essencial |  |  |  |  |
| HOM-PES-07 | Conta desativada perde o acesso na hora | gestão e recepção | essencial |  |  |  |  |
| HOM-PES-08 | A sessão vale só na aba e expira | recepção | essencial |  |  |  |  |
| HOM-PES-09 | Sair | recepção | essencial |  |  |  |  |
| HOM-PES-10 | Verificação em duas etapas: por escolha e exigida pelo papel | gestão e profissional | essencial |  |  |  |  |
| HOM-PES-11 | Menu da recepção | recepção | essencial |  |  |  |  |
| HOM-PES-12 | Menu dos profissionais: médico, equipe multiprofissional e enfermagem | profissional | essencial |  |  |  |  |
| HOM-PES-13 | Menu do acadêmico | acadêmico | essencial |  |  |  |  |
| HOM-PES-14 | O preceptor: o menu da profissão e a aba "Validação" | preceptor | essencial |  |  |  |  |
| HOM-PES-15 | Menu da gestão e da administração da instituição | gestão | essencial |  |  |  |  |
| HOM-PES-16 | Cadastrar uma pessoa adulta | recepção | essencial |  |  |  |  |
| HOM-PES-17 | Endereço pelo CEP | recepção | essencial |  |  |  |  |
| HOM-PES-18 | Erro no campo: obrigatórios e documentos inválidos | recepção | essencial |  |  |  |  |
| HOM-PES-19 | Raça/cor, etnia e nacionalidade | recepção | importante |  |  |  |  |
| HOM-PES-20 | Menor de idade e responsável legal | recepção | essencial |  |  |  |  |
| HOM-PES-21 | CPF ou CNS de outro cadastro bloqueia o novo | recepção | essencial |  |  |  |  |
| HOM-PES-22 | Mesmo nome e mesmo nascimento: aviso e confirmação | recepção | essencial |  |  |  |  |
| HOM-PES-23 | Unificar dois cadastros da mesma pessoa | gestão | essencial |  |  |  |  |
| HOM-PES-24 | Nome sem acento e em qualquer ordem | recepção | essencial |  |  |  |  |
| HOM-PES-25 | CPF, CNS, nascimento e código anterior | recepção | essencial |  |  |  |  |
| HOM-PES-26 | Nome social e mãe com letras de outras línguas (entrega 7) | recepção | essencial |  |  |  |  |
| HOM-PES-27 | Lista, situação do cadastro e busca avançada | recepção | essencial |  |  |  |  |
| HOM-PES-28 | Busca pelo alto da tela e pelo teclado | recepção | importante |  |  |  |  |
| HOM-PES-29 | Editar o cadastro | recepção | essencial |  |  |  |  |
| HOM-PES-30 | Inativar e reativar o cadastro | recepção | essencial |  |  |  |  |
| HOM-PES-31 | Registrar e desfazer o óbito | recepção | essencial |  |  |  |  |
| HOM-PES-32 | Código do sistema anterior: o mesmo código não fica em duas pessoas | recepção | importante |  |  |  |  |
| HOM-PES-33 | O que a recepção vê e não vê na ficha | recepção | essencial |  |  |  |  |
| HOM-PES-34 | O profissional não cadastra, não edita e não unifica | profissional | essencial |  |  |  |  |
| HOM-PES-35 | O acadêmico não busca pessoas nem abre a ficha | acadêmico | essencial |  |  |  |  |
| HOM-PES-36 | A recepção não abre Administração nem Auditoria | recepção | essencial |  |  |  |  |
| HOM-PES-37 | A gestão não abre o prontuário | gestão | essencial |  |  |  |  |
| HOM-PES-38 | Conferência das pessoas importadas | gestão, TI e equipe do OmniSaúde | essencial |  |  |  |  |
| HOM-AGE-01 | Criar a agenda com dois turnos, cotas e a prévia das vagas | gestão | essencial |  |  |  |  |
| HOM-AGE-02 | A grade recusa o que não fecha e só avisa o que sobra | gestão | importante |  |  |  |  |
| HOM-AGE-03 | Parâmetros sem versão nova: horizonte e orientações | gestão e recepção | importante |  |  |  |  |
| HOM-AGE-04 | Tipos de vaga: novo, os do sistema e o que está em uso | gestão | importante |  |  |  |  |
| HOM-AGE-05 | Unidade solicitante externa com CNES provisório | gestão e recepção | importante |  |  |  |  |
| HOM-AGE-06 | Copiar a agenda, com vagas reservadas para a unidade externa | gestão e recepção | importante |  |  |  |  |
| HOM-AGE-07 | Versão nova da grade: o passado não muda e o agendado que fica fora | gestão | essencial |  |  |  |  |
| HOM-AGE-08 | Encerrar e reabrir a agenda | gestão e recepção | importante |  |  |  |  |
| HOM-AGE-09 | Os feriados nacionais e os pontos facultativos do ano | gestão | essencial |  |  |  |  |
| HOM-AGE-10 | Feriado municipal: fecha o dia, mostra o afetado e se remove | gestão | essencial |  |  |  |  |
| HOM-AGE-11 | Ponto facultativo: com e sem "Fecha a agenda neste dia" | gestão e recepção | importante |  |  |  |  |
| HOM-AGE-12 | Bloqueio de parte do dia numa agenda | gestão e recepção | essencial |  |  |  |  |
| HOM-AGE-13 | Ausência do profissional (férias) fecha todas as agendas dele | gestão | essencial |  |  |  |  |
| HOM-AGE-14 | Alterar e desfazer o bloqueio; o que já começou; o histórico | gestão | importante |  |  |  |  |
| HOM-AGE-15 | Remanejar os afetados e preparar o aviso | gestão | essencial |  |  |  |  |
| HOM-AGE-16 | Cancelar e avisar em lote, sem oferecer a vaga | gestão | importante |  |  |  |  |
| HOM-AGE-17 | Encaixe: motivo, sem hora e o limite do dia | gestão | importante |  |  |  |  |
| HOM-AGE-18 | Marcar pelo próximo horário livre e pelo horário da grade | recepção | essencial |  |  |  |  |
| HOM-AGE-19 | Agendar pela ficha da pessoa, com os avisos | recepção | importante |  |  |  |  |
| HOM-AGE-20 | As recusas da marcação: cota, pessoa no dia e horizonte | recepção | essencial |  |  |  |  |
| HOM-AGE-21 | Duas recepções no mesmo horário: só uma marca | recepção | essencial |  |  |  |  |
| HOM-AGE-22 | Comprovante do agendamento: imprimir e PDF | recepção | essencial |  |  |  |  |
| HOM-AGE-23 | Confirmar presença | recepção | importante |  |  |  |  |
| HOM-AGE-24 | Lançar a falta: só depois do horário | recepção | essencial |  |  |  |  |
| HOM-AGE-25 | Registrar a chegada pela agenda | recepção | essencial |  |  |  |  |
| HOM-AGE-26 | Cancelar antes do horário oferece a vaga à lista de espera (entrega 7) | recepção | essencial |  |  |  |  |
| HOM-AGE-27 | Cancelar depois do início não oferece a vaga | recepção | importante |  |  |  |  |
| HOM-AGE-28 | A vaga oferecida da ordem de chegada e tirar da lista (entrega 7) | recepção | importante |  |  |  |  |
| HOM-AGE-29 | Baixa de faltas do dia | recepção | essencial |  |  |  |  |
| HOM-AGE-30 | Desfazer a falta lançada por engano | recepção | importante |  |  |  |  |
| HOM-AGE-31 | Remarcar o agendamento e a falta | recepção | essencial |  |  |  |  |
| HOM-AGE-32 | Fechar o dia lança as faltas pela regra de cada modo | recepção | essencial |  |  |  |  |
| HOM-AGE-33 | Semana, lista e filtros | recepção | importante |  |  |  |  |
| HOM-AGE-34 | Histórico do agendamento | recepção | importante |  |  |  |  |
| HOM-AGE-35 | Absenteísmo e a falta sem baixa | gestão e recepção | importante |  |  |  |  |
| HOM-AGE-36 | O menu e os botões da agenda de cada papel | gestão, recepção, profissional e acadêmico | essencial |  |  |  |  |
| HOM-AGE-37 | Duas vagas no mesmo horário | recepção | importante |  |  |  |  |
| HOM-ATD-01 | A chegada de um agendado abre o atendimento | recepção | essencial |  |  |  |  |
| HOM-ATD-02 | Chegada em lote, com a confirmação a partir de 10 | recepção | essencial |  |  |  |  |
| HOM-ATD-03 | A pessoa com atendimento aberto não chega de novo | recepção | importante |  |  |  |  |
| HOM-ATD-04 | O acolhido sem agendamento que tem agendamento hoje fica com um atendimento só | recepção | importante |  |  |  |  |
| HOM-ATD-05 | Desfazer a chegada registrada por engano | recepção | essencial |  |  |  |  |
| HOM-ATD-06 | Fechar o dia lança as faltas e mostra o resumo | recepção | essencial |  |  |  |  |
| HOM-ATD-07 | Os abertos no fechamento: encerrar, cancelar, evasão ou deixar aberto | recepção e profissional | essencial |  |  |  |  |
| HOM-ATD-08 | Chegada tardia depois do fechamento | recepção | importante |  |  |  |  |
| HOM-ATD-09 | Dia passado: consultar e fechar, sem registrar chegada | recepção | importante |  |  |  |  |
| HOM-ATD-10 | Comprovante de comparecimento | recepção e gestão | importante |  |  |  |  |
| HOM-ATD-11 | A lista "Atendimentos" do profissional | profissional | essencial |  |  |  |  |
| HOM-ATD-12 | Assumir, registrar o SOAP com o CID buscado pelo nome e assinar | profissional | essencial |  |  |  |  |
| HOM-ATD-13 | Procedimentos da SIGTAP e a produção que sai sozinha | profissional | importante |  |  |  |  |
| HOM-ATD-14 | Receita, pedido de exames e atestado impressos | profissional | importante |  |  |  |  |
| HOM-ATD-15 | Encerrar: o médico e a enfermagem, cada um com os seus desfechos | profissional | essencial |  |  |  |  |
| HOM-ATD-16 | Encerrar não vale com rascunho pendente | profissional | importante |  |  |  |  |
| HOM-ATD-17 | Evasão pelo atendimento | profissional | importante |  |  |  |  |
| HOM-ATD-18 | Cancelar o atendimento aberto por engano | recepção e profissional | essencial |  |  |  |  |
| HOM-ATD-19 | Registrar o atendimento de outro dia | profissional | essencial |  |  |  |  |
| HOM-ATD-20 | O acadêmico vê só o que é da profissão dele, sem documentos da pessoa | acadêmico | essencial |  |  |  |  |
| HOM-ATD-21 | Assumir como acadêmico, com o preceptor sugerido | acadêmico | essencial |  |  |  |  |
| HOM-ATD-22 | O acadêmico registra, envia ao preceptor e encerra | acadêmico | essencial |  |  |  |  |
| HOM-ATD-23 | O preceptor devolve e o acadêmico corrige | preceptor e acadêmico | essencial |  |  |  |  |
| HOM-ATD-24 | O preceptor valida e assina: o atendimento vira realizado | preceptor | essencial |  |  |  |  |
| HOM-ATD-25 | Trocar o preceptor deixa a marca no atendimento (entrega 7) | acadêmico e preceptor | essencial |  |  |  |  |
| HOM-ATD-26 | Sem preceptor habilitado: o aviso de quem habilita | acadêmico, profissional e gestão | importante |  |  |  |  |
| HOM-ATD-27 | Encaminhamento interno no próximo horário livre | profissional | essencial |  |  |  |  |
| HOM-ATD-28 | Interno aguardando vaga e agendado depois pela recepção | profissional e recepção | importante |  |  |  |  |
| HOM-ATD-29 | Encaminhamento externo com a guia de referência | profissional | essencial |  |  |  |  |
| HOM-ATD-30 | Acompanhamento do externo até a contrarreferência | recepção | essencial |  |  |  |  |
| HOM-ATD-31 | A data marcada e a realização não podem ser antes da emissão (entrega 7) | recepção e profissional | essencial |  |  |  |  |
| HOM-ATD-32 | Cancelar o encaminhamento; o atendimento só se cancela sem ele | recepção e profissional | importante |  |  |  |  |
| HOM-ATD-33 | A lista dos encaminhamentos: busca e período | recepção | importante |  |  |  |  |
| HOM-ATD-34 | O catálogo de destinos | gestão e profissional | importante |  |  |  |  |
| HOM-ATD-35 | O menu e as ações de cada papel | recepção, profissional, acadêmico e gestão | essencial |  |  |  |  |
| HOM-REL-01 | O menu e as abas de cada papel | recepção, gestão, profissional e acadêmico | essencial |  |  |  |  |
| HOM-REL-02 | Buscar um relatório pronto | recepção | importante |  |  |  |  |
| HOM-REL-03 | AG02 com o padrão: só os pendentes | recepção | essencial |  |  |  |  |
| HOM-REL-04 | AG02 com qualquer situação e com a "Dt. Digitação" | recepção | importante |  |  |  |  |
| HOM-REL-05 | AG02 da gestão (rede) e da recepção de outra unidade | gestão e recepção | essencial |  |  |  |  |
| HOM-REL-06 | AG03 por data | recepção | importante |  |  |  |  |
| HOM-REL-07 | AG04 cotas por agenda e dia | recepção | essencial |  |  |  |  |
| HOM-REL-08 | AG05 por data e hora | recepção | importante |  |  |  |  |
| HOM-REL-09 | AG07 marcadas x realizadas | recepção | essencial |  |  |  |  |
| HOM-REL-10 | AG08 reagendamentos | recepção | importante |  |  |  |  |
| HOM-REL-11 | AG09 conferência de agendamentos e atendimentos | recepção | importante |  |  |  |  |
| HOM-REL-12 | O PDF: cabeçalho, filtros, páginas e quem gerou | recepção | essencial |  |  |  |  |
| HOM-REL-13 | Excel dos sete relatórios e CSV | recepção | importante |  |  |  |  |
| HOM-REL-14 | O logotipo da instituição no cabeçalho do PDF | administração da instituição e recepção | importante |  |  |  |  |
| HOM-REL-15 | Período, validação e resultado vazio | recepção | importante |  |  |  |  |
| HOM-REL-16 | Histórico de relatórios e "Repetir" | recepção | importante |  |  |  |  |
| HOM-REL-17 | Montar no construtor: faltas por profissional | gestão | importante |  |  |  |  |
| HOM-REL-18 | Salvar como modelo, duplicar e excluir | gestão | importante |  |  |  |  |
| HOM-REL-19 | Construtor: quantos agendamentos em cada situação | gestão | importante |  |  |  |  |
| HOM-REL-20 | Compartilhar com a instituição: cada recepção roda com o próprio acesso | gestão e recepção | importante |  |  |  |  |
| HOM-REL-21 | O atendimento aberto vira realizado: o AG07 e o AG09 mudam, o AG04 não | profissional e recepção | essencial |  |  |  |  |
| HOM-REL-22 | Fechar o dia lança as faltas: o AG07 e o AG02 mudam, o AG04 e o AG09 não | recepção | importante |  |  |  |  |
| HOM-REL-23 | O atendimento do acadêmico só conta depois da validação | acadêmico, preceptor e recepção | importante |  |  |  |  |
| HOM-REL-24 | A trilha de cada consulta, exportação e modelo | gestão | essencial |  |  |  |  |
| HOM-REL-25 | AG02 do Dia D e do dia seguinte igual ao do legado | gestão e recepção | essencial |  |  |  |  |
| HOM-REL-26 | AG03 de um mês fechado igual ao do legado | gestão e quem conhece o legado | importante |  |  |  |  |
| HOM-REL-27 | AG04 de cada mês importado igual ao do legado | gestão e quem conhece o legado | essencial |  |  |  |  |
| HOM-REL-28 | AG05 de alguns dias igual ao do legado | gestão e quem conhece o legado | importante |  |  |  |  |
| HOM-REL-29 | AG07 de cada mês importado igual ao do legado | gestão e quem conhece o legado | essencial |  |  |  |  |
| HOM-REL-30 | AG08 de um mês importado comparado ao do legado | gestão e quem conhece o legado | importante |  |  |  |  |
| HOM-REL-31 | AG09 de alguns dias igual ao do legado | gestão e quem conhece o legado | importante |  |  |  |  |
| HOM-REL-32 | Os relatórios personalizados que a UNIRG usa no legado | gestão | importante |  |  |  |  |
| HOM-REL-33 | Relatório grande na UNIRG: tela, PDF e Excel dentro do limite | gestão | importante |  |  |  |  |

## Retestes

Quando um caso que falhou for repetido, depois da correção, anote aqui. A linha da tabela de casos continua com o
resultado da primeira vez.

| ID | Data | Quem executou (papel) | Resultado | Observação (o que mudou) |
|---|---|---|---|---|
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
|  |  |  |  |  |
