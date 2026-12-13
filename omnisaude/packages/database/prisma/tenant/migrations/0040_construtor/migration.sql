-- Fase 1, entrega 5 (construtor dinâmico): as fontes do construtor de relatórios passam a cobrir o que as entregas 1 a
-- 3 criaram. Só views (CREATE OR REPLACE com as mesmas colunas, na mesma ordem e com os mesmos tipos, e as novas no
-- fim; e a view nova dos encaminhamentos), os COMMENT e o GRANT: nenhuma tabela, índice ou dado muda. As regras estão em
-- docs/RELATORIOS.md ("Migração 0040_construtor" e decisões 73 em diante):
--   - bi.rel_referencias (nova): os encaminhamentos do atendimento (entrega 3: referrals), a fonte "Encaminhamentos"
--     (chave referencias). A situação é a que a tela mostra (o interno agendado segue o agendamento no fim da cadeia
--     das remarcações). Sem o motivo, os critérios, as pendências do protocolo (só se houve), as orientações do destino e
--     os textos da contrarreferência e do cancelamento; o CID é clínico;
--   - bi.rel_atendimentos: a situação que a tela mostra, o realizado em, quem encerrou, o acadêmico, a revisão do
--     preceptor (quem validou e quando), quando foi lançado, a data passada (sem o motivo), os procedimentos dos
--     registros assinados, o importado do sistema anterior e a agenda do agendamento;
--   - bi.rel_pessoas: a fonte do óbito, quando a situação do cadastro mudou (sem o motivo) e os campos codificados que o
--     cadastro pede (etnia, nacionalidade, escolaridade, situação no mercado de trabalho, ocupação e situação de rua);
--   - bi.rel_encaminhamentos (as solicitações à regulação própria) só ganha o COMMENT novo: no catálogo ela vira
--     "Solicitações à regulação", com a mesma chave, e sai dele com a regulação desligada.
-- Índices: nenhum novo. Conferido com EXPLAIN ANALYZE no volume da UNIRG (docs/RELATORIOS.md, "Migração
-- 0040_construtor").

-- ─── Pessoas ──────────────────────────────────────────────────────────────────
-- Novas no fim: a fonte do óbito (FONTE_OBITO, sem as observações), a última mudança da situação do cadastro (sem o
-- motivo) e os campos codificados do cadastro (os códigos do e-SUS e do SUS; os textos livres, o endereço completo e o
-- responsável legal não entram).
CREATE OR REPLACE VIEW bi.rel_pessoas AS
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
  p.updated_at AS atualizado_em,
  p.deceased_source AS fonte_obito,
  p.status_changed_at AS situacao_alterada_em,
  p.etnia::text AS etnia,
  p.nationality::text AS nacionalidade,
  p.education::text AS escolaridade,
  p.work_situation::text AS situacao_trabalho,
  p.occupation_cbo::text AS ocupacao,
  p.homeless AS situacao_rua
FROM patients p
WHERE p.merged_into_id IS NULL;

COMMENT ON VIEW bi.rel_pessoas IS 'Relatórios, fonte pessoas: cadastro da rede (sem os unificados), com a fonte do óbito, a mudança da situação e os campos codificados do cadastro (sem os textos). Dado pessoal.';

-- ─── Atendimentos ─────────────────────────────────────────────────────────────
-- Novas no fim (as regras de docs/ATENDIMENTO.md, seções 3 e 11):
--   - situacao_tela: a situação que a lista de atendimentos mostra (situacaoExibidaDoAtendimento, como o filtro da
--     tela): o encerrado é realizado (realized_at), aguardando o preceptor (registro do acadêmico enviado e ainda não
--     validado) ou encerrado sem registro;
--   - realizado_em (realized_at), quem encerrou (ended_by) e o acadêmico que conduziu (academic_id; o responsável é o
--     preceptor);
--   - revisao_preceptor: os registros do acadêmico como a fila do preceptor os vê (situacaoDoRegistro): algum aguardando
--     o preceptor; senão algum devolvido para correção; senão algum rascunho que ele ainda não enviou (ou, sem registro,
--     o acadêmico conduzindo); senão validado; sem acadêmico nenhum, SEM_ACADEMICO;
--   - validado_por e validado_em: a última validação (validated_by, que é o autor depois dela, e signed_at);
--   - lancado_em (created_at) e data_passada (late_entry_reason preenchido; o motivo não entra);
--   - procedimentos: a soma das quantidades dos procedimentos informados nos registros assinados
--     (clinical_notes.data.procedimentos, como procedimentosDe lê: o item sem código não conta; a quantidade fora de 1
--     a 999 conta 1). O registro do acadêmico só conta depois da validação, como a produção;
--   - importado (legacy_source preenchido: o "Importado do sistema anterior" da tela; o código de lá não entra) e a
--     agenda do agendamento (a schedules que a view já lia para o CBO).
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
  (e.realized_at IS NOT NULL) AS realizado,
  CASE
    WHEN e.status <> 'ENCERRADO' THEN e.status::text
    WHEN e.realized_at IS NOT NULL THEN 'REALIZADO'
    WHEN EXISTS (SELECT 1 FROM clinical_notes n WHERE n.encounter_id = e.id AND n.status = 'RASCUNHO' AND n.submitted_at IS NOT NULL) THEN 'AGUARDANDO_PRECEPTOR'
    ELSE 'ENCERRADO_SEM_REGISTRO'
  END AS situacao_tela,
  e.realized_at AS realizado_em,
  e.ended_by AS encerrado_por_id,
  coalesce(eb.social_name, eb.name) AS encerrado_por_nome,
  e.academic_id AS academico_id,
  coalesce(ac.social_name, ac.name) AS academico_nome,
  coalesce(
    (
      SELECT
        CASE
          WHEN bool_or(n.status = 'RASCUNHO' AND n.submitted_at IS NOT NULL AND (n.returned_at IS NULL OR n.submitted_at > n.returned_at)) THEN 'AGUARDANDO_PRECEPTOR'
          WHEN bool_or(n.status = 'RASCUNHO' AND n.returned_at IS NOT NULL) THEN 'DEVOLVIDO'
          WHEN bool_or(n.status = 'RASCUNHO') THEN 'COM_ACADEMICO'
          WHEN bool_or(n.validated_by IS NOT NULL) THEN 'VALIDADO'
        END
      FROM clinical_notes n
      WHERE n.encounter_id = e.id AND n.academic_id IS NOT NULL
    ),
    CASE WHEN e.academic_id IS NOT NULL THEN 'COM_ACADEMICO' ELSE 'SEM_ACADEMICO' END
  ) AS revisao_preceptor,
  (SELECT n.validated_by FROM clinical_notes n WHERE n.encounter_id = e.id AND n.validated_by IS NOT NULL ORDER BY n.signed_at DESC, n.id DESC LIMIT 1) AS validado_por_id,
  (
    SELECT coalesce(v.social_name, v.name)
    FROM clinical_notes n
    JOIN users v ON v.id = n.validated_by
    WHERE n.encounter_id = e.id AND n.validated_by IS NOT NULL
    ORDER BY n.signed_at DESC, n.id DESC
    LIMIT 1
  ) AS validado_por_nome,
  (SELECT n.signed_at FROM clinical_notes n WHERE n.encounter_id = e.id AND n.validated_by IS NOT NULL ORDER BY n.signed_at DESC, n.id DESC LIMIT 1) AS validado_em,
  e.created_at AS lancado_em,
  (e.late_entry_reason IS NOT NULL) AS data_passada,
  (
    SELECT coalesce(sum(CASE WHEN (i.item ->> 'quantidade') ~ '^[1-9][0-9]{0,2}$' THEN (i.item ->> 'quantidade')::int ELSE 1 END), 0)::int
    FROM clinical_notes n
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(n.data -> 'procedimentos') = 'array' THEN n.data -> 'procedimentos' ELSE '[]'::jsonb END) AS i (item)
    WHERE n.encounter_id = e.id AND n.status = 'ASSINADO' AND jsonb_typeof(i.item -> 'codigo') = 'string'
  ) AS procedimentos,
  (e.legacy_source IS NOT NULL) AS importado,
  a.schedule_id AS agenda_id,
  s.name AS agenda_nome,
  s.code AS agenda_numero,
  s.code::text AS agenda_codigo
