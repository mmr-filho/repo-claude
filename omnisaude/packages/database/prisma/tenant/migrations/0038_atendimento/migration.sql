-- Fase 1, entrega 3 (Atendimento e Encaminhamentos): Gerar Atendimentos, o atendimento e os encaminhamentos no lugar
-- das telas do Assessor Público.
--
-- O que muda (o desenho completo, com as rotas e as telas, está em docs/ATENDIMENTO.md):
-- * Papel novo ACADEMICO (estágio supervisionado). A lotação marca quem é preceptor habilitado na unidade
--   (user_assignments.preceptor) e, na do acadêmico, o preceptor sugerido (default_preceptor_id).
-- * O atendimento ganha código de exibição (o "Código do Atendimento" do AG09), quando foi registrado (created_at), o
--   "realizado" (realized_at: encerrado com registro assinado e nada com o preceptor, mantido pelo banco em todo
--   caminho), quem encerrou, o cancelamento (quando, quem e por quê), o agendamento da chegada desfeita, o acadêmico
--   que atendeu, o motivo do registro com data passada e o código no sistema anterior.
-- * O registro clínico do acadêmico (academic_id: quem escreveu) vai ao preceptor (submitted_at), pode voltar com
--   comentário (returned_*) e é validado e assinado pelo preceptor (validated_by), que passa a ser o autor (author_id,
--   role e cbo dele): é quem responde pelo ato e quem o e-SUS APS, a RNDS, a assinatura com certificado, a produção, os
--   indicadores e a pesquisa de satisfação já leem como o profissional do registro.
-- * A produção liga ao atendimento (chave estrangeira, que não existia) e ao registro clínico que a gerou (note_id),
--   com a origem do lançamento.
-- * Tabela CID-10 (cid10), vazia: entra pela carga do arquivo oficial do DATASUS. A busca sem acento usa a chave
--   omni_chave_busca (letras e números), também na SIGTAP (coluna gerada, sem mudar a carga da tabela).
-- * Histórico do agendamento: o evento CHEGADA_ANULADA (a chegada desfeita, com motivo) e o canal ENCAMINHADO (a
--   marcação feita pelo encaminhamento interno).
-- * Fechamento do dia de cada unidade (day_closings).
-- * Encaminhamentos: o catálogo de destinos (referral_destinations), já com as especialidades que têm protocolo de
--   encaminhamento hoje (como destinos externos), o encaminhamento (referrals, protocolo ENC-AAAA-NNNNNN) e o histórico
--   dele (referral_events). A regulação (regulation_requests) não muda.
--
-- Os dados que existem (atendimentos, registros clínicos, triagens, prescrições, exames, produção e as solicitações de
-- regulação) continuam como estão; os atendimentos ganham o código pela ordem de início, o encerrado com registro
-- assinado (fora o atestado sozinho) vira realizado e o cancelado ganha a data e o motivo genérico. Nenhum registro
-- clínico assinado é reescrito (o gatilho clinical_notes_signed_immutable continua valendo também aqui). A migração não
-- depende do fuso (não converte instantes em datas).

-- ─── Papel do acadêmico ───────────────────────────────────────────────────────────────────────────────────────────

-- O valor novo só pode ser usado depois do fim da transação desta migração: nada abaixo o cita (as regras do acadêmico
-- ficam na API e em @omnisaude/shared).
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'ACADEMICO';

