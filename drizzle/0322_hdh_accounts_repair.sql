-- Досылка основного аккаунта для баз, где миграция 0320 прошла первой версией (решение 0343). Та версия писала
-- признак под FORCE ROW LEVEL SECURITY без политик для hub_owner: UPDATE не видел строк, и прежние аккаунты не стали
-- основными. Здесь RLS для владельца снимается на время записи и возвращается в той же транзакции. Основным становится
-- самый ранний аккаунт вида, у которого основного нет, как выбирает код (решение 0340). Повтор ничего не меняет.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdh_accounts NO FORCE ROW LEVEL SECURITY;

UPDATE hdh_accounts a SET is_primary = true
 WHERE a.kind IN ('telegram_bot', 'whatsapp_number', 'webchat_site', 'pbx')
   AND a.account_id = (SELECT b.account_id FROM hdh_accounts b WHERE b.kind = a.kind ORDER BY b.created_on, b.account_id LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM hdh_accounts c WHERE c.kind = a.kind AND c.is_primary);

ALTER TABLE hdh_accounts FORCE ROW LEVEL SECURITY;
