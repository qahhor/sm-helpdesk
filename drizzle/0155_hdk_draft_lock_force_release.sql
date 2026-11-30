-- Принудительное снятие блокировки черновика управляющим пространством (решение владельца 0220, пункт 5; решение 0209;
-- точка расширения из 0203, пункт 6). Управляющий (уровень 5 в пространстве статьи) снимает чужую живую блокировку:
-- строка остаётся с прежним держателем, сроком в прошлом и отметкой "снял такой-то, тогда-то". По отметке держатель
-- при следующем сигнале редактора или сохранении узнаёт, кто снял блокировку, и его сохранение ничего не пишет;
-- отметка снимается вместе со строкой (держатель удаляет свою строку) или когда истёкшую строку берёт другой.
-- Блокировка с прошедшим сроком никого не держит: app.kb_draft_locked_by_other смотрит на срок, её не меняем.
-- Журнал kb.lock_force_released пишет код той же транзакцией.
--
-- Новых политик нет: снятие это UPDATE, который политика hdk_draft_locks_author_update уже пускает (уровень 2 и выше),
-- а что именно можно поменять, сужает триггер t_hdk_draft_locks_guard. Существующие политики не меняются.
SET LOCAL lock_timeout = '5s';

ALTER TABLE hdk_draft_locks ADD COLUMN released_by uuid;
ALTER TABLE hdk_draft_locks ADD COLUMN released_on timestamptz;
-- Отметка снятия без своего управляющего не нужна: удаление учётной записи снимает строку целиком.
ALTER TABLE hdk_draft_locks ADD CONSTRAINT hdk_draft_locks_f4 FOREIGN KEY (released_by) REFERENCES auth."user" ("id") ON DELETE CASCADE;
ALTER TABLE hdk_draft_locks ADD CONSTRAINT hdk_draft_locks_c4 CHECK ((released_by IS NULL) = (released_on IS NULL));
CREATE INDEX hdk_draft_locks_i3 ON hdk_draft_locks (released_by);

COMMENT ON COLUMN hdk_draft_locks.released_by IS 'Управляющий пространством, который принудительно снял блокировку. Пусто: не снималась';
COMMENT ON COLUMN hdk_draft_locks.released_on IS 'Когда блокировку принудительно сняли';
COMMENT ON CONSTRAINT hdk_draft_locks_f4 ON hdk_draft_locks IS 'Снявший блокировку: учётная запись сотрудника';
COMMENT ON CONSTRAINT hdk_draft_locks_c4 ON hdk_draft_locks IS 'Отметка снятия: оба поля или ни одного';
COMMENT ON INDEX hdk_draft_locks_i3 IS 'Внешний ключ снявшего блокировку';

-- Прежние правила 0149 без изменений, добавлены две ветки: снятие управляющим (отметка на себя, только у живой чужой
-- блокировки, срок в прошлом, держатель и время взятия прежние) и запрет переносить чужую отметку снятия на новую
-- блокировку (истёкшую чужую берут без отметки).
CREATE OR REPLACE FUNCTION app.hdk_draft_locks_guard() RETURNS trigger LANGUAGE plpgsql AS
$$
DECLARE
  me text := app.user_id();
BEGIN
  IF app.actor_type() <> 'staff' THEN
    RETURN NEW;
  END IF;
  IF NEW.expires_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Блокировка черновика: срок дальше 5 минут' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id::text IS DISTINCT FROM me OR NEW.requested_by IS NOT NULL OR NEW.released_by IS NOT NULL THEN
      RAISE EXCEPTION 'Блокировка черновика: сотрудник берёт блокировку только себе' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.article_id IS DISTINCT FROM OLD.article_id OR NEW.locale IS DISTINCT FROM OLD.locale THEN
    RAISE EXCEPTION 'Блокировка черновика: статья и язык не меняются' USING ERRCODE = '42501';
  END IF;
  IF NEW.released_by IS NOT NULL AND NEW.released_by IS DISTINCT FROM OLD.released_by THEN
    -- Принудительное снятие (решение владельца 0220, пункт 5): управляющий пространством статьи, отметка на себя,
    -- только живая чужая блокировка; держатель и время взятия остаются, срок уходит в прошлое.
    IF OLD.user_id::text = me OR NEW.released_by::text IS DISTINCT FROM me OR NOT app.kb_article_at(OLD.article_id, 5)
       OR OLD.expires_at < now() OR NEW.expires_at >= now() OR NEW.released_on IS NULL
       OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.locked_on IS DISTINCT FROM OLD.locked_on THEN
      RAISE EXCEPTION 'Блокировка черновика: снять чужую блокировку может только управляющий пространством' USING ERRCODE = '55P03';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.user_id::text = me THEN
    -- Держатель: продление, снятие просьбы, передача только просившему (KB-45).
    IF NEW.user_id IS DISTINCT FROM OLD.user_id AND (OLD.requested_by IS NULL OR NEW.user_id IS DISTINCT FROM OLD.requested_by) THEN
      RAISE EXCEPTION 'Блокировка черновика: передать можно только просившему' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.expires_at >= now() THEN
    -- Живая чужая блокировка: только просьба передать, на себя.
    IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.locked_on IS DISTINCT FROM OLD.locked_on
       OR NEW.requested_by::text IS DISTINCT FROM me OR NEW.requested_on IS NULL THEN
      RAISE EXCEPTION 'Блокировка черновика: черновик правит другой сотрудник' USING ERRCODE = '55P03';
    END IF;
    RETURN NEW;
  END IF;
  -- Истёкшая (или снятая) чужая блокировка: взять можно только себе и без чужой отметки снятия.
  IF NEW.user_id::text IS DISTINCT FROM me OR NEW.released_by IS NOT NULL THEN
    RAISE EXCEPTION 'Блокировка черновика: сотрудник берёт блокировку только себе' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
COMMENT ON FUNCTION app.hdk_draft_locks_guard() IS 'Триггер: сотрудник берёт блокировку себе, у живой чужой ставит только просьбу на себя, держатель продлевает и передаёт только просившему, управляющий пространством (уровень 5) снимает живую чужую с отметкой на себя; срок не дальше 5 минут';
