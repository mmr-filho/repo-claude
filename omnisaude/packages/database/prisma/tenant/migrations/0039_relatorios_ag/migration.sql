-- Fase 1, entrega 4 (relatórios fixos AG02 a AG09): as views dos relatórios passam a ler o modelo do atendimento da
-- entrega 3 (0038_atendimento). Só views (CREATE OR REPLACE, com as mesmas colunas, na mesma ordem e com os mesmos
-- tipos, e as novas no fim) e o GRANT de novo: nenhuma tabela, índice ou dado muda. As regras estão em
-- docs/ATENDIMENTO.md (seção 11) e em docs/RELATORIOS.md ("Os AG do legado"):
--   - executado é o agendamento com atendimento realizado (encounters.realized_at, mantido pelo banco desde a 0038), não
--     mais o atendimento encerrado;
--   - "Não Compareceram" é o agendado (fora o cancelado e o remarcado, que conta só na data nova) que não virou
--     atendimento realizado: a falta lançada, o agendado sem baixa, a chegada desfeita e o atendimento que existe e não
--     foi realizado (o aberto, o do acadêmico com o preceptor, o encerrado sem registro, a evasão);
--   - o atendimento cancelado (aberto por engano) não conta em nada: sai do vínculo do agendamento (o anterior à 0038
--     ainda pode ter o appointment_id), da conferência e da fonte de atendimentos;
--   - o código do atendimento (encounters.code) e o resultado dele ("Atendido", "Não Atendido" ou vazio, como o AG09
--     do legado) entram como colunas novas;
--   - a conferência ganha uma linha por dia de agenda aberta (schedule_days com vaga oferecida), para o AG09 mostrar o
--     profissional e o dia em que houve agenda e ninguém marcado;
--   - a linha do dia da agenda (fonte vagas, AG04) ganha dia_de_agenda: a agenda grava uma linha para todo dia do
--     horizonte (capacidade 0 no fim de semana e no dia fora do turno), e o AG04 lista só o dia com turno na grade ou
--     com agendado que ocupa vaga.
-- Índices: nenhum novo. Conferido com EXPLAIN ANALYZE no volume da UNIRG (docs/RELATORIOS.md, "Migração
-- 0039_relatorios_ag"): o período da conferência continua no índice de cada parte (o do instante nos agendamentos e
-- nos atendimentos, o da data na linha do dia).

