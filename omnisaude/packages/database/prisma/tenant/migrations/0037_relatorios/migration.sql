-- Fase 1 (critérios C4, C5 e C6): motor de relatórios. Os modelos salvos pelos usuários (report_models), o histórico
-- de cada execução e exportação (report_runs, ligado à trilha de auditoria pelo id e pelo hash do conteúdo) e as views
-- de leitura dos relatórios no schema bi (bi.rel_*), lidas só pelo papel omni_bi no pool só de leitura. O contrato
-- (especificação, catálogo, escopo, auditoria) está em docs/RELATORIOS.md e em packages/shared/src/relatorios.ts; o SQL
-- de cada campo fica fixo na API (apps/api/src/modules/relatorios/catalogo), e a especificação nunca leva SQL.
-- Só tabelas, views, índices e grants novos: nada muda nas tabelas que já existem. Roda depois da 0036_agenda, num
-- banco novo ou num que já tem dados: as views leem o modelo novo da agenda (a data e o código do agendamento, a unidade
-- solicitante, o canal, a linha do dia com as cotas, o histórico das remarcações e o vínculo único do atendimento).

-- ─── Modelos salvos ───────────────────────────────────────────────────────────

CREATE TABLE report_models (
  id uuid PRIMARY KEY,
  -- Quem criou (o dono: só ele altera; ver docs/RELATORIOS.md, "Modelos salvos").
  owner_id uuid NOT NULL,
  name text NOT NULL,
  -- chaveDeBusca(name): o nome é único por dono, sem acento e sem caixa.
  name_key text NOT NULL,
  description text,
  -- FONTES_RELATORIO e a EspecificacaoNormalizada (v: 1). O período relativo fica relativo e se resolve a cada execução.
  source varchar(30) NOT NULL,
  spec jsonb NOT NULL,
  -- Compartilhado com a instituição (quem tem relatorios.ler ou relatorios.personalizar vê e executa).
  shared boolean NOT NULL DEFAULT false,
  -- Versão otimista: cada alteração soma 1 (a alteração com a versão velha é recusada).
  version integer NOT NULL DEFAULT 1,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by uuid,
  CONSTRAINT report_models_owner_name UNIQUE (owner_id, name_key)
);
-- A lista dos compartilhados (todos os usuários com relatório).
CREATE INDEX report_models_shared ON report_models (updated_at DESC) WHERE shared;

-- ─── Histórico das execuções e exportações ────────────────────────────────────

