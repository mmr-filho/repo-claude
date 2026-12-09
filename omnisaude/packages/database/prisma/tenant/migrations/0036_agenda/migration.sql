-- Fase 1, entrega 2 (Agenda): Gerar Agenda, Manutenção da Agenda e Agendamentos no lugar das telas do Assessor Público.
--
-- O que muda (o desenho completo, com as rotas e as telas, está em docs/AGENDA.md):
-- * A agenda ganha código de exibição, situação (ativa ou encerrada, com quem e por quê), horizonte de marcação,
--   limite de encaixes por dia, orientações do comprovante e o código no sistema anterior.
-- * A grade passa a ter versões com vigência (schedule_versions): editar cria uma versão a partir de uma data, sem mudar
--   o passado. Os turnos (schedule_rules) são da versão e têm duração e vagas por horário (hora marcada) ou fichas
--   (ordem de chegada); as cotas de primeira consulta e retorno viram cotas por tipo de vaga (schedule_rule_quotas,
--   com o catálogo slot_types) e o turno pode reservar vagas para unidades solicitantes (schedule_rule_requesters).
-- * As vagas de cada dia ficam gravadas (schedule_days): a linha do dia é a trava das marcações daquele dia e guarda as
--   cotas oferecidas, que não mudam depois que o dia passa (relatório AG04).
-- * Feriados cadastrados (holidays; os nacionais são calculados em @omnisaude/shared) e bloqueios por agenda, por
--   profissional (ausência: férias, licença, folga) ou por unidade, editáveis e desfazíveis, com histórico.
-- * O agendamento ganha código de exibição, data local, posição na vaga (e o número da ficha), encaixe com quem
--   autorizou, unidade solicitante, canal, quem confirmou, cancelou, lançou falta e registrou a chegada, e o histórico
--   de eventos (appointment_events). Um índice único parcial impede dois agendamentos na mesma vaga.
-- * Um atendimento por agendamento (encounters.appointment_id único) e o número do prontuário por unidade
--   (patient_records), que o legado mostra no AG02.
--
-- Os dados que existem (agendas, turnos, bloqueios e agendamentos, inclusive remarcados, de regulação e do WhatsApp) são
-- convertidos aqui, sem perda. A data local dos agendamentos usa o fuso da instituição: o banco da instituição não o
-- guarda (fica no banco mestre), e o executor das migrações o passa em omni.fuso, só na transação de cada migração
-- (applyMigrations com { fuso }, no provisionamento e em migrateAllTenants); sem ele, America/Sao_Paulo. As restrições
-- novas sobre colunas antigas cujo conteúdo não foi validado pela API entram NOT VALID: valem para o que for gravado
-- daqui em diante.

-- O fuso da conversão (um nome IANA que não existe para a migração: "time zone not recognized").
CREATE TEMP TABLE _fuso_0036 ON COMMIT DROP AS SELECT COALESCE(NULLIF(current_setting('omni.fuso', true), ''), 'America/Sao_Paulo') AS nome;
SELECT now() AT TIME ZONE (SELECT nome FROM _fuso_0036);

-- ─── Unidades: a solicitante que não usa o sistema e o código no sistema anterior ───────────────────────────────────

ALTER TABLE units
  -- Unidade externa: só manda pacientes (unidade solicitante dos agendamentos), sem lotação, agenda nem produção. Tem o
  -- CNES de verdade (units.cnes continua obrigatório e único; a sentinela 0000000 é só da unidade própria sem CNES).
  -- Sem o CNES conhecido, recebe um provisório "X" + 6 dígitos (units_provisional_cnes_seq), que só a externa pode ter
  -- e que se troca pelo de verdade quando ele aparecer.
  ADD COLUMN external boolean NOT NULL DEFAULT false,
  -- Código da unidade no sistema anterior (SISTEMA_LEGADO): o de-para da importação das agendas e dos agendamentos.
  ADD COLUMN legacy_source varchar(20),
  ADD COLUMN legacy_code varchar(40),
  ADD CONSTRAINT units_legado_com_origem CHECK ((legacy_code IS NULL) = (legacy_source IS NULL)),
  ADD CONSTRAINT units_cnes_provisorio CHECK (cnes !~ '^X' OR (external AND cnes ~ '^X[0-9]{6}$'));
CREATE UNIQUE INDEX units_legacy_source_legacy_code_key ON units (legacy_source, legacy_code);
CREATE SEQUENCE units_provisional_cnes_seq MAXVALUE 999999;

-- ─── Tipos de vaga ───────────────────────────────────────────────────────────────────────────────────────────────

-- Catálogo da instituição. PRIMEIRA_CONSULTA e RETORNO são do sistema (não saem nem se desativam); a instituição
-- cadastra outros (o código em maiúsculas, gerado do rótulo). O tipo entra na cota pelo turno (schedule_rule_quotas).
CREATE TABLE slot_types (
  code varchar(30) PRIMARY KEY,
  label varchar(60) NOT NULL,
  active boolean NOT NULL DEFAULT true,
  system boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  created_by uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT slot_types_codigo CHECK (code ~ '^[A-Z][A-Z0-9_]{1,29}$'),
  CONSTRAINT slot_types_rotulo CHECK (btrim(label) <> ''),
  CONSTRAINT slot_types_sistema_ativo CHECK (NOT system OR active)
);
INSERT INTO slot_types (code, label, system, sort_order) VALUES ('PRIMEIRA_CONSULTA', 'Primeira consulta', true, 1), ('RETORNO', 'Retorno', true, 2);

-- ─── Agenda ──────────────────────────────────────────────────────────────────────────────────────────────────────

