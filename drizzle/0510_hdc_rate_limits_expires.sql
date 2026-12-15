-- План HDC1, шаг 2: у строки счётчика частоты свой срок. Ночная очистка удаляла строки старше самого длинного окна
-- общего перечня (сутки) плюс сутки и стирала отметки "раз в 7 суток" и "раз в месяц" через 2 суток: сигналы
-- дежурным повторялись. Теперь приложение пишет конец окна в expires_on, очистка удаляет строку через сутки после него.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdc_rate_limits ADD COLUMN expires_on timestamptz;
-- Умолчание ставится отдельной командой, а не в ADD COLUMN: таблица не переписывается. Его получают строки прежней
-- версии приложения, которая работает во время выкладки и колонку не знает: сутки, как прежнее самое длинное окно.
ALTER TABLE hdc_rate_limits ALTER COLUMN expires_on SET DEFAULT (now() + interval '1 day');
-- Таблица под FORCE ROW LEVEL SECURITY, её политика только для hub_app: у владельца миграций UPDATE не видит строк,
-- и SET NOT NULL падает на непустой таблице. Как в 0067: принуждение снимается и возвращается в этой же транзакции,
-- ALTER TABLE держит исключительную блокировку до фиксации, другие подключения таблицу без принуждения не видят.
ALTER TABLE hdc_rate_limits NO FORCE ROW LEVEL SECURITY;
UPDATE hdc_rate_limits SET expires_on = window_on + interval '1 day' WHERE expires_on IS NULL;
ALTER TABLE hdc_rate_limits FORCE ROW LEVEL SECURITY;
-- Таблица короткоживущих счётчиков мала: проверка NOT NULL проходит быстро.
ALTER TABLE hdc_rate_limits ALTER COLUMN expires_on SET NOT NULL;
COMMENT ON COLUMN hdc_rate_limits.expires_on IS 'Конец текущего окна. Ночная очистка удаляет строку через сутки после него';

CREATE INDEX hdc_rate_limits_i2 ON hdc_rate_limits (expires_on);
-- Индекс по началу окна служил только очистке.
DROP INDEX hdc_rate_limits_i1;
