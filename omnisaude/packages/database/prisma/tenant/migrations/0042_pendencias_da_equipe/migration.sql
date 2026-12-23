-- Fase 1, entrega 7 (pendências da equipe): duas tabelas novas no banco da instituição, o histórico do atendimento
-- (PENDENCIAS.md, entrega 3: gravar o motivo da troca de preceptor) e o logotipo da instituição no cabeçalho do PDF
-- dos relatórios (PENDENCIAS.md, entrega 4: pôr o logotipo da instituição no PDF dos relatórios). Só tabelas novas,
-- com as chaves, as restrições e um índice: nada muda nas tabelas que já existem, e nenhuma linha é gravada. A única
-- trava em tabela existente é a da chave estrangeira para encounters (SHARE ROW EXCLUSIVE: barra as gravações, não a
-- leitura), curta depois de obtida. Sem lock_timeout de propósito, então a espera por ela não tem limite: se uma
-- transação estiver gravando em encounters (um lote da importação de atendimentos do legado dura até 120 s), a 0042
-- espera por ela, e as gravações novas em encounters esperam junto, atrás da 0042 (a fila da trava), em vez de a 0042
-- falhar e deixar a API nova sem estas tabelas. A chave do nome (PENDENCIAS.md, entrega 1: a chave de busca do nome
-- da mãe e do nome social) fica na 0043, separada: o executor para na primeira falha, e uma falha dela não leva junto
-- estas tabelas, que a API já usa.

-- O histórico do atendimento (docs/ATENDIMENTO.md): por ora só a troca de preceptor (PRECEPTOR_TROCADO), com quem
-- trocou (usuário, papel e unidade da sessão), o motivo (obrigatório) e os preceptores em data ({ academicoId,
-- anteriorId, preceptorId }). O motivo é texto livre: fica aqui, como cancel_reason e late_entry_reason, e não vai para
-- a trilha (que guarda o eventoId). Sem GRANT ao omni_bi: não é fonte de relatório. Sem carga das trocas de antes: o
-- motivo nunca foi gravado, e a trilha só guarda o hash do payload. Um tipo novo de evento pede migração para o CHECK.
CREATE TABLE encounter_events (
  id uuid PRIMARY KEY,
  encounter_id uuid NOT NULL REFERENCES encounters(id) ON DELETE CASCADE ON UPDATE CASCADE,
  kind varchar(20) NOT NULL,
  at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  user_id uuid,
  role varchar(30),
  unit_id uuid,
  reason text,
  data jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT encounter_events_tipo CHECK (kind IN ('PRECEPTOR_TROCADO')),
  CONSTRAINT encounter_events_motivo CHECK (kind <> 'PRECEPTOR_TROCADO' OR (user_id IS NOT NULL AND nullif(btrim(reason), '') IS NOT NULL))
);
-- Os eventos de um atendimento na ordem (o painel); é o nome que o Prisma dá a @@index([encounterId, at]).
CREATE INDEX encounter_events_encounter_id_at_idx ON encounter_events (encounter_id, at);

-- O logotipo da instituição no cabeçalho de todas as páginas do PDF dos relatórios (docs/RELATORIOS.md,
-- "Exportação"). Uma linha só (id = 1), trocada na Administração (parametros.gerir). Sem GRANT: não é fonte de
-- relatório.
CREATE TABLE institution_logo (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- image/png ou image/jpeg, conferido pelo conteúdo do arquivo.
  mime_type varchar(20) NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg')),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 307200),
  -- Em pixels, lidos do cabeçalho do arquivo (a API limita a 600 no lado maior).
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  sha256 char(64) NOT NULL,
  -- Quem enviou (users.id). Nulo quando a equipe grava pela plataforma, sem usuário da instituição (como a trilha sem
  -- operador da plataforma): assim os dois caminhos usam a mesma tabela, sem migração nova.
  updated_by uuid,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
