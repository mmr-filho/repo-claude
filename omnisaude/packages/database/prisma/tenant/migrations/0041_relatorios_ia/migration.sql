-- Fase 1, entrega 6 (IA para saída de dados): os pedidos à IA que monta a especificação do construtor de relatórios
-- (POST /relatorios/ia/montar; docs/RELATORIOS.md, "IA que monta a especificação"). Cada pedido fica aqui, com o texto
-- mascarado que foi ao modelo, e na trilha encadeada (relatorio.ia_montar, só com o sha256 do texto), inclusive o que
-- não montou, o recusado, o erro do provedor e o barrado pelo limite. A tabela também conta os limites de uso (por
-- usuário na última hora e por instituição no dia). Só tabela e índices novos: nada muda nas tabelas que já existem.

CREATE TABLE report_ai_requests (
  id uuid PRIMARY KEY,
  -- Quem pediu, a unidade e o papel da sessão (a trilha guarda o mesmo, com o IP e o 2FA).
  user_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  role varchar(40) NOT NULL,
  -- O pedido mascarado, exatamente como foi ao modelo (CPF, CNS, telefone e e-mail como [CPF_1], [CNS_1]...: os valores
  -- não ficam aqui), e o sha256 dele, o mesmo da trilha.
  request_text text NOT NULL,
  request_hash char(64) NOT NULL,
  -- Quantos valores de cada tipo a máscara trocou: { cpf, cns, telefone, email }.
  masks jsonb NOT NULL,
  -- SITUACOES_PEDIDO_IA: EM_ANDAMENTO (reservado na entrada, conta no limite), MONTADO, FORA_DO_ESCOPO, ESCLARECER,
  -- NAO_MONTOU, RECUSADO, INDISPONIVEL, DEMOROU, LIMITE (barrado, não conta) ou FALHOU (erro interno).
  status varchar(20) NOT NULL,
  -- Tentativas feitas (a primeira e as de correção), o modelo que respondeu e os tokens somados.
  attempts integer NOT NULL DEFAULT 0,
  model varchar(100),
  input_tokens integer,
  output_tokens integer,
  -- A especificação montada (normalizada, com os valores recolocados: só o próprio usuário a vê), a fonte e o sha256 de
  -- canonicalJson(spec), conferido quando a execução vem com o pedido (pedidoIa).
  source varchar(30),
  spec jsonb,
  spec_hash char(64),
  -- Código do erro (ERROS_RELATORIO) e o detalhe técnico (nunca o texto do pedido), quando não montou.
  error varchar(40),
  error_detail varchar(500),
  -- Tempo do pedido inteiro.
  ms integer,
  -- O conteúdo da entrada da trilha (PedidoIaAuditoria, o mesmo payload_hash), gravado quando o pedido fecha.
  audit_payload jsonb,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at timestamp(3)
);
-- O limite do usuário (pedidos na última hora) e a conferência do pedidoIa.
CREATE INDEX report_ai_requests_user ON report_ai_requests (user_id, created_at DESC);
-- O limite da instituição (pedidos no dia).
CREATE INDEX report_ai_requests_created ON report_ai_requests (created_at);
