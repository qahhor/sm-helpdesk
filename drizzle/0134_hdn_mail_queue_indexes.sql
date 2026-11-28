-- Индексы экрана "Очередь писем" (FR-ADM-08; план W9, задача 1, решения 1-3). На 100 тысячах строк каждой таблицы
-- все запросы экрана шли полным перебором с сортировкой. Вкладки листаются по ключу (время, идентификатор), новые
-- сверху, по 50 строк; счётчики считают строки за 7 суток. Таблиц и политик миграция не добавляет.
-- Имена i5 у hdn_outbox и i4 у hdn_email_inbound уже заняты (миграции 0081 и 0048), поэтому следующие номера.

-- Отправленные и счётчики: канал и время. Строк много, фильтр статуса проверяется по ходу чтения индекса.
CREATE INDEX hdn_outbox_i6 ON hdn_outbox (channel, created_on DESC, outbox_id DESC);
-- Ошибки доставки: таких строк мало, частичный индекс с тем же условием, что у вкладки.
CREATE INDEX hdn_outbox_i7 ON hdn_outbox (channel, created_on DESC, outbox_id DESC)
  WHERE status = 'failed' OR (status = 'queued' AND last_error IS NOT NULL) OR (status = 'sent' AND last_error = 'delayed');
-- Входящие на проверке: остановленные разбором и ещё не разобранные письма, остальные в индекс не входят.
CREATE INDEX hdn_email_inbound_i5 ON hdn_email_inbound (received_on DESC, inbound_id DESC)
  WHERE classification IN ('review', 'rate_limited', 'spam') OR (classification IS NULL AND processed_on IS NULL);

COMMENT ON INDEX hdn_outbox_i6 IS 'Очередь писем: вкладка "Отправленные" и счётчики за 7 суток по каналу, новые сверху (план W9, задача 1)';
COMMENT ON INDEX hdn_outbox_i7 IS 'Очередь писем: вкладка "Ошибки доставки" (не доставлено, ждёт повтора, задержано), новые сверху (план W9, задача 1)';
COMMENT ON INDEX hdn_email_inbound_i5 IS 'Очередь писем: входящие на проверке (review, rate_limited, spam) и неразобранные, новые сверху (план W9, задача 1)';