-- ─── Preceptoria na lotação ───────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE user_assignments
  -- Preceptor habilitado na unidade (a gestão marca): o acadêmico só escolhe entre estes, da mesma profissão (CBO).
  ADD COLUMN preceptor boolean NOT NULL DEFAULT false,
  -- Na lotação do acadêmico: o preceptor sugerido em cada atendimento (ele pode escolher outro habilitado).
  ADD COLUMN default_preceptor_id uuid,
  ADD CONSTRAINT user_assignments_default_preceptor_id_fkey FOREIGN KEY (default_preceptor_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT user_assignments_preceptor_padrao CHECK (default_preceptor_id IS NULL OR (NOT preceptor AND default_preceptor_id <> user_id));

-- ─── Atendimento ──────────────────────────────────────────────────────────────────────────────────────────────────

CREATE SEQUENCE encounters_code_seq;
ALTER TABLE encounters
  -- Código de exibição, sequencial na instituição (o importado guarda o código do legado quando ele está livre).
  ADD COLUMN code integer,
  -- Quando o atendimento foi registrado no sistema (started_at é quando aconteceu; diferem no registro com data
  -- passada).
  ADD COLUMN created_at timestamp(3),
  -- Realizado: mantido pelo banco (gatilhos abaixo).
  ADD COLUMN realized_at timestamp(3),
  -- Quem encerrou (o profissional, o acadêmico ou quem fechou o dia; na alta do leito, quem a deu; no atendimento de
  -- origem da internação em outra unidade, quem internou).
  ADD COLUMN ended_by uuid,
  -- Cancelamento do atendimento aberto por engano: quando, quem e o motivo.
  ADD COLUMN cancelled_at timestamp(3),
  ADD COLUMN cancelled_by uuid,
  ADD COLUMN cancel_reason text,
  -- O agendamento cuja chegada foi desfeita (o vínculo appointment_id sai para o agendamento poder ter outra chegada).
  ADD COLUMN former_appointment_id uuid,
  -- O acadêmico que atendeu (o responsável, responsible_id, é o preceptor).
  ADD COLUMN academic_id uuid,
  -- Registro com data passada (papel preenchido depois): o motivo; nulo no registro feito na hora.
  ADD COLUMN late_entry_reason text,
  -- Código no sistema anterior e os campos de lá sem lugar no modelo (importação do histórico).
  ADD COLUMN legacy_source varchar(20),
  ADD COLUMN legacy_code varchar(40),
  ADD COLUMN legacy_data jsonb;

UPDATE encounters e SET code = n.code FROM (SELECT id, row_number() OVER (ORDER BY started_at, id) AS code FROM encounters) n WHERE n.id = e.id;
SELECT setval('encounters_code_seq', COALESCE((SELECT max(code) FROM encounters), 0) + 1, false);
ALTER SEQUENCE encounters_code_seq OWNED BY encounters.code;
UPDATE encounters SET created_at = started_at;
UPDATE encounters SET cancelled_at = COALESCE(ended_at, started_at), cancel_reason = 'Cancelado antes da migração 0038 (sem motivo registrado)' WHERE status = 'CANCELADO';

ALTER TABLE encounters
  ALTER COLUMN code SET DEFAULT nextval('encounters_code_seq'),
  ALTER COLUMN code SET NOT NULL,
  ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN created_at SET NOT NULL,
  ADD CONSTRAINT encounters_academic_id_fkey FOREIGN KEY (academic_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT encounters_former_appointment_id_fkey FOREIGN KEY (former_appointment_id) REFERENCES appointments(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT encounters_realizado CHECK (realized_at IS NULL OR status = 'ENCERRADO'),
  ADD CONSTRAINT encounters_cancelamento CHECK ((status = 'CANCELADO') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL OR nullif(btrim(cancel_reason), '') IS NOT NULL)),
  ADD CONSTRAINT encounters_chegada_desfeita CHECK (former_appointment_id IS NULL OR appointment_id IS NULL),
  ADD CONSTRAINT encounters_data_passada CHECK (late_entry_reason IS NULL OR btrim(late_entry_reason) <> ''),
  ADD CONSTRAINT encounters_legado_com_origem CHECK ((legacy_code IS NULL) = (legacy_source IS NULL));
CREATE UNIQUE INDEX encounters_code_key ON encounters (code);
CREATE UNIQUE INDEX encounters_legacy_source_legacy_code_key ON encounters (legacy_source, legacy_code);
-- Atendimentos do dia da unidade (Gerar Atendimentos, fechamento do dia, AG09 "Sem Agenda"): o índice
-- encounters_unit_id_started_at_idx (unit_id, started_at) já vem da 0037_relatorios, publicada antes.
-- Os atendimentos de cada profissional (a fila do preceptor junta pelos dele) e os do acadêmico.
CREATE INDEX encounters_responsible_id_status_idx ON encounters (responsible_id, status);
CREATE INDEX encounters_academic_id_idx ON encounters (academic_id);
-- O atendimento cuja chegada foi desfeita, pelo agendamento (a chave estrangeira apaga em SET NULL; a importação do
-- histórico também o grava).
CREATE INDEX encounters_former_appointment_id_idx ON encounters (former_appointment_id);

-- ─── Registro clínico do acadêmico ────────────────────────────────────────────────────────────────────────────────

-- A situação do registro do acadêmico (situacaoDoRegistro de @omnisaude/shared): rascunho (status RASCUNHO, nunca
-- enviado), aguardando o preceptor (enviado depois da última devolução), devolvido para correção (devolvido depois do
-- último envio) e validado (ASSINADO com validated_by). Só o envio mais recente e a devolução mais recente ficam aqui;
-- cada um fica, com o conteúdo, na trilha de auditoria.
ALTER TABLE clinical_notes
  -- O acadêmico que escreveu o registro. Enquanto é rascunho (com ele ou com o preceptor), o autor (author_id) é o
  -- próprio acadêmico; na validação, author_id, role e cbo passam a ser os do preceptor e este campo guarda quem
  -- escreveu. Nulo no registro do profissional.
  ADD COLUMN academic_id uuid,
  ADD COLUMN submitted_at timestamp(3),
  ADD COLUMN returned_at timestamp(3),
  ADD COLUMN returned_by uuid,
  ADD COLUMN return_comment text,
  -- O preceptor que conferiu e assinou o registro do acadêmico (o autor, depois da validação); nulo no registro do
  -- profissional.
  ADD COLUMN validated_by uuid,
  ADD CONSTRAINT clinical_notes_academic_id_fkey FOREIGN KEY (academic_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Só o registro do acadêmico vai ao preceptor; ele é rascunho do próprio acadêmico ou está validado.
  ADD CONSTRAINT clinical_notes_academico CHECK (
    (submitted_at IS NULL OR academic_id IS NOT NULL)
    AND (academic_id IS NULL OR (status = 'RASCUNHO' AND author_id = academic_id) OR (status = 'ASSINADO' AND validated_by IS NOT NULL))
  ),
  ADD CONSTRAINT clinical_notes_devolucao CHECK (
    (returned_at IS NULL) = (returned_by IS NULL) AND (returned_at IS NULL OR (submitted_at IS NOT NULL AND nullif(btrim(return_comment), '') IS NOT NULL))
  ),
  ADD CONSTRAINT clinical_notes_validacao CHECK (
    validated_by IS NULL OR (status = 'ASSINADO' AND submitted_at IS NOT NULL AND academic_id IS NOT NULL AND validated_by = author_id AND academic_id <> author_id)
  );
-- A fila do preceptor: os registros enviados e ainda não assinados.
CREATE INDEX clinical_notes_aguardando_preceptor_idx ON clinical_notes (submitted_at) WHERE status = 'RASCUNHO' AND submitted_at IS NOT NULL;
-- Os registros de cada acadêmico (os devolvidos para corrigir).
CREATE INDEX clinical_notes_academic_id_idx ON clinical_notes (academic_id);

-- ─── Realizado ───────────────────────────────────────────────────────────────────────────────────────────────────

-- Realizado (realized_at): o banco mantém a partir da situação do atendimento e dos registros clínicos, para que todo
-- caminho dê a mesma resposta (o encerramento no atendimento, a internação e a alta, o fechamento do dia, a validação
-- do preceptor, a carga da demonstração): encerrado, com ao menos um registro do atendimento assinado (o atestado
-- sozinho não conta) e nenhum registro do acadêmico com o preceptor (enviado e ainda não validado: aguardando ou
-- devolvido). O rascunho que ninguém enviou não conta: o encerramento novo o recusa, mas o de antes desta migração, a
-- internação e a alta podem ter deixado um ao lado do registro assinado. A data é a mais tarde entre o encerramento e
-- a última assinatura (a validação do preceptor depois do encerramento). O importado (legacy_source) traz o realizado
-- do sistema anterior e o banco não mexe. A mesma regra está em atendimentoRealizado (@omnisaude/shared).
CREATE OR REPLACE FUNCTION omni_realizado_em(atendimento uuid, situacao text, encerrado_em timestamp, iniciado_em timestamp) RETURNS timestamp
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN situacao = 'ENCERRADO' AND bool_or(n.status = 'ASSINADO' AND n.kind <> 'ATESTADO') AND NOT bool_or(n.status = 'RASCUNHO' AND n.submitted_at IS NOT NULL)
      THEN COALESCE(GREATEST(encerrado_em, max(n.signed_at) FILTER (WHERE n.status = 'ASSINADO' AND n.kind <> 'ATESTADO')), iniciado_em)
  END
  FROM clinical_notes n
  WHERE n.encounter_id = atendimento
$$;

CREATE OR REPLACE FUNCTION omni_encounters_realizado() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.legacy_source IS NULL THEN
    NEW.realized_at := omni_realizado_em(NEW.id, NEW.status::text, NEW.ended_at, NEW.started_at);
  END IF;
  RETURN NEW;
END
$$;

-- O registro assinado, validado, devolvido ou descartado muda o realizado do atendimento já encerrado (no aberto o
-- cálculo dá nulo e o atendimento não muda). O rascunho que passa para outro atendimento muda os dois (o assinado não
-- muda de atendimento: clinical_notes_signed_immutable). O atendimento é travado antes do cálculo (FOR NO KEY UPDATE,
-- a ordem da API: atendimento e depois registro): sem a trava, a validação e o encerramento simultâneos liam um o
-- estado de antes do outro e o atendimento ficava encerrado, com o registro validado, sem o realizado. Com ela, quem
-- chega depois espera e calcula com o que o outro gravou (a função é VOLATILE: cada comando vê o que já foi gravado).
CREATE OR REPLACE FUNCTION omni_clinical_notes_realizado() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  antes uuid := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.encounter_id END;
  depois uuid := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.encounter_id END;
BEGIN
  PERFORM 1 FROM encounters e WHERE e.id IN (antes, depois) AND e.legacy_source IS NULL ORDER BY e.id FOR NO KEY UPDATE;
  UPDATE encounters e SET realized_at = omni_realizado_em(e.id, e.status::text, e.ended_at, e.started_at)
  WHERE e.id IN (antes, depois) AND e.legacy_source IS NULL
    AND e.realized_at IS DISTINCT FROM omni_realizado_em(e.id, e.status::text, e.ended_at, e.started_at);
  RETURN NULL;
END
$$;

UPDATE encounters SET realized_at = omni_realizado_em(id, status::text, ended_at, started_at) WHERE status = 'ENCERRADO';

CREATE TRIGGER encounters_calcula_realizado
  BEFORE INSERT OR UPDATE OF status, ended_at ON encounters
  FOR EACH ROW EXECUTE FUNCTION omni_encounters_realizado();
CREATE TRIGGER clinical_notes_calcula_realizado
  AFTER INSERT OR DELETE OR UPDATE OF status, signed_at, submitted_at, encounter_id ON clinical_notes
  FOR EACH ROW EXECUTE FUNCTION omni_clinical_notes_realizado();

-- ─── Produção ligada ao atendimento ───────────────────────────────────────────────────────────────────────────────

-- A produção já gravava o atendimento sem a chave estrangeira: o que aponta para um atendimento que não existe fica sem
-- o vínculo (avisado), e a chave passa a valer.
DO $$
DECLARE
  soltos integer;
BEGIN
  UPDATE production_records p SET encounter_id = NULL WHERE encounter_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM encounters e WHERE e.id = p.encounter_id);
  GET DIAGNOSTICS soltos = ROW_COUNT;
  IF soltos > 0 THEN
    RAISE NOTICE 'Migração 0038: % lançamento(s) de produção com atendimento inexistente ficaram sem o vínculo', soltos;
  END IF;
END
$$;
ALTER TABLE production_records
  -- O registro clínico assinado que gerou o lançamento (a consulta e os procedimentos informados nele): quem escreveu
  -- é o autor do registro; o profissional do BPA (professional_id, cbo) é quem assinou ou o preceptor que validou.
  ADD COLUMN note_id uuid,
  -- SISTEMA: lançado sozinho por um módulo (triagem, programas e o que já existia); REGISTRO: do registro clínico
  -- assinado; FATURAMENTO: digitado no faturamento; IMPORTACAO: do sistema anterior.
  ADD COLUMN origin varchar(12) NOT NULL DEFAULT 'SISTEMA',
  ADD CONSTRAINT production_records_encounter_id_fkey FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT production_records_note_id_fkey FOREIGN KEY (note_id) REFERENCES clinical_notes(id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT production_records_origem CHECK (origin IN ('SISTEMA', 'REGISTRO', 'FATURAMENTO', 'IMPORTACAO')),
  ADD CONSTRAINT production_records_registro CHECK (note_id IS NULL OR origin = 'REGISTRO'),
  ADD CONSTRAINT production_records_quantidade CHECK (quantity >= 1) NOT VALID;
CREATE INDEX production_records_encounter_id_idx ON production_records (encounter_id);
CREATE INDEX production_records_note_id_idx ON production_records (note_id);

-- ─── Chave de busca sem acento (CID-10 e SIGTAP) ──────────────────────────────────────────────────────────────────

-- Chave de busca de um texto, a mesma regra de chaveDeBusca (@omnisaude/shared): sem acento, maiúsculas, só letras,
-- números e espaços simples. Como omni_chave_nome (0032), mas fica com os números ("COVID 19", "TIPO 2") e o código.
CREATE OR REPLACE FUNCTION omni_chave_busca(texto text) RETURNS text
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE
  de text[] := ARRAY['á', 'à', 'â', 'ã', 'ä', 'å', 'é', 'è', 'ê', 'ë', 'í', 'ì', 'î', 'ï', 'ó', 'ò', 'ô', 'õ', 'ö', 'ú', 'ù', 'û', 'ü', 'ç', 'ñ', 'ý', 'ÿ', 'Á', 'À', 'Â', 'Ã', 'Ä', 'Å', 'É', 'È', 'Ê', 'Ë', 'Í', 'Ì', 'Î', 'Ï', 'Ó', 'Ò', 'Ô', 'Õ', 'Ö', 'Ú', 'Ù', 'Û', 'Ü', 'Ç', 'Ñ', 'Ý'];
  para text[] := ARRAY['a', 'a', 'a', 'a', 'a', 'a', 'e', 'e', 'e', 'e', 'i', 'i', 'i', 'i', 'o', 'o', 'o', 'o', 'o', 'u', 'u', 'u', 'u', 'c', 'n', 'y', 'y', 'A', 'A', 'A', 'A', 'A', 'A', 'E', 'E', 'E', 'E', 'I', 'I', 'I', 'I', 'O', 'O', 'O', 'O', 'O', 'U', 'U', 'U', 'U', 'C', 'N', 'Y'];
  sinais text[] := ARRAY['̀', '́', '̂', '̃', '̈', '̧'];
  s text := texto;
BEGIN
  IF s IS NULL THEN
    RETURN NULL;
  END IF;
  FOR i IN 1 .. array_length(sinais, 1) LOOP
    s := replace(s, sinais[i], '');
  END LOOP;
  FOR i IN 1 .. array_length(de, 1) LOOP
    s := replace(s, de[i], para[i]);
  END LOOP;
  s := btrim(regexp_replace(regexp_replace(upper(s), '[^A-Z0-9 ]+', ' ', 'g'), '\s+', ' ', 'g'));
  RETURN NULLIF(s, '');
END
$$;

-- A SIGTAP é trocada inteira a cada carga (faturamento): a chave é uma coluna gerada, sem mudar a carga. Fica fora do
-- schema.prisma (a busca é por SQL).
ALTER TABLE sigtap_procedures ADD COLUMN search_key text GENERATED ALWAYS AS (omni_chave_busca(code || ' ' || name)) STORED;

-- CID-10 da versão oficial do DATASUS (arquivo CID10CSV: categorias e subcategorias), sem dado pessoal. Vazia aqui: a
-- carga lê o arquivo oficial (rota da API, contingência como a da SIGTAP) e troca a tabela inteira. O código fica sem
-- o ponto (A00, A000), como na produção (production_records.cid) e nos registros. search_key: coluna gerada, fora do
-- schema.prisma.
CREATE TABLE cid10 (
  code varchar(4) PRIMARY KEY,
  description text NOT NULL,
  short_description varchar(120),
  -- Categoria (3 caracteres) ou subcategoria (4).
  category boolean NOT NULL,
  -- Restrição de sexo do DATASUS (RESTRSEXO: só masculino ou só feminino); nula sem restrição.
  sex_restriction char(1),
  search_key text GENERATED ALWAYS AS (omni_chave_busca(code || ' ' || description)) STORED,
  CONSTRAINT cid10_codigo CHECK (code ~ '^[A-Z][0-9]{2}[0-9]?$' AND category = (length(code) = 3)),
  CONSTRAINT cid10_descricao CHECK (btrim(description) <> ''),
  CONSTRAINT cid10_sexo CHECK (sex_restriction IS NULL OR sex_restriction IN ('M', 'F'))
);

-- ─── Histórico do agendamento: chegada desfeita e encaminhamento interno ─────────────────────────────────────────

ALTER TABLE appointment_events
  DROP CONSTRAINT appointment_events_tipo,
  ADD CONSTRAINT appointment_events_tipo CHECK (kind IN ('MARCADO', 'ENCAIXE', 'CONFIRMADO', 'CANCELADO', 'FALTA', 'FALTA_DESFEITA', 'CHEGADA', 'CHEGADA_ANULADA', 'REMARCADO', 'REMANEJADO', 'IMPORTADO')),
  DROP CONSTRAINT appointment_events_canal,
  ADD CONSTRAINT appointment_events_canal CHECK (channel IN ('RECEPCAO', 'TELEFONE', 'WHATSAPP', 'APLICATIVO', 'REGULACAO', 'ENCAMINHADO', 'IMPORTACAO', 'SISTEMA')),
  DROP CONSTRAINT appointment_events_motivo,
  ADD CONSTRAINT appointment_events_motivo CHECK (
    kind NOT IN ('CANCELADO', 'REMARCADO', 'REMANEJADO', 'ENCAIXE', 'FALTA_DESFEITA', 'CHEGADA_ANULADA') OR user_id IS NULL OR nullif(btrim(reason), '') IS NOT NULL
  );
-- O canal ENCAMINHADO: a marcação do encaminhamento interno e o cancelamento que vem com o do encaminhamento.
ALTER TABLE appointments
  DROP CONSTRAINT appointments_canal,
  ADD CONSTRAINT appointments_canal CHECK (channel IN ('RECEPCAO', 'TELEFONE', 'WHATSAPP', 'APLICATIVO', 'REGULACAO', 'ENCAMINHADO', 'IMPORTACAO', 'SISTEMA')),
  DROP CONSTRAINT appointments_canal_cancelamento,
  ADD CONSTRAINT appointments_canal_cancelamento CHECK (cancel_channel IS NULL OR cancel_channel IN ('RECEPCAO', 'TELEFONE', 'WHATSAPP', 'APLICATIVO', 'REGULACAO', 'ENCAMINHADO', 'IMPORTACAO', 'SISTEMA'));

-- ─── Fechamento do dia ────────────────────────────────────────────────────────────────────────────────────────────

-- Uma linha por unidade e dia (no fuso da instituição): quem fechou primeiro e por último, quantas vezes e o resumo
-- da última vez (agendados, chegadas, faltas lançadas, atendimentos encerrados, cancelados, com evasão e deixados
-- abertos: ResumoFechamento de @omnisaude/shared).
-- Fechar de novo é idempotente: só lança o que ainda falta e atualiza a linha.
CREATE TABLE day_closings (
  -- Com o valor padrão: o fechamento grava por INSERT ... ON CONFLICT (unit_id, date) DO UPDATE (runs + 1, closed_at =
  -- GREATEST(day_closings.closed_at, EXCLUDED.closed_at): o fechamento simultâneo que começou antes e gravou depois).
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  date date NOT NULL,
  first_closed_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  first_closed_by uuid NOT NULL,
  closed_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_by uuid NOT NULL,
  runs integer NOT NULL DEFAULT 1,
  summary jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT day_closings_execucoes CHECK (runs >= 1),
  CONSTRAINT day_closings_ordem CHECK (closed_at >= first_closed_at)
);
CREATE UNIQUE INDEX day_closings_unit_id_date_key ON day_closings (unit_id, date);

-- ─── Encaminhamentos ──────────────────────────────────────────────────────────────────────────────────────────────

-- Catálogo de destinos da instituição: especialidade ou serviço (psicologia, fisioterapia, nutrição), interno (marca
-- na agenda da instituição: as agendas ativas com o CBO do destino, na unidade dele ou, sem unidade, na de quem
-- encaminha, no tipo de vaga do destino) ou externo (sai com a guia de referência para a regulação do município).
-- protocol: o protocolo de encaminhamento (ESPECIALIDADES de @omnisaude/shared) cujos critérios e exames a tela
-- mostra; opcional.
CREATE TABLE referral_destinations (
  id uuid PRIMARY KEY,
  code varchar(30) NOT NULL,
  name varchar(80) NOT NULL,
  kind varchar(13) NOT NULL,
  route varchar(7) NOT NULL,
  cbo char(6),
  unit_id uuid REFERENCES units(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  slot_type varchar(30) REFERENCES slot_types(code) ON DELETE RESTRICT ON UPDATE CASCADE,
  protocol varchar(30),
  -- Orientações impressas na guia (externo) ou no comprovante da marcação (interno).
  instructions text,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  created_by uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT referral_destinations_codigo CHECK (code ~ '^[A-Z][A-Z0-9_]{1,29}$'),
  CONSTRAINT referral_destinations_nome CHECK (btrim(name) <> ''),
  CONSTRAINT referral_destinations_tipo CHECK (kind IN ('ESPECIALIDADE', 'SERVICO')),
  CONSTRAINT referral_destinations_via CHECK (route IN ('INTERNO', 'EXTERNO')),
  CONSTRAINT referral_destinations_cbo CHECK (cbo IS NULL OR cbo ~ '^[0-9]{6}$'),
  CONSTRAINT referral_destinations_interno CHECK (route = 'EXTERNO' OR (cbo IS NOT NULL AND slot_type IS NOT NULL)),
  CONSTRAINT referral_destinations_externo CHECK (route = 'INTERNO' OR (unit_id IS NULL AND slot_type IS NULL))
);
CREATE UNIQUE INDEX referral_destinations_code_key ON referral_destinations (code);

-- Os destinos de hoje com protocolo continuam: as especialidades do protocolo de encaminhamento (ESPECIALIDADES de
-- @omnisaude/shared, mesma ordem) entram como destinos externos, com o CBO 2002 da especialidade (o de nefrologia é
-- 225109 e o de dermatologia, 225135: em ESPECIALIDADES estão 225135 e 225140, que são o dermatologista e o médico do
-- trabalho); a gestão liga como interno a que a instituição atende (CBO e tipo de vaga) e desativa a que não usa.
INSERT INTO referral_destinations (id, code, name, kind, route, cbo, protocol, sort_order)
SELECT gen_random_uuid(), d.code, d.name, 'ESPECIALIDADE', 'EXTERNO', d.cbo, d.code, d.ordem * 10
FROM (VALUES
  (1, 'CARDIOLOGIA', 'Cardiologia', '225120'),
  (2, 'ENDOCRINOLOGIA', 'Endocrinologia', '225155'),
  (3, 'NEFROLOGIA', 'Nefrologia', '225109'),
  (4, 'NEUROLOGIA', 'Neurologia', '225112'),
  (5, 'OFTALMOLOGIA', 'Oftalmologia', '225265'),
  (6, 'ORTOPEDIA', 'Ortopedia e traumatologia', '225270'),
  (7, 'OTORRINOLARINGOLOGIA', 'Otorrinolaringologia', '225275'),
  (8, 'PSIQUIATRIA', 'Psiquiatria', '225133'),
  (9, 'DERMATOLOGIA', 'Dermatologia', '225135'),
  (10, 'GINECOLOGIA', 'Ginecologia', '225250'),
  (11, 'UROLOGIA', 'Urologia', '225285'),
  (12, 'GASTROENTEROLOGIA', 'Gastroenterologia', '225165'),
  (13, 'PNEUMOLOGIA', 'Pneumologia', '225127')
) AS d (ordem, code, name, cbo)
ON CONFLICT (code) DO NOTHING;

-- Encaminhamento feito no atendimento. Protocolo legível ENC-AAAA-NNNNNN (o ano local da emissão e o código, que não
-- recomeça). O destino, a via e o CBO ficam gravados como eram na emissão (o catálogo pode mudar). Situação: o interno
-- fica AGUARDANDO_VAGA (sem horário escolhido) ou AGENDADO (appointment_id; o que acontece depois é o do agendamento,
-- lido na hora); o externo vai de EMITIDO a AGENDADO (marcado fora), REALIZADO e CONTRARREFERENCIA; os dois podem ser
-- CANCELADO. A importação do histórico pode não ter o atendimento nem o profissional (legacy_*).
CREATE SEQUENCE referrals_code_seq;
CREATE TABLE referrals (
  id uuid PRIMARY KEY,
  code integer NOT NULL DEFAULT nextval('referrals_code_seq'),
  protocol varchar(20) NOT NULL,
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  encounter_id uuid REFERENCES encounters(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  unit_id uuid NOT NULL REFERENCES units(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  destination_id uuid NOT NULL REFERENCES referral_destinations(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  destination_name varchar(80) NOT NULL,
  route varchar(7) NOT NULL,
  cbo char(6),
  requester_id uuid REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  requester_cbo char(6),
  priority varchar(8) NOT NULL DEFAULT 'AZUL',
  reason text NOT NULL,
  cid varchar(5),
  criteria text[] NOT NULL DEFAULT '{}',
  protocol_issues text[] NOT NULL DEFAULT '{}',
  status varchar(17) NOT NULL,
  appointment_id uuid REFERENCES appointments(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Acompanhamento do externo: a marcação fora (data, local e código na regulação do município), a realização e a
  -- contrarreferência recebida.
  external_scheduled_at timestamp(3),
  external_place text,
  external_code varchar(40),
  performed_at timestamp(3),
  counter_referral_at timestamp(3),
  counter_referral text,
  cancelled_at timestamp(3),
  cancelled_by uuid,
  cancel_reason text,
  created_by uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  legacy_source varchar(20),
  legacy_code varchar(40),
  legacy_data jsonb,
  CONSTRAINT referrals_protocolo CHECK (protocol ~ '^ENC-[0-9]{4}-[0-9]{6,}$'),
  CONSTRAINT referrals_via CHECK (route IN ('INTERNO', 'EXTERNO')),
  CONSTRAINT referrals_situacao CHECK (status IN ('AGUARDANDO_VAGA', 'EMITIDO', 'AGENDADO', 'REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO')),
  CONSTRAINT referrals_situacao_da_via CHECK (
    CASE route WHEN 'INTERNO' THEN status IN ('AGUARDANDO_VAGA', 'AGENDADO', 'REALIZADO', 'CANCELADO') ELSE status IN ('EMITIDO', 'AGENDADO', 'REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO') END
  ),
  CONSTRAINT referrals_interno_agendado CHECK (route <> 'INTERNO' OR status <> 'AGENDADO' OR appointment_id IS NOT NULL OR legacy_source IS NOT NULL),
  CONSTRAINT referrals_agendamento_do_interno CHECK (appointment_id IS NULL OR route = 'INTERNO'),
  CONSTRAINT referrals_prioridade CHECK (priority IN ('VERMELHA', 'AMARELA', 'VERDE', 'AZUL')),
  CONSTRAINT referrals_motivo CHECK (btrim(reason) <> ''),
  CONSTRAINT referrals_cancelamento CHECK ((status = 'CANCELADO') = (cancelled_at IS NOT NULL) AND (cancelled_at IS NULL OR nullif(btrim(cancel_reason), '') IS NOT NULL)),
  CONSTRAINT referrals_origem CHECK (encounter_id IS NOT NULL OR legacy_source IS NOT NULL),
  CONSTRAINT referrals_solicitante CHECK (requester_id IS NOT NULL OR legacy_source IS NOT NULL),
  CONSTRAINT referrals_legado_com_origem CHECK ((legacy_code IS NULL) = (legacy_source IS NULL))
);
ALTER SEQUENCE referrals_code_seq OWNED BY referrals.code;
CREATE UNIQUE INDEX referrals_code_key ON referrals (code);
CREATE UNIQUE INDEX referrals_protocol_key ON referrals (protocol);
CREATE UNIQUE INDEX referrals_appointment_id_key ON referrals (appointment_id);
CREATE UNIQUE INDEX referrals_legacy_source_legacy_code_key ON referrals (legacy_source, legacy_code);
-- Busca por pessoa, unidade, destino e situação no período (a lista paginada, sem o corte de 500 linhas).
CREATE INDEX referrals_patient_id_created_at_idx ON referrals (patient_id, created_at);
CREATE INDEX referrals_unit_id_created_at_idx ON referrals (unit_id, created_at);
CREATE INDEX referrals_destination_id_created_at_idx ON referrals (destination_id, created_at);
CREATE INDEX referrals_status_created_at_idx ON referrals (status, created_at);
CREATE INDEX referrals_encounter_id_idx ON referrals (encounter_id);

-- Histórico do encaminhamento: criação, marcação, guia impressa, marcação e desmarcação fora, realização,
-- contrarreferência, cancelamento, observação e importação; quem (usuário, papel e unidade da sessão), a situação de
-- antes e de depois.
CREATE TABLE referral_events (
  id uuid PRIMARY KEY,
  referral_id uuid NOT NULL REFERENCES referrals(id) ON DELETE CASCADE ON UPDATE CASCADE,
  kind varchar(17) NOT NULL,
  at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id uuid,
  role varchar(30),
  unit_id uuid,
  from_status varchar(17),
  to_status varchar(17),
  notes text,
  data jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT referral_events_tipo CHECK (
    kind IN ('CRIADO', 'AGENDADO', 'GUIA_IMPRESSA', 'MARCADO_FORA', 'DESMARCADO_FORA', 'REALIZADO', 'CONTRARREFERENCIA', 'CANCELADO', 'OBSERVACAO', 'IMPORTADO')
  ),
  CONSTRAINT referral_events_motivo CHECK (kind NOT IN ('CANCELADO', 'OBSERVACAO', 'DESMARCADO_FORA') OR user_id IS NULL OR nullif(btrim(notes), '') IS NOT NULL)
);
CREATE INDEX referral_events_referral_id_at_idx ON referral_events (referral_id, at);
