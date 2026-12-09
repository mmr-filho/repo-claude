-- Fase 1 (critérios C4, C5 e C6): motor de relatórios. Os modelos salvos pelos usuários (report_models), o histórico
-- de cada execução e exportação (report_runs, ligado à trilha de auditoria pelo id e pelo hash do conteúdo) e as views
-- de leitura dos relatórios no schema bi (bi.rel_*), lidas só pelo papel omni_bi no pool só de leitura. O contrato
-- (especificação, catálogo, escopo, auditoria) está em docs/RELATORIOS.md e em packages/shared/src/relatorios.ts; o SQL
-- de cada campo fica fixo na API (apps/api/src/modules/relatorios/catalogo), e a especificação nunca leva SQL.
-- Só tabelas, views, índices e grants novos: nada muda nas tabelas que já existem.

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
-- Conferidos com EXPLAIN ANALYZE em volume sintético (400 mil agendamentos, 210 mil atendimentos, 60 mil solicitações;
-- docs/RELATORIOS.md, "Migração 0035_relatorios"): só os que mudaram o tempo das consultas típicas. Os de created_at
-- (data de digitação e data da solicitação, na rede) não mudaram nada e ficaram de fora.

-- O atendimento aberto na chegada e a solicitação da regulação atendida, achados pelo agendamento em cada linha de
-- bi.rel_agendamentos (sem o índice, cada linha percorre a tabela inteira: o mês da unidade passa de 6 ms a 4 s, e o
-- da rede, de 0,1 s a mais de 20 s).
CREATE INDEX encounters_appointment_id_idx ON encounters (appointment_id);
CREATE INDEX regulation_requests_appointment_id_idx ON regulation_requests (appointment_id);
-- Escopo da unidade com o período (agendamentos e conferência pela data agendada; atendimentos pelo início): de 3 a 7
-- vezes mais rápido no mês da unidade.
CREATE INDEX appointments_unit_id_starts_at_idx ON appointments (unit_id, starts_at);
CREATE INDEX encounters_unit_id_started_at_idx ON encounters (unit_id, started_at);

-- ─── Views dos relatórios (schema bi) ─────────────────────────────────────────
-- Datas e horas ficam em UTC (timestamp sem fuso, como nas tabelas): o compilador converte com o fuso da instituição.
-- As colunas _chave usam omni_chave_nome (0032), a mesma regra de personNameKey. Nenhum texto clínico livre entra
-- (resumo clínico, critérios, justificativas, queixa, evolução, observações do agendamento). As views têm CPF, telefone
-- e endereço (os relatórios da recepção listam pacientes): o BI não as alcança, porque a lista de relações do validador
-- do BI (BI_RELATIONS) não muda.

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

-- Agendamentos com a agenda, a unidade, o profissional, quem marcou, o paciente, o agendamento remarcado, o
-- atendimento aberto na chegada (o mais recente) e a solicitação da regulação atendida. Sem appointments.notes.
CREATE VIEW bi.rel_agendamentos AS
SELECT
  a.id,
  a.starts_at AS inicio,
  a.ends_at AS fim,
  a.status::text AS situacao,
  a.kind::text AS tipo,
  a.unit_id AS unidade_id,
  u.name AS unidade_nome,
  u.cnes::text AS unidade_cnes,
  a.professional_id AS profissional_id,
  coalesce(pr.social_name, pr.name) AS profissional_nome,
  a.schedule_id AS agenda_id,
  s.name AS agenda_nome,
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
  p.landline_phone AS paciente_telefone_fixo,
  a.created_by AS marcado_por_id,
  coalesce(m.social_name, m.name) AS marcado_por_nome,
  m.cpf::text AS marcado_por_cpf,
  a.created_at AS marcado_em,
  a.confirmed_at AS confirmado_em,
  a.confirmation_channel AS canal_confirmacao,
  a.cancelled_at AS cancelado_em,
  a.cancel_reason AS motivo_cancelamento,
  omni_chave_nome(a.cancel_reason) AS motivo_cancelamento_chave,
  a.rescheduled_from_id AS remarcado_de_id,
  ant.starts_at AS remarcado_de,
  (a.rescheduled_from_id IS NOT NULL) AS remarcacao,
  e.id AS atendimento_id,
  e.status::text AS atendimento_situacao,
  -- Hoje a chegada grava ATENDIDO e abre o atendimento; o executado é o atendimento encerrado até a entrega 3 definir o
  -- atendimento realizado.
  (e.id IS NOT NULL OR a.status = 'ATENDIDO') AS chegada_registrada,
  coalesce(e.status = 'ENCERRADO', false) AS executado,
  (a.status = 'FALTOU') AS nao_compareceu,
  rr.protocol AS protocolo_regulacao,
  (rr.id IS NOT NULL) AS veio_da_regulacao
