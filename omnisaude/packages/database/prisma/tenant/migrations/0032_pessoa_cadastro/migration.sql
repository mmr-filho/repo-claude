-- Fase 1, entrega 1 (Pessoa): o cadastro passa a ter situação (ativo ou inativo, com motivo), o registro do óbito
-- (data, fonte e quem registrou), o responsável legal de menor ou incapaz, o código e a origem no sistema anterior
-- (migração do Assessor Público e busca), os telefones fixo e de recado e o ponto de referência. A busca de pessoas
-- passa a achar também pelo nome social e pelo nome da mãe sem acento, com as chaves calculadas no banco.
-- Só colunas novas (todas aceitam nulo ou têm padrão) e um tipo novo: nenhum valor entra em enum existente, e os
-- cadastros que já existem ficam ativos, sem óbito novo e sem código do sistema anterior.

CREATE TYPE "PatientStatus" AS ENUM ('ATIVO', 'INATIVO');

ALTER TABLE patients
  -- Situação do cadastro. O motivo é obrigatório no inativo; quem mudou e quando, na última mudança.
  ADD COLUMN status "PatientStatus" NOT NULL DEFAULT 'ATIVO',
  ADD COLUMN status_reason text,
  ADD COLUMN status_changed_at timestamp(3),
  ADD COLUMN status_changed_by uuid,
  -- Óbito: a data já ficava em deceased_at (lida pelos indicadores, programas, ACS, e-SUS e vigilância); agora com a
  -- fonte da informação (códigos em @omnisaude/shared, FONTE_OBITO), uma observação (o número da DO, por exemplo) e
  -- quem registrou e quando.
  ADD COLUMN deceased_source varchar(20),
  ADD COLUMN deceased_notes text,
  ADD COLUMN deceased_recorded_at timestamp(3),
  ADD COLUMN deceased_recorded_by uuid,
  -- Responsável legal (menor de idade ou pessoa incapaz): nome, CPF e vínculo (VINCULO_RESPONSAVEL).
  ADD COLUMN guardian_name text,
  ADD COLUMN guardian_cpf char(11),
  ADD COLUMN guardian_relationship varchar(20),
  -- Código da pessoa no sistema anterior e o sistema (SISTEMA_LEGADO): a migração não duplica, e a recepção acha
  -- pelo código antigo.
  ADD COLUMN legacy_source varchar(20),
  ADD COLUMN legacy_code varchar(40),
  -- Telefones além do celular (só dígitos, com DDD), com quem falar no recado, e o ponto de referência do endereço.
  ADD COLUMN landline_phone varchar(11),
  ADD COLUMN message_phone varchar(11),
  ADD COLUMN message_contact text,
  ADD COLUMN reference_point text,
  -- Chaves de busca do nome social e do nome da mãe (sem acento, maiúsculas), como a name_key do nome civil.
  ADD COLUMN social_name_key text,
  ADD COLUMN mother_name_key text,
  ADD CONSTRAINT patients_inativo_com_motivo CHECK (status = 'ATIVO' OR status_reason IS NOT NULL),
  ADD CONSTRAINT patients_obito_com_data CHECK (deceased_at IS NOT NULL OR (deceased_source IS NULL AND deceased_recorded_at IS NULL AND deceased_recorded_by IS NULL)),
  ADD CONSTRAINT patients_legado_com_origem CHECK ((legacy_code IS NULL) = (legacy_source IS NULL));

-- Um código por sistema de origem (nulos não se repetem num índice único: quem não veio do legado não conflita).
CREATE UNIQUE INDEX patients_legacy_source_legacy_code_key ON patients (legacy_source, legacy_code);
-- Busca por data de nascimento sem o nome (o índice que já existe começa pelo nome).
CREATE INDEX patients_birth_date_idx ON patients (birth_date);

-- Chave de busca de um nome, a mesma regra de personNameKey (@omnisaude/shared): sem acento, maiúsculas, só letras
-- e espaços simples. As letras acentuadas e os sinais soltos do texto decomposto (grave, agudo, circunflexo, til,
-- trema e cedilha) saem por substituição de texto, e não por translate(): assim o resultado é o mesmo com o banco em
-- UTF8 (publicação) ou SQL_ASCII (cluster dos testes), em que o translate() troca bytes e não letras.
CREATE OR REPLACE FUNCTION omni_chave_nome(nome text) RETURNS text
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $$
DECLARE
  de text[] := ARRAY['á', 'à', 'â', 'ã', 'ä', 'å', 'é', 'è', 'ê', 'ë', 'í', 'ì', 'î', 'ï', 'ó', 'ò', 'ô', 'õ', 'ö', 'ú', 'ù', 'û', 'ü', 'ç', 'ñ', 'ý', 'ÿ', 'Á', 'À', 'Â', 'Ã', 'Ä', 'Å', 'É', 'È', 'Ê', 'Ë', 'Í', 'Ì', 'Î', 'Ï', 'Ó', 'Ò', 'Ô', 'Õ', 'Ö', 'Ú', 'Ù', 'Û', 'Ü', 'Ç', 'Ñ', 'Ý'];
  para text[] := ARRAY['a', 'a', 'a', 'a', 'a', 'a', 'e', 'e', 'e', 'e', 'i', 'i', 'i', 'i', 'o', 'o', 'o', 'o', 'o', 'u', 'u', 'u', 'u', 'c', 'n', 'y', 'y', 'A', 'A', 'A', 'A', 'A', 'A', 'E', 'E', 'E', 'E', 'I', 'I', 'I', 'I', 'O', 'O', 'O', 'O', 'O', 'U', 'U', 'U', 'U', 'C', 'N', 'Y'];
  sinais text[] := ARRAY['̀', '́', '̂', '̃', '̈', '̧'];
  s text := nome;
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
  s := btrim(regexp_replace(regexp_replace(upper(s), '[^A-Z ]+', ' ', 'g'), '\s+', ' ', 'g'));
  RETURN NULLIF(s, '');
END
$$;

-- As chaves acompanham o nome em toda gravação (tela, app do ACS, unificação, carga da demonstração e migração do
-- legado), sem depender de quem grava.
CREATE OR REPLACE FUNCTION omni_patients_chaves_de_nome() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.social_name_key := omni_chave_nome(NEW.social_name);
  NEW.mother_name_key := omni_chave_nome(NEW.mother_name);
  RETURN NEW;
END
$$;

UPDATE patients
SET social_name_key = omni_chave_nome(social_name), mother_name_key = omni_chave_nome(mother_name)
WHERE social_name IS NOT NULL OR mother_name IS NOT NULL;

CREATE TRIGGER patients_chaves_de_nome
  BEFORE INSERT OR UPDATE OF social_name, mother_name ON patients
  FOR EACH ROW EXECUTE FUNCTION omni_patients_chaves_de_nome();
