-- Сбой сервиса как вид известной проблемы (план SQ1, шаг SQ1-3; решения 0420 и 0423).
--
-- 1. hdp_problems получает вид: bug (ошибка, как прежде) или outage (сбой сервиса). У сбоя: важность sev1-sev3,
--    затронутые серверы Smartup, начало, обнаружение, восстановление и разбор после сбоя (внутренний текст: причина,
--    что сделали, что изменим). Клиент таблицу не читает (его вид hdp_problems_public без этих колонок), менять поля
--    может тот же круг, что ведёт проблему: триггер t_hdp_problems_guard сравнивает всю строку, кроме счётчиков.
-- 2. hdp_announcements.problem_id: объявление о сбое, выпущенное со страницы сбоя. При восстановлении такие
--    объявления заканчиваются. Объявление без проблемы, как прежде, без ссылки.
-- Ограничения к существующим таблицам ставятся NOT VALID, проверка прежних строк в 0373 (решение 0244).

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdp_problems
  ADD COLUMN kind        text        NOT NULL DEFAULT 'bug',
  ADD COLUMN severity    text,
  ADD COLUMN server_ids  uuid[]      NOT NULL DEFAULT '{}',
  ADD COLUMN started_on  timestamptz,
  ADD COLUMN detected_on timestamptz,
  ADD COLUMN restored_on timestamptz,
  ADD COLUMN postmortem  text;

ALTER TABLE hdp_problems ADD CONSTRAINT hdp_problems_c10 CHECK (kind IN ('bug', 'outage')) NOT VALID;
ALTER TABLE hdp_problems ADD CONSTRAINT hdp_problems_c11 CHECK (severity IS NULL OR (kind = 'outage' AND severity IN ('sev1', 'sev2', 'sev3'))) NOT VALID;
ALTER TABLE hdp_problems ADD CONSTRAINT hdp_problems_c12 CHECK (
  (detected_on IS NULL OR started_on IS NULL OR detected_on >= started_on)
  AND (restored_on IS NULL OR (started_on IS NOT NULL AND restored_on >= started_on))
) NOT VALID;
ALTER TABLE hdp_problems ADD CONSTRAINT hdp_problems_c13 CHECK (postmortem IS NULL OR char_length(postmortem) <= 10000) NOT VALID;
ALTER TABLE hdp_problems ADD CONSTRAINT hdp_problems_c14 CHECK (cardinality(server_ids) <= 50 AND array_position(server_ids, NULL) IS NULL) NOT VALID;

COMMENT ON COLUMN hdp_problems.kind IS 'Вид: bug (ошибка продукта) или outage (сбой сервиса, план SQ1, решение 0423)';
COMMENT ON COLUMN hdp_problems.severity IS 'Важность сбоя: sev1 (Smartup недоступен), sev2 (не работает важная часть), sev3 (частичный сбой). Только у сбоя';
COMMENT ON COLUMN hdp_problems.server_ids IS 'Затронутые серверы Smartup (hdu_servers). Пусто: все серверы или не указано. Проверяет слой api';
COMMENT ON COLUMN hdp_problems.started_on IS 'Начало сбоя';
COMMENT ON COLUMN hdp_problems.detected_on IS 'Когда сбой обнаружен поддержкой: от начала до обнаружения считается время обнаружения';
COMMENT ON COLUMN hdp_problems.restored_on IS 'Когда сервис восстановлен: от начала до восстановления считается простой';
COMMENT ON COLUMN hdp_problems.postmortem IS 'Разбор после сбоя: причина, что сделали, что изменим. Внутренний текст, клиенту не виден';
COMMENT ON CONSTRAINT hdp_problems_c10 ON hdp_problems IS 'Вид проблемы: ошибка или сбой сервиса';
COMMENT ON CONSTRAINT hdp_problems_c11 ON hdp_problems IS 'Важность sev1-sev3 бывает только у сбоя';
COMMENT ON CONSTRAINT hdp_problems_c12 ON hdp_problems IS 'Обнаружение и восстановление не раньше начала; восстановление только при известном начале';
COMMENT ON CONSTRAINT hdp_problems_c13 ON hdp_problems IS 'Разбор после сбоя не длиннее 10000 знаков';
COMMENT ON CONSTRAINT hdp_problems_c14 ON hdp_problems IS 'Не больше 50 затронутых серверов, без пустых значений';

-- Показатели сбоев за период выбирают сбои по началу.
CREATE INDEX hdp_problems_i6 ON hdp_problems (started_on) WHERE kind = 'outage';

ALTER TABLE hdp_announcements ADD COLUMN problem_id uuid;
ALTER TABLE hdp_announcements ADD CONSTRAINT hdp_announcements_f4 FOREIGN KEY (problem_id) REFERENCES hdp_problems (problem_id) NOT VALID;
CREATE INDEX hdp_announcements_i5 ON hdp_announcements (problem_id) WHERE problem_id IS NOT NULL;
COMMENT ON COLUMN hdp_announcements.problem_id IS 'Сбой, о котором объявление (план SQ1, решение 0423): при восстановлении сбоя объявление заканчивается. Пусто: обычное объявление';
