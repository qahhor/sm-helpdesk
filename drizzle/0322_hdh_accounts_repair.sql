-- Досылка данных каналов для баз, где миграции 0320 и 0321 прошли первыми версиями (решение 0343). Те версии писали
-- данные под FORCE ROW LEVEL SECURITY без политик для hub_owner: UPDATE не видел строк, и прежние аккаунты не стали
-- основными, а прежние чаты сайта не получили ключ встраивания. Здесь RLS для владельца снимается на время записи и
-- возвращается в той же транзакции. Повтор ничего не меняет: пишутся только виды без основного аккаунта и чаты без
-- ключа. Затем проверка ограничения ключа у прежних строк (добавлено в 0321 как NOT VALID; решение 0244, B-M1).

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdh_accounts NO FORCE ROW LEVEL SECURITY;

-- Основной аккаунт вида, у которого основного нет: самый ранний, как выбирает код (решение 0340).
UPDATE hdh_accounts a SET is_primary = true
 WHERE a.kind IN ('telegram_bot', 'whatsapp_number', 'webchat_site', 'pbx')
   AND a.account_id = (SELECT b.account_id FROM hdh_accounts b WHERE b.kind = a.kind ORDER BY b.created_on, b.account_id LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM hdh_accounts c WHERE c.kind = a.kind AND c.is_primary);

UPDATE hdh_accounts SET embed_key = replace(gen_random_uuid()::text, '-', '') WHERE kind = 'webchat_site' AND embed_key IS NULL;

ALTER TABLE hdh_accounts FORCE ROW LEVEL SECURITY;

ALTER TABLE hdh_accounts VALIDATE CONSTRAINT hdh_accounts_c7;
