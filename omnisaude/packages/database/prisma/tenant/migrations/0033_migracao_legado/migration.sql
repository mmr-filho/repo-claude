-- Fase 1, entrega 1 (migração do legado, critério 3 "mesmos dados"): importação dos dados do sistema anterior (o
-- módulo "Gestão da Saúde" do Assessor Público) com prévia, aplicação em lotes idempotente e retomável, vínculo
-- origem → destino e conferência de totais. Nesta entrega, as pessoas; agendas, agendamentos, atendimentos e
-- encaminhamentos usam as mesmas tabelas nas próximas entregas (a entidade é texto, conferido pela API).
-- Só tabelas e um tipo novos: nada muda nas tabelas que já existem.

-- RECEBIDA (arquivo guardado, à espera do mapeamento) → PROCESSANDO (prévia em segundo plano) → PREVIA → APLICANDO
-- (em lotes; parada no meio, continua daqui) → APLICADA. RECEBIDA e PREVIA podem ser descartadas (ou expiram).
CREATE TYPE "LegacyImportStatus" AS ENUM ('RECEBIDA', 'PROCESSANDO', 'PREVIA', 'APLICANDO', 'APLICADA', 'DESCARTADA');

CREATE TABLE legacy_imports (
  id uuid PRIMARY KEY,
  -- Entidade do legado (ENTIDADES_MIGRACAO em @omnisaude/shared) e o sistema de origem (SISTEMA_LEGADO).
  entity varchar(20) NOT NULL,
  source varchar(20) NOT NULL,
  status "LegacyImportStatus" NOT NULL DEFAULT 'RECEBIDA',
  file_name text NOT NULL,
  -- CSV ou XLSX (o leitor de outra fonte entra com outro formato).
  file_format varchar(10) NOT NULL,
  -- SHA-256 do arquivo como chegou (na trilha de auditoria e para avisar do mesmo arquivo já aplicado).
  sha256 char(64) NOT NULL,
  size_bytes integer NOT NULL,
  -- O arquivo (com gzip), lido de novo na prévia e na aplicação; apagado ao aplicar, descartar ou expirar.
  file bytea,
  -- Codificação escolhida no envio (null: detectada).
  encoding varchar(10),
  -- EstruturaArquivo: formato, codificação, separador, planilha e colunas com exemplos.
  structure jsonb NOT NULL,
  -- Campo → índice da coluna (MapeamentoColunas), o usado na prévia, e de onde veio (SALVO, AUTOMATICO, MISTO, INFORMADO).
  mapping jsonb,
  mapping_origin varchar(12),
  -- ContagensMigracao e PreviaMigracao (amostras e as listas de recusas, duplicados e avisos).
  counts jsonb,
  preview jsonb,
  -- string[]: avisos gerais (o mesmo arquivo já aplicado, colunas ignoradas).
  warnings jsonb NOT NULL DEFAULT '[]',
  created_by uuid NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  previewed_at timestamp(3),
  apply_started_by uuid,
  apply_started_at timestamp(3),
  finished_at timestamp(3),
  discarded_by uuid,
  discarded_at timestamp(3),
  -- Trabalho em segundo plano no processo da API: PREVIA (com o status PROCESSANDO) ou APLICANDO, desde quando e o
  -- sinal de vida. Sinal parado há mais de 2 min, sem o trabalho no processo, é trabalho interrompido: a prévia volta
  -- a RECEBIDA com o erro; a aplicação fica APLICANDO sem a marca e continua do ponto em que parou.
  working_step varchar(10),
  working_since timestamp(3),
  working_at timestamp(3),
  -- {processados, total}: linhas válidas já gravadas, em ordem, e o total (a aplicação retomada pula as gravadas).
  progress jsonb,
  -- {codigo, mensagem}: por que a última prévia ou aplicação não terminou.
  error jsonb,
  -- ResultadoMigracao, acumulado lote a lote na mesma transação de cada lote.
  apply_result jsonb,
  -- ConferenciaMigracao: origem × destino, gerada no fim da aplicação (e refeita a pedido).
  conference jsonb,
  CONSTRAINT legacy_imports_etapa CHECK (
    CASE working_step
      WHEN 'PREVIA' THEN status = 'PROCESSANDO' AND working_since IS NOT NULL AND working_at IS NOT NULL
      WHEN 'APLICANDO' THEN status = 'APLICANDO' AND working_since IS NOT NULL AND working_at IS NOT NULL
      ELSE working_step IS NULL AND working_since IS NULL AND working_at IS NULL AND status <> 'PROCESSANDO'
    END
  ),
  -- O arquivo fica até a aplicação terminar (a aplicação interrompida continua dele) e sai ao aplicar ou descartar.
  CONSTRAINT legacy_imports_arquivo CHECK ((file IS NULL) = (status IN ('APLICADA', 'DESCARTADA'))),
  CONSTRAINT legacy_imports_previa CHECK (status NOT IN ('PREVIA', 'APLICANDO', 'APLICADA') OR (mapping IS NOT NULL AND counts IS NOT NULL)),
  CONSTRAINT legacy_imports_aplicada CHECK (status <> 'APLICADA' OR (finished_at IS NOT NULL AND apply_result IS NOT NULL))
);
CREATE INDEX legacy_imports_entity_created_at_idx ON legacy_imports (entity, created_at);
CREATE INDEX legacy_imports_sha256_idx ON legacy_imports (sha256);
-- Uma aplicação por vez para a entidade e o sistema de origem (a interrompida segura a vez até terminar).
CREATE UNIQUE INDEX legacy_imports_uma_aplicando ON legacy_imports (entity, source) WHERE status = 'APLICANDO';