CREATE SEQUENCE schedules_code_seq;
ALTER TABLE schedules
  -- Código de exibição, sequencial na instituição (a agenda importada guarda o código do legado quando ele está livre).
  ADD COLUMN code integer,
  -- Até quantos dias à frente a agenda aceita marcação (todos os canais).
  ADD COLUMN booking_horizon_days integer NOT NULL DEFAULT 90,
  -- Encaixes por dia (vaga extra fora da cota); nulo = sem limite.
  ADD COLUMN extras_per_day integer,
  -- Orientações ao paciente, impressas no comprovante ("chegue 15 minutos antes", "traga os exames").
  ADD COLUMN instructions text,
  -- Encerrada: active = false, com quando, quem e por quê (schedules_encerrada).
  ADD COLUMN closed_at timestamp(3),
  ADD COLUMN closed_by uuid,
  ADD COLUMN close_reason text,
  ADD COLUMN created_by uuid,
  ADD COLUMN updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN legacy_source varchar(20),
  ADD COLUMN legacy_code varchar(40);
UPDATE schedules s SET code = n.code FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS code FROM schedules) n WHERE n.id = s.id;
SELECT setval('schedules_code_seq', COALESCE((SELECT max(code) FROM schedules), 0) + 1, false);
ALTER SEQUENCE schedules_code_seq OWNED BY schedules.code;
UPDATE schedules SET closed_at = CURRENT_TIMESTAMP, close_reason = 'Desativada antes da agenda com vigência (migração 0036)' WHERE NOT active;
ALTER TABLE schedules
  ALTER COLUMN code SET DEFAULT nextval('schedules_code_seq'),
  ALTER COLUMN code SET NOT NULL,
  ADD CONSTRAINT schedules_encerrada CHECK (active = (closed_at IS NULL)),
  ADD CONSTRAINT schedules_horizonte CHECK (booking_horizon_days BETWEEN 1 AND 366),
  ADD CONSTRAINT schedules_encaixes CHECK (extras_per_day IS NULL OR extras_per_day >= 0),
  ADD CONSTRAINT schedules_legado_com_origem CHECK ((legacy_code IS NULL) = (legacy_source IS NULL));
CREATE UNIQUE INDEX schedules_code_key ON schedules (code);
CREATE UNIQUE INDEX schedules_legacy_source_legacy_code_key ON schedules (legacy_source, legacy_code);
CREATE INDEX schedules_professional_id_idx ON schedules (professional_id);

-- ─── Versões da grade ────────────────────────────────────────────────────────────────────────────────────────────

-- Vigência de..até (até nulo = sem fim) e o motivo; o modo (hora marcada ou ordem de chegada) é de cada turno, e a
-- agenda pode misturar os dois. A nova versão começa numa data de hoje em diante: a anterior termina na véspera e as que
-- começariam depois são descartadas (ficam para o histórico). As versões em vigor de uma agenda não se sobrepõem
-- (gatilho abaixo, que trava a agenda antes de conferir: duas gravações simultâneas esperam uma pela outra).
CREATE TABLE schedule_versions (
  id uuid PRIMARY KEY,
  schedule_id uuid NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  number integer NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  reason text,
  created_by uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  discarded_at timestamp(3),
  discarded_by uuid,
  CONSTRAINT schedule_versions_vigencia CHECK (valid_to IS NULL OR valid_to >= valid_from),
  CONSTRAINT schedule_versions_numero CHECK (number >= 1)
);
CREATE UNIQUE INDEX schedule_versions_schedule_id_number_key ON schedule_versions (schedule_id, number);
-- Alvo da chave estrangeira composta dos turnos: o turno é da versão e da mesma agenda.
CREATE UNIQUE INDEX schedule_versions_id_schedule_id_key ON schedule_versions (id, schedule_id);
CREATE INDEX schedule_versions_schedule_id_valid_from_idx ON schedule_versions (schedule_id, valid_from);

CREATE OR REPLACE FUNCTION omni_schedule_versions_sem_sobreposicao() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- A trava da agenda (a mesma que a API pega antes de planejar a versão): sem ela, duas transações simultâneas não se
  -- veem e gravam versões sobrepostas. Cada comando da função tem a sua leitura: a conferência abaixo, feita depois da
  -- trava, vê a versão que a outra transação acabou de gravar. FOR NO KEY UPDATE, e não FOR UPDATE: não segura as
  -- marcações da agenda (a chave estrangeira delas só pede FOR KEY SHARE), que travam a linha do dia antes; com FOR
  -- UPDATE, a versão nova e uma marcação podiam esperar uma pela outra (impasse).
  PERFORM 1 FROM schedules WHERE id = NEW.schedule_id FOR NO KEY UPDATE;
  IF NEW.discarded_at IS NULL AND EXISTS (
    SELECT 1 FROM schedule_versions v
    WHERE v.schedule_id = NEW.schedule_id AND v.id <> NEW.id AND v.discarded_at IS NULL
      AND v.valid_from <= COALESCE(NEW.valid_to, 'infinity'::date)
      AND NEW.valid_from <= COALESCE(v.valid_to, 'infinity'::date)
  ) THEN
    RAISE EXCEPTION 'A vigência da versão % da grade se sobrepõe à de outra versão da mesma agenda', NEW.number
      USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'schedule_versions_sem_sobreposicao';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER schedule_versions_sem_sobreposicao BEFORE INSERT OR UPDATE OF schedule_id, valid_from, valid_to, discarded_at ON schedule_versions
  FOR EACH ROW EXECUTE FUNCTION omni_schedule_versions_sem_sobreposicao();

