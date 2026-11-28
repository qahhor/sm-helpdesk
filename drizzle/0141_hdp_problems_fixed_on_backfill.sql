-- Волна 10, находка B2 проверки волны 9 (решение 0188, раздел "Старая миграция 0108"; FR-MET-08). Последний оператор
-- миграции 0108 должен был поставить момент закрытия проблемам, закрытым прямо из активного статуса без момента
-- исправления, но не изменил ни одной строки: таблица под FORCE ROW LEVEL SECURITY, а у владельца базы на hdp_problems
-- только политика чтения hdp_problems_owner_select. Такие проблемы не попадают в "исправлено за период" и в среднее
-- время исправления.
--
-- Исправление согласовано владельцем как временное изменение RLS: политика изменения для hub_owner живёт только внутри
-- транзакции этой миграции (снаружи её не видно) и удаляется в конце файла; FORCE не снимается, набор политик после
-- миграции прежний. Перезапись колонки (ALTER COLUMN ... TYPE ... USING, как в 0078 и 0135) невозможна: fixed_on читают
-- представления hdp_problems_public и hda_agent_problems.
--
-- Какие строки: closed без fixed_on, закрытые раньше применения 0108 (момент из журнала migrations.applied). После 0108
-- триггер ставит момент сам, а с 0113 closed без fixed_on законно означает отклонённый черновик (AI-сотрудника или
-- всплеска), и такие строки граница по времени отсекает; признаки черновика 0135 проверяются дополнительно. Нет записи
-- 0108 в журнале: граница пуста, строки не меняются.
--
-- Правило 0135 "closed без fixed_on у черновика AI-сотрудника: отклонён" после этой миграции итог не меняет: черновики
-- появились в 0113, после 0108, поэтому ни одна исправляемая строка не черновик AI-сотрудника (is_agent_draft ложно,
-- draft_outcome пусто), а отклонённые черновики остаются без fixed_on. draft_outcome не правится.
--
-- Триггеры hdp_problems: t_hdp_problems_guard без актора (миграция) ставит только недостающие моменты, а fixed_on уже
-- задан; t_hdp_problems_signatures_active срабатывает только на смену статуса. Триггер отметок t_hdp_problems_stamp
-- поставил бы modified_on = now(), поэтому на время оператора он выключается и включается обратно в той же транзакции.
-- Файл можно выполнить повторно: второй раз строк без fixed_on среди старых закрытых нет, политика создаётся заново и
-- удаляется.

ALTER TABLE hdp_problems DISABLE TRIGGER t_hdp_problems_stamp;

CREATE POLICY hdp_problems_owner_update ON hdp_problems FOR UPDATE TO hub_owner
  USING (status = 'closed' AND fixed_on IS NULL) WITH CHECK (status = 'closed' AND fixed_on IS NOT NULL);

UPDATE hdp_problems SET fixed_on = closed_on
 WHERE status = 'closed' AND fixed_on IS NULL AND closed_on IS NOT NULL
   AND NOT is_agent_draft AND draft_outcome IS NULL
   AND closed_on < (SELECT applied_on FROM migrations.applied WHERE name LIKE '0108\_%');

DROP POLICY hdp_problems_owner_update ON hdp_problems;

ALTER TABLE hdp_problems ENABLE TRIGGER t_hdp_problems_stamp;
