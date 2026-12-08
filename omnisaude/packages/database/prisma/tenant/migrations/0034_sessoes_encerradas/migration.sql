-- Correção da Fase 1 (recuperação do acesso do gestor pela plataforma): a nova senha provisória encerra as sessões
-- abertas do gestor. O token não fica guardado no banco; vale a hora em que foi emitido: os emitidos antes deste
-- instante não abrem mais a API nem trocam de unidade ou papel (o servidor responde 401 e a web volta ao login).
-- Nulo: nenhuma sessão encerrada. Só uma coluna nova, nula: nada muda no que já existe.
ALTER TABLE users ADD COLUMN sessions_valid_from timestamptz;