-- ─── Agendamentos ─────────────────────────────────────────────────────────────
-- O atendimento ligado é o que não foi cancelado. O executado é o realizado; "Não compareceu" (a leitura da entrega 4)
-- é nao_compareceu_sem_atendimento, e nao_compareceu continua sendo a falta lançada (situação FALTOU). Novas no fim: o
-- código do atendimento (número e texto) e o resultado (ATENDIDO, NAO_ATENDIDO ou nulo sem atendimento).
CREATE OR REPLACE VIEW bi.rel_agendamentos AS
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
  -- Executado: o atendimento ligado foi realizado (o importado traz o realizado do sistema anterior).
  (e.realized_at IS NOT NULL) AS executado,
  -- A falta lançada (situação FALTOU; o AG07 a mostra como "Não Executados").
  (a.status = 'FALTOU') AS nao_compareceu,
  -- Não compareceu (AG09): fora o cancelado e o remarcado, sem atendimento realizado.
  (a.status NOT IN ('CANCELADO', 'REMARCADO') AND e.realized_at IS NULL) AS nao_compareceu_sem_atendimento,
  (SELECT r.protocol FROM regulation_requests r WHERE r.appointment_id = a.id ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS protocolo_regulacao,
  EXISTS (SELECT 1 FROM regulation_requests r WHERE r.appointment_id = a.id) AS veio_da_regulacao,
  e.code AS atendimento_numero,
  e.code::text AS atendimento_codigo,
  CASE WHEN e.id IS NULL THEN NULL WHEN e.realized_at IS NOT NULL THEN 'ATENDIDO' ELSE 'NAO_ATENDIDO' END AS resultado_atendimento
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
LEFT JOIN encounters e ON e.appointment_id = a.id AND e.status <> 'CANCELADO';

COMMENT ON VIEW bi.rel_agendamentos IS 'Relatórios, fonte agendamentos (e base da conferência): o executado é o atendimento realizado; o atendimento cancelado não entra. Dado pessoal.';

-- ─── Atendimentos ─────────────────────────────────────────────────────────────
-- Sem o cancelado (aberto por engano: não conta em nada). Novas no fim: o código (número e texto) e o realizado.
CREATE OR REPLACE VIEW bi.rel_atendimentos AS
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
  (SELECT t.risk_color FROM triages t WHERE t.encounter_id = e.id ORDER BY t.classified_at DESC, t.id DESC LIMIT 1)::text AS classificacao_risco,
  e.code AS codigo_numero,
  e.code::text AS codigo,
  (e.realized_at IS NOT NULL) AS realizado
FROM encounters e
JOIN units u ON u.id = e.unit_id
JOIN patients p ON p.id = e.patient_id
LEFT JOIN users pr ON pr.id = e.responsible_id
LEFT JOIN users rb ON rb.id = e.created_by
LEFT JOIN appointments a ON a.id = e.appointment_id
LEFT JOIN schedules s ON s.id = a.schedule_id
WHERE e.status <> 'CANCELADO';

COMMENT ON VIEW bi.rel_atendimentos IS 'Relatórios, fonte atendimentos, sem o cancelado (desfecho, CID e cor de risco são clínicos). Dado pessoal.';

-- ─── Conferência (AG09) ───────────────────────────────────────────────────────
-- Três registros: o agendamento (todos; o AG09 filtra o cancelado e o remarcado), o atendimento sem agendamento (o "Sem
-- Agenda": de todo tipo, fora o cancelado; inclui o registro com data passada, o avulso e a chegada desfeita que
-- manteve o atendimento) e o dia de agenda aberta (DIA_AGENDA: uma linha por agenda e dia com vaga oferecida, sem
-- pessoa nem horário, para o grupo do profissional e do dia aparecer mesmo sem ninguém marcado; o compilador só a traz
-- quando o filtro do registro a pede, e a especificação gravada antes desta migração não a vê; o AG09 pede, não a
-- mostra no detalhe e ela não entra nas contagens dele). O dia de agenda não tem instante: a data dele vai em
-- dia_agenda (data civil, já no fuso) e sem_horario o marca (constante em cada parte, para o compilador separar o
-- período pelo instante do período pela data sem perder o índice de nenhuma). Novas no fim: o código e o resultado do
-- atendimento, dia_agenda e sem_horario.
CREATE OR REPLACE VIEW bi.rel_conferencia AS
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
  a.nao_compareceu_sem_atendimento,
  a.atendimento_numero,
  a.atendimento_codigo,
  a.resultado_atendimento,
  NULL::date AS dia_agenda,
  false AS sem_horario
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
  (e.realized_at IS NOT NULL),
  false,
  false,
  e.code,
  e.code::text,
  CASE WHEN e.realized_at IS NOT NULL THEN 'ATENDIDO' ELSE 'NAO_ATENDIDO' END,
  NULL::date,
  false
FROM encounters e
JOIN units u ON u.id = e.unit_id
JOIN patients p ON p.id = e.patient_id
LEFT JOIN users pr ON pr.id = e.responsible_id
WHERE e.appointment_id IS NULL AND e.status <> 'CANCELADO'
UNION ALL
SELECT
  d.id,
  'DIA_AGENDA'::text,
  NULL::timestamp(3),
  s.unit_id,
  u.name,
  u.cnes::text,
  coalesce(u.legacy_code, u.cnes::text),
  s.professional_id,
  coalesce(pr.social_name, pr.name),
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = s.professional_id ORDER BY l.created_at, l.legacy_code LIMIT 1),
  s.cbo::text,
  s.id,
  s.name,
  s.code,
  s.code::text,
  NULL::integer,
  NULL::text,
  NULL::uuid,
  NULL::text,
  NULL::text,
  NULL::text,
  NULL::varchar(40),
  NULL::text,
  NULL::text,
  NULL::text,
  NULL::date,
  NULL::text,
  NULL::text,
  NULL::text,
  NULL::text,
  NULL::boolean,
  NULL::uuid,
  NULL::text,
  NULL::text,
  NULL::boolean,
  NULL::boolean,
  NULL::boolean,
  NULL::boolean,
  NULL::integer,
  NULL::text,
  NULL::text,
  d.date,
  true
FROM schedule_days d
JOIN schedules s ON s.id = d.schedule_id
JOIN units u ON u.id = s.unit_id
LEFT JOIN users pr ON pr.id = s.professional_id
WHERE d.offered > 0;

COMMENT ON VIEW bi.rel_conferencia IS 'Relatórios, fonte conferência (AG09): agendamentos, atendimentos sem agendamento (fora o cancelado) e os dias de agenda aberta. Dado pessoal.';

-- ─── Dias de agenda (vagas, AG04) ─────────────────────────────────────────────
-- A agenda grava a linha do dia para todo dia do horizonte (VagasService.garantirDias), com a capacidade da grade: 0 no
-- fim de semana e no dia fora do turno. Nova no fim: dia_de_agenda, o dia com turno na grade (vagas, mesmo que o dia
-- tenha fechado depois) ou com agendado que ocupa vaga (o que ficou de uma grade antiga). O dia que fica de fora não
-- tem cota nem utilizada: as somas do AG04 não mudam. As outras colunas são as da 0037, sem mudança.
CREATE OR REPLACE VIEW bi.rel_agenda_dias AS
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
  d.source AS origem,
  (d.capacity > 0
    OR EXISTS (SELECT 1 FROM appointments a WHERE a.schedule_id = d.schedule_id AND a.date = d.date AND NOT a.extra AND a.status IN ('AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU'))) AS dia_de_agenda
FROM schedule_days d
JOIN schedules s ON s.id = d.schedule_id
JOIN units u ON u.id = s.unit_id
LEFT JOIN users pr ON pr.id = s.professional_id;

COMMENT ON VIEW bi.rel_agenda_dias IS 'Relatórios, fonte vagas: as cotas de cada agenda por dia (schedule_days), as utilizadas e o dia de agenda (AG04).';

-- CREATE OR REPLACE mantém os privilégios; o GRANT de novo deixa explícito quem lê as views refeitas.
GRANT SELECT ON bi.rel_agendamentos, bi.rel_atendimentos, bi.rel_conferencia, bi.rel_agenda_dias TO omni_bi;