FROM appointments a
JOIN schedules s ON s.id = a.schedule_id
JOIN units u ON u.id = a.unit_id
JOIN patients p ON p.id = a.patient_id
LEFT JOIN users pr ON pr.id = a.professional_id
LEFT JOIN users m ON m.id = a.created_by
LEFT JOIN appointments ant ON ant.id = a.rescheduled_from_id
LEFT JOIN LATERAL (
  SELECT x.id, x.status FROM encounters x WHERE x.appointment_id = a.id ORDER BY x.started_at DESC, x.id DESC LIMIT 1
) e ON true
LEFT JOIN LATERAL (
  SELECT r.id, r.protocol FROM regulation_requests r WHERE r.appointment_id = a.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1
) rr ON true;

COMMENT ON VIEW bi.rel_agendamentos IS 'Relatórios, fonte agendamentos (e base da conferência e das vagas utilizadas). Dado pessoal.';

-- Turnos da grade semanal de cada agenda (a fonte vagas gera as datas do período sobre eles, no SQL fixo da API).
CREATE VIEW bi.rel_agenda_turnos AS
SELECT
  r.id AS turno_id,
  s.id AS agenda_id,
  s.name AS agenda_nome,
  s.active AS agenda_ativa,
  s.unit_id AS unidade_id,
  u.name AS unidade_nome,
  u.cnes::text AS unidade_cnes,
  s.professional_id AS profissional_id,
  coalesce(pr.social_name, pr.name) AS profissional_nome,
  s.cbo::text AS cbo,
  s.slot_minutes AS duracao_consulta_min,
  -- 0 = domingo (como ROTULOS_DIA_SEMANA).
  r.weekday AS dia_semana,
  r.start_time::text AS hora_inicial,
  r.end_time::text AS hora_final,
  r.first_visit_quota AS cotas_primeira,
  r.return_quota AS cotas_retorno,
  -- Horários que cabem no turno pela duração da consulta (a mesma conta da grade da agenda).
  floor((extract(epoch FROM r.end_time::time) - extract(epoch FROM r.start_time::time)) / 60 / s.slot_minutes)::int AS horarios
FROM schedule_rules r
JOIN schedules s ON s.id = r.schedule_id
JOIN units u ON u.id = s.unit_id
LEFT JOIN users pr ON pr.id = s.professional_id;

COMMENT ON VIEW bi.rel_agenda_turnos IS 'Relatórios, fonte vagas: turnos da grade semanal das agendas, com as cotas.';

-- Bloqueios das agendas, sem o motivo.
CREATE VIEW bi.rel_agenda_bloqueios AS
SELECT b.schedule_id AS agenda_id, b.starts_at AS inicio, b.ends_at AS fim
FROM schedule_blocks b;

COMMENT ON VIEW bi.rel_agenda_bloqueios IS 'Relatórios, fonte vagas: bloqueios das agendas (sem o motivo).';