-- A grade de cada agenda que existe vira a versão 1, sem fim (os turnos, de hora marcada), desde o primeiro dia em que
-- foi usada (o dia da criação ou o do agendamento mais antigo, o que vier antes), no fuso da instituição.
INSERT INTO schedule_versions (id, schedule_id, number, valid_from, valid_to, reason, created_at)
SELECT gen_random_uuid(), s.id, 1,
       LEAST(((s.created_at AT TIME ZONE 'UTC') AT TIME ZONE f.nome)::date,
             COALESCE((SELECT min(((a.starts_at AT TIME ZONE 'UTC') AT TIME ZONE f.nome)::date) FROM appointments a WHERE a.schedule_id = s.id), 'infinity'::date)),
       NULL, 'Grade anterior à agenda com vigência (migração 0036)', s.created_at
FROM schedules s CROSS JOIN _fuso_0036 f;

-- ─── Turnos da versão ────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE schedule_rules
  ADD COLUMN version_id uuid,
  -- Hora marcada: duração do horário (minutos) e vagas por horário (pacientes no mesmo horário).
  ADD COLUMN slot_minutes integer,
  ADD COLUMN capacity integer NOT NULL DEFAULT 1,
  -- Ordem de chegada: número de fichas do turno (cada ficha é uma posição de 1 minuto a partir do início, como no
  -- legado: 07:00, 07:01, ...). Um turno tem duração ou fichas, nunca os dois.
  ADD COLUMN tickets integer;
UPDATE schedule_rules r SET version_id = v.id, slot_minutes = s.slot_minutes FROM schedules s JOIN schedule_versions v ON v.schedule_id = s.id WHERE r.schedule_id = s.id;
ALTER TABLE schedule_rules
  ALTER COLUMN version_id SET NOT NULL,
  ADD CONSTRAINT schedule_rules_version_id_schedule_id_fkey FOREIGN KEY (version_id, schedule_id) REFERENCES schedule_versions (id, schedule_id) ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT schedule_rules_modo CHECK ((slot_minutes IS NULL) <> (tickets IS NULL)),
  ADD CONSTRAINT schedule_rules_vagas CHECK (capacity BETWEEN 1 AND 50 AND (tickets IS NULL OR (tickets >= 1 AND capacity = 1))),
  ADD CONSTRAINT schedule_rules_duracao CHECK (slot_minutes IS NULL OR slot_minutes BETWEEN 1 AND 240) NOT VALID,
  ADD CONSTRAINT schedule_rules_dia CHECK (weekday BETWEEN 0 AND 6) NOT VALID,
  ADD CONSTRAINT schedule_rules_horario CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND end_time ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' AND end_time > start_time) NOT VALID;
CREATE INDEX schedule_rules_version_id_idx ON schedule_rules (version_id);

-- Tipos de vaga aceitos no turno e a cota de cada um (nulo = sem teto, até as vagas do turno). Só os tipos listados
-- podem ser marcados no turno; a soma das cotas pode passar das vagas (os tipos disputam) ou ficar abaixo (sobra vaga).
CREATE TABLE schedule_rule_quotas (
  rule_id uuid NOT NULL REFERENCES schedule_rules(id) ON DELETE CASCADE,
  slot_type varchar(30) NOT NULL REFERENCES slot_types(code) ON UPDATE CASCADE,
  quota integer,
  PRIMARY KEY (rule_id, slot_type),
  CONSTRAINT schedule_rule_quotas_cota CHECK (quota IS NULL OR quota >= 0)
);
INSERT INTO schedule_rule_quotas (rule_id, slot_type, quota)
SELECT id, 'PRIMEIRA_CONSULTA', GREATEST(first_visit_quota, 0) FROM schedule_rules
UNION ALL
SELECT id, 'RETORNO', GREATEST(return_quota, 0) FROM schedule_rules;
ALTER TABLE schedule_rules DROP COLUMN first_visit_quota, DROP COLUMN return_quota;
-- A duração passou para o turno.
ALTER TABLE schedules DROP COLUMN slot_minutes;

-- Vagas do turno reservadas para unidades solicitantes. O que não está reservado é aberto a qualquer solicitante; a
-- unidade com reserva usa a dela primeiro e depois disputa as abertas (a mesma regra das cotas da regulação).
CREATE TABLE schedule_rule_requesters (
  rule_id uuid NOT NULL REFERENCES schedule_rules(id) ON DELETE CASCADE,
  requesting_unit_id uuid NOT NULL REFERENCES units(id),
  quota integer NOT NULL,
  PRIMARY KEY (rule_id, requesting_unit_id),
  CONSTRAINT schedule_rule_requesters_cota CHECK (quota >= 1)
);
CREATE INDEX schedule_rule_requesters_requesting_unit_id_idx ON schedule_rule_requesters (requesting_unit_id);

-- ─── Vagas do dia ────────────────────────────────────────────────────────────────────────────────────────────────

-- Uma linha por agenda e dia com grade: a versão que gerou o dia, as vagas da grade (capacity), as fechadas por
-- feriado, ausência ou bloqueio (blocked) e as oferecidas (offered = capacity - blocked: as "Cotas" do AG04), com o
-- motivo do dia inteiro fechado. A API recalcula só os dias de hoje em diante; o dia que passou fica como estava.
-- A linha é a trava das marcações: toda gravação de agendamento do dia faz SELECT ... FOR UPDATE nela antes.
-- source: GRADE (gerada pela versão), LEGADO (cotas importadas do sistema anterior) ou MIGRACAO (criada por esta
-- migração para os agendamentos que já existiam).
CREATE TABLE schedule_days (
  id uuid PRIMARY KEY,
  schedule_id uuid NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  date date NOT NULL,
  version_id uuid REFERENCES schedule_versions(id),
  capacity integer NOT NULL,
  blocked integer NOT NULL DEFAULT 0,
  offered integer NOT NULL,
  closed_reason text,
  source varchar(10) NOT NULL DEFAULT 'GRADE',
  computed_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT schedule_days_vagas CHECK (capacity >= 0 AND blocked >= 0 AND offered = capacity - blocked),
  CONSTRAINT schedule_days_origem CHECK (source IN ('GRADE', 'LEGADO', 'MIGRACAO'))
);
CREATE UNIQUE INDEX schedule_days_schedule_id_date_key ON schedule_days (schedule_id, date);
CREATE INDEX schedule_days_date_idx ON schedule_days (date);