-- Vínculo origem → destino: o registro do legado (entidade, sistema e código) e o registro do OmniSaúde. Reaplicar o
-- mesmo arquivo não duplica (o código acha o vínculo), e o registro alterado no legado atualiza o destino: só os
-- campos que mudaram lá desde a última importação (`data` guarda os valores importados da última vez).
CREATE TABLE legacy_links (
  id uuid PRIMARY KEY,
  entity varchar(20) NOT NULL,
  source varchar(20) NOT NULL,
  legacy_code varchar(60) NOT NULL,
  -- O registro no OmniSaúde (a tabela depende da entidade: patients para PESSOAS).
  target_id uuid NOT NULL,
  -- SHA-256 dos valores normalizados da linha (só as colunas que vieram): igual, a linha não mudou no legado.
  content_hash char(64) NOT NULL,
  data jsonb NOT NULL,
  -- CRIADO: o registro nasceu da importação; EXISTENTE: já existia no OmniSaúde e foi vinculado (código, CPF, CNS ou
  -- nome com nascimento e mãe); DUPLICADO: linha que repete outra pessoa do arquivo, aponta para o registro da primeira.
  origin varchar(10) NOT NULL,
  duplicate_of varchar(60),
  first_import_id uuid NOT NULL REFERENCES legacy_imports(id),
  last_import_id uuid NOT NULL REFERENCES legacy_imports(id),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT legacy_links_origem CHECK (origin IN ('CRIADO', 'EXISTENTE', 'DUPLICADO')),
  CONSTRAINT legacy_links_duplicado CHECK ((origin = 'DUPLICADO') = (duplicate_of IS NOT NULL))
);
CREATE UNIQUE INDEX legacy_links_entity_source_legacy_code_key ON legacy_links (entity, source, legacy_code);
CREATE INDEX legacy_links_entity_target_id_idx ON legacy_links (entity, target_id);
CREATE INDEX legacy_links_last_import_id_idx ON legacy_links (last_import_id);

-- Mapeamento de colunas guardado pela instituição (cada instituição tem o seu banco): campo → cabeçalho normalizado.
-- O próximo arquivo com os mesmos cabeçalhos já chega mapeado.
CREATE TABLE legacy_import_mappings (
  entity varchar(20) NOT NULL,
  source varchar(20) NOT NULL,
  mapping jsonb NOT NULL,
  headers jsonb NOT NULL,
  updated_by uuid NOT NULL,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (entity, source)
);
