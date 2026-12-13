-- Отметка качества машинной расшифровки (план VC1, шаг VC1-2; решение 0442). Сотрудник линии под текстом готовой
-- расшифровки отмечает "Верно" или "Есть ошибки"; отметка одна на расшифровку, её можно поменять. По отметкам за
-- период видно, годится ли сервис расшифровки (KotibAI) для узбекского и русского. Запись call.transcript_rated в
-- журнал аудита пишет код в той же транзакции.
--
-- Политика: сотрудник меняет у готовой строки только поля отметки от своего имени. Триггер-страж заменяется: при
-- повторе неудачной (failed -> pending) отметку не тронуть, при отметке не тронуть состояние и того, кто попросил.
-- Ограничения на уже существующую таблицу ставятся NOT VALID, проверка прежних строк в 0391 (решение 0244).

SET LOCAL lock_timeout = '5s';

ALTER TABLE hdh_call_transcripts ADD COLUMN quality text;
ALTER TABLE hdh_call_transcripts ADD COLUMN quality_by uuid;
ALTER TABLE hdh_call_transcripts ADD COLUMN quality_on timestamptz;

ALTER TABLE hdh_call_transcripts ADD CONSTRAINT hdh_call_transcripts_f4 FOREIGN KEY (quality_by) REFERENCES auth."user" ("id") ON DELETE SET NULL NOT VALID;
ALTER TABLE hdh_call_transcripts ADD CONSTRAINT hdh_call_transcripts_c13 CHECK (quality IS NULL OR quality IN ('good', 'poor')) NOT VALID;
ALTER TABLE hdh_call_transcripts ADD CONSTRAINT hdh_call_transcripts_c14 CHECK (quality IS NULL OR state = 'done') NOT VALID;
ALTER TABLE hdh_call_transcripts ADD CONSTRAINT hdh_call_transcripts_c15 CHECK ((quality IS NULL) = (quality_on IS NULL)) NOT VALID;

CREATE INDEX hdh_call_transcripts_i2 ON hdh_call_transcripts (quality_by);
CREATE INDEX hdh_call_transcripts_i3 ON hdh_call_transcripts (quality_on) WHERE quality IS NOT NULL;

COMMENT ON COLUMN hdh_call_transcripts.quality IS 'Отметка сотрудника о качестве: good (верно), poor (есть ошибки); пусто - не отмечена';
COMMENT ON COLUMN hdh_call_transcripts.quality_by IS 'Сотрудник, который поставил отметку последним';
COMMENT ON COLUMN hdh_call_transcripts.quality_on IS 'Когда поставлена отметка';
COMMENT ON CONSTRAINT hdh_call_transcripts_f4 ON hdh_call_transcripts IS 'Автор отметки: при удалении пользователя отметка остаётся без автора';
COMMENT ON CONSTRAINT hdh_call_transcripts_c13 ON hdh_call_transcripts IS 'Отметка из закрытого списка';
COMMENT ON CONSTRAINT hdh_call_transcripts_c14 ON hdh_call_transcripts IS 'Отметка только у готовой расшифровки';
COMMENT ON CONSTRAINT hdh_call_transcripts_c15 ON hdh_call_transcripts IS 'У отметки всегда есть время';
COMMENT ON INDEX hdh_call_transcripts_i2 IS 'Внешний ключ автора отметки';
COMMENT ON INDEX hdh_call_transcripts_i3 IS 'Доля отметок "Есть ошибки" за период в показателях каналов';

CREATE POLICY hdh_call_transcripts_staff_rate ON hdh_call_transcripts FOR UPDATE TO hub_app
  USING (app.actor_type() = 'staff' AND state = 'done')
  WITH CHECK (app.actor_type() = 'staff' AND state = 'done' AND quality IS NOT NULL AND quality_by::text = app.user_id()::text);
COMMENT ON POLICY hdh_call_transcripts_staff_rate ON hdh_call_transcripts IS 'Сотрудник отмечает качество готовой расшифровки от своего имени (VC1-2)';

CREATE OR REPLACE FUNCTION app.hdh_call_transcripts_staff_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
BEGIN
  IF app.actor_type() <> 'staff' THEN
    RETURN NEW;
  END IF;
  IF (NEW.call_id, NEW.attachment_id, NEW.provider, NEW.language, NEW.body, NEW.summary, NEW.is_machine, NEW.duration_s, NEW.delete_after)
     IS DISTINCT FROM
     (OLD.call_id, OLD.attachment_id, OLD.provider, OLD.language, OLD.body, OLD.summary, OLD.is_machine, OLD.duration_s, OLD.delete_after)
     OR NEW.failure IS NOT NULL THEN
    RAISE EXCEPTION 'сотрудник только повторяет неудачную расшифровку или отмечает качество' USING ERRCODE = '42501';
  END IF;
  -- Отметка качества: состояние и тот, кто попросил, не меняются.
  IF OLD.state = 'done' AND (NEW.state IS DISTINCT FROM OLD.state OR NEW.requested_by IS DISTINCT FROM OLD.requested_by) THEN
    RAISE EXCEPTION 'при отметке качества меняется только отметка' USING ERRCODE = '42501';
  END IF;
  -- Повтор неудачной: отметку не тронуть.
  IF OLD.state <> 'done' AND (NEW.quality, NEW.quality_by, NEW.quality_on) IS DISTINCT FROM (OLD.quality, OLD.quality_by, OLD.quality_on) THEN
    RAISE EXCEPTION 'отметка качества только у готовой расшифровки' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdh_call_transcripts_staff_guard() IS 'Триггер: сотрудник меняет у расшифровки только состояние failed -> pending от своего имени (C7) или отметку качества готовой (VC1-2)';
