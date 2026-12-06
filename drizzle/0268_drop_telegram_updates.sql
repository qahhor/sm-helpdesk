-- Веха C2 (план C2, решение 9; решение 0263): долг вехи C1. Повтор обновлений Telegram отбрасывает общий приём каналов
-- (hdh_inbound, уникальный номер события в аккаунте); прежний адрес /api/webhooks/telegram удалён вместе с таблицей.

SET LOCAL lock_timeout = '5s';

DROP TABLE hdn_telegram_updates;