FROM encounters e
JOIN units u ON u.id = e.unit_id
JOIN patients p ON p.id = e.patient_id
LEFT JOIN users pr ON pr.id = e.responsible_id
LEFT JOIN users rb ON rb.id = e.created_by
LEFT JOIN users eb ON eb.id = e.ended_by
LEFT JOIN users ac ON ac.id = e.academic_id
LEFT JOIN appointments a ON a.id = e.appointment_id
LEFT JOIN schedules s ON s.id = a.schedule_id
WHERE e.status <> 'CANCELADO';

COMMENT ON VIEW bi.rel_atendimentos IS 'Relatórios, fonte atendimentos, sem o cancelado, com o acadêmico, a revisão do preceptor, os procedimentos, o importado e a agenda (desfecho, CID e cor de risco são clínicos). Dado pessoal.';

-- ─── Encaminhamentos (entrega 3) ──────────────────────────────────────────────
-- Uma linha por encaminhamento (referrals), também o importado. O destino, a via e o CBO são os gravados na emissão;
-- o tipo e o código do destino, os do catálogo. A unidade de destino é a do agendamento do interno (appointment_id: a
-- que vê o encaminhamento em "Recebidos", visivelNaUnidade); o escopo é a solicitante ou a de destino. O interno
-- agendado segue o agendamento no fim da cadeia das remarcações (finsDaCadeia: o filho mais novo, até 50 passos): a
-- situação exibida (situacaoExibidaDoEncaminhamento: realizado quando o atendimento dele é realizado, não compareceu
-- quando faltou, agendamento cancelado quando desmarcado), a data e hora, o código, a agenda e o profissional desse
-- agendamento (no fim da view, como a lista e o detalhe da tela mostram). Agendado para:
-- no interno, o início do agendamento no fim da cadeia; no externo, a marcação fora (external_scheduled_at). Realizado
-- em: a realização registrada (performed_at: o externo e o importado) ou, no interno que a tela mostra realizado, o
-- realized_at do atendimento do agendamento. Sem os textos (reason, criteria, protocol_issues, counter_referral,
-- cancel_reason, legacy_data): das pendências do protocolo, só se houve.
CREATE VIEW bi.rel_referencias AS
SELECT
  rf.id,
  rf.code AS codigo_numero,
  rf.protocol AS protocolo,
  rf.created_at AS encaminhado_em,
  rf.destination_id AS destino_id,
  rf.destination_name AS destino,
  omni_chave_nome(rf.destination_name) AS destino_chave,
  d.code AS destino_codigo,
  d.kind AS tipo_destino,
  rf.route AS via,
  rf.cbo::text AS cbo,
  ad.unit_id AS unidade_destino_id,
  ud.name AS unidade_destino_nome,
  ud.cnes::text AS unidade_destino_cnes,
  coalesce(ud.legacy_code, ud.cnes::text) AS unidade_destino_codigo,
  rf.priority AS prioridade,
  CASE
    WHEN rf.route = 'INTERNO' AND rf.status = 'AGENDADO' AND af.id IS NOT NULL THEN
      CASE af.status::text
        WHEN 'ATENDIDO' THEN CASE WHEN ef.realized_at IS NOT NULL THEN 'REALIZADO' ELSE 'AGENDADO' END
        WHEN 'FALTOU' THEN 'NAO_COMPARECEU'
        WHEN 'CANCELADO' THEN 'AGENDAMENTO_CANCELADO'
        ELSE 'AGENDADO'
      END
    ELSE rf.status
  END AS situacao,
  rf.unit_id AS unidade_solicitante_id,
  us.name AS unidade_solicitante_nome,
  us.cnes::text AS unidade_solicitante_cnes,
  coalesce(us.legacy_code, us.cnes::text) AS unidade_solicitante_codigo,
  rf.requester_id AS profissional_solicitante_id,
  coalesce(rq.social_name, rq.name) AS profissional_solicitante_nome,
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = rf.requester_id ORDER BY l.created_at, l.legacy_code LIMIT 1) AS profissional_solicitante_codigo,
  rf.requester_cbo::text AS cbo_solicitante,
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
  rf.cid,
  CASE WHEN rf.route = 'INTERNO' THEN af.starts_at ELSE rf.external_scheduled_at END AS agendado_para,
  rf.external_place AS local_externo,
  omni_chave_nome(rf.external_place) AS local_externo_chave,
  rf.external_code AS codigo_externo,
  af.id AS agendamento_id,
  af.code AS agendamento_numero,
  af.code::text AS agendamento_codigo,
  rf.encounter_id AS atendimento_origem_id,
  eo.code AS atendimento_origem_numero,
  eo.code::text AS atendimento_origem_codigo,
  coalesce(rf.performed_at, CASE WHEN rf.route = 'INTERNO' AND rf.status = 'AGENDADO' AND af.status = 'ATENDIDO' THEN ef.realized_at END) AS realizado_em,
  rf.counter_referral_at AS contrarreferencia_em,
  rf.cancelled_at AS cancelado_em,
  rf.cancelled_by AS cancelado_por_id,
  coalesce(cb.social_name, cb.name) AS cancelado_por_nome,
  (cardinality(rf.protocol_issues) > 0) AS pendencia_protocolo,
  (rf.legacy_source IS NOT NULL) AS importado,
  rf.created_by AS registrado_por_id,
  coalesce(rb.social_name, rb.name) AS registrado_por_nome,
  af.schedule_id AS agenda_id,
  sf.name AS agenda_nome,
  sf.code AS agenda_numero,
  sf.code::text AS agenda_codigo,
  af.professional_id AS profissional_agendamento_id,
  coalesce(pa.social_name, pa.name) AS profissional_agendamento_nome,
  (SELECT l.legacy_code FROM legacy_links l WHERE l.entity = 'PROFISSIONAL' AND l.target_id = af.professional_id ORDER BY l.created_at, l.legacy_code LIMIT 1) AS profissional_agendamento_codigo
