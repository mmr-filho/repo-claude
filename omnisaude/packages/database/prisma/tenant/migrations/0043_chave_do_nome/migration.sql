-- Fase 1, entrega 7 (PENDENCIAS.md, entrega 1: a chave de busca do nome da mãe e do nome social): a função dessa
-- chave (omni_chave_nome, da 0032) passa a seguir a regra de personNameKey (@omnisaude/shared), a mesma do nome civil,
-- para toda letra latina. A da 0032 trocava por lista só as letras do português e do espanhol: com ś, š ou ć
-- ('Wiśniewska' virava 'WI NIEWSKA'), nem a grafia exata achava a mãe, porque o termo digitado passa por
-- personNameKey ('WISNIEWSKA'). Nenhuma tabela, coluna, índice, view ou gatilho muda: o gatilho da 0032 e as views do
-- BI chamam a função pelo nome e passam a usar a regra nova. Separada da 0042: se falhar (codificação, espera ou
-- impasse, abaixo), a 0042 já entrou, nada no código depende desta, e o executor a tenta de novo na próxima partida.

-- normalize() só existe com o banco em UTF8 (produção e testes estão em UTF8). Em outra codificação, a migração para
-- aqui, com a mensagem, sem mudar nada, em vez de deixar a busca quebrada.
DO $$
BEGIN
  IF current_setting('server_encoding') <> 'UTF8' THEN
    RAISE EXCEPTION 'A migração 0043 exige o banco em UTF8 (está em %): a chave do nome usa normalize()', current_setting('server_encoding');
  END IF;
END
$$;

-- Nenhuma gravação em patients enquanto a função muda e as chaves são recalculadas: sem a trava, uma pessoa gravada
-- durante a migração poderia ficar com a chave da função antiga. A trava não barra quem lê nem quem só trava linhas
-- (FOR UPDATE, FOR NO KEY UPDATE e FOR SHARE). Cada espera tem limite de 30 s, e ao desistir a migração não muda nada
-- e é tentada de novo na próxima partida:
-- - a espera pela trava: nela, a migração já segura as gravações novas em patients (a fila da trava), e uma transação
--   longa gravando pessoas (um lote da importação do legado, por exemplo) a faz desistir;
-- - já com a trava, a espera pela linha de uma pessoa cuja chave muda e que outra transação travou (a unificação, a
--   agenda, o atendimento, um lote da importação): nesse tempo, nenhuma gravação em patients anda.
-- A unificação (FOR UPDATE das pessoas e depois UPDATE em patients) de uma pessoa cuja chave muda pode se travar com a
-- migração (impasse): o banco desfaz uma das duas. A migração volta na próxima partida; a unificação responde 409
-- ("Outra operação alterou os mesmos dados ao mesmo tempo"), e repetir resolve.
SET LOCAL lock_timeout = '30s';
LOCK TABLE patients IN SHARE ROW EXCLUSIVE MODE;

-- A regra de personNameKey em SQL: a decomposição Unicode (NFD) separa o acento da letra (ś, š, ć, ğ...), e os sinais
-- (U+0300 a U+036F) saem; ß, ŉ, ẚ, as ligaduras (ﬀ a ﬆ), ı e ſ viram o que o toUpperCase do JS dá (ı e ſ trocados
-- aqui deixam o resultado igual também com lc_ctype C); depois maiúsculas, só A-Z e espaços simples, e nulo quando não
-- sobra nada. As letras sem decomposição (ł, đ, ø, æ, œ, ð, þ) saem, como no nome civil: a grafia exata acha, sem o
-- traço não.
CREATE OR REPLACE FUNCTION omni_chave_nome(nome text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT NULLIF(btrim(regexp_replace(regexp_replace(upper(
    replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
      regexp_replace(normalize(nome, NFD), '[\u0300-\u036f]+', '', 'g'),
      'ß', 'SS'), 'ŉ', ' N'), 'ẚ', 'A '), 'ﬀ', 'FF'), 'ﬁ', 'FI'), 'ﬂ', 'FL'), 'ﬃ', 'FFI'), 'ﬄ', 'FFL'), 'ﬅ', 'ST'), 'ﬆ', 'ST'), 'ı', 'I'), 'ſ', 'S')),
    '[^A-Z ]+', ' ', 'g'), '\s+', ' ', 'g')), '')
$$;

-- O recálculo, só das linhas cuja chave muda (as com essas letras). O SET não lista o nome social nem o da mãe: o
-- gatilho da 0032 (UPDATE OF social_name, mother_name) não dispara, e nenhuma outra coluna muda (updated_at inclusive).
UPDATE patients
SET social_name_key = omni_chave_nome(social_name), mother_name_key = omni_chave_nome(mother_name)
WHERE social_name_key IS DISTINCT FROM omni_chave_nome(social_name) OR mother_name_key IS DISTINCT FROM omni_chave_nome(mother_name);
