-- Веха C1 (план C1, решения 1 и 7; решение 0262): клиентский бот Telegram становится аккаунтом telegram_bot в
-- hdh_accounts. Бот один на портал (19.7): второй аккаунт этого вида база не примет. Итог разбора deflected:
-- клиент нажал "Помогло" под подсказкой решения, обращение не создано.

SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX hdh_accounts_u2 ON hdh_accounts (kind) WHERE kind = 'telegram_bot';
COMMENT ON INDEX hdh_accounts_u2 IS 'Клиентский бот Telegram один на портал (ТЗ 19.7, решение 0262)';

ALTER TABLE hdh_inbound DROP CONSTRAINT hdh_inbound_c3;
ALTER TABLE hdh_inbound ADD CONSTRAINT hdh_inbound_c3 CHECK (result IS NULL OR result IN ('message', 'command', 'button', 'delivery', 'duplicate',
  'stale', 'ignored', 'rate_limited', 'awaiting_choice', 'disabled', 'failed', 'deflected')) NOT VALID;
COMMENT ON CONSTRAINT hdh_inbound_c3 ON hdh_inbound IS 'Итог разбора из закрытого списка; deflected: подсказка помогла, обращение не создано (C1)';
COMMENT ON COLUMN hdh_inbound.result IS 'Итог разбора: message, command, button, delivery, duplicate, stale, ignored, rate_limited, awaiting_choice (ждёт выбора обращения, подсказки или влияния), disabled (канал выключен), failed, deflected (подсказка помогла)';