FROM referrals rf
JOIN patients p ON p.id = rf.patient_id
JOIN units us ON us.id = rf.unit_id
JOIN referral_destinations d ON d.id = rf.destination_id
LEFT JOIN users rq ON rq.id = rf.requester_id
LEFT JOIN users rb ON rb.id = rf.created_by
LEFT JOIN users cb ON cb.id = rf.cancelled_by
LEFT JOIN encounters eo ON eo.id = rf.encounter_id
LEFT JOIN appointments ad ON ad.id = rf.appointment_id
LEFT JOIN units ud ON ud.id = ad.unit_id
LEFT JOIN LATERAL (
  WITH RECURSIVE cadeia (id, passo) AS (
    SELECT rf.appointment_id, 0
    UNION ALL
    SELECT x.id, c.passo + 1
    FROM cadeia c
    CROSS JOIN LATERAL (SELECT y.id FROM appointments y WHERE y.rescheduled_from_id = c.id ORDER BY y.created_at DESC, y.id DESC LIMIT 1) x
    WHERE c.passo < 50
  )
  SELECT cadeia.id FROM cadeia ORDER BY cadeia.passo DESC LIMIT 1
) fim ON rf.route = 'INTERNO' AND rf.appointment_id IS NOT NULL
LEFT JOIN appointments af ON af.id = fim.id
LEFT JOIN encounters ef ON ef.appointment_id = af.id
LEFT JOIN schedules sf ON sf.id = af.schedule_id
LEFT JOIN users pa ON pa.id = af.professional_id;

COMMENT ON VIEW bi.rel_referencias IS 'Relatórios, fonte referencias (Encaminhamentos da entrega 3): a situação da tela, o destino, o agendamento (com a agenda e o profissional) e o acompanhamento, sem o motivo, os critérios e os textos (o CID é clínico). Dado pessoal.';

-- ─── Solicitações à regulação ─────────────────────────────────────────────────
COMMENT ON VIEW bi.rel_encaminhamentos IS 'Relatórios, fonte encaminhamentos (no catálogo, "Solicitações à regulação": a regulação própria, que sai do catálogo com a regulação desligada), sem os textos clínicos da solicitação; o CID é clínico. Dado pessoal.';

-- A view nova recebe o seu GRANT (o da 0002 só valeu para as que existiam); CREATE OR REPLACE mantém os privilégios, e o
-- GRANT de novo deixa explícito quem lê as refeitas.
GRANT SELECT ON bi.rel_pessoas, bi.rel_atendimentos, bi.rel_referencias TO omni_bi;
