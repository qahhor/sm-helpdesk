-- HDA2, часть Б (решение 0568, находка К1): суточные пределы помощника считали только строки журнала hda_runs, а строка
-- появляется после ответа модели. Параллельные задания (6 у первой линии) проходили проверку вместе и перебирали предел
-- на величину параллельности. Резерв вызова теперь несёт цель и пользователя: счётчики пределов складывают строки
-- журнала и открытые резервы под той же рекомендательной блокировкой, что и месячный предел.
--
-- Новые столбцы пустые у резервов до миграции (они живут не дольше 10 минут). Политики не меняются: резервы
-- по-прежнему ставит, читает и снимает только система.

SET LOCAL lock_timeout = '5s';

ALTER TABLE hda_spend_reservations ADD COLUMN purpose text;
ALTER TABLE hda_spend_reservations ADD COLUMN user_id uuid;
ALTER TABLE hda_spend_reservations ADD CONSTRAINT hda_spend_reservations_c3 CHECK (purpose IS NULL OR purpose ~ '^[a-z_]{1,40}$') NOT VALID;
COMMENT ON COLUMN hda_spend_reservations.purpose IS 'Цель вызова (как hda_runs.purpose): счёт суточных пределов вместе с журналом';
COMMENT ON COLUMN hda_spend_reservations.user_id IS 'Пользователь вызова (как hda_runs.user_id): счёт пределов пользователя. Без внешнего ключа: резерв живёт минуты';
COMMENT ON CONSTRAINT hda_spend_reservations_c3 ON hda_spend_reservations IS 'Цель из строчных латинских букв и подчёркивания';
