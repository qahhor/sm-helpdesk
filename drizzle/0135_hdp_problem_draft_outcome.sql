-- Волна 9, задача 3 (ТЗ FR-MET-11; план W9, решение 9): признак и итог черновика известной проблемы для блока
-- "AI-сотрудник" на странице показателей. До волны строка проблемы не говорила, что черновик записал AI-сотрудник, а
-- отклонённый черновик отличался от принятого и потом закрытого только журналом аудита, который видит один
-- администратор. Теперь is_agent_draft ставит createProblemDraftFromAgentTx, draft_outcome пишут acceptProblemDraft и
-- rejectProblemDraft. Политики RLS не меняются.
--
-- Заполнение прошлых строк. Таблица под FORCE ROW LEVEL SECURITY, политики изменения для владельца базы нет: UPDATE не
-- увидел бы ни одной строки, а журнал аудита владелец не читает вовсе. Поэтому колонки заполняются перезаписью таблицы
-- (смена типа с выражением USING, как в миграции 0078 и решении 0061): перезапись идёт мимо RLS, принуждение не
-- снимается, триггеры отметок не вызываются (modified_on прежний).
-- 1. is_agent_draft: автор строки (created_by) учётная запись agent_bot или учётная запись токена агента. Иначе
--    проблему завести агент не может: политика hdp_problems_agent_insert пускает только черновик.
-- 2. draft_outcome у черновиков AI-сотрудника выводится из статуса так же, как его однозначно задаёт триггер
--    app.hdp_problems_guard() с миграции 0113: из черновика выходят только принятием (investigating, журнал
--    problem.draft_accepted) или отклонением (closed без момента исправления, журнал problem.draft_rejected); закрытие
--    принятой проблемы всегда ставит fixed_on. Значит closed без fixed_on: отклонён, любой другой статус кроме draft:
--    принят. Черновики всплеска (система) не заполняются: блок их не считает, по строке их нельзя отличить от проблем,
--    заведённых без актора при начальной настройке.
-- Файл можно выполнить повторно: колонки и индекс с IF NOT EXISTS, уже записанные значения сохраняются.

ALTER TABLE hdp_problems ADD COLUMN IF NOT EXISTS is_agent_draft boolean NOT NULL DEFAULT false;
ALTER TABLE hdp_problems ADD COLUMN IF NOT EXISTS draft_outcome text;
ALTER TABLE hdp_problems DROP CONSTRAINT IF EXISTS hdp_problems_c9;

COMMENT ON COLUMN hdp_problems.is_agent_draft IS 'Черновик записал AI-сотрудник (FR-AGT-04). Черновик всплеска сигнатуры и проблема сотрудника: false. Для показателя FR-MET-11';
COMMENT ON COLUMN hdp_problems.draft_outcome IS 'Итог черновика: accepted (принят) или rejected (отклонён, статус closed). Пусто у черновика, который ждёт решения, и у проблемы, заведённой не черновиком';

-- Временная функция живёт до конца сеанса миграции и удаляется в конце файла. Владелец читает учётные записи и токены
-- по политикам hdu_staff_owner_select и hda_agent_tokens_owner_select.
CREATE OR REPLACE FUNCTION pg_temp.hdp_problems_backfill_agent(author text) RETURNS boolean LANGUAGE sql STABLE AS
$$
  SELECT author IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.hdu_staff s WHERE s.user_id::text = author AND s.role = 'agent_bot')
    OR EXISTS (SELECT 1 FROM public.hda_agent_tokens t WHERE t.staff_user_id::text = author))
$$;

ALTER TABLE hdp_problems ALTER COLUMN is_agent_draft TYPE boolean USING (is_agent_draft OR pg_temp.hdp_problems_backfill_agent(created_by));
ALTER TABLE hdp_problems ALTER COLUMN draft_outcome TYPE text USING (
  coalesce(draft_outcome, CASE
    WHEN NOT is_agent_draft OR status = 'draft' THEN NULL
    WHEN status = 'closed' AND fixed_on IS NULL THEN 'rejected'
    ELSE 'accepted'
  END)
);

DROP FUNCTION pg_temp.hdp_problems_backfill_agent(text);

ALTER TABLE hdp_problems ADD CONSTRAINT hdp_problems_c9 CHECK (
  draft_outcome IS NULL
  OR (status <> 'draft' AND (draft_outcome = 'accepted' OR (draft_outcome = 'rejected' AND status = 'closed')))
);
COMMENT ON CONSTRAINT hdp_problems_c9 ON hdp_problems IS 'Итог черновика accepted или rejected; у черновика итога нет; отклонённый черновик закрыт';

CREATE INDEX IF NOT EXISTS hdp_problems_i5 ON hdp_problems (created_on) WHERE is_agent_draft;
COMMENT ON INDEX hdp_problems_i5 IS 'Черновики AI-сотрудника по времени создания: блок "AI-сотрудник" на странице показателей (FR-MET-11)';