CREATE TABLE report_runs (
  id uuid PRIMARY KEY,
  -- Quem executou, a unidade e o papel da sessão (a trilha guarda o mesmo, com o IP e o 2FA).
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
  -- chaveDeBusca(title): a busca do histórico (GET /relatorios/historico?busca=), sem acento e sem caixa.
  title_key text NOT NULL,
  source varchar(30) NOT NULL,
  -- A especificação normalizada inteira (para repetir e conferir; os valores de filtro como foram digitados: só o
  -- próprio usuário vê) e o sha256 de canonicalJson(spec).
  spec jsonb NOT NULL,
  spec_hash char(64) NOT NULL,
  -- Período resolvido (null sem período) e o escopo (REDE ou UNIDADE, com a unidade).
  period_from date,
  period_to date,
  scope varchar(10) NOT NULL,
  scope_unit_id uuid,
  -- pdf, xlsx ou csv na exportação; a página vista na execução.
  format varchar(4),
  page integer,
  row_count integer,
  truncated boolean NOT NULL DEFAULT false,
  -- Resultado: ok ou o código do erro (ERROS_RELATORIO), e o tempo.
  ok boolean NOT NULL,
  error varchar(40),
  ms integer NOT NULL,
  -- ResumoAuditoriaRelatorio, o mesmo conteúdo da entrada da trilha (confere com payloadMatches), com os valores dos
  -- filtros pessoais e clínicos tirados.
  audit_payload jsonb NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- O histórico do usuário, do mais novo para o mais antigo.
CREATE INDEX report_runs_user ON report_runs (user_id, created_at DESC);

-- ─── Índices das leituras dos relatórios ──────────────────────────────────────
-- Conferidos com EXPLAIN ANALYZE em volume sintético sobre o modelo da 0036 (200 mil agendamentos, 100 mil atendimentos,
-- 60 mil solicitações; docs/RELATORIOS.md, "Migração 0037_relatorios"): só os que ainda mudam o tempo das consultas
-- típicas. A 0036 já criou o vínculo único do atendimento com o agendamento (encounters_appointment_id_key, que acha o
-- atendimento de cada linha de bi.rel_agendamentos) e os índices de appointments pela unidade, pela agenda e pela
-- solicitante com a data: os agendamentos e as vagas filtram pela data civil, e nenhum índice daqui muda o tempo deles.

-- A solicitação da regulação atendida pelo agendamento (protocolo_regulacao e veio_da_regulacao de cada linha): sem o
-- índice, cada linha percorre a tabela (a página do mês da unidade passa de 8 ms a 0,8 s).
CREATE INDEX regulation_requests_appointment_id_idx ON regulation_requests (appointment_id);
-- Escopo da unidade com o período pelo instante: a conferência (o atendimento sem agendamento não tem data civil, e o
-- período dela é o início) e os atendimentos. Sem eles, a consulta lê o histórico inteiro da unidade (no volume, 66 mil
-- agendamentos para achar os 5,7 mil do mês), e o tempo cresce com os anos de dados.
CREATE INDEX appointments_unit_id_starts_at_idx ON appointments (unit_id, starts_at);
CREATE INDEX encounters_unit_id_started_at_idx ON encounters (unit_id, started_at);

-- ─── Views dos relatórios (schema bi) ─────────────────────────────────────────
-- Datas e horas ficam em UTC (timestamp sem fuso, como nas tabelas): o compilador converte com o fuso da instituição.
-- A data do agendamento (appointments.date) e a do dia da agenda (schedule_days.date) já estão no fuso: são datas
-- civis. As colunas _chave usam omni_chave_nome (0032), a mesma regra de personNameKey. Nenhum texto clínico livre entra
-- (resumo clínico, critérios, justificativas, queixa, evolução, observações do agendamento), nem o motivo dos bloqueios
-- e das ausências. As views têm CPF, telefone e endereço (os relatórios da recepção listam pacientes): o BI não as
-- alcança, porque a lista de relações do validador do BI (BI_RELATIONS) não muda. O que cada linha calcula com
-- subconsulta (códigos do legado, prontuário, contagens do dia) fica no SELECT, para só rodar quando a coluna é lida.
-- Códigos de exibição (docs/AGENDA.md, seção 13): a unidade pelo código do sistema anterior (legacy_code) ou, sem ele,
-- pelo CNES; o profissional pelo vínculo PROFISSIONAL da importação (o mais antigo); a agenda e o agendamento pelo
-- código sequencial (code), em texto para o filtro e em número (_numero) para a ordem.

-- Cadastro de pessoas da rede, sem os unificados em outro cadastro.
CREATE VIEW bi.rel_pessoas AS
SELECT
  p.id,
  p.legacy_code AS codigo,
  p.legacy_source AS sistema_origem,
  coalesce(p.social_name, p.name) AS nome,
  p.name AS nome_civil,
  p.social_name AS nome_social,
  p.name_key AS nome_chave,
  p.social_name_key AS nome_social_chave,
  p.cpf::text AS cpf,
  p.cns::text AS cns,
  p.birth_date AS data_nascimento,
  p.sex::text AS sexo,
  p.raca_cor::text AS raca_cor,
  p.mother_name AS nome_mae,
  p.mother_name_key AS nome_mae_chave,
  p.phone AS telefone,
  p.landline_phone AS telefone_fixo,
  p.message_phone AS telefone_recado,
  p.city AS municipio,
  omni_chave_nome(p.city) AS municipio_chave,
  p.uf::text AS uf,
  p.ibge_code AS municipio_ibge,
  p.district AS bairro,
  omni_chave_nome(p.district) AS bairro_chave,
  p.status::text AS situacao_cadastro,
  -- O óbito é gravado à 00:00 UTC: a data civil sai sem conversão de fuso.
  p.deceased_at::date AS data_obito,
  (p.deceased_at IS NOT NULL) AS falecido,
  p.bolsa_familia,
  p.created_at AS cadastrado_em,
  p.updated_at AS atualizado_em
FROM patients p
WHERE p.merged_into_id IS NULL;

COMMENT ON VIEW bi.rel_pessoas IS 'Relatórios, fonte pessoas: cadastro da rede (sem os unificados). Dado pessoal.';

-- Agendamentos (o modelo da 0036): a data local e o horário, a posição e a ficha, o encaixe, o tipo de vaga do cadastro
-- (slot_types) com o nome, o canal, a unidade realizadora (a da agenda) e a solicitante, o profissional, a agenda, o
-- prontuário da pessoa na unidade realizadora (o mais antigo), quem marcou (sem usuário: o do sistema anterior, na
-- importação, ou o canal do cidadão), quem confirmou, cancelou e lançou a falta, a chegada, o agendamento remarcado (só
-- o da mesma unidade: a remarcação importada pode ligar unidades diferentes, e a linha não traz dado da outra), o
-- atendimento ligado (vínculo único, encounters.appointment_id) e a solicitação da regulação. Sem appointments.notes,
-- sem o motivo do encaixe e sem legacy_data (só o nome e o CPF de quem marcou no sistema anterior).
CREATE VIEW bi.rel_agendamentos AS
SELECT
  a.id,
  a.code AS codigo_numero,
  a.code::text AS codigo,
  a.legacy_code AS codigo_legado,
  a.date AS data,
  a.starts_at AS inicio,
  a.ends_at AS fim,
  a.seat AS posicao,
  a.ticket AS ficha,
  a.extra AS encaixe,
  a.status::text AS situacao,
  a.kind AS tipo,
  st.label AS tipo_nome,
  omni_chave_nome(st.label) AS tipo_nome_chave,
  a.channel AS canal,
  a.unit_id AS unidade_id,
  u.name AS unidade_nome,
  u.cnes::text AS unidade_cnes,
  coalesce(u.legacy_code, u.cnes::text) AS unidade_codigo,
  a.requesting_unit_id AS unidade_solicitante_id,
  us.name AS unidade_solicitante_nome,
  us.cnes::text AS unidade_solicitante_cnes,
  coalesce(us.legacy_code, us.cnes::text) AS unidade_solicitante_codigo,
  us.external AS unidade_solicitante_externa,
  a.professional_id AS profissional_id,
  coalesce(pr.social_name, pr.name) AS profissional_nome,
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = a.professional_id ORDER BY l.created_at, l.legacy_code LIMIT 1) AS profissional_codigo,
  a.schedule_id AS agenda_id,
  s.name AS agenda_nome,
  s.code AS agenda_numero,
  s.code::text AS agenda_codigo,
  s.cbo::text AS cbo,
  p.id AS paciente_id,
  coalesce(p.social_name, p.name) AS paciente_nome,
  p.name_key AS paciente_nome_chave,
  p.social_name_key AS paciente_nome_social_chave,
  p.legacy_code AS paciente_codigo,
  (SELECT r.number FROM patient_records r WHERE r.patient_id = a.patient_id AND r.unit_id = a.unit_id ORDER BY r.created_at, r.number LIMIT 1) AS prontuario,
  p.cpf::text AS paciente_cpf,
  p.cns::text AS paciente_cns,
  p.sex::text AS paciente_sexo,
  p.birth_date AS paciente_data_nascimento,
  p.city AS paciente_municipio,
  omni_chave_nome(p.city) AS paciente_municipio_chave,
  p.uf::text AS paciente_uf,
  p.phone AS paciente_telefone,
  p.landline_phone AS paciente_telefone_fixo,
  -- Quem marcou: o usuário; sem ele (CHECK appointments_autor), o usuário do sistema anterior que veio na importação ou o
  -- canal do cidadão, com o rótulo de CANAIS_AGENDAMENTO (docs/AGENDA.md, seção 13).
  a.created_by AS marcado_por_id,
  coalesce(
    m.social_name,
    m.name,
    nullif(btrim(a.legacy_data #>> '{usuario,nome}'), ''),
    CASE a.channel WHEN 'WHATSAPP' THEN 'WhatsApp' WHEN 'APLICATIVO' THEN 'Aplicativo do cidadão' WHEN 'IMPORTACAO' THEN 'Importação do sistema anterior' END
  ) AS marcado_por_nome,
  coalesce(m.cpf::text, nullif(btrim(a.legacy_data #>> '{usuario,cpf}'), '')) AS marcado_por_cpf,
  a.created_at AS marcado_em,
  a.confirmed_at AS confirmado_em,
  a.confirmed_by AS confirmado_por_id,
  coalesce(cf.social_name, cf.name) AS confirmado_por_nome,
  a.confirmation_channel AS canal_confirmacao,
  a.cancelled_at AS cancelado_em,
  a.cancelled_by AS cancelado_por_id,
  coalesce(cc.social_name, cc.name) AS cancelado_por_nome,
  a.cancel_channel AS canal_cancelamento,
  a.cancel_reason AS motivo_cancelamento,
  omni_chave_nome(a.cancel_reason) AS motivo_cancelamento_chave,
  a.no_show_at AS falta_em,
  a.no_show_by AS falta_por_id,
  coalesce(fl.social_name, fl.name) AS falta_por_nome,
  a.arrived_at AS chegada_em,
  a.rescheduled_from_id AS remarcado_de_id,
  ant.starts_at AS remarcado_de,
  (a.rescheduled_from_id IS NOT NULL) AS remarcacao,
  e.id AS atendimento_id,
  e.status::text AS atendimento_situacao,
  e.kind::text AS atendimento_tipo,
  (a.arrived_at IS NOT NULL OR e.id IS NOT NULL OR a.status = 'ATENDIDO') AS chegada_registrada,
  -- O executado é o atendimento ligado encerrado, até a entrega 3 definir o atendimento realizado.
  coalesce(e.status = 'ENCERRADO', false) AS executado,
  -- As duas leituras de "Não Compareceram" do AG09 (docs/AGENDA.md, seções 13 e 15; a entrega 4 escolhe): a falta
  -- lançada, ou também o agendamento que não foi cancelado nem remarcado e ficou sem atendimento ligado.
  (a.status = 'FALTOU') AS nao_compareceu,
  (a.status = 'FALTOU' OR (a.status NOT IN ('CANCELADO', 'REMARCADO') AND e.id IS NULL)) AS nao_compareceu_sem_atendimento,
  (SELECT r.protocol FROM regulation_requests r WHERE r.appointment_id = a.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS protocolo_regulacao,
  EXISTS (SELECT 1 FROM regulation_requests r WHERE r.appointment_id = a.id) AS veio_da_regulacao
FROM appointments a
JOIN schedules s ON s.id = a.schedule_id
JOIN units u ON u.id = a.unit_id
JOIN patients p ON p.id = a.patient_id
LEFT JOIN units us ON us.id = a.requesting_unit_id
LEFT JOIN slot_types st ON st.code = a.kind
LEFT JOIN users pr ON pr.id = a.professional_id
LEFT JOIN users m ON m.id = a.created_by
LEFT JOIN users cf ON cf.id = a.confirmed_by
LEFT JOIN users cc ON cc.id = a.cancelled_by
LEFT JOIN users fl ON fl.id = a.no_show_by
LEFT JOIN appointments ant ON ant.id = a.rescheduled_from_id AND ant.unit_id = a.unit_id
LEFT JOIN encounters e ON e.appointment_id = a.id;

COMMENT ON VIEW bi.rel_agendamentos IS 'Relatórios, fonte agendamentos (e base da conferência). Dado pessoal.';

-- Remarcações (base do AG08): uma linha por evento REMARCADO (a remarcação, também a importada e a reconstruída pela
-- 0036) ou REMANEJADO (o lote) do histórico, com quando, o motivo, o canal, quem remarcou (usuário, papel e unidade da
-- sessão; nulos quando foi o cidadão ou o sistema), o agendamento que saiu (a data e a hora anteriores, a agenda, as
-- unidades, o profissional e o paciente) e o novo (data.para: o horário, o código, a situação e a agenda). O novo só da
-- mesma unidade (a API remarca e remaneja só dentro dela; a remarcação importada pode ligar outra): de outra unidade, só
-- o horário novo que o próprio evento guarda (data.novoInicio, o que o histórico do agendamento mostra).
CREATE VIEW bi.rel_remarcacoes AS
SELECT
  ev.id,
  ev.at AS remarcado_em,
  ev.kind AS tipo,
  ev.reason AS motivo,
  omni_chave_nome(ev.reason) AS motivo_chave,
  ev.channel AS canal,
  ev.user_id AS remarcado_por_id,
  coalesce(ur.social_name, ur.name) AS remarcado_por_nome,
  ev.role AS remarcado_por_papel,
  ev.unit_id AS unidade_usuario_id,
  uu.name AS unidade_usuario_nome,
  a.id AS agendamento_id,
  a.code AS agendamento_numero,
  a.code::text AS agendamento_codigo,
  a.starts_at AS inicio_anterior,
  a.status::text AS situacao,
  n.id AS novo_agendamento_id,
  n.code AS novo_agendamento_numero,
  n.code::text AS novo_agendamento_codigo,
  -- (O instante do evento vem em UTC, como as colunas timestamp das tabelas.)
  coalesce(n.starts_at, CASE WHEN ev.data ->> 'novoInicio' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$' THEN (ev.data ->> 'novoInicio')::timestamptz AT TIME ZONE 'UTC' END) AS novo_inicio,
  n.status::text AS nova_situacao,
  n.schedule_id AS nova_agenda_id,
  ns.name AS nova_agenda_nome,
  a.unit_id AS unidade_id,
  u.name AS unidade_nome,
  u.cnes::text AS unidade_cnes,
  coalesce(u.legacy_code, u.cnes::text) AS unidade_codigo,
  a.requesting_unit_id AS unidade_solicitante_id,
  us.name AS unidade_solicitante_nome,
  us.cnes::text AS unidade_solicitante_cnes,
  coalesce(us.legacy_code, us.cnes::text) AS unidade_solicitante_codigo,
  a.professional_id AS profissional_id,
  coalesce(pr.social_name, pr.name) AS profissional_nome,
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = a.professional_id ORDER BY l.created_at, l.legacy_code LIMIT 1) AS profissional_codigo,
  a.schedule_id AS agenda_id,
  s.name AS agenda_nome,
  s.code AS agenda_numero,
  s.code::text AS agenda_codigo,
  s.cbo::text AS cbo,
  p.id AS paciente_id,
  coalesce(p.social_name, p.name) AS paciente_nome,
  p.name_key AS paciente_nome_chave,
  p.social_name_key AS paciente_nome_social_chave,
  p.legacy_code AS paciente_codigo,
  p.cpf::text AS paciente_cpf,
  p.cns::text AS paciente_cns,
  p.sex::text AS paciente_sexo,
  p.birth_date AS paciente_data_nascimento,
  p.city AS paciente_municipio,
  omni_chave_nome(p.city) AS paciente_municipio_chave,
  p.uf::text AS paciente_uf,
  p.phone AS paciente_telefone,
  p.landline_phone AS paciente_telefone_fixo
FROM appointment_events ev
JOIN appointments a ON a.id = ev.appointment_id
JOIN schedules s ON s.id = a.schedule_id
JOIN units u ON u.id = a.unit_id
JOIN patients p ON p.id = a.patient_id
LEFT JOIN units us ON us.id = a.requesting_unit_id
LEFT JOIN users pr ON pr.id = a.professional_id
LEFT JOIN users ur ON ur.id = ev.user_id
LEFT JOIN units uu ON uu.id = ev.unit_id
-- data.para é o id do agendamento novo (texto gravado pela API, pela 0036 e pela importação); o que não tiver a forma
-- de um uuid fica sem o novo, em vez de derrubar a consulta.
LEFT JOIN appointments n ON n.id = CASE WHEN ev.data ->> 'para' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN (ev.data ->> 'para')::uuid END
  AND n.unit_id = a.unit_id
LEFT JOIN schedules ns ON ns.id = n.schedule_id
WHERE ev.kind IN ('REMARCADO', 'REMANEJADO');

COMMENT ON VIEW bi.rel_remarcacoes IS 'Relatórios, fonte remarcacoes: eventos REMARCADO e REMANEJADO do histórico do agendamento (AG08). Dado pessoal.';

-- Vagas de cada agenda por dia (AG04), da linha do dia que a agenda grava (schedule_days: o retrato do dia, que não muda
-- depois que ele passa): as vagas da grade, as fechadas (feriado, bloqueio, ausência, agenda encerrada, profissional
-- desativado), as oferecidas (as "Cotas"), as utilizadas (agendamentos da agenda e da data nas situações que ocupam a
-- vaga, as do índice appointments_vaga_ocupada e de SITUACOES_QUE_OCUPAM, sem os encaixes), os encaixes à parte, o
-- restante (cotas menos utilizadas, negativo quando um fechamento ou uma grade nova deixou agendados acima das cotas), a
-- categoria do fechamento do dia inteiro (closed_reason traz o motivo digitado do bloqueio e da ausência: só a categoria
-- sai, pela mesma leitura de fechamentoDaLinha) e as reservas por unidade solicitante (schedule_day_requesters; sem
-- nenhuma, o dia é aberto a qualquer solicitante).
CREATE VIEW bi.rel_agenda_dias AS
SELECT
  d.id,
  d.date AS data,
  extract(dow FROM d.date)::int::text AS dia_semana,
  d.schedule_id AS agenda_id,
  s.name AS agenda_nome,
  s.code AS agenda_numero,
  s.code::text AS agenda_codigo,
  s.active AS agenda_ativa,
  s.unit_id AS unidade_id,
  u.name AS unidade_nome,
  u.cnes::text AS unidade_cnes,
  coalesce(u.legacy_code, u.cnes::text) AS unidade_codigo,
  s.professional_id AS profissional_id,
  coalesce(pr.social_name, pr.name) AS profissional_nome,
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = s.professional_id ORDER BY l.created_at, l.legacy_code LIMIT 1) AS profissional_codigo,
  s.cbo::text AS cbo,
  d.capacity AS vagas,
  d.blocked AS vagas_fechadas,
  d.offered AS cotas,
  (SELECT count(*)::int FROM appointments a WHERE a.schedule_id = d.schedule_id AND a.date = d.date AND NOT a.extra AND a.status IN ('AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU')) AS utilizadas,
  (SELECT count(*)::int FROM appointments a WHERE a.schedule_id = d.schedule_id AND a.date = d.date AND a.extra AND a.status IN ('AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU')) AS encaixes,
  d.offered - (SELECT count(*)::int FROM appointments a WHERE a.schedule_id = d.schedule_id AND a.date = d.date AND NOT a.extra AND a.status IN ('AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU')) AS restante,
  (d.closed_reason IS NOT NULL) AS dia_fechado,
  CASE
    WHEN d.closed_reason IS NULL THEN NULL
    WHEN d.closed_reason = 'Agenda encerrada' THEN 'AGENDA_ENCERRADA'
    WHEN d.closed_reason = 'Profissional desativado' THEN 'PROFISSIONAL_INATIVO'
    WHEN d.closed_reason LIKE 'Bloqueio: %' THEN 'BLOQUEIO'
    WHEN d.closed_reason ~ '^(Férias|Licença|Folga|Capacitação|Outra ausência): ' THEN 'AUSENCIA'
    ELSE 'FERIADO'
  END AS motivo_fechamento,
  (SELECT string_agg(coalesce(ru.legacy_code, ru.cnes::text) || '-' || ru.name || ' (' || r.quota || ')', ', ' ORDER BY ru.name, ru.id)
     FROM schedule_day_requesters r JOIN units ru ON ru.id = r.requesting_unit_id WHERE r.day_id = d.id) AS unidades_solicitantes,
  coalesce((SELECT sum(r.quota)::int FROM schedule_day_requesters r WHERE r.day_id = d.id), 0) AS vagas_reservadas,
  d.source AS origem
FROM schedule_days d
JOIN schedules s ON s.id = d.schedule_id
JOIN units u ON u.id = s.unit_id
LEFT JOIN users pr ON pr.id = s.professional_id;

COMMENT ON VIEW bi.rel_agenda_dias IS 'Relatórios, fonte vagas: as cotas de cada agenda por dia (schedule_days) e as utilizadas (AG04).';

-- Bloqueios e ausências que valem (os desfeitos ficam fora), sem o motivo: o escopo (agenda, profissional ou unidade),
-- o tipo, o dia inteiro, a unidade, o profissional, a agenda e o período. A fonte vagas não precisa desta view (a linha
-- do dia já desconta os bloqueios pela regra da agenda): fica para a lista dos fechamentos (entrega 4).
CREATE VIEW bi.rel_agenda_bloqueios AS
SELECT
  b.id,
  b.scope AS escopo,
  b.kind AS tipo,
  b.all_day AS dia_inteiro,
  b.unit_id AS unidade_id,
  b.professional_id AS profissional_id,
  b.schedule_id AS agenda_id,
  b.starts_at AS inicio,
  b.ends_at AS fim,
  b.created_at AS criado_em
FROM schedule_blocks b
WHERE b.undone_at IS NULL;

COMMENT ON VIEW bi.rel_agenda_bloqueios IS 'Relatórios: bloqueios e ausências que valem (sem os desfeitos e sem o motivo).';

-- Atendimentos com a unidade, o paciente, o responsável, quem abriu, o agendamento ligado (vínculo único) e a agenda,
-- a lotação do responsável na unidade (o CBO sem agenda) e a última classificação de risco. O desfecho, o CID e a cor
-- são clínicos: o catálogo pede prontuario.ler para eles.
CREATE VIEW bi.rel_atendimentos AS
SELECT
  e.id,
  e.started_at AS inicio,
  e.ended_at AS fim,
  floor(extract(epoch FROM (e.ended_at - e.started_at)) / 60)::int AS duracao_min,
  e.unit_id AS unidade_id,
  u.name AS unidade_nome,
  u.cnes::text AS unidade_cnes,
  coalesce(u.legacy_code, u.cnes::text) AS unidade_codigo,
  e.kind::text AS tipo,
  e.status::text AS situacao,
  e.responsible_id AS profissional_id,
  coalesce(pr.social_name, pr.name) AS profissional_nome,
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = e.responsible_id ORDER BY l.created_at, l.legacy_code LIMIT 1) AS profissional_codigo,
  coalesce(s.cbo, (SELECT ua.cbo FROM user_assignments ua WHERE ua.user_id = e.responsible_id AND ua.unit_id = e.unit_id ORDER BY ua.active DESC, ua.id LIMIT 1))::text AS cbo,
  e.appointment_id AS agendamento_id,
  a.code AS agendamento_numero,
  a.code::text AS agendamento_codigo,
  a.starts_at AS agendamento_inicio,
  (e.appointment_id IS NOT NULL) AS agendado,
  p.id AS paciente_id,
  coalesce(p.social_name, p.name) AS paciente_nome,
  p.name_key AS paciente_nome_chave,
  p.social_name_key AS paciente_nome_social_chave,
  p.legacy_code AS paciente_codigo,
  p.cpf::text AS paciente_cpf,
  p.cns::text AS paciente_cns,
  p.sex::text AS paciente_sexo,
  p.birth_date AS paciente_data_nascimento,
  p.city AS paciente_municipio,
  omni_chave_nome(p.city) AS paciente_municipio_chave,
  p.uf::text AS paciente_uf,
  e.created_by AS registrado_por_id,
  coalesce(rb.social_name, rb.name) AS registrado_por_nome,
  e.outcome::text AS desfecho,
  e.main_cid AS cid_principal,
  (SELECT t.risk_color FROM triages t WHERE t.encounter_id = e.id ORDER BY t.classified_at DESC, t.id DESC LIMIT 1)::text AS classificacao_risco
FROM encounters e
JOIN units u ON u.id = e.unit_id
JOIN patients p ON p.id = e.patient_id
LEFT JOIN users pr ON pr.id = e.responsible_id
LEFT JOIN users rb ON rb.id = e.created_by
LEFT JOIN appointments a ON a.id = e.appointment_id
LEFT JOIN schedules s ON s.id = a.schedule_id;

COMMENT ON VIEW bi.rel_atendimentos IS 'Relatórios, fonte atendimentos (desfecho, CID e cor de risco são clínicos). Dado pessoal.';

-- Solicitações da regulação, sem clinical_summary, criteria, priority_justification, decision_reason e protocol_issues.
CREATE VIEW bi.rel_encaminhamentos AS
SELECT
  r.id,
  r.protocol AS protocolo,
  r.kind::text AS tipo,
  r.specialty AS especialidade,
  r.procedure_code::text AS procedimento_codigo,
  r.procedure_name AS procedimento,
  omni_chave_nome(r.procedure_name) AS procedimento_chave,
  r.priority::text AS prioridade,
  r.requested_priority::text AS prioridade_solicitada,
  r.status::text AS situacao,
  r.unit_id AS unidade_solicitante_id,
  us.name AS unidade_solicitante_nome,
  us.cnes::text AS unidade_solicitante_cnes,
  coalesce(us.legacy_code, us.cnes::text) AS unidade_solicitante_codigo,
  r.provider_unit_id AS unidade_executante_id,
  ue.name AS unidade_executante_nome,
  ue.cnes::text AS unidade_executante_cnes,
  coalesce(ue.legacy_code, ue.cnes::text) AS unidade_executante_codigo,
  pv.name AS prestador,
  omni_chave_nome(pv.name) AS prestador_chave,
  r.requester_id AS profissional_solicitante_id,
  coalesce(rq.social_name, rq.name) AS profissional_solicitante_nome,
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = r.requester_id ORDER BY l.created_at, l.legacy_code LIMIT 1) AS profissional_solicitante_codigo,
  r.requester_cbo::text AS cbo_solicitante,
  r.regulator_id AS regulador_id,
  coalesce(rg.social_name, rg.name) AS regulador_nome,
  r.created_at AS solicitado_em,
  r.decision_at AS decidido_em,
  r.scheduled_at AS agendado_para,
  r.closed_at AS encerrado_em,
  r.no_show_count AS faltas,
  r.returned_count AS devolucoes,
  r.competencia::text AS competencia,
  r.external_code AS codigo_externo,
  p.id AS paciente_id,
  coalesce(p.social_name, p.name) AS paciente_nome,
  p.name_key AS paciente_nome_chave,
  p.social_name_key AS paciente_nome_social_chave,
  p.legacy_code AS paciente_codigo,
  p.cpf::text AS paciente_cpf,
  p.cns::text AS paciente_cns,
  p.sex::text AS paciente_sexo,
  p.birth_date AS paciente_data_nascimento,
  p.city AS paciente_municipio,
  omni_chave_nome(p.city) AS paciente_municipio_chave,
  p.uf::text AS paciente_uf,
  r.cid::text AS cid
FROM regulation_requests r
JOIN units us ON us.id = r.unit_id
JOIN patients p ON p.id = r.patient_id
LEFT JOIN units ue ON ue.id = r.provider_unit_id
LEFT JOIN regulation_providers pv ON pv.id = r.provider_id
LEFT JOIN users rq ON rq.id = r.requester_id
LEFT JOIN users rg ON rg.id = r.regulator_id;

COMMENT ON VIEW bi.rel_encaminhamentos IS 'Relatórios, fonte encaminhamentos (sem os textos clínicos da solicitação; o CID é clínico). Dado pessoal.';

-- Conferência da agenda (AG09): os agendamentos e, lado a lado, os atendimentos abertos sem agendamento (o "Sem
-- Agenda" da seção 13 do docs/AGENDA.md: de todo tipo, fora os cancelados, inclusive a segunda chegada que a 0036
-- desligou do agendamento), com o tipo do atendimento (atendimento_tipo: a definição do AG09 restringe os tipos por
-- filtro, se a entrega 4 pedir, sem migração). O atendimento do agendamento vem pelo vínculo único. As duas leituras de
-- "Não Compareceram" ficam lado a lado (nao_compareceu e nao_compareceu_sem_atendimento; a entrega 4 escolhe): no
-- atendimento sem agendamento, as duas são falsas.
CREATE VIEW bi.rel_conferencia AS
SELECT
  a.id,
  'AGENDAMENTO'::text AS registro,
  a.inicio,
  a.unidade_id,
  a.unidade_nome,
  a.unidade_cnes,
  a.unidade_codigo,
  a.profissional_id,
  a.profissional_nome,
  a.profissional_codigo,
  a.cbo,
  a.agenda_id,
  a.agenda_nome,
  a.agenda_numero,
  a.agenda_codigo,
  a.codigo_numero AS agendamento_numero,
  a.codigo AS agendamento_codigo,
  a.paciente_id,
  a.paciente_nome,
  a.paciente_nome_chave,
  a.paciente_nome_social_chave,
  a.paciente_codigo,
  a.paciente_cpf,
  a.paciente_cns,
  a.paciente_sexo,
  a.paciente_data_nascimento,
  a.paciente_municipio,
  a.paciente_municipio_chave,
  a.paciente_uf,
  a.situacao AS situacao_agendamento,
  a.encaixe,
  a.atendimento_id,
  a.atendimento_situacao,
  a.atendimento_tipo,
  a.chegada_registrada,
  a.executado,
  a.nao_compareceu,
  a.nao_compareceu_sem_atendimento
FROM bi.rel_agendamentos a
UNION ALL
SELECT
  e.id,
  'SEM_AGENDAMENTO'::text,
  e.started_at,
  e.unit_id,
  u.name,
  u.cnes::text,
  coalesce(u.legacy_code, u.cnes::text),
  e.responsible_id,
  coalesce(pr.social_name, pr.name),
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = e.responsible_id ORDER BY l.created_at, l.legacy_code LIMIT 1),
  (SELECT ua.cbo FROM user_assignments ua WHERE ua.user_id = e.responsible_id AND ua.unit_id = e.unit_id ORDER BY ua.active DESC, ua.id LIMIT 1)::text,
  NULL::uuid,
  NULL::text,
  NULL::integer,
  NULL::text,
  NULL::integer,
  NULL::text,
  p.id,
  coalesce(p.social_name, p.name),
  p.name_key,
  p.social_name_key,
  p.legacy_code,
  p.cpf::text,
  p.cns::text,
  p.sex::text,
  p.birth_date,
  p.city,
  omni_chave_nome(p.city),
  p.uf::text,
  NULL::text,
  NULL::boolean,
  e.id,
  e.status::text,
  e.kind::text,
  true,
  (e.status = 'ENCERRADO'),
  false,
  false
FROM encounters e
JOIN units u ON u.id = e.unit_id
JOIN patients p ON p.id = e.patient_id
LEFT JOIN users pr ON pr.id = e.responsible_id
WHERE e.appointment_id IS NULL AND e.status <> 'CANCELADO';

COMMENT ON VIEW bi.rel_conferencia IS 'Relatórios, fonte conferência: agendamentos e atendimentos sem agendamento (AG09). Dado pessoal.';

-- O GRANT SELECT ON ALL TABLES IN SCHEMA bi da 0002 só valeu para as views que existiam: cada view nova recebe o seu.
GRANT SELECT ON bi.rel_pessoas, bi.rel_agendamentos, bi.rel_remarcacoes, bi.rel_agenda_dias, bi.rel_agenda_bloqueios, bi.rel_atendimentos, bi.rel_encaminhamentos, bi.rel_conferencia TO omni_bi;