-- Atendimentos com a unidade, o paciente, o responsável, quem abriu, o agendamento e a agenda (quando veio da chegada),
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
  e.kind::text AS tipo,
  e.status::text AS situacao,
  e.responsible_id AS profissional_id,
  coalesce(pr.social_name, pr.name) AS profissional_nome,
  coalesce(s.cbo, la.cbo)::text AS cbo,
  e.appointment_id AS agendamento_id,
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
  tr.risk_color::text AS classificacao_risco
FROM encounters e
JOIN units u ON u.id = e.unit_id
JOIN patients p ON p.id = e.patient_id
LEFT JOIN users pr ON pr.id = e.responsible_id
LEFT JOIN users rb ON rb.id = e.created_by
LEFT JOIN appointments a ON a.id = e.appointment_id
LEFT JOIN schedules s ON s.id = a.schedule_id
LEFT JOIN LATERAL (
  SELECT ua.cbo FROM user_assignments ua WHERE ua.user_id = e.responsible_id AND ua.unit_id = e.unit_id ORDER BY ua.active DESC, ua.id LIMIT 1
) la ON true
LEFT JOIN LATERAL (
  SELECT t.risk_color FROM triages t WHERE t.encounter_id = e.id ORDER BY t.classified_at DESC, t.id DESC LIMIT 1
) tr ON true;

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
  r.provider_unit_id AS unidade_executante_id,
  ue.name AS unidade_executante_nome,
  ue.cnes::text AS unidade_executante_cnes,
  pv.name AS prestador,
  omni_chave_nome(pv.name) AS prestador_chave,
  r.requester_id AS profissional_solicitante_id,
  coalesce(rq.social_name, rq.name) AS profissional_solicitante_nome,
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

-- Conferência da agenda (AG09): os agendamentos e, lado a lado, os atendimentos abertos sem agendamento (ambulatorial e
-- odontológico, fora os cancelados; a lista de tipos se confirma na entrega 4).
CREATE VIEW bi.rel_conferencia AS
SELECT
  a.id,
  'AGENDAMENTO'::text AS registro,
  a.inicio,
  a.unidade_id,
  a.unidade_nome,
  a.unidade_cnes,
  a.profissional_id,
  a.profissional_nome,
  a.cbo,
  a.agenda_id,
  a.agenda_nome,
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
  a.atendimento_id,
  a.atendimento_situacao,
  a.chegada_registrada,
  a.executado,
  a.nao_compareceu
FROM bi.rel_agendamentos a
UNION ALL
SELECT
  e.id,
  'SEM_AGENDAMENTO'::text,
  e.started_at,
  e.unit_id,
  u.name,
  u.cnes::text,
  e.responsible_id,
  coalesce(pr.social_name, pr.name),
  la.cbo::text,
  NULL::uuid,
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
  e.id,
  e.status::text,
  true,
  (e.status = 'ENCERRADO'),
  false
FROM encounters e
JOIN units u ON u.id = e.unit_id
JOIN patients p ON p.id = e.patient_id
LEFT JOIN users pr ON pr.id = e.responsible_id
LEFT JOIN LATERAL (
  SELECT ua.cbo FROM user_assignments ua WHERE ua.user_id = e.responsible_id AND ua.unit_id = e.unit_id ORDER BY ua.active DESC, ua.id LIMIT 1
) la ON true
WHERE e.appointment_id IS NULL AND e.kind IN ('AMBULATORIAL', 'ODONTOLOGICO') AND e.status <> 'CANCELADO';

COMMENT ON VIEW bi.rel_conferencia IS 'Relatórios, fonte conferência: agendamentos e atendimentos sem agendamento (AG09). Dado pessoal.';

-- O GRANT SELECT ON ALL TABLES IN SCHEMA bi da 0002 só valeu para as views que existiam: cada view nova recebe o seu.
GRANT SELECT ON bi.rel_pessoas, bi.rel_agendamentos, bi.rel_agenda_turnos, bi.rel_agenda_bloqueios, bi.rel_atendimentos, bi.rel_encaminhamentos, bi.rel_conferencia TO omni_bi;