-- As unidades solicitantes das cotas do dia (a coluna "Unidades Solicitantes" do AG04) e quantas vagas cada uma tem
-- reservadas: a soma das reservas dos turnos abertos (GRADE) ou o que veio do sistema anterior (LEGADO). Retrato do
-- dia, como schedule_days: não muda depois que o dia passa. Sem linha, o dia é aberto a qualquer solicitante.
CREATE TABLE schedule_day_requesters (
  day_id uuid NOT NULL REFERENCES schedule_days(id) ON DELETE CASCADE,
  requesting_unit_id uuid NOT NULL REFERENCES units(id),
  quota integer NOT NULL,
  PRIMARY KEY (day_id, requesting_unit_id),
  CONSTRAINT schedule_day_requesters_cota CHECK (quota >= 0)
);
CREATE INDEX schedule_day_requesters_requesting_unit_id_idx ON schedule_day_requesters (requesting_unit_id);

-- ─── Feriados cadastrados ────────────────────────────────────────────────────────────────────────────────────────

-- Estaduais, municipais e da instituição (os nacionais, fixos e móveis, são calculados em @omnisaude/shared). O
-- feriado sempre fecha a agenda; o ponto facultativo fecha se a instituição decidir (closes). Sem unidade, vale para
-- todas. O recorrente vale todo ano no mesmo dia e mês. Excluir é marcar removed_at (fica o histórico).
CREATE TABLE holidays (
  id uuid PRIMARY KEY,
  date date NOT NULL,
  name varchar(100) NOT NULL,
  scope varchar(15) NOT NULL,
  kind varchar(20) NOT NULL,
  closes boolean NOT NULL DEFAULT true,
  unit_id uuid REFERENCES units(id),
  recurring boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by uuid,
  updated_at timestamp(3),
  removed_by uuid,
  removed_at timestamp(3),
  CONSTRAINT holidays_abrangencia CHECK (scope IN ('ESTADUAL', 'MUNICIPAL', 'INSTITUCIONAL')),
  CONSTRAINT holidays_tipo CHECK (kind IN ('FERIADO', 'PONTO_FACULTATIVO')),
  CONSTRAINT holidays_feriado_fecha CHECK (kind <> 'FERIADO' OR closes),
  CONSTRAINT holidays_nome CHECK (btrim(name) <> ''),
  CONSTRAINT holidays_removido CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
-- Um feriado por dia e unidade (ou para todas) entre os que valem.
CREATE UNIQUE INDEX holidays_dia ON holidays (date, COALESCE(unit_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE removed_at IS NULL;
CREATE INDEX holidays_date_idx ON holidays (date);

-- ─── Bloqueios e ausências ───────────────────────────────────────────────────────────────────────────────────────

-- O bloqueio passa a ter escopo: AGENDA (uma agenda), PROFISSIONAL (ausência: todas as agendas do profissional na
-- unidade; férias, licença, folga, capacitação ou outra) ou UNIDADE (todas as agendas da unidade). Edita-se e
-- desfaz-se (undone_*), com o histórico em schedule_block_events. O que já existe vira bloqueio de agenda.
ALTER TABLE schedule_blocks
  ALTER COLUMN schedule_id DROP NOT NULL,
  ADD COLUMN unit_id uuid,
  ADD COLUMN professional_id uuid,
  ADD COLUMN scope varchar(12) NOT NULL DEFAULT 'AGENDA',
  ADD COLUMN kind varchar(12) NOT NULL DEFAULT 'BLOQUEIO',
  -- Dia inteiro: o período vai da meia-noite do primeiro dia à do dia seguinte ao último, no fuso da instituição.
  ADD COLUMN all_day boolean NOT NULL DEFAULT false,
  ADD COLUMN created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN updated_at timestamp(3),
  ADD COLUMN updated_by uuid,
  ADD COLUMN undone_at timestamp(3),
  ADD COLUMN undone_by uuid,
  ADD COLUMN undo_reason text;
UPDATE schedule_blocks b SET unit_id = s.unit_id FROM schedules s WHERE s.id = b.schedule_id;
ALTER TABLE schedule_blocks
  ALTER COLUMN unit_id SET NOT NULL,
  ALTER COLUMN scope DROP DEFAULT,
  ALTER COLUMN kind DROP DEFAULT,
  ADD CONSTRAINT schedule_blocks_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT schedule_blocks_escopo CHECK (
    CASE scope
      WHEN 'AGENDA' THEN schedule_id IS NOT NULL AND professional_id IS NULL
      WHEN 'PROFISSIONAL' THEN professional_id IS NOT NULL AND schedule_id IS NULL
      WHEN 'UNIDADE' THEN schedule_id IS NULL AND professional_id IS NULL
      ELSE false
    END
  ),
  ADD CONSTRAINT schedule_blocks_tipo CHECK (kind IN ('BLOQUEIO', 'FERIAS', 'LICENCA', 'FOLGA', 'CAPACITACAO', 'OUTRO') AND (scope = 'PROFISSIONAL') = (kind <> 'BLOQUEIO')),
  ADD CONSTRAINT schedule_blocks_desfeito CHECK ((undone_at IS NULL) = (undone_by IS NULL) AND (undone_at IS NULL OR undo_reason IS NOT NULL)),
  ADD CONSTRAINT schedule_blocks_periodo CHECK (ends_at > starts_at) NOT VALID;
CREATE INDEX schedule_blocks_unit_id_starts_at_idx ON schedule_blocks (unit_id, starts_at);
CREATE INDEX schedule_blocks_professional_id_starts_at_idx ON schedule_blocks (professional_id, starts_at);

-- Histórico do bloqueio: criado, alterado (antes e depois em data) e desfeito, com quem e quando.
CREATE TABLE schedule_block_events (
  id uuid PRIMARY KEY,
  block_id uuid NOT NULL REFERENCES schedule_blocks(id) ON DELETE CASCADE,
  kind varchar(10) NOT NULL,
  at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id uuid,
  data jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT schedule_block_events_tipo CHECK (kind IN ('CRIADO', 'ALTERADO', 'DESFEITO'))
);
CREATE INDEX schedule_block_events_block_id_at_idx ON schedule_block_events (block_id, at);
INSERT INTO schedule_block_events (id, block_id, kind, at, user_id, data)
SELECT gen_random_uuid(), id, 'CRIADO', created_at, created_by, jsonb_build_object('inicio', starts_at, 'fim', ends_at, 'motivo', reason, 'migrado', true) FROM schedule_blocks;

-- ─── Agendamentos ────────────────────────────────────────────────────────────────────────────────────────────────

-- O tipo do agendamento passa do enum para o catálogo (a visão do BI depende da coluna: sai e volta igual).
DROP VIEW bi.agendamentos;
ALTER TABLE appointments ALTER COLUMN kind TYPE varchar(30) USING kind::text;
DROP TYPE "AppointmentKind";

CREATE SEQUENCE appointments_code_seq;
ALTER TABLE appointments
  -- Código de exibição, sequencial na instituição (o importado guarda o código do legado quando ele está livre).
  ADD COLUMN code integer,
  -- Data do agendamento no fuso da instituição (agrupa os relatórios e liga à linha do dia).
  ADD COLUMN date date,
  -- Posição na vaga (1 até as vagas por horário; na ordem de chegada, sempre 1) e o número da ficha. Nulos no encaixe.
  ADD COLUMN seat integer,
  ADD COLUMN ticket integer,
  -- Encaixe: vaga extra fora da cota, com quem autorizou (usuário) e o motivo.
  ADD COLUMN extra boolean NOT NULL DEFAULT false,
  ADD COLUMN extra_authorized_by uuid,
  ADD COLUMN extra_reason text,
  -- Unidade que pediu ou marcou (a realizadora é unit_id, a da agenda) e o canal da marcação (CANAIS_AGENDAMENTO).
  ADD COLUMN requesting_unit_id uuid,
  ADD COLUMN channel varchar(12),
  -- Quem confirmou, cancelou (e por qual canal), lançou a falta e registrou a chegada.
  ADD COLUMN confirmed_by uuid,
  ADD COLUMN cancelled_by uuid,
  ADD COLUMN cancel_channel varchar(12),
  ADD COLUMN no_show_at timestamp(3),
  ADD COLUMN no_show_by uuid,
  ADD COLUMN arrived_at timestamp(3),
  ADD COLUMN arrived_by uuid,
  ADD COLUMN updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Código no sistema anterior e os campos de lá sem lugar no modelo (o usuário que marcou, a situação original).
  ADD COLUMN legacy_source varchar(20),
  ADD COLUMN legacy_code varchar(40),
  ADD COLUMN legacy_data jsonb;
-- Quem marcou pode não ser um usuário: o próprio cidadão (WhatsApp, aplicativo) ou o usuário do legado (importação).
ALTER TABLE appointments ALTER COLUMN created_by DROP NOT NULL;

UPDATE appointments a SET code = n.code FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS code FROM appointments) n WHERE n.id = a.id;
SELECT setval('appointments_code_seq', COALESCE((SELECT max(code) FROM appointments), 0) + 1, false);
ALTER SEQUENCE appointments_code_seq OWNED BY appointments.code;
UPDATE appointments SET date = ((starts_at AT TIME ZONE 'UTC') AT TIME ZONE (SELECT nome FROM _fuso_0036))::date;

-- A posição na vaga: os que ocupam o mesmo horário da mesma agenda (a marcação dupla que a trava nova impede) ficam em
-- posições seguidas, pela ordem de criação; os que não ocupam, na posição 1.
UPDATE appointments a SET seat = n.seat
FROM (SELECT id, row_number() OVER (PARTITION BY schedule_id, starts_at ORDER BY created_at, id) AS seat FROM appointments WHERE status IN ('AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU')) n
WHERE n.id = a.id;
UPDATE appointments SET seat = 1 WHERE seat IS NULL;

-- Unidade solicitante e canal. A remarcação cria outro agendamento apontando para o anterior: a cadeia herda o que o
-- primeiro (a raiz) tinha. Vem da regulação a cadeia ligada a uma solicitação (pelo agendamento ou pelo protocolo na
-- observação que a regulação grava): a solicitante é a unidade que pediu. Vem do assistente do WhatsApp a raiz com a
-- observação do assistente; a remarcação pelos botões do WhatsApp gravava como autor o da raiz (o profissional da
-- agenda), e quem marcou de verdade foi o cidadão: fica sem usuário. O resto é a recepção da própria unidade.
UPDATE appointments a SET rescheduled_from_id = NULL WHERE rescheduled_from_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM appointments o WHERE o.id = a.rescheduled_from_id);
CREATE TEMP TABLE _agendamento_raiz ON COMMIT DROP AS
WITH RECURSIVE cadeia AS (
  SELECT id, id AS raiz FROM appointments WHERE rescheduled_from_id IS NULL
  UNION ALL
  SELECT a.id, c.raiz FROM appointments a JOIN cadeia c ON a.rescheduled_from_id = c.id
)
SELECT id, raiz FROM cadeia;

CREATE TEMP TABLE _cadeia_regulada ON COMMIT DROP AS
SELECT DISTINCT ON (x.raiz) x.raiz, x.unit_id
FROM (
  SELECT r.raiz, rr.unit_id, rr.created_at FROM regulation_requests rr JOIN _agendamento_raiz r ON r.id = rr.appointment_id
  UNION ALL
  SELECT r.raiz, rr.unit_id, rr.created_at FROM appointments a JOIN _agendamento_raiz r ON r.raiz = a.id
  JOIN regulation_requests rr ON a.notes LIKE 'Regulação ' || rr.protocol || ' %'
) x
ORDER BY x.raiz, x.created_at;

UPDATE appointments a SET
  requesting_unit_id = COALESCE(cr.unit_id, a.unit_id),
  channel = CASE
    WHEN cr.raiz IS NOT NULL THEN 'REGULACAO'
    WHEN raiz.notes = 'Agendado pelo cidadão pelo assistente do WhatsApp' AND (a.id = raiz.id OR a.created_by = a.professional_id) THEN 'WHATSAPP'
    ELSE 'RECEPCAO'
  END
FROM _agendamento_raiz r
JOIN appointments raiz ON raiz.id = r.raiz
LEFT JOIN _cadeia_regulada cr ON cr.raiz = r.raiz
WHERE r.id = a.id;
UPDATE appointments SET requesting_unit_id = unit_id, channel = 'RECEPCAO' WHERE channel IS NULL;
UPDATE appointments SET created_by = NULL WHERE channel = 'WHATSAPP';

-- Confirmação ('APP' passa a 'APLICATIVO', o nome do canal) e o canal do cancelamento pelo motivo que cada caminho gravava.
UPDATE appointments SET confirmation_channel = CASE
    WHEN confirmation_channel = 'APP' THEN 'APLICATIVO'
    WHEN confirmation_channel IN ('RECEPCAO', 'TELEFONE', 'WHATSAPP', 'APLICATIVO', 'REGULACAO') THEN confirmation_channel
    ELSE 'RECEPCAO'
  END
WHERE confirmation_channel IS NOT NULL;
UPDATE appointments SET cancel_channel = CASE
    WHEN cancel_reason LIKE 'Cancelado pelo cidadão no app%' THEN 'APLICATIVO'
    WHEN cancel_reason LIKE 'Cancelado pelo cidadão pelo assistente do WhatsApp%' OR cancel_reason LIKE 'Cancelado pelo paciente via WhatsApp%' THEN 'WHATSAPP'
    WHEN cancel_reason = 'Óbito registrado no cadastro' THEN 'SISTEMA'
    WHEN channel = 'REGULACAO' THEN 'REGULACAO'
    ELSE 'RECEPCAO'
  END
WHERE status = 'CANCELADO';
-- A chegada: o atendimento aberto por ela.
UPDATE appointments a SET arrived_at = e.started_at, arrived_by = e.created_by
FROM (SELECT DISTINCT ON (appointment_id) appointment_id, started_at, created_by FROM encounters WHERE appointment_id IS NOT NULL ORDER BY appointment_id, started_at, id) e
WHERE e.appointment_id = a.id AND a.status = 'ATENDIDO';

-- A linha do dia de cada agendamento que existe, com as vagas da grade convertida naquele dia da semana.
INSERT INTO schedule_days (id, schedule_id, date, version_id, capacity, blocked, offered, source)
SELECT gen_random_uuid(), d.schedule_id, d.date, v.id, COALESCE(c.vagas, 0), 0, COALESCE(c.vagas, 0), 'MIGRACAO'
FROM (SELECT DISTINCT schedule_id, date FROM appointments) d
JOIN schedule_versions v ON v.schedule_id = d.schedule_id
LEFT JOIN LATERAL (
  SELECT sum(GREATEST(0, ((split_part(r.end_time, ':', 1)::int * 60 + split_part(r.end_time, ':', 2)::int) - (split_part(r.start_time, ':', 1)::int * 60 + split_part(r.start_time, ':', 2)::int)) / GREATEST(r.slot_minutes, 1)) * r.capacity)::int AS vagas
  FROM schedule_rules r
  WHERE r.version_id = v.id AND r.weekday = extract(dow FROM d.date)::int
) c ON true;

ALTER TABLE appointments
  ALTER COLUMN code SET DEFAULT nextval('appointments_code_seq'),
  ALTER COLUMN code SET NOT NULL,
  ALTER COLUMN date SET NOT NULL,
  ALTER COLUMN requesting_unit_id SET NOT NULL,
  ALTER COLUMN channel SET NOT NULL,
  ADD CONSTRAINT appointments_kind_fkey FOREIGN KEY (kind) REFERENCES slot_types(code) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT appointments_requesting_unit_id_fkey FOREIGN KEY (requesting_unit_id) REFERENCES units(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT appointments_schedule_id_date_fkey FOREIGN KEY (schedule_id, date) REFERENCES schedule_days (schedule_id, date) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT appointments_rescheduled_from_id_fkey FOREIGN KEY (rescheduled_from_id) REFERENCES appointments(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT appointments_canal CHECK (channel IN ('RECEPCAO', 'TELEFONE', 'WHATSAPP', 'APLICATIVO', 'REGULACAO', 'IMPORTACAO', 'SISTEMA')),
  ADD CONSTRAINT appointments_canal_confirmacao CHECK (confirmation_channel IS NULL OR confirmation_channel IN ('RECEPCAO', 'TELEFONE', 'WHATSAPP', 'APLICATIVO', 'REGULACAO', 'IMPORTACAO', 'SISTEMA')),
  ADD CONSTRAINT appointments_canal_cancelamento CHECK (cancel_channel IS NULL OR cancel_channel IN ('RECEPCAO', 'TELEFONE', 'WHATSAPP', 'APLICATIVO', 'REGULACAO', 'IMPORTACAO', 'SISTEMA')),
  ADD CONSTRAINT appointments_encaixe CHECK (
    CASE WHEN extra THEN seat IS NULL AND ticket IS NULL AND extra_authorized_by IS NOT NULL AND nullif(btrim(extra_reason), '') IS NOT NULL
    ELSE seat >= 1 AND extra_authorized_by IS NULL AND extra_reason IS NULL END
  ),
  ADD CONSTRAINT appointments_ficha CHECK (ticket IS NULL OR ticket >= 1),
  ADD CONSTRAINT appointments_autor CHECK (created_by IS NOT NULL OR channel IN ('WHATSAPP', 'APLICATIVO', 'IMPORTACAO')),
  ADD CONSTRAINT appointments_legado_com_origem CHECK ((legacy_code IS NULL) = (legacy_source IS NULL)),
  ADD CONSTRAINT appointments_periodo CHECK (ends_at > starts_at) NOT VALID;
CREATE UNIQUE INDEX appointments_code_key ON appointments (code);
CREATE UNIQUE INDEX appointments_legacy_source_legacy_code_key ON appointments (legacy_source, legacy_code);
-- A trava do banco contra a marcação dupla: uma pessoa por posição de vaga (agenda, horário e posição) enquanto o
-- agendamento ocupa a vaga. A API também trava a linha do dia (schedule_days) antes de conferir e gravar; o índice
-- segura quem não passar por ela (o encaixe fica fora: não ocupa vaga).
CREATE UNIQUE INDEX appointments_vaga_ocupada ON appointments (schedule_id, starts_at, seat) WHERE status IN ('AGENDADO', 'CONFIRMADO', 'ATENDIDO', 'FALTOU') AND NOT extra;
-- Consultas dos relatórios e das telas: por unidade realizadora e data, por agenda e data, por solicitante e data, por
-- data de digitação e a cadeia de remarcação.
CREATE INDEX appointments_unit_id_date_idx ON appointments (unit_id, date);
CREATE INDEX appointments_schedule_id_date_idx ON appointments (schedule_id, date);
CREATE INDEX appointments_requesting_unit_id_date_idx ON appointments (requesting_unit_id, date);
CREATE INDEX appointments_created_at_idx ON appointments (created_at);
CREATE INDEX appointments_rescheduled_from_id_idx ON appointments (rescheduled_from_id);

-- Histórico do agendamento (base do AG08): quem fez (usuário, papel e unidade da sessão; nulo quando foi o cidadão ou o
-- sistema), por qual canal, com que motivo e o que mudou (data: de/para, a vaga, o lote do remanejamento, a fila de
-- espera). O motivo é obrigatório no cancelamento, na remarcação, no remanejamento, no encaixe e na falta desfeita
-- feitos por um usuário da equipe (user_id preenchido, qualquer que seja o canal); o cidadão e o sistema podem não ter.
CREATE TABLE appointment_events (
  id uuid PRIMARY KEY,
  appointment_id uuid NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  kind varchar(15) NOT NULL,
  at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id uuid,
  role varchar(30),
  unit_id uuid,
  channel varchar(12) NOT NULL,
  reason text,
  data jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT appointment_events_tipo CHECK (kind IN ('MARCADO', 'ENCAIXE', 'CONFIRMADO', 'CANCELADO', 'FALTA', 'FALTA_DESFEITA', 'CHEGADA', 'REMARCADO', 'REMANEJADO', 'IMPORTADO')),
  CONSTRAINT appointment_events_canal CHECK (channel IN ('RECEPCAO', 'TELEFONE', 'WHATSAPP', 'APLICATIVO', 'REGULACAO', 'IMPORTACAO', 'SISTEMA')),
  CONSTRAINT appointment_events_motivo CHECK (
    kind NOT IN ('CANCELADO', 'REMARCADO', 'REMANEJADO', 'ENCAIXE', 'FALTA_DESFEITA') OR user_id IS NULL OR nullif(btrim(reason), '') IS NOT NULL
  )
);
CREATE INDEX appointment_events_appointment_id_at_idx ON appointment_events (appointment_id, at);
CREATE INDEX appointment_events_kind_at_idx ON appointment_events (kind, at);

-- O histórico do que já existia, reconstruído do que estava gravado (data.migrado = true; sem o papel e a unidade).
-- Os instantes (inicio, de, novoInicio) em UTC no formato que a API grava (toISOString), para o AG08 ler um só.
INSERT INTO appointment_events (id, appointment_id, kind, at, user_id, channel, reason, data)
SELECT gen_random_uuid(), a.id, 'MARCADO', a.created_at, a.created_by, a.channel, NULL,
       jsonb_build_object('migrado', true, 'inicio', to_char(a.starts_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
         || CASE WHEN a.rescheduled_from_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('remarcacaoDe', a.rescheduled_from_id) END
FROM appointments a;
INSERT INTO appointment_events (id, appointment_id, kind, at, user_id, channel, reason, data)
SELECT gen_random_uuid(), a.id, 'CONFIRMADO', COALESCE(a.confirmed_at, a.created_at), NULL, COALESCE(a.confirmation_channel, 'RECEPCAO'), NULL,
       CASE WHEN a.confirmed_at IS NULL THEN '{"migrado": true, "horarioAproximado": true}'::jsonb ELSE '{"migrado": true}'::jsonb END
FROM appointments a WHERE a.confirmed_at IS NOT NULL OR a.status = 'CONFIRMADO';
INSERT INTO appointment_events (id, appointment_id, kind, at, user_id, channel, reason, data)
SELECT gen_random_uuid(), a.id, 'CANCELADO', COALESCE(a.cancelled_at, a.created_at), NULL, a.cancel_channel,
       COALESCE(nullif(btrim(a.cancel_reason), ''), 'Cancelado antes da migração 0036 (sem motivo registrado)'), '{"migrado": true}'::jsonb
FROM appointments a WHERE a.status = 'CANCELADO';
INSERT INTO appointment_events (id, appointment_id, kind, at, user_id, channel, reason, data)
SELECT gen_random_uuid(), a.id, 'FALTA', GREATEST(a.ends_at, a.created_at), NULL, 'RECEPCAO', NULL, '{"migrado": true, "horarioAproximado": true}'::jsonb
FROM appointments a WHERE a.status = 'FALTOU';
INSERT INTO appointment_events (id, appointment_id, kind, at, user_id, channel, reason, data)
SELECT gen_random_uuid(), a.id, 'CHEGADA', COALESCE(a.arrived_at, GREATEST(a.starts_at, a.created_at)), a.arrived_by, 'RECEPCAO', NULL,
       CASE WHEN a.arrived_at IS NULL THEN '{"migrado": true, "horarioAproximado": true}'::jsonb ELSE '{"migrado": true}'::jsonb END
FROM appointments a WHERE a.status = 'ATENDIDO';
INSERT INTO appointment_events (id, appointment_id, kind, at, user_id, channel, reason, data)
SELECT gen_random_uuid(), a.id, 'REMARCADO', COALESCE(n.created_at, a.created_at), n.created_by, COALESCE(n.channel, a.channel),
       'Remarcado antes da migração 0036 (sem motivo registrado)',
       jsonb_build_object('migrado', true, 'de', to_char(a.starts_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
         || CASE WHEN n.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('para', n.id, 'novoInicio', to_char(n.starts_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) END
FROM appointments a
LEFT JOIN LATERAL (SELECT x.id, x.created_at, x.created_by, x.channel, x.starts_at FROM appointments x WHERE x.rescheduled_from_id = a.id ORDER BY x.created_at, x.id LIMIT 1) n ON true
WHERE a.status = 'REMARCADO';

-- A visão do BI volta como era (as colunas novas entram no BI com o construtor de relatórios).
CREATE VIEW bi.agendamentos AS
SELECT a.id, a.patient_id AS paciente_id, a.unit_id AS unidade_id, u.name AS unidade, s.name AS agenda, s.cbo,
       us.name AS profissional, a.starts_at AS data_hora, a.kind::text AS tipo, a.status::text AS situacao,
       a.confirmation_channel AS canal_confirmacao
FROM appointments a
JOIN schedules s ON s.id = a.schedule_id
JOIN units u ON u.id = a.unit_id
JOIN users us ON us.id = a.professional_id;
GRANT SELECT ON bi.agendamentos TO omni_bi;

-- ─── Um atendimento por agendamento ──────────────────────────────────────────────────────────────────────────────

-- O vínculo que aponta para um agendamento que não existe sai; de duas chegadas simultâneas que abriram dois
-- atendimentos, o mais antigo fica com o vínculo (o outro passa a "sem agenda", como no AG09).
DO $$
DECLARE
  soltos integer;
  repetidos integer;
BEGIN
  UPDATE encounters e SET appointment_id = NULL WHERE appointment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.id = e.appointment_id);
  GET DIAGNOSTICS soltos = ROW_COUNT;
  UPDATE encounters e SET appointment_id = NULL
  FROM (SELECT id, row_number() OVER (PARTITION BY appointment_id ORDER BY started_at, id) AS n FROM encounters WHERE appointment_id IS NOT NULL) d
  WHERE d.id = e.id AND d.n > 1;
  GET DIAGNOSTICS repetidos = ROW_COUNT;
  IF soltos + repetidos > 0 THEN
    RAISE NOTICE 'Migração 0036: % atendimento(s) com agendamento inexistente e % com agendamento repetido ficaram sem o vínculo', soltos, repetidos;
  END IF;
END
$$;
CREATE UNIQUE INDEX encounters_appointment_id_key ON encounters (appointment_id);
ALTER TABLE encounters ADD CONSTRAINT encounters_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE SET NULL ON UPDATE CASCADE;

-- ─── Prontuário ──────────────────────────────────────────────────────────────────────────────────────────────────

-- Número do prontuário da pessoa na unidade (o AG02 do legado mostra o prontuário, diferente do código da pessoa). Vem
-- da importação (source = o sistema anterior) ou é dado pela unidade (OMNISAUDE). O número é único na unidade; a pessoa
-- pode ter mais de um na mesma unidade depois de uma unificação de cadastros (vale o mais antigo).
CREATE TABLE patient_records (
  id uuid PRIMARY KEY,
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  number varchar(30) NOT NULL,
  source varchar(20) NOT NULL,
  created_by uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT patient_records_numero CHECK (number = btrim(number) AND number <> '')
);
CREATE UNIQUE INDEX patient_records_unit_id_number_key ON patient_records (unit_id, number);
CREATE INDEX patient_records_patient_id_idx ON patient_records (patient_id);
